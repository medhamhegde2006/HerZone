const { getConfig } = require('../config/env');
const { requireDb, serializeDoc, serializeValue } = require('../config/firestoreDb');
const {
  COLLECTIONS,
  buildJourneyDocument,
  buildSharedJourneyViewDocument,
  generateShareToken,
} = require('../models/firestoreSchema');
const {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} = require('../utils/errors');
const {
  createAndEmitNotification,
  notifyEmergencyContacts,
} = require('./notificationService');
const { cancelPendingCheckInsForJourney } = require('./checkInService');

async function hydrateJourneyRelations(db, journeyDoc, { includeFullDetails = false } = {}) {
  const [jcSnap, contactsSnap] = await Promise.all([
    db.collection(COLLECTIONS.JOURNEY_CONTACTS).where('journeyId', '==', journeyDoc.id).get(),
    db.collection(COLLECTIONS.EMERGENCY_CONTACTS).where('userId', '==', journeyDoc.userId).get(),
  ]);

  const contactById = new Map(
    contactsSnap.docs.map((d) => {
      const c = serializeDoc(d);
      return [c.id, c];
    })
  );

  const journeyContacts = jcSnap.docs.map((d) => {
    const jc = serializeDoc(d);
    return {
      ...jc,
      contact: contactById.get(jc.contactId) || jc.contactSnapshot || null,
    };
  });

  if (!includeFullDetails) {
    return {
      ...journeyDoc,
      journeyContacts,
      locationUpdates: journeyDoc.latestLocation ? [journeyDoc.latestLocation] : [],
      safetyCheckIns: [],
      safetyEvents: [],
      emergencyEvents: [],
    };
  }

  const [locSnap, checkInSnap, safetySnap, emergencySnap, notifSnap] = await Promise.all([
    db.collection(COLLECTIONS.LOCATION_UPDATES).where('journeyId', '==', journeyDoc.id).get(),
    db.collection(COLLECTIONS.SAFETY_CHECK_INS).where('journeyId', '==', journeyDoc.id).get(),
    db.collection(COLLECTIONS.SAFETY_EVENTS).where('journeyId', '==', journeyDoc.id).get(),
    db.collection(COLLECTIONS.EMERGENCY_EVENTS).where('journeyId', '==', journeyDoc.id).get(),
    db.collection(COLLECTIONS.NOTIFICATIONS).where('journeyId', '==', journeyDoc.id).get(),
  ]);

  const byDesc = (field) => (a, b) =>
    String(b[field] || '').localeCompare(String(a[field] || ''));
  const byAsc = (field) => (a, b) =>
    String(a[field] || '').localeCompare(String(b[field] || ''));

  return {
    ...journeyDoc,
    journeyContacts,
    locationUpdates: locSnap.docs.map(serializeDoc).sort(byAsc('recordedAt')).slice(0, 250),
    safetyCheckIns: checkInSnap.docs.map(serializeDoc).sort(byDesc('triggeredAt')),
    safetyEvents: safetySnap.docs.map(serializeDoc).sort(byDesc('createdAt')),
    emergencyEvents: emergencySnap.docs.map(serializeDoc).sort(byDesc('triggeredAt')),
    notifications: notifSnap.docs.map(serializeDoc).sort(byDesc('createdAt')),
  };
}

