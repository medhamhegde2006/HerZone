const { getConfig } = require('../config/env');
const { requireDb, serializeDoc, serializeTimestamp, serializeValue } = require('../config/firestoreDb');
const {
  COLLECTIONS,
  buildEscalationTaskDocument,
  deterministicCheckInEmergencyId,
  deterministicCheckInTaskId,
} = require('../models/firestoreSchema');
const { BadRequestError, ForbiddenError, NotFoundError } = require('../utils/errors');
const { createAndEmitNotification } = require('./notificationService');
const { dispatchEmergencyNotifications, escalateFromCheckIn } = require('./sosService');

async function triggerCheckIn(
  {
    journeyId,
    userId,
    reason = 'EXPECTED_ARRIVAL_EXCEEDED',
    promptMessage = 'Are you safe?',
  },
  dbOverride = null
) {
  const db = requireDb(dbOverride);
  const { checkInDeadlineMs } = getConfig();

  const txResult = await db.runTransaction(async (tx) => {
    const journeyRef = db.collection(COLLECTIONS.JOURNEYS).doc(journeyId);
    const pendingQuery = db
      .collection(COLLECTIONS.SAFETY_CHECK_INS)
      .where('journeyId', '==', journeyId)
      .where('userId', '==', userId)
      .where('status', '==', 'PENDING');

    const [journeySnap, pendingSnap] = await Promise.all([
      tx.get(journeyRef),
      tx.get(pendingQuery),
    ]);

    if (!journeySnap.exists || journeySnap.data().userId !== userId || journeySnap.data().status !== 'ACTIVE') {
      return { created: false, checkIn: null, destinationAddress: null };
    }

    if (!pendingSnap.empty) {
      const existing = serializeDoc(pendingSnap.docs[0]);
      return {
        created: false,
        checkIn: existing,
        destinationAddress: journeySnap.data().destinationAddress,
      };
    }

    const now = new Date();
    const deadlineAt = new Date(now.getTime() + checkInDeadlineMs);
    const checkInRef = db.collection(COLLECTIONS.SAFETY_CHECK_INS).doc();
    const taskRef = db
      .collection(COLLECTIONS.ESCALATION_TASKS)
      .doc(deterministicCheckInTaskId(checkInRef.id));

    const checkInDoc = {
      journeyId,
      userId,
      reason,
      promptMessage,
      status: 'PENDING',
      escalationProcessed: false,
      triggeredAt: now,
      deadlineAt,
      respondedAt: null,
      escalatedAt: null,
    };

    const taskDoc = buildEscalationTaskDocument({
      checkInId: checkInRef.id,
      journeyId,
      userId,
      executeAt: deadlineAt,
      now,
    });

    tx.set(checkInRef, checkInDoc);
    tx.set(taskRef, taskDoc);
    tx.update(journeyRef, { nextCheckInAt: null, updatedAt: now });

    return {
      created: true,
      checkIn: serializeValue({ id: checkInRef.id, ...checkInDoc }),
      destinationAddress: journeySnap.data().destinationAddress,
    };
  });

  if (!txResult.checkIn) {
    return null;
  }

  if (txResult.created) {
    await createAndEmitNotification(
      {
        userId,
        journeyId,
        checkInId: txResult.checkIn.id,
        type: 'SAFETY_CHECKIN_REQUIRED',
        title: 'Safety Check-in Required',
        message: `${promptMessage} Please respond within 2 minutes for your journey to ${txResult.destinationAddress}.`,
        deliveryChannel: 'IN_APP',
        deliveryStatus: 'DELIVERED',
        metadata: {
          reason,
          deadlineAt: txResult.checkIn.deadlineAt,
        },
      },
      db
    );
  }

  return txResult.checkIn;
}

