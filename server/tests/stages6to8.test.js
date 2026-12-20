import { describe, it, expect, beforeAll } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const locationService = require('../src/services/locationService');
const safetyMonitoringService = require('../src/services/safetyMonitoringService');
const checkInService = require('../src/services/checkInService');
const sosService = require('../src/services/sosService');
const notificationService = require('../src/services/notificationService');
const { COLLECTIONS, deterministicCheckInEmergencyId } = require('../src/models/firestoreSchema');

function createInMemoryFirestore() {
  const collections = new Map();
  let seq = 0;

  function ensureCollection(name) {
    if (!collections.has(name)) {
      collections.set(name, new Map());
    }
    return collections.get(name);
  }

  function makeSnap(id, ref, data) {
    return {
      id,
      ref,
      exists: data !== undefined,
      data: () => (data !== undefined ? structuredClone(data) : undefined),
    };
  }

  function docRef(collectionName, docId) {
    const colMap = ensureCollection(collectionName);
    const id = docId || `auto_${++seq}`;
    const ref = {
      id,
      collectionName,
      async get() {
        return makeSnap(id, ref, colMap.get(id));
      },
      async set(data, options = {}) {
        if (options.merge && colMap.has(id)) {
          colMap.set(id, { ...colMap.get(id), ...structuredClone(data) });
        } else {
          colMap.set(id, structuredClone(data));
        }
      },
      async update(data) {
        if (!colMap.has(id)) {
          const err = new Error(`Document ${collectionName}/${id} not found`);
          err.code = 5;
          throw err;
        }
        colMap.set(id, { ...colMap.get(id), ...structuredClone(data) });
      },
      async delete() {
        colMap.delete(id);
      },
    };
    return ref;
  }

  function makeQuery(collectionName, filters = [], limitVal = null) {
    return {
      where(field, op, value) {
        return makeQuery(collectionName, [...filters, { field, op, value }], limitVal);
      },
      limit(n) {
        return makeQuery(collectionName, filters, n);
      },
      select() {
        return makeQuery(collectionName, filters, limitVal);
      },
      async get() {
        const colMap = ensureCollection(collectionName);
        const docs = [];
        for (const [id, data] of colMap.entries()) {
          const matches = filters.every(({ field, op, value }) => {
            const actual = data?.[field];
            if (op === '==') return actual === value;
            if (op === 'in') return Array.isArray(value) && value.includes(actual);
            return false;
          });
          if (matches) {
            docs.push(makeSnap(id, docRef(collectionName, id), data));
            if (typeof limitVal === 'number' && docs.length >= limitVal) break;
          }
        }
        return { empty: docs.length === 0, size: docs.length, docs };
      },
    };
  }

  let txQueue = Promise.resolve();

  return {
    collections,
    collection(name) {
      return {
        doc(id) {
          return docRef(name, id);
        },
        where(field, op, value) {
          return makeQuery(name, [{ field, op, value }]);
        },
        async get() {
          return makeQuery(name, []).get();
        },
      };
    },
    async runTransaction(fn) {
      const run = txQueue.then(async () => {
        const tx = {
          get: (target) => target.get(),
          set: (ref, data, opts) => ref.set(data, opts),
          update: (ref, data) => ref.update(data),
          delete: (ref) => ref.delete(),
        };
        return fn(tx);
      });
      txQueue = run.catch(() => {});
      return run;
    },
    batch() {
      const ops = [];
      return {
        set: (ref, data, opts) => ops.push(() => ref.set(data, opts)),
        update: (ref, data) => ops.push(() => ref.update(data)),
        delete: (ref) => ops.push(() => ref.delete()),
        async commit() {
          for (const op of ops) await op();
        },
      };
    },
  };
}