async function startJourney({ userId, payload }, dbOverride = null) {
  const db = requireDb(dbOverride);
  const uniqueContactIds = [...new Set(payload.contactIds)];

  const txOutput = await db.runTransaction(async (tx) => {
    const userRef = db.collection(COLLECTIONS.USERS).doc(userId);
    const settingsRef = db.collection(COLLECTIONS.USER_SETTINGS).doc(userId);
    const activeQuery = db
      .collection(COLLECTIONS.JOURNEYS)
      .where('userId', '==', userId)
      .where('status', 'in', ['ACTIVE', 'EMERGENCY']);
    const contactRefs = uniqueContactIds.map((id) =>
      db.collection(COLLECTIONS.EMERGENCY_CONTACTS).doc(id)
    );

    const [userSnap, settingsSnap, existingActive, ...contactSnaps] = await Promise.all([
      tx.get(userRef),
      tx.get(settingsRef),
      tx.get(activeQuery),
      ...contactRefs.map((ref) => tx.get(ref)),
    ]);

    if (!existingActive.empty) {
      throw new ConflictError(
        'You already have an active journey. Stop your current journey before starting a new one.'
      );
    }

    const contacts = [];
    for (const snap of contactSnaps) {
      if (!snap.exists || snap.data().userId !== userId) {
        throw new BadRequestError(
          'One or more selected emergency contacts are invalid or do not belong to your account'
        );
      }
      contacts.push(serializeDoc(snap));
    }

    const now = new Date();
    const expectedArrivalAt = new Date(
      now.getTime() + payload.expectedDurationMinutes * 60 * 1000
    );

    const userData = userSnap.exists ? userSnap.data() : {};
    const travelerName = userData.fullName || 'HerZone Traveler';
    const settingsData = settingsSnap.exists ? settingsSnap.data() : {};
    const sosOnlyMode = settingsData.locationSharingMode === 'SOS_ONLY';
    const checkInEnabled = settingsData.notifySafetyCheckIn !== false;
    const checkInIntervalMinutes = Number(
      payload.checkInIntervalMinutes || settingsData.checkInIntervalMinutes || 10
    );
    const nextCheckInAt = checkInEnabled
      ? new Date(now.getTime() + checkInIntervalMinutes * 60 * 1000)
      : null;

    const journeyRef = db.collection(COLLECTIONS.JOURNEYS).doc();
    const journeyData = buildJourneyDocument({
      userId,
      originAddress: payload.originAddress,
      originLat: payload.originLat,
      originLng: payload.originLng,
      destinationAddress: payload.destinationAddress,
      destinationLat: payload.destinationLat,
      destinationLng: payload.destinationLng,
      travelMode: payload.travelMode,
      routeDistanceMeters: payload.routeDistanceMeters ?? null,
      estimatedDurationMinutes: payload.estimatedDurationMinutes ?? null,
      expectedDurationMinutes: payload.expectedDurationMinutes,
      plannedPolyline: payload.plannedPolyline ?? null,
      routeSummary: payload.routeSummary ?? null,
      selectedContactIds: uniqueContactIds,
      expectedArrivalAt,
      checkInIntervalMinutes,
      nextCheckInAt,
      now,
    });

    tx.set(journeyRef, journeyData);
    tx.set(
      userRef,
      {
        activeJourneyId: journeyRef.id,
        updatedAt: now,
      },
      { merge: true }
    );

    const journeyContacts = [];
    for (const contact of contacts) {
      const jcRef = db.collection(COLLECTIONS.JOURNEY_CONTACTS).doc();
      const shareToken = generateShareToken();
      const jcDoc = {
        journeyId: journeyRef.id,
        userId,
        contactId: contact.id,
        contactSnapshot: {
          id: contact.id,
          name: contact.name,
          phone: contact.phone,
          relationship: contact.relationship,
          email: contact.email || null,
        },
        shareToken,
        notifiedOnStart: settingsData.notifyJourneyStart !== false,
        notifiedOnEnd: false,
        createdAt: now,
      };
      tx.set(jcRef, jcDoc);

      const sharedRef = db.collection(COLLECTIONS.SHARED_JOURNEYS).doc(shareToken);
      const sharedDoc = buildSharedJourneyViewDocument({
        shareToken,
        journeyId: journeyRef.id,
        ownerUid: userId,
        travelerName,
        contactId: contact.id,
        contactName: contact.name,
        originAddress: payload.originAddress,
        destinationAddress: payload.destinationAddress,
        expectedArrivalAt,
        latestLocation: sosOnlyMode ? null : journeyData.latestLocation,
        sharingActive: !sosOnlyMode,
        status: 'ACTIVE',
        revokedAt: null,
        now,
      });
      tx.set(sharedRef, sharedDoc);

      journeyContacts.push({
        id: jcRef.id,
        ...jcDoc,
        createdAt: now.toISOString(),
        contact,
      });
    }

    const serializedJourney = serializeValue({ id: journeyRef.id, ...journeyData });
    return {
      journey: {
        ...serializedJourney,
        journeyContacts,
        locationUpdates: serializedJourney.latestLocation ? [serializedJourney.latestLocation] : [],
        safetyCheckIns: [],
        safetyEvents: [],
        emergencyEvents: [],
      },
      contacts,
      travelerName,
      notifyJourneyStart: settingsData.notifyJourneyStart !== false,
    };
  });

  const { journey, contacts, travelerName, notifyJourneyStart } = txOutput;

  let contactNotificationLogs = [];
  if (notifyJourneyStart) {
    await createAndEmitNotification(
      {
        userId,
        journeyId: journey.id,
        type: 'JOURNEY_STARTED',
        title: 'Journey Started',
        message: `Live sharing started for your trip to ${journey.destinationAddress} with ${contacts.length} trusted contact(s).`,
        deliveryChannel: 'IN_APP',
        deliveryStatus: 'DELIVERED',
      },
      db
    );

    const { frontendUrl } = getConfig();
    const firstToken = journey.journeyContacts[0]?.shareToken || '';
    const shareUrl = firstToken ? `${frontendUrl}/shared/${firstToken}` : '';
    contactNotificationLogs = await notifyEmergencyContacts({
      contacts,
      subject: `HerZone Journey Started — ${travelerName}`,
      message: `${travelerName} started a monitored journey to ${journey.destinationAddress}. Expected arrival: ${new Date(journey.expectedArrivalAt).toLocaleTimeString()}.${shareUrl ? ` Live link: ${shareUrl}` : ''}`,
    });
  }

  return {
    journey,
    contactNotificationLogs,
  };
}