async function escalateSingleExpiredCheckIn(checkInId, dbOverride = null) {
  const db = requireDb(dbOverride);
  const checkInRef = db.collection(COLLECTIONS.SAFETY_CHECK_INS).doc(checkInId);
  const emergencyId = deterministicCheckInEmergencyId(checkInId);
  const emergencyRef = db.collection(COLLECTIONS.EMERGENCY_EVENTS).doc(emergencyId);
  const taskRef = db.collection(COLLECTIONS.ESCALATION_TASKS).doc(deterministicCheckInTaskId(checkInId));

  const txResult = await db.runTransaction(async (tx) => {
    const [checkInSnap, existingEmergencySnap] = await Promise.all([
      tx.get(checkInRef),
      tx.get(emergencyRef),
    ]);

    if (!checkInSnap.exists) {
      return { escalated: false };
    }

    const ci = checkInSnap.data();
    const deadlineIso = serializeTimestamp(ci.deadlineAt);
    if (
      ci.status !== 'PENDING' ||
      ci.escalationProcessed === true ||
      (deadlineIso && new Date(deadlineIso).getTime() > Date.now())
    ) {
      return { escalated: false };
    }

    const journeyRef = db.collection(COLLECTIONS.JOURNEYS).doc(ci.journeyId);
    const sharedQuery = db
      .collection(COLLECTIONS.SHARED_JOURNEYS)
      .where('journeyId', '==', ci.journeyId)
      .where('ownerUid', '==', ci.userId);

    const [journeySnap, sharedSnap] = await Promise.all([
      tx.get(journeyRef),
      tx.get(sharedQuery),
    ]);

    const now = new Date();
    const updatedCheckInFields = {
      status: 'NO_RESPONSE',
      escalationProcessed: true,
      escalatedAt: now,
    };
    tx.update(checkInRef, updatedCheckInFields);

    tx.set(
      taskRef,
      {
        status: 'COMPLETED',
        processedAt: now,
        updatedAt: now,
      },
      { merge: true }
    );

    if (!existingEmergencySnap.exists) {
      const latestLoc = journeySnap.exists ? journeySnap.data().latestLocation || null : null;
      tx.set(emergencyRef, {
        userId: ci.userId,
        journeyId: ci.journeyId,
        checkInId,
        triggerType: 'CHECKIN_NO_RESPONSE',
        status: 'ACTIVE',
        dispatchClaimed: false,
        latitude: latestLoc?.latitude ?? null,
        longitude: latestLoc?.longitude ?? null,
        deliveryLogs: null,
        triggeredAt: now,
        resolvedAt: null,
        updatedAt: now,
      });

      if (journeySnap.exists && journeySnap.data().status === 'ACTIVE') {
        tx.update(journeyRef, {
          status: 'EMERGENCY',
          riskLevel: 'CRITICAL',
          updatedAt: now,
        });
      }

      if (!sharedSnap.empty) {
        for (const sDoc of sharedSnap.docs) {
          if (sDoc.data().revokedAt == null) {
            tx.update(sDoc.ref, { status: 'EMERGENCY', sharingActive: true, updatedAt: now });
          }
        }
      }
    }

    return {
      escalated: true,
      checkIn: serializeValue({ id: checkInId, ...ci, ...updatedCheckInFields }),
      destinationAddress: journeySnap.exists ? journeySnap.data().destinationAddress : 'your destination',
    };
  });

  if (!txResult.escalated) {
    return null;
  }

  await createAndEmitNotification(
    {
      userId: txResult.checkIn.userId,
      journeyId: txResult.checkIn.journeyId,
      checkInId,
      type: 'NO_RESPONSE_RECEIVED',
      title: 'No Response Received',
      message: `No response received within two minutes for your journey to ${txResult.destinationAddress}. Emergency contacts are being notified.`,
      deliveryChannel: 'IN_APP',
      deliveryStatus: 'DELIVERED',
    },
    db
  );

  const emergencyEvent = await dispatchEmergencyNotifications(emergencyId, db);
  return { checkIn: txResult.checkIn, emergencyEvent };
}

