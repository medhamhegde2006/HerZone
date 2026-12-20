/**
 * HerZone Durable Scheduled Functions (Firebase Cloud Functions v2)
 *
 * Ensures overdue safety check-ins, 2-minute escalation deadlines, and orphaned
 * account deletion recovery execute reliably even if the browser closes or the
 * Express server restarts.
 */
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { initializeApp, getApps } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore, Timestamp } = require('firebase-admin/firestore');

if (getApps().length === 0) {
  initializeApp();
}

const DEFAULT_CHECKIN_DEADLINE_MS = 120000;

async function triggerOverdueArrivalCheckIns(db, now) {
  const overdueJourneysSnap = await db
    .collection('journeys')
    .where('status', '==', 'ACTIVE')
    .where('expectedArrivalAt', '<=', now)
    .limit(50)
    .get();

  for (const journeyDoc of overdueJourneysSnap.docs) {
    const journeyId = journeyDoc.id;
    const journey = journeyDoc.data();

    const existingCheckInsSnap = await db
      .collection('safetyCheckIns')
      .where('journeyId', '==', journeyId)
      .where('reason', '==', 'EXPECTED_ARRIVAL_EXCEEDED')
      .limit(1)
      .get();

    if (!existingCheckInsSnap.empty) continue;

    await db.runTransaction(async (tx) => {
      const freshJourney = await tx.get(journeyDoc.ref);
      if (!freshJourney.exists || freshJourney.data().status !== 'ACTIVE') return;

      const pendingSnap = await tx.get(
        db
          .collection('safetyCheckIns')
          .where('journeyId', '==', journeyId)
          .where('status', '==', 'PENDING')
          .limit(1)
      );
      if (!pendingSnap.empty) return;

      const deadlineAt = Timestamp.fromMillis(now.toMillis() + DEFAULT_CHECKIN_DEADLINE_MS);
      const checkInRef = db.collection('safetyCheckIns').doc();
      const taskRef = db.collection('escalationTasks').doc(`task_checkin_${checkInRef.id}`);
      const evtRef = db.collection('safetyEvents').doc();
      const notifRef = db.collection('notifications').doc();

      const nextScore = Math.min(100, Number(freshJourney.data().riskScore || 0) + 25);
      const nextLevel =
        nextScore >= 75 ? 'CRITICAL' : nextScore >= 45 ? 'HIGH' : nextScore >= 20 ? 'MEDIUM' : 'LOW';

      tx.set(evtRef, {
        journeyId,
        userId: journey.userId,
        eventType: 'MISSED_ARRIVAL',
        severity: 'MEDIUM',
        riskScoreDelta: 25,
        latitude: freshJourney.data().latestLocation?.latitude ?? null,
        longitude: freshJourney.data().latestLocation?.longitude ?? null,
        details: { reason: 'Expected journey duration exceeded' },
        createdAt: now,
      });

      tx.update(journeyDoc.ref, {
        riskScore: nextScore,
        riskLevel: nextLevel,
        updatedAt: now,
      });

      tx.set(checkInRef, {
        journeyId,
        userId: journey.userId,
        reason: 'EXPECTED_ARRIVAL_EXCEEDED',
        promptMessage: 'Are you safe?',
        status: 'PENDING',
        escalationProcessed: false,
        triggeredAt: now,
        deadlineAt,
        respondedAt: null,
        escalatedAt: null,
      });

      tx.set(taskRef, {
        taskType: 'CHECKIN_TIMEOUT_ESCALATION',
        checkInId: checkInRef.id,
        journeyId,
        userId: journey.userId,
        status: 'SCHEDULED',
        executeAt: deadlineAt,
        attempts: 0,
        cloudTaskName: 'processDueCheckInEscalations',
        processedAt: null,
        createdAt: now,
        updatedAt: now,
      });

      tx.set(notifRef, {
        userId: journey.userId,
        journeyId,
        checkInId: checkInRef.id,
        type: 'SAFETY_CHECKIN_REQUIRED',
        title: 'Safety Check-in Required',
        message: `Are you safe? Please respond within 2 minutes for your journey to ${journey.destinationAddress}.`,
        deliveryChannel: 'IN_APP',
        deliveryStatus: 'DELIVERED',
        metadata: { reason: 'EXPECTED_ARRIVAL_EXCEEDED' },
        isRead: false,
        createdAt: now,
      });
    });
  }
}