async function getActiveJourney(userId, dbOverride = null) {
  const db = requireDb(dbOverride);
  const snap = await db
    .collection(COLLECTIONS.JOURNEYS)
    .where('userId', '==', userId)
    .where('status', 'in', ['ACTIVE', 'EMERGENCY'])
    .get();

  if (snap.empty) return null;

  const docs = snap.docs
    .map(serializeDoc)
    .sort((a, b) => String(b.startedAt || '').localeCompare(String(a.startedAt || '')));

  return hydrateJourneyRelations(db, docs[0]);
}

async function stopJourney({ userId, journeyId, status = 'COMPLETED' }, dbOverride = null) {
  const db = requireDb(dbOverride);

  const txOut = await db.runTransaction(async (tx) => {
    const journeyRef = db.collection(COLLECTIONS.JOURNEYS).doc(journeyId);
    const userRef = db.collection(COLLECTIONS.USERS).doc(userId);
    const settingsRef = db.collection(COLLECTIONS.USER_SETTINGS).doc(userId);
    const jcQuery = db
      .collection(COLLECTIONS.JOURNEY_CONTACTS)
      .where('journeyId', '==', journeyId);
    const sharedQuery = db
      .collection(COLLECTIONS.SHARED_JOURNEYS)
      .where('journeyId', '==', journeyId)
      .where('ownerUid', '==', userId);

    const [snap, userSnap, settingsSnap, jcSnap, sharedSnap] = await Promise.all([
      tx.get(journeyRef),
      tx.get(userRef),
      tx.get(settingsRef),
      tx.get(jcQuery),
      tx.get(sharedQuery),
    ]);

    if (!snap.exists) {
      throw new NotFoundError('Journey not found');
    }

    const existing = snap.data();
    if (existing.userId !== userId) {
      throw new ForbiddenError('You do not have permission to stop this journey');
    }
    if (existing.status !== 'ACTIVE' && existing.status !== 'EMERGENCY') {
      throw new BadRequestError(`Journey is already ${existing.status}`);
    }

    const now = new Date();
    const journeyUpdates = {
      status,
      isLocationSharingActive: false,
      nextCheckInAt: null,
      endedAt: now,
      updatedAt: now,
    };

    tx.update(journeyRef, journeyUpdates);

    for (const jcDoc of jcSnap.docs) {
      tx.update(jcDoc.ref, { notifiedOnEnd: true });
    }

    for (const sDoc of sharedSnap.docs) {
      tx.update(sDoc.ref, {
        status,
        sharingActive: false,
        latestLocation: null,
        revokedAt: sDoc.data().revokedAt || now,
        updatedAt: now,
      });
    }

    if (userSnap.exists && userSnap.data()?.activeJourneyId === journeyId) {
      tx.set(
        userRef,
        {
          activeJourneyId: null,
          updatedAt: now,
        },
        { merge: true }
      );
    }

    const settingsData = settingsSnap.exists ? settingsSnap.data() : {};
    return {
      journey: serializeValue({
        id: journeyId,
        ...existing,
        ...journeyUpdates,
      }),
      notifyJourneyEnd: settingsData.notifyJourneyEnd !== false,
    };
  });

  await cancelPendingCheckInsForJourney(journeyId, userId, db);

  if (txOut.notifyJourneyEnd) {
    await createAndEmitNotification(
      {
        userId,
        journeyId,
        type: 'JOURNEY_COMPLETED',
        title: status === 'COMPLETED' ? 'Journey Completed Safely' : 'Journey Cancelled',
        message: `Live location sharing has ended for your trip to ${txOut.journey.destinationAddress}.`,
        deliveryChannel: 'IN_APP',
        deliveryStatus: 'DELIVERED',
      },
      db
    );
  }

  return hydrateJourneyRelations(db, txOut.journey);
}