async function respondToCheckIn({ checkInId, userId, response }, dbOverride = null) {
  const db = requireDb(dbOverride);
  const checkInRef = db.collection(COLLECTIONS.SAFETY_CHECK_INS).doc(checkInId);
  const taskRef = db.collection(COLLECTIONS.ESCALATION_TASKS).doc(deterministicCheckInTaskId(checkInId));

  const preSnap = await checkInRef.get();
  if (!preSnap.exists) {
    throw new NotFoundError('Safety check-in not found');
  }
  const preData = preSnap.data();
  if (preData.userId !== userId) {
    throw new ForbiddenError('You do not have permission to respond to this check-in');
  }
  if (preData.status !== 'PENDING') {
    throw new BadRequestError(
      `This safety check-in has already been resolved with status: ${preData.status}`
    );
  }

  const deadlineIso = serializeTimestamp(preData.deadlineAt);
  if (deadlineIso && Date.now() > new Date(deadlineIso).getTime()) {
    await escalateSingleExpiredCheckIn(checkInId, db);
    throw new BadRequestError(
      'The two-minute response deadline has expired and escalation has been triggered.'
    );
  }

  const { updatedCheckIn, destinationAddress } = await db.runTransaction(async (tx) => {
    const snap = await tx.get(checkInRef);
    if (!snap.exists) {
      throw new NotFoundError('Safety check-in not found');
    }
    const ci = snap.data();
    if (ci.status !== 'PENDING') {
      throw new BadRequestError('This safety check-in was already responded to or expired.');
    }

    const [journeySnap, settingsSnap] = await Promise.all([
      tx.get(db.collection(COLLECTIONS.JOURNEYS).doc(ci.journeyId)),
      tx.get(db.collection(COLLECTIONS.USER_SETTINGS).doc(userId)),
    ]);
    const now = new Date();
    const updates = {
      status: response,
      respondedAt: now,
      ...(response === 'HELP_REQUESTED'
        ? { escalationProcessed: true, escalatedAt: now }
        : {}),
    };

    tx.update(checkInRef, updates);
    tx.set(
      taskRef,
      {
        status: response === 'SAFE' ? 'CANCELLED' : 'COMPLETED',
        processedAt: now,
        updatedAt: now,
      },
      { merge: true }
    );

    let nextCheckInAt = null;
    if (journeySnap.exists) {
      const jData = journeySnap.data();
      const settingsData = settingsSnap.exists ? settingsSnap.data() : {};
      if (
        response === 'SAFE' &&
        jData.status === 'ACTIVE' &&
        settingsData.notifySafetyCheckIn !== false
      ) {
        const intervalMin = Number(
          jData.checkInIntervalMinutes || settingsData.checkInIntervalMinutes || 10
        );
        nextCheckInAt = new Date(now.getTime() + intervalMin * 60 * 1000);
      }
      tx.update(journeySnap.ref, {
        nextCheckInAt,
        updatedAt: now,
      });
    }

    return {
      updatedCheckIn: serializeValue({
        id: checkInId,
        ...ci,
        ...updates,
        nextCheckInAt,
      }),
      destinationAddress: journeySnap.exists ? journeySnap.data().destinationAddress : 'your destination',
    };
  });

  if (response === 'SAFE') {
    await createAndEmitNotification(
      {
        userId,
        journeyId: updatedCheckIn.journeyId,
        checkInId,
        type: 'USER_CONFIRMED_SAFE',
        title: 'User Confirmed Safe',
        message: `Confirmation recorded for your journey to ${destinationAddress}.`,
        deliveryChannel: 'IN_APP',
        deliveryStatus: 'DELIVERED',
      },
      db
    );
    return { checkIn: updatedCheckIn, emergencyEvent: null };
  }

  await createAndEmitNotification(
    {
      userId,
      journeyId: updatedCheckIn.journeyId,
      checkInId,
      type: 'HELP_REQUESTED',
      title: 'Help Requested',
      message: 'You requested emergency assistance. Notifying your selected emergency contacts.',
      deliveryChannel: 'IN_APP',
      deliveryStatus: 'DELIVERED',
    },
    db
  );

  const emergencyEvent = await escalateFromCheckIn(
    {
      checkIn: updatedCheckIn,
      triggerType: 'CHECKIN_HELP_REQUESTED',
    },
    db
  );

  return { checkIn: updatedCheckIn, emergencyEvent };
}

async function triggerDuePeriodicCheckInForJourney(db, journeyId) {
  const { checkInDeadlineMs } = getConfig();
  const txResult = await db.runTransaction(async (tx) => {
    const journeyRef = db.collection(COLLECTIONS.JOURNEYS).doc(journeyId);
    const pendingQuery = db
      .collection(COLLECTIONS.SAFETY_CHECK_INS)
      .where('journeyId', '==', journeyId)
      .where('status', '==', 'PENDING');

    const [journeySnap, pendingSnap] = await Promise.all([
      tx.get(journeyRef),
      tx.get(pendingQuery),
    ]);

    if (!journeySnap.exists) return null;
    const j = journeySnap.data();
    if (j.status !== 'ACTIVE' || !j.nextCheckInAt) return null;

    const nextIso = serializeTimestamp(j.nextCheckInAt);
    if (!nextIso || new Date(nextIso).getTime() > Date.now()) {
      return null;
    }

    if (!pendingSnap.empty) {
      return null;
    }

    const now = new Date();
    const deadlineAt = new Date(now.getTime() + checkInDeadlineMs);
    const checkInRef = db.collection(COLLECTIONS.SAFETY_CHECK_INS).doc();
    const taskRef = db
      .collection(COLLECTIONS.ESCALATION_TASKS)
      .doc(deterministicCheckInTaskId(checkInRef.id));

    const checkInDoc = {
      journeyId,
      userId: j.userId,
      reason: 'PERIODIC_SAFETY_CHECK',
      promptMessage: 'Routine safety check-in: Are you safe?',
      status: 'PENDING',
      escalationProcessed: false,
      triggeredAt: now,
      deadlineAt,
      respondedAt: null,
      escalatedAt: null,
    };

    tx.set(checkInRef, checkInDoc);
    tx.set(
      taskRef,
      buildEscalationTaskDocument({
        checkInId: checkInRef.id,
        journeyId,
        userId: j.userId,
        executeAt: deadlineAt,
        now,
      })
    );
    tx.update(journeyRef, { nextCheckInAt: null, updatedAt: now });

    return {
      checkIn: serializeValue({ id: checkInRef.id, ...checkInDoc }),
      userId: j.userId,
      destinationAddress: j.destinationAddress,
    };
  });

  if (!txResult) return null;

  await createAndEmitNotification(
    {
      userId: txResult.userId,
      journeyId,
      checkInId: txResult.checkIn.id,
      type: 'SAFETY_CHECKIN_REQUIRED',
      title: 'Scheduled Safety Check-in',
      message: `Routine check-in for your journey to ${txResult.destinationAddress}. Please confirm you are safe within 2 minutes.`,
      deliveryChannel: 'IN_APP',
      deliveryStatus: 'DELIVERED',
      metadata: {
        reason: 'PERIODIC_SAFETY_CHECK',
        deadlineAt: txResult.checkIn.deadlineAt,
      },
    },
    db
  );

  return txResult.checkIn;
}