describe('Stages 6–8 Firestore Services Unit Tests', () => {
  beforeAll(() => {
    process.env.FIREBASE_PROJECT_ID = 'herzone-b91aa';
  });

  it('records locations, updates sharedJourneys, ignores coarse GPS inaccuracy, and detects true route deviations', async () => {
    const db = createInMemoryFirestore();
    await db.collection(COLLECTIONS.USERS).doc('u1').set({ uid: 'u1', fullName: 'Asha' });
    await db.collection(COLLECTIONS.JOURNEYS).doc('j1').set({
      userId: 'u1',
      originAddress: 'Origin',
      originLat: 12.9716,
      originLng: 77.5946,
      destinationAddress: 'Dest',
      destinationLat: 12.9816,
      destinationLng: 77.6046,
      plannedPolyline: null,
      status: 'ACTIVE',
      isLocationSharingActive: true,
      riskScore: 0,
      riskLevel: 'LOW',
    });
    await db.collection(COLLECTIONS.SHARED_JOURNEYS).doc('tok1').set({
      shareToken: 'tok1',
      journeyId: 'j1',
      ownerUid: 'u1',
      travelerName: 'Asha',
      contactName: 'Meera',
      originAddress: 'Origin',
      destinationAddress: 'Dest',
      status: 'ACTIVE',
      sharingActive: true,
      revokedAt: null,
      latestLocation: null,
    });

    // Coarse GPS reading (accuracy 600m > threshold*0.5) far off route must NOT cause false deviation alert
    const coarseRes = await locationService.recordLocationUpdate(
      { userId: 'u1', journeyId: 'j1', latitude: 13.05, longitude: 77.7, accuracy: 600 },
      db
    );
    expect(coarseRes.safetyAssessment.events).toHaveLength(0);

    // Accurate off-route reading (accuracy 15m) triggers ROUTE_DEVIATION + RISK_ASSESSMENT + check-in
    const offRouteRes = await locationService.recordLocationUpdate(
      { userId: 'u1', journeyId: 'j1', latitude: 13.02, longitude: 77.65, accuracy: 15 },
      db
    );
    expect(offRouteRes.safetyAssessment.events.map((e) => e.eventType)).toContain('ROUTE_DEVIATION');
    expect(offRouteRes.safetyAssessment.riskScore).toBe(30);
    expect(offRouteRes.safetyAssessment.riskLevel).toBe('MEDIUM');

    // Shared view exposes latest location while active
    const sharedView = await locationService.getSharedJourneyByToken('tok1', db);
    expect(sharedView.sharingActive).toBe(true);
    expect(sharedView.latestLocation.latitude).toBe(13.02);

    // Revoking stops coordinate exposure
    await db.collection(COLLECTIONS.SHARED_JOURNEYS).doc('tok1').update({
      sharingActive: false,
      revokedAt: new Date(),
      latestLocation: null,
    });
    const revokedView = await locationService.getSharedJourneyByToken('tok1', db);
    expect(revokedView.sharingActive).toBe(false);
    expect(revokedView.latestLocation).toBeNull();
  });

  it('detects unexpected prolonged stops away from destination', async () => {
    const db = createInMemoryFirestore();
    await db.collection(COLLECTIONS.JOURNEYS).doc('j-stop').set({
      userId: 'u-stop',
      originLat: 12.9,
      originLng: 77.5,
      destinationLat: 13.1,
      destinationLng: 77.7,
      status: 'ACTIVE',
      riskScore: 0,
      riskLevel: 'LOW',
    });

    const sixMinsAgo = new Date(Date.now() - 6 * 60 * 1000);
    await db.collection(COLLECTIONS.LOCATION_UPDATES).doc('l1').set({
      journeyId: 'j-stop',
      userId: 'u-stop',
      latitude: 12.95,
      longitude: 77.55,
      recordedAt: sixMinsAgo,
    });

    const nowLoc = {
      id: 'l2',
      journeyId: 'j-stop',
      userId: 'u-stop',
      latitude: 12.95005,
      longitude: 77.55005,
      accuracy: 10,
      recordedAt: new Date().toISOString(),
    };
    await db.collection(COLLECTIONS.LOCATION_UPDATES).doc('l2').set(nowLoc);

    const assessment = await safetyMonitoringService.assessLocationUpdate(
      {
        journey: {
          id: 'j-stop',
          userId: 'u-stop',
          originLat: 12.9,
          originLng: 77.5,
          destinationLat: 13.1,
          destinationLng: 77.7,
          riskScore: 0,
          riskLevel: 'LOW',
        },
        latestLocation: nowLoc,
        userSettings: { unexpectedStopMinutes: 5, routeDeviationThresholdMeters: 500 },
      },
      db
    );

    expect(assessment.events.map((e) => e.eventType)).toContain('UNEXPECTED_STOP');
    expect(assessment.riskScore).toBe(25);
  });

  it('escalates expired safety check-ins idempotently without duplicate emergency events', async () => {
    const db = createInMemoryFirestore();
    await db.collection(COLLECTIONS.USERS).doc('u-ci').set({ uid: 'u-ci', fullName: 'Asha' });
    await db.collection(COLLECTIONS.JOURNEYS).doc('j-ci').set({
      userId: 'u-ci',
      originAddress: 'A',
      destinationAddress: 'B',
      status: 'ACTIVE',
      riskScore: 0,
      riskLevel: 'LOW',
      latestLocation: { latitude: 12.97, longitude: 77.6 },
    });

    const checkInId = 'ci-expired-1';
    await db.collection(COLLECTIONS.SAFETY_CHECK_INS).doc(checkInId).set({
      journeyId: 'j-ci',
      userId: 'u-ci',
      reason: 'MANUAL',
      promptMessage: 'Are you safe?',
      status: 'PENDING',
      escalationProcessed: false,
      triggeredAt: new Date(Date.now() - 180000),
      deadlineAt: new Date(Date.now() - 60000),
    });

    const firstPass = await checkInService.processExpiredCheckIns(db);
    expect(firstPass).toHaveLength(1);
    const secondPass = await checkInService.processExpiredCheckIns(db);
    expect(secondPass).toHaveLength(0);

    const emergencySnap = await db
      .collection(COLLECTIONS.EMERGENCY_EVENTS)
      .doc(deterministicCheckInEmergencyId(checkInId))
      .get();
    expect(emergencySnap.exists).toBe(true);
    expect(emergencySnap.data().status).toBe('ACTIVE');
    expect((await db.collection(COLLECTIONS.JOURNEYS).doc('j-ci').get()).data().status).toBe(
      'EMERGENCY'
    );
  });

  it('prevents duplicate active SOS triggers and supports cancel + resolve + FCM invalid token cleanup', async () => {
    const db = createInMemoryFirestore();
    await db.collection(COLLECTIONS.USERS).doc('u-sos').set({
      uid: 'u-sos',
      fullName: 'Asha',
      phone: '+91 9800000000',
      fcmTokens: [],
    });

    const sos1 = await sosService.triggerSos(
      { userId: 'u-sos', latitude: 12.97, longitude: 77.6, undoWindowSeconds: 5 },
      db
    );
    expect(sos1.status).toBe('PENDING_UNDO');

    // Duplicate trigger rejected with 409
    await expect(
      sosService.triggerSos({ userId: 'u-sos', undoWindowSeconds: 5 }, db)
    ).rejects.toMatchObject({ statusCode: 409 });

    const cancelled = await sosService.cancelSos({ eventId: sos1.id, userId: 'u-sos' }, db);
    expect(cancelled.status).toBe('CANCELLED');

    const sos2 = await sosService.triggerSos(
      { userId: 'u-sos', undoWindowSeconds: 0 },
      db
    );
    expect(sos2.status).toBe('ACTIVE');

    const resolved = await sosService.resolveSos({ eventId: sos2.id, userId: 'u-sos' }, db);
    expect(resolved.status).toBe('RESOLVED');

    // FCM push removes unregistered token cleanly
    await db.collection(COLLECTIONS.USERS).doc('u-sos').set(
      { fcmTokens: ['valid_tok_123456', 'dead_tok_123456'] },
      { merge: true }
    );
    const mockMessaging = {
      async sendEachForMulticast() {
        return {
          successCount: 1,
          failureCount: 1,
          responses: [
            { success: true },
            { success: false, error: { code: 'messaging/registration-token-not-registered' } },
          ],
        };
      },
    };
    const pushRes = await notificationService.sendFcmPushToUser({
      db,
      userId: 'u-sos',
      title: 'Test',
      body: 'Alert',
      messagingOverride: mockMessaging,
    });
    expect(pushRes.successCount).toBe(1);
    expect((await db.collection(COLLECTIONS.USERS).doc('u-sos').get()).data().fcmTokens).toEqual([
      'valid_tok_123456',
    ]);
  });
});