async function triggerDuePeriodicCheckIns(db, now) {
  const duePeriodicSnap = await db
    .collection('journeys')
    .where('status', '==', 'ACTIVE')
    .where('nextCheckInAt', '<=', now)
    .limit(50)
    .get();

  for (const journeyDoc of duePeriodicSnap.docs) {
    const journeyId = journeyDoc.id;

    await db.runTransaction(async (tx) => {
      const freshJourney = await tx.get(journeyDoc.ref);
      if (!freshJourney.exists) return;
      const j = freshJourney.data();
      if (j.status !== 'ACTIVE' || !j.nextCheckInAt) return;
      if (typeof j.nextCheckInAt.toMillis === 'function' && j.nextCheckInAt.toMillis() > now.toMillis()) {
        return;
      }

      const pendingSnap = await tx.get(
        db
          .collection('safetyCheckIns')
          .where('journeyId', '==', journeyId)
          .where('status', '==', 'PENDING')
          .limit(1)
      );
      if (!pendingSnap.empty) return;

      const deadlineAt = Timestamp.fromMillis(now.toMillis() + DEFAULT_CHECKIN_DEADLINE_MS);
      const checkInRef = db.collection('safetyCheckIns').doc();
      const taskRef = db.collection('escalationTasks').doc(`task_checkin_${checkInRef.id}`);
      const notifRef = db.collection('notifications').doc();

      tx.update(journeyDoc.ref, {
        nextCheckInAt: null,
        updatedAt: now,
      });

      tx.set(checkInRef, {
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
      });

      tx.set(taskRef, {
        taskType: 'CHECKIN_TIMEOUT_ESCALATION',
        checkInId: checkInRef.id,
        journeyId,
        userId: j.userId,
        status: 'SCHEDULED',
        executeAt: deadlineAt,
        attempts: 0,
        cloudTaskName: 'processDueCheckInEscalations',
        processedAt: null,
        createdAt: now,
        updatedAt: now,
      });

      tx.set(notifRef, {
        userId: j.userId,
        journeyId,
        checkInId: checkInRef.id,
        type: 'SAFETY_CHECKIN_REQUIRED',
        title: 'Scheduled Safety Check-in',
        message: `Routine check-in for your journey to ${j.destinationAddress}. Please confirm you are safe within 2 minutes.`,
        deliveryChannel: 'IN_APP',
        deliveryStatus: 'DELIVERED',
        metadata: { reason: 'PERIODIC_SAFETY_CHECK' },
        isRead: false,
        createdAt: now,
      });
    });
  }
}

exports.processDueCheckInEscalations = onSchedule('every 1 minutes', async () => {
  const db = getFirestore();
  const now = Timestamp.now();

  await triggerOverdueArrivalCheckIns(db, now);
  await triggerDuePeriodicCheckIns(db, now);

  const dueCheckInsSnap = await db
    .collection('safetyCheckIns')
    .where('status', '==', 'PENDING')
    .where('escalationProcessed', '==', false)
    .where('deadlineAt', '<=', now)
    .limit(50)
    .get();

  for (const checkInDoc of dueCheckInsSnap.docs) {
    const checkInId = checkInDoc.id;
    const emergencyId = `checkin_${checkInId}`;
    const taskId = `task_checkin_${checkInId}`;

    await db.runTransaction(async (tx) => {
      const freshCheckIn = await tx.get(checkInDoc.ref);
      if (!freshCheckIn.exists) return;

      const data = freshCheckIn.data();
      if (data.status !== 'PENDING' || data.escalationProcessed === true) {
        return; // Already answered or escalated
      }

      const emergencyRef = db.collection('emergencyEvents').doc(emergencyId);
      const existingEmergency = await tx.get(emergencyRef);
      if (existingEmergency.exists) {
        return; // Idempotency safeguard
      }

      const journeyRef = db.collection('journeys').doc(data.journeyId);
      const sharedSnap = await tx.get(
        db
          .collection('sharedJourneys')
          .where('journeyId', '==', data.journeyId)
          .where('ownerUid', '==', data.userId)
      );
      const journeySnap = await tx.get(journeyRef);
      const latestLoc = journeySnap.exists ? journeySnap.data().latestLocation || null : null;
      const destAddr = journeySnap.exists ? journeySnap.data().destinationAddress : 'your destination';

      tx.update(checkInDoc.ref, {
        status: 'NO_RESPONSE',
        escalationProcessed: true,
        escalatedAt: now,
      });

      tx.set(emergencyRef, {
        userId: data.userId,
        journeyId: data.journeyId,
        checkInId,
        triggerType: 'CHECKIN_NO_RESPONSE',
        status: 'ACTIVE',
        dispatchClaimed: false,
        latitude: latestLoc?.latitude ?? null,
        longitude: latestLoc?.longitude ?? null,
        deliveryLogs: { summaryStatus: 'PENDING_DISPATCH', attempts: [] },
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

      for (const sDoc of sharedSnap.docs) {
        if (sDoc.data().revokedAt == null) {
          tx.update(sDoc.ref, { status: 'EMERGENCY', sharingActive: true, updatedAt: now });
        }
      }

      const taskRef = db.collection('escalationTasks').doc(taskId);
      tx.set(
        taskRef,
        {
          status: 'COMPLETED',
          processedAt: now,
          updatedAt: now,
        },
        { merge: true }
      );

      const notifRef = db.collection('notifications').doc();
      tx.set(notifRef, {
        userId: data.userId,
        journeyId: data.journeyId,
        checkInId,
        emergencyEventId: emergencyId,
        type: 'NO_RESPONSE_RECEIVED',
        title: 'No Response Received',
        message: `No response received within two minutes for your journey to ${destAddr}. Emergency status activated.`,
        deliveryChannel: 'IN_APP',
        deliveryStatus: 'DELIVERED',
        isRead: false,
        createdAt: now,
      });
    });
  }
});

/**
 * Cleans up orphaned root user docs when Firebase Auth deletion succeeded
 * but final Firestore root document removal failed.
 */
exports.cleanupOrphanedAccountDeletions = onSchedule('every 15 minutes', async () => {
  const db = getFirestore();
  const auth = getAuth();
  const snap = await db
    .collection('users')
    .where('deletionStatus', '==', 'ORPHANED_ROOT_PENDING_CLEANUP')
    .limit(50)
    .get();

  for (const docSnap of snap.docs) {
    try {
      await auth.getUser(docSnap.id);
      // Auth user still exists -> do not delete
    } catch (err) {
      if (err?.code === 'auth/user-not-found') {
        await docSnap.ref.delete();
      }
    }
  }
});