async function checkOverdueJourneys(dbOverride = null) {
  const db = requireDb(dbOverride);
  const nowMs = Date.now();
  const activeSnap = await db
    .collection(COLLECTIONS.JOURNEYS)
    .where('status', '==', 'ACTIVE')
    .get();

  const triggered = [];

  for (const jDoc of activeSnap.docs) {
    const j = serializeDoc(jDoc);
    const arrivalOverdue = j.expectedArrivalAt && new Date(j.expectedArrivalAt).getTime() <= nowMs;
    const periodicDue = j.nextCheckInAt && new Date(j.nextCheckInAt).getTime() <= nowMs;

    if (arrivalOverdue) {
      const [existingCheckInsSnap, existingEventsSnap] = await Promise.all([
        db
          .collection(COLLECTIONS.SAFETY_CHECK_INS)
          .where('journeyId', '==', j.id)
          .where('reason', '==', 'EXPECTED_ARRIVAL_EXCEEDED')
          .get(),
        db
          .collection(COLLECTIONS.SAFETY_EVENTS)
          .where('journeyId', '==', j.id)
          .where('eventType', '==', 'MISSED_ARRIVAL')
          .get(),
      ]);

      if (existingCheckInsSnap.empty) {
        if (existingEventsSnap.empty) {
          const now = new Date();
          await db.runTransaction(async (tx) => {
            const freshJ = await tx.get(jDoc.ref);
            if (!freshJ.exists || freshJ.data().status !== 'ACTIVE') return;
            const nextScore = Math.min(100, (freshJ.data().riskScore || 0) + 25);
            const nextLevel =
              nextScore >= 75 ? 'CRITICAL' : nextScore >= 45 ? 'HIGH' : nextScore >= 20 ? 'MEDIUM' : 'LOW';

            const evtRef = db.collection(COLLECTIONS.SAFETY_EVENTS).doc();
            tx.set(evtRef, {
              journeyId: j.id,
              userId: j.userId,
              eventType: 'MISSED_ARRIVAL',
              severity: 'MEDIUM',
              riskScoreDelta: 25,
              latitude: freshJ.data().latestLocation?.latitude ?? null,
              longitude: freshJ.data().latestLocation?.longitude ?? null,
              details: { reason: 'Expected journey duration exceeded' },
              createdAt: now,
            });

            tx.update(jDoc.ref, {
              riskScore: nextScore,
              riskLevel: nextLevel,
              updatedAt: now,
            });
          });
        }

        const checkIn = await triggerCheckIn(
          {
            journeyId: j.id,
            userId: j.userId,
            reason: 'EXPECTED_ARRIVAL_EXCEEDED',
            promptMessage: 'Are you safe?',
          },
          db
        );
        if (checkIn) triggered.push(checkIn);
        continue;
      }
    }

    if (periodicDue) {
      const periodicCheckIn = await triggerDuePeriodicCheckInForJourney(db, j.id);
      if (periodicCheckIn) triggered.push(periodicCheckIn);
    }
  }

  return triggered;
}