async function listJourneys({ userId, status, search, dateRange }, dbOverride = null) {
  const db = requireDb(dbOverride);
  const [journeysSnap, contactsSnap, jcSnap, checkInsSnap, safetySnap, emergencySnap] =
    await Promise.all([
      db.collection(COLLECTIONS.JOURNEYS).where('userId', '==', userId).get(),
      db.collection(COLLECTIONS.EMERGENCY_CONTACTS).where('userId', '==', userId).get(),
      db.collection(COLLECTIONS.JOURNEY_CONTACTS).where('userId', '==', userId).get(),
      db.collection(COLLECTIONS.SAFETY_CHECK_INS).where('userId', '==', userId).get(),
      db.collection(COLLECTIONS.SAFETY_EVENTS).where('userId', '==', userId).get(),
      db.collection(COLLECTIONS.EMERGENCY_EVENTS).where('userId', '==', userId).get(),
    ]);

  const allUserJourneys = journeysSnap.docs
    .map(serializeDoc)
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

  let totalMinutes = 0;
  for (const j of allUserJourneys) {
    if (j.startedAt && j.endedAt) {
      totalMinutes += Math.max(
        0,
        Math.round((new Date(j.endedAt) - new Date(j.startedAt)) / 60000)
      );
    }
  }

  const summary = {
    total: allUserJourneys.length,
    completed: allUserJourneys.filter((j) => j.status === 'COMPLETED').length,
    cancelled: allUserJourneys.filter((j) => j.status === 'CANCELLED').length,
    emergencyOrInterrupted: allUserJourneys.filter(
      (j) => j.status === 'EMERGENCY' || j.status === 'INTERRUPTED'
    ).length,
    totalTravelMinutes: totalMinutes,
  };

  let filtered = allUserJourneys;
  if (status && status !== 'ALL') {
    const targetStatus = status.toUpperCase();
    filtered = filtered.filter((j) => j.status === targetStatus);
  }

  if (dateRange === '7d') {
    const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    filtered = filtered.filter((j) => j.createdAt && new Date(j.createdAt) >= cutoff);
  } else if (dateRange === '30d') {
    const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    filtered = filtered.filter((j) => j.createdAt && new Date(j.createdAt) >= cutoff);
  }

  if (search && search.trim()) {
    const q = search.trim().toLowerCase();
    filtered = filtered.filter(
      (j) =>
        (j.originAddress || '').toLowerCase().includes(q) ||
        (j.destinationAddress || '').toLowerCase().includes(q)
    );
  }

  const contactById = new Map(
    contactsSnap.docs.map((d) => {
      const c = serializeDoc(d);
      return [c.id, c];
    })
  );
  const journeyContactsDocs = jcSnap.docs.map(serializeDoc);
  const checkIns = checkInsSnap.docs.map(serializeDoc);
  const safetyEvents = safetySnap.docs.map(serializeDoc);
  const emergencyEvents = emergencySnap.docs.map(serializeDoc);

  const hydrated = filtered.map((j) => {
    const jcForJourney = journeyContactsDocs
      .filter((jc) => jc.journeyId === j.id)
      .map((jc) => ({
        ...jc,
        contact: contactById.get(jc.contactId) || jc.contactSnapshot || null,
      }));

    const fallbackContacts = (j.selectedContactIds || [])
      .map((cid) => contactById.get(cid))
      .filter(Boolean)
      .map((contact) => ({ id: `${j.id}_${contact.id}`, contactId: contact.id, contact }));

    return {
      ...j,
      journeyContacts: jcForJourney.length > 0 ? jcForJourney : fallbackContacts,
      safetyCheckIns: checkIns.filter((ci) => ci.journeyId === j.id),
      safetyEvents: safetyEvents.filter((se) => se.journeyId === j.id),
      emergencyEvents: emergencyEvents.filter((ee) => ee.journeyId === j.id),
    };
  });

  return { journeys: hydrated, summary };
}

async function getJourneyById({ userId, journeyId }, dbOverride = null) {
  const db = requireDb(dbOverride);
  const snap = await db.collection(COLLECTIONS.JOURNEYS).doc(journeyId).get();

  if (!snap.exists) {
    throw new NotFoundError('Journey not found');
  }

  const journey = serializeDoc(snap);
  if (journey.userId !== userId) {
    throw new ForbiddenError('You do not have permission to view this journey');
  }

  return hydrateJourneyRelations(db, journey, { includeFullDetails: true });
}

async function revokeShareLink({ userId, journeyId, shareToken }, dbOverride = null) {
  const db = requireDb(dbOverride);
  const sharedRef = db.collection(COLLECTIONS.SHARED_JOURNEYS).doc(shareToken);
  const snap = await sharedRef.get();

  if (!snap.exists || snap.data().journeyId !== journeyId) {
    throw new NotFoundError('Shared journey link not found');
  }
  if (snap.data().ownerUid !== userId) {
    throw new ForbiddenError('You do not have permission to revoke this shared link');
  }

  const now = new Date();
  await sharedRef.update({
    sharingActive: false,
    latestLocation: null,
    revokedAt: now,
    updatedAt: now,
  });

  return serializeDoc(await sharedRef.get());
}

module.exports = {
  startJourney,
  getActiveJourney,
  stopJourney,
  listJourneys,
  getJourneyById,
  revokeShareLink,
};
