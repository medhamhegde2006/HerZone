const { getConfig } = require('../config/env');
const { requireDb, serializeDoc, serializeTimestamp, serializeValue } = require('../config/firestoreDb');
const { COLLECTIONS } = require('../models/firestoreSchema');
const {
  decodePolyline,
  distanceToPlannedRouteMeters,
  haversineDistanceMeters,
} = require('../utils/geo');
const { createAndEmitNotification } = require('./notificationService');
const { triggerCheckIn } = require('./checkInService');

const SAFETY_EVENT_COOLDOWN_MS = 3 * 60 * 1000;

function computeRiskLevel(score) {
  if (score >= 75) return 'CRITICAL';
  if (score >= 45) return 'HIGH';
  if (score >= 20) return 'MEDIUM';
  return 'LOW';
}

async function hasRecentEvent(db, journeyId, eventType, cooldownMs = SAFETY_EVENT_COOLDOWN_MS) {
  const cutoffMs = Date.now() - cooldownMs;
  const snap = await db
    .collection(COLLECTIONS.SAFETY_EVENTS)
    .where('journeyId', '==', journeyId)
    .get();

  return snap.docs.some((doc) => {
    const data = doc.data();
    if (data.eventType !== eventType) return false;
    const createdIso = serializeTimestamp(data.createdAt);
    return createdIso ? new Date(createdIso).getTime() >= cutoffMs : false;
  });
}

/**
 * Evaluates a newly recorded LocationUpdate for adaptive safety signals:
 * 1. Route deviation against planned polyline / corridor (ignoring coarse GPS accuracy).
 * 2. Unexpected prolonged stop away from destination.
 * 3. Combined explainable risk score assessment and optional safety check-in prompt.
 */