async function processExpiredCheckIns(dbOverride = null) {
  const db = requireDb(dbOverride);
  const nowMs = Date.now();
  const pendingSnap = await db
    .collection(COLLECTIONS.SAFETY_CHECK_INS)
    .where('status', '==', 'PENDING')
    .where('escalationProcessed', '==', false)
    .get();

  const escalated = [];
  for (const doc of pendingSnap.docs) {
    const deadlineIso = serializeTimestamp(doc.data().deadlineAt);
    if (deadlineIso && new Date(deadlineIso).getTime() <= nowMs) {
      const res = await escalateSingleExpiredCheckIn(doc.id, db);
      if (res) escalated.push(res);
    }
  }

  return escalated;
}

async function cancelPendingCheckInsForJourney(journeyId, userId, dbOverride = null) {
  const db = requireDb(dbOverride);
  const pendingSnap = await db
    .collection(COLLECTIONS.SAFETY_CHECK_INS)
    .where('journeyId', '==', journeyId)
    .where('userId', '==', userId)
    .where('status', '==', 'PENDING')
    .get();

  if (pendingSnap.empty) return { cancelledCount: 0 };

  const now = new Date();
  const batch = db.batch();
  for (const doc of pendingSnap.docs) {
    batch.update(doc.ref, { status: 'CANCELLED', respondedAt: now });
    const taskRef = db
      .collection(COLLECTIONS.ESCALATION_TASKS)
      .doc(deterministicCheckInTaskId(doc.id));
    batch.set(taskRef, { status: 'CANCELLED', processedAt: now, updatedAt: now }, { merge: true });
  }
  await batch.commit();
  return { cancelledCount: pendingSnap.size };
}

async function listCheckInsForUser(userId, dbOverride = null) {
  const db = requireDb(dbOverride);
  const [ciSnap, journeysSnap] = await Promise.all([
    db.collection(COLLECTIONS.SAFETY_CHECK_INS).where('userId', '==', userId).get(),
    db.collection(COLLECTIONS.JOURNEYS).where('userId', '==', userId).get(),
  ]);

  const journeyMap = new Map(
    journeysSnap.docs.map((d) => {
      const j = serializeDoc(d);
      return [j.id, { id: j.id, originAddress: j.originAddress, destinationAddress: j.destinationAddress, status: j.status }];
    })
  );

  return ciSnap.docs
    .map((d) => {
      const ci = serializeDoc(d);
      return { ...ci, journey: journeyMap.get(ci.journeyId) || null };
    })
    .sort((a, b) => String(b.triggeredAt || '').localeCompare(String(a.triggeredAt || '')))
    .slice(0, 50);
}

async function getPendingCheckInForUser(userId, dbOverride = null) {
  const db = requireDb(dbOverride);
  // Check whether any active journey for this user just passed expectedArrivalAt
  const activeSnap = await db
    .collection(COLLECTIONS.JOURNEYS)
    .where('userId', '==', userId)
    .where('status', '==', 'ACTIVE')
    .get();

  const nowMs = Date.now();
  for (const jDoc of activeSnap.docs) {
    const j = serializeDoc(jDoc);
    const arrivalDue = j.expectedArrivalAt && new Date(j.expectedArrivalAt).getTime() <= nowMs;
    const periodicDue = j.nextCheckInAt && new Date(j.nextCheckInAt).getTime() <= nowMs;
    if (arrivalDue || periodicDue) {
      await checkOverdueJourneys(db);
      break;
    }
  }

  const pendingSnap = await db
    .collection(COLLECTIONS.SAFETY_CHECK_INS)
    .where('userId', '==', userId)
    .where('status', '==', 'PENDING')
    .get();

  if (pendingSnap.empty) return null;

  const sorted = pendingSnap.docs
    .map(serializeDoc)
    .sort((a, b) => String(b.triggeredAt || '').localeCompare(String(a.triggeredAt || '')));

  for (const ci of sorted) {
    if (ci.deadlineAt && new Date(ci.deadlineAt).getTime() <= Date.now()) {
      await escalateSingleExpiredCheckIn(ci.id, db);
    } else {
      const journeySnap = await db.collection(COLLECTIONS.JOURNEYS).doc(ci.journeyId).get();
      const j = journeySnap.exists ? serializeDoc(journeySnap) : null;
      return {
        ...ci,
        journey: j
          ? {
              id: j.id,
              originAddress: j.originAddress,
              destinationAddress: j.destinationAddress,
              status: j.status,
            }
          : null,
      };
    }
  }

  return null;
}

module.exports = {
  triggerCheckIn,
  escalateSingleExpiredCheckIn,
  respondToCheckIn,
  checkOverdueJourneys,
  processExpiredCheckIns,
  cancelPendingCheckInsForJourney,
  listCheckInsForUser,
  getPendingCheckInForUser,
};