async function assessLocationUpdate({ journey, latestLocation, userSettings }, dbOverride = null) {
  const db = requireDb(dbOverride);
  const cfg = getConfig();
  const deviationThresholdMeters =
    userSettings?.routeDeviationThresholdMeters || cfg.routeDeviationThresholdMeters;
  const stopDurationMinutes =
    userSettings?.unexpectedStopMinutes || cfg.unexpectedStopDurationMinutes;
  const stopRadiusMeters = cfg.unexpectedStopRadiusMeters;

  const eventsCreated = [];
  let scoreDelta = 0;

  // 1. Route Deviation Assessment (ignore coarse GPS accuracy to prevent false alarms)
  const gpsAccuracy = latestLocation.accuracy ?? 0;
  const accuracyAcceptable = gpsAccuracy <= deviationThresholdMeters * 0.5;

  if (accuracyAcceptable) {
    const routePoints = decodePolyline(journey.plannedPolyline);
    const deviationMeters = distanceToPlannedRouteMeters(
      latestLocation.latitude,
      latestLocation.longitude,
      routePoints,
      { lat: journey.originLat, lng: journey.originLng },
      { lat: journey.destinationLat, lng: journey.destinationLng }
    );

    if (deviationMeters !== null && deviationMeters > deviationThresholdMeters) {
      const alreadyAlerted = await hasRecentEvent(db, journey.id, 'ROUTE_DEVIATION');
      if (!alreadyAlerted) {
        const delta = 30;
        scoreDelta += delta;
        const evtRef = db.collection(COLLECTIONS.SAFETY_EVENTS).doc();
        const now = new Date();
        const evtData = {
          journeyId: journey.id,
          userId: journey.userId,
          eventType: 'ROUTE_DEVIATION',
          severity: 'MEDIUM',
          riskScoreDelta: delta,
          latitude: latestLocation.latitude,
          longitude: latestLocation.longitude,
          details: {
            deviationMeters: Math.round(deviationMeters),
            thresholdMeters: deviationThresholdMeters,
          },
          createdAt: now,
        };
        await evtRef.set(evtData);
        eventsCreated.push(serializeValue({ id: evtRef.id, ...evtData }));

        await createAndEmitNotification(
          {
            userId: journey.userId,
            journeyId: journey.id,
            type: 'ROUTE_DEVIATION',
            title: 'Route Deviation Detected',
            message: `You appear to be ~${Math.round(deviationMeters)}m off your planned route. We're checking in to make sure everything is okay.`,
            deliveryChannel: 'IN_APP',
            deliveryStatus: 'DELIVERED',
            metadata: { deviationMeters: Math.round(deviationMeters) },
          },
          db
        );
      }
    }
  }

  // 2. Unexpected Prolonged Stop Assessment (> 120m from destination)
  const distToDestination = haversineDistanceMeters(
    latestLocation.latitude,
    latestLocation.longitude,
    journey.destinationLat,
    journey.destinationLng
  );

  if (distToDestination > 120) {
    const latestTs = new Date(latestLocation.recordedAt).getTime();

    const locSnap = await db
      .collection(COLLECTIONS.LOCATION_UPDATES)
      .where('journeyId', '==', journey.id)
      .get();

    const orderedDesc = locSnap.docs
      .map(serializeDoc)
      .filter((loc) => loc.recordedAt && new Date(loc.recordedAt).getTime() <= latestTs)
      .sort((a, b) => new Date(b.recordedAt).getTime() - new Date(a.recordedAt).getTime());

    // Walk backwards from the latest reading to find the contiguous stationary streak
    const stationaryStreak = [];
    let maxDrift = 0;
    for (const pt of orderedDesc) {
      const drift = haversineDistanceMeters(
        latestLocation.latitude,
        latestLocation.longitude,
        pt.latitude,
        pt.longitude
      );
      if (drift <= stopRadiusMeters) {
        stationaryStreak.push(pt);
        maxDrift = Math.max(maxDrift, drift);
      } else {
        break;
      }
    }

    if (stationaryStreak.length >= 2) {
      const earliestStationary = stationaryStreak[stationaryStreak.length - 1];
      const elapsedMs = latestTs - new Date(earliestStationary.recordedAt).getTime();

      if (elapsedMs >= stopDurationMinutes * 60 * 1000) {
        const alreadyAlerted = await hasRecentEvent(db, journey.id, 'UNEXPECTED_STOP');
        if (!alreadyAlerted) {
          const delta = 25;
          scoreDelta += delta;
          const evtRef = db.collection(COLLECTIONS.SAFETY_EVENTS).doc();
          const now = new Date();
          const evtData = {
            journeyId: journey.id,
            userId: journey.userId,
            eventType: 'UNEXPECTED_STOP',
            severity: 'MEDIUM',
            riskScoreDelta: delta,
            latitude: latestLocation.latitude,
            longitude: latestLocation.longitude,
            details: {
              stoppedMinutes: Math.round(elapsedMs / 60000),
              maxDriftMeters: Math.round(maxDrift),
              stopRadiusMeters,
            },
            createdAt: now,
          };
          await evtRef.set(evtData);
          eventsCreated.push(serializeValue({ id: evtRef.id, ...evtData }));

          await createAndEmitNotification(
            {
              userId: journey.userId,
              journeyId: journey.id,
              type: 'UNEXPECTED_STOP',
              title: 'Unexpected Stop Detected',
              message: `Your location has remained stationary for ${Math.round(elapsedMs / 60000)} minutes during an active journey.`,
              deliveryChannel: 'IN_APP',
              deliveryStatus: 'DELIVERED',
              metadata: { stoppedMinutes: Math.round(elapsedMs / 60000) },
            },
            db
          );
        }
      }
    }
  }

  // 3. Combined Risk Assessment & Safety Check-In Trigger
  if (scoreDelta > 0) {
    const journeyRef = db.collection(COLLECTIONS.JOURNEYS).doc(journey.id);
    const { newScore, newLevel } = await db.runTransaction(async (tx) => {
      const snap = await tx.get(journeyRef);
      const prevScore = snap.exists ? Number(snap.data().riskScore || 0) : Number(journey.riskScore || 0);
      const computedScore = Math.min(100, prevScore + scoreDelta);
      const computedLevel = computeRiskLevel(computedScore);
      const now = new Date();

      if (snap.exists) {
        tx.update(journeyRef, {
          riskScore: computedScore,
          riskLevel: computedLevel,
          updatedAt: now,
        });
      }

      const riskEvtRef = db.collection(COLLECTIONS.SAFETY_EVENTS).doc();
      tx.set(riskEvtRef, {
        journeyId: journey.id,
        userId: journey.userId,
        eventType: 'RISK_ASSESSMENT',
        severity: computedLevel,
        riskScoreDelta: scoreDelta,
        latitude: latestLocation.latitude,
        longitude: latestLocation.longitude,
        details: {
          previousScore: prevScore,
          newScore: computedScore,
          riskLevel: computedLevel,
          triggers: eventsCreated.map((e) => e.eventType),
        },
        createdAt: now,
      });

      return { newScore: computedScore, newLevel: computedLevel };
    });

    const primaryReason = eventsCreated[0]?.eventType || 'ROUTE_DEVIATION';
    await triggerCheckIn(
      {
        journeyId: journey.id,
        userId: journey.userId,
        reason: primaryReason,
        promptMessage: 'Are you safe?',
      },
      db
    );

    return {
      riskScore: newScore,
      riskLevel: newLevel,
      events: eventsCreated,
    };
  }

  return {
    riskScore: journey.riskScore || 0,
    riskLevel: journey.riskLevel || 'LOW',
    events: [],
  };
}

module.exports = {
  assessLocationUpdate,
  computeRiskLevel,
};
