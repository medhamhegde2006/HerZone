import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const userService = require('../src/services/userService');
const contactService = require('../src/services/contactService');
const settingsService = require('../src/services/settingsService');
const journeyService = require('../src/services/journeyService');
const {
  createJourneySchema,
  contactSchema,
  updateSettingsSchema,
} = require('../src/utils/validators');
const { COLLECTIONS } = require('../src/models/firestoreSchema');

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
            if (typeof limitVal === 'number' && docs.length >= limitVal) {
              break;
            }
          }
        }
        return {
          empty: docs.length === 0,
          size: docs.length,
          docs,
        };
      },
    };
  }

  let txQueue = Promise.resolve();
  let failOnCollectionDelete = null;

  return {
    collections,
    batchSizes: [],
    setFailOnCollectionDelete(colName) {
      failOnCollectionDelete = colName;
    },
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
      // Serialize concurrent transactions in unit mock to mimic Firestore lock/retry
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
      const targetCols = new Set();
      const self = this;
      return {
        set(ref, data, opts) {
          targetCols.add(ref.collectionName);
          ops.push(() => ref.set(data, opts));
        },
        update(ref, data) {
          targetCols.add(ref.collectionName);
          ops.push(() => ref.update(data));
        },
        delete(ref) {
          targetCols.add(ref.collectionName);
          ops.push(() => ref.delete());
        },
        async commit() {
          if (ops.length > 500) {
            throw new Error(`Batch exceeded Firestore 500 write limit (${ops.length})`);
          }
          if (failOnCollectionDelete && targetCols.has(failOnCollectionDelete)) {
            throw new Error(`Simulated batch failure on ${failOnCollectionDelete}`);
          }
          self.batchSizes.push(ops.length);
          for (const op of ops) {
            await op();
          }
        },
      };
    },
  };
}

describe('Stage 5 Validators Compatibility', () => {
  it('accepts Firestore Auto-IDs in createJourneySchema.contactIds and rejects invalid values', () => {
    const valid = createJourneySchema.safeParse({
      originAddress: 'MG Road',
      originLat: 12.9756,
      originLng: 77.6066,
      destinationAddress: 'Indiranagar',
      destinationLat: 12.9784,
      destinationLng: 77.6408,
      travelMode: 'TAXI',
      expectedDurationMinutes: 25,
      contactIds: ['auto_1a2b3c4d5e'],
    });
    expect(valid.success).toBe(true);

    const emptyId = createJourneySchema.safeParse({
      originAddress: 'MG Road',
      originLat: 12.9756,
      originLng: 77.6066,
      destinationAddress: 'Indiranagar',
      destinationLat: 12.9784,
      destinationLng: 77.6408,
      travelMode: 'TAXI',
      expectedDurationMinutes: 25,
      contactIds: ['   '],
    });
    expect(emptyId.success).toBe(false);
  });

  it('validates contact and settings bounds strictly', () => {
    expect(
      contactSchema.safeParse({
        name: 'Asha',
        phone: '+91 9876543210',
        relationship: 'Sister',
      }).success
    ).toBe(true);

    expect(
      contactSchema.safeParse({
        name: 'A',
        phone: '123',
        relationship: 'S',
      }).success
    ).toBe(false);

    expect(
      updateSettingsSchema.safeParse({
        routeDeviationThresholdMeters: 50,
      }).success
    ).toBe(false);
  });
});

describe('Stage 5 User, Contact, Settings, and Journey Services (Firestore)', () => {
  it('auto-syncs and updates user profile, aggregates dashboard, and deletes account across collections', async () => {
    const db = createInMemoryFirestore();
    const deletedAuthUsers = [];
    const mockAuth = {
      async updateUser() {},
      async deleteUser(uid) {
        deletedAuthUsers.push(uid);
      },
    };

    // Throws NotFoundError when user doc does not exist and no claims supplied
    await expect(userService.getFullProfile('missing-uid', null, db)).rejects.toThrow(
      /not found/i
    );

    // Auto-syncs when fallbackClaims are supplied
    const profile = await userService.getFullProfile(
      'uid-1',
      { email: 'asha@herzone.app', emailVerified: true, fullName: 'Asha Rao' },
      db
    );
    expect(profile.uid).toBe('uid-1');
    expect(profile.emergencyContacts).toEqual([]);
    expect(profile._count).toEqual({ journeys: 0, emergencyContacts: 0 });

    const updated = await userService.updateProfile(
      'uid-1',
      {
        fullName: 'Asha K. Rao',
        phone: '+91 9876543210',
        dateOfBirth: '1998-05-12',
        gender: 'Female',
      },
      db,
      mockAuth
    );
    expect(updated.fullName).toBe('Asha K. Rao');
    expect(updated.dateOfBirth).toBe('1998-05-12');

    // Create contact & journey, verify dashboard summary
    const contact = await contactService.createContact(
      {
        userId: 'uid-1',
        payload: {
          name: 'Meera Rao',
          phone: '+91 9000011111',
          relationship: 'Mother',
          isPrimary: true,
        },
      },
      db
    );

    await journeyService.startJourney(
      {
        userId: 'uid-1',
        payload: {
          originAddress: 'Home',
          originLat: 12.91,
          originLng: 77.61,
          destinationAddress: 'Office',
          destinationLat: 12.97,
          destinationLng: 77.64,
          travelMode: 'CAB'.replace('CAB', 'TAXI'),
          expectedDurationMinutes: 30,
          contactIds: [contact.id],
        },
      },
      db
    );

    const summary = await userService.getDashboardSummary('uid-1', db);
    expect(summary.contactsCount).toBe(1);
    expect(summary.activeJourney).toBeTruthy();
    expect(summary.activeJourney.journeyContacts).toHaveLength(1);

    await userService.deleteAccount('uid-1', db, mockAuth);
    expect(deletedAuthUsers).toEqual(['uid-1']);
    expect((await db.collection(COLLECTIONS.USERS).doc('uid-1').get()).exists).toBe(false);
    expect((await db.collection(COLLECTIONS.JOURNEYS).where('userId', '==', 'uid-1').get()).size).toBe(0);
    expect(
      (await db.collection(COLLECTIONS.EMERGENCY_CONTACTS).where('userId', '==', 'uid-1').get()).size
    ).toBe(0);
  });

  it('manages contacts, primary switching, ownership enforcement, and active-journey delete protection', async () => {
    const db = createInMemoryFirestore();

    const c1 = await contactService.createContact(
      {
        userId: 'uid-a',
        payload: { name: 'Meera', phone: '+91 9811111111', relationship: 'Mother', isPrimary: true },
      },
      db
    );
    const c2 = await contactService.createContact(
      {
        userId: 'uid-a',
        payload: { name: 'Riya', phone: '+91 9822222222', relationship: 'Friend', isPrimary: true },
      },
      db
    );

    const contacts = await contactService.listContacts({ userId: 'uid-a' }, db);
    expect(contacts).toHaveLength(2);
    const c1Reloaded = contacts.find((c) => c.id === c1.id);
    const c2Reloaded = contacts.find((c) => c.id === c2.id);
    expect(c1Reloaded.isPrimary).toBe(false);
    expect(c2Reloaded.isPrimary).toBe(true);

    // Search filter
    const filtered = await contactService.listContacts({ userId: 'uid-a', search: 'meera' }, db);
    expect(filtered).toHaveLength(1);
    expect(filtered[0].id).toBe(c1.id);

    // Cross-user update/delete blocked
    await expect(
      contactService.updateContact({
        userId: 'uid-b',
        contactId: c1.id,
        payload: { name: 'Hack', phone: '+91 9999999999', relationship: 'Other', isPrimary: false },
      }, db)
    ).rejects.toThrow(/permission/i);

    await expect(
      contactService.deleteContact({ userId: 'uid-b', contactId: c1.id }, db)
    ).rejects.toThrow(/permission/i);

    // Contact attached to active journey cannot be deleted
    const { journey } = await journeyService.startJourney(
      {
        userId: 'uid-a',
        payload: {
          originAddress: 'Start',
          originLat: 12.9,
          originLng: 77.5,
          destinationAddress: 'End',
          destinationLat: 12.95,
          destinationLng: 77.6,
          travelMode: 'WALKING',
          expectedDurationMinutes: 20,
          contactIds: [c2.id],
        },
      },
      db
    );

    await expect(
      contactService.deleteContact({ userId: 'uid-a', contactId: c2.id }, db)
    ).rejects.toThrow(/active or emergency journey/i);

    // Stopping journey allows contact deletion and cleans up historical journeyContacts
    await journeyService.stopJourney({ userId: 'uid-a', journeyId: journey.id }, db);
    await contactService.deleteContact({ userId: 'uid-a', contactId: c2.id }, db);

    const afterContacts = await contactService.listContacts({ userId: 'uid-a' }, db);
    expect(afterContacts.map((c) => c.id)).toEqual([c1.id]);
  });

  it('auto-creates default settings, updates settings, and preserves active journey location history', async () => {
    const db = createInMemoryFirestore();

    const initial = await settingsService.getSettings('uid-s', db);
    expect(initial.settings.locationSharingMode).toBe('ACTIVE_JOURNEY_ONLY');
    expect(initial.settings.routeDeviationThresholdMeters).toBe(500);

    const updated = await settingsService.updateSettings(
      'uid-s',
      { locationSharingMode: 'SOS_ONLY', unexpectedStopMinutes: 12 },
      db
    );
    expect(updated.locationSharingMode).toBe('SOS_ONLY');
    expect(updated.unexpectedStopMinutes).toBe(12);

    // Seed location records for one ACTIVE journey and one COMPLETED journey
    await db.collection(COLLECTIONS.JOURNEYS).doc('j-active').set({
      userId: 'uid-s',
      status: 'ACTIVE',
      destinationAddress: 'Dest',
      isLocationSharingActive: true,
    });
    await db.collection(COLLECTIONS.JOURNEYS).doc('j-done').set({
      userId: 'uid-s',
      status: 'COMPLETED',
    });
    await db.collection(COLLECTIONS.LOCATION_UPDATES).doc('loc-1').set({
      userId: 'uid-s',
      journeyId: 'j-active',
      latitude: 12.9,
      longitude: 77.6,
    });
    await db.collection(COLLECTIONS.LOCATION_UPDATES).doc('loc-2').set({
      userId: 'uid-s',
      journeyId: 'j-done',
      latitude: 12.91,
      longitude: 77.61,
    });

    const cleared = await settingsService.clearLocationHistory('uid-s', db);
    expect(cleared.deletedCount).toBe(1);
    expect((await db.collection(COLLECTIONS.LOCATION_UPDATES).doc('loc-1').get()).exists).toBe(true);
    expect((await db.collection(COLLECTIONS.LOCATION_UPDATES).doc('loc-2').get()).exists).toBe(false);
  });

  it('enforces journey single-active constraint, contact ownership, filters, and ownership on read/stop', async () => {
    const db = createInMemoryFirestore();

    const myContact = await contactService.createContact(
      {
        userId: 'uid-j1',
        payload: { name: 'Kavya', phone: '+91 9811112222', relationship: 'Sister', isPrimary: true },
      },
      db
    );
    const otherContact = await contactService.createContact(
      {
        userId: 'uid-j2',
        payload: { name: 'Other', phone: '+91 9833334444', relationship: 'Friend', isPrimary: false },
      },
      db
    );

    // Reject unowned contact ID
    await expect(
      journeyService.startJourney(
        {
          userId: 'uid-j1',
          payload: {
            originAddress: 'A',
            originLat: 12.9,
            originLng: 77.6,
            destinationAddress: 'B',
            destinationLat: 12.95,
            destinationLng: 77.65,
            travelMode: 'CAR',
            expectedDurationMinutes: 15,
            contactIds: [otherContact.id],
          },
        },
        db
      )
    ).rejects.toThrow(/do not belong/i);

    const { journey } = await journeyService.startJourney(
      {
        userId: 'uid-j1',
        payload: {
          originAddress: 'Koramangala',
          originLat: 12.9352,
          originLng: 77.6245,
          destinationAddress: 'Whitefield',
          destinationLat: 12.9698,
          destinationLng: 77.75,
          travelMode: 'PUBLIC_TRANSPORT',
          expectedDurationMinutes: 45,
          contactIds: [myContact.id],
        },
      },
      db
    );
    expect(journey.status).toBe('ACTIVE');

    // Second active journey rejected
    await expect(
      journeyService.startJourney(
        {
          userId: 'uid-j1',
          payload: {
            originAddress: 'C',
            originLat: 12.9,
            originLng: 77.6,
            destinationAddress: 'D',
            destinationLat: 12.95,
            destinationLng: 77.65,
            travelMode: 'CAR',
            expectedDurationMinutes: 15,
            contactIds: [myContact.id],
          },
        },
        db
      )
    ).rejects.toThrow(/already have an active journey/i);

    // Cross-user view/stop denied
    await expect(
      journeyService.getJourneyById({ userId: 'uid-j2', journeyId: journey.id }, db)
    ).rejects.toThrow(/permission/i);
    await expect(
      journeyService.stopJourney({ userId: 'uid-j2', journeyId: journey.id }, db)
    ).rejects.toThrow(/permission/i);

    const stopped = await journeyService.stopJourney(
      { userId: 'uid-j1', journeyId: journey.id, status: 'COMPLETED' },
      db
    );
    expect(stopped.status).toBe('COMPLETED');
    expect(stopped.isLocationSharingActive).toBe(false);

    // Stopping again rejected
    await expect(
      journeyService.stopJourney({ userId: 'uid-j1', journeyId: journey.id }, db)
    ).rejects.toThrow(/already COMPLETED/i);

    // History filters
    const filtered = await journeyService.listJourneys(
      { userId: 'uid-j1', status: 'COMPLETED', search: 'whitefield', dateRange: '7d' },
      db
    );
    expect(filtered.journeys).toHaveLength(1);
    expect(filtered.summary.completed).toBe(1);
  });
});

describe('Stage 5.1 Integrity, Concurrency, and Account Deletion Audit Tests', () => {
  it('deletes all 12 user collections including >450 docs via paginated batches without touching other users', async () => {
    const db = createInMemoryFirestore();
    const deletedAuth = [];
    const mockAuth = {
      async deleteUser(uid) {
        deletedAuth.push(uid);
      },
    };

    await db.collection(COLLECTIONS.USERS).doc('uid-big').set({
      uid: 'uid-big',
      email: 'big@herzone.app',
      fullName: 'Big Data User',
    });
    await db.collection(COLLECTIONS.USER_SETTINGS).doc('uid-big').set({ userId: 'uid-big' });
    await db.collection(COLLECTIONS.EMERGENCY_CONTACTS).doc('c-big').set({
      userId: 'uid-big',
      name: 'Mom',
      phone: '+91 9811111111',
      relationship: 'Mother',
    });
    await db.collection(COLLECTIONS.JOURNEYS).doc('j-big').set({
      userId: 'uid-big',
      status: 'COMPLETED',
    });
    await db.collection(COLLECTIONS.JOURNEY_CONTACTS).doc('jc-big').set({
      userId: 'uid-big',
      journeyId: 'j-big',
      contactId: 'c-big',
    });
    await db.collection(COLLECTIONS.SHARED_JOURNEYS).doc('tok-owner').set({
      ownerUid: 'uid-big',
      journeyId: 'j-big',
    });
    // Edge case: sharedJourney linked by journeyId even without ownerUid
    await db.collection(COLLECTIONS.SHARED_JOURNEYS).doc('tok-orphan').set({
      journeyId: 'j-big',
    });
    await db.collection(COLLECTIONS.SAFETY_CHECK_INS).doc('ci-big').set({ userId: 'uid-big' });
    await db.collection(COLLECTIONS.SAFETY_EVENTS).doc('se-big').set({ userId: 'uid-big' });
    await db.collection(COLLECTIONS.EMERGENCY_EVENTS).doc('ee-big').set({ userId: 'uid-big' });
    await db.collection(COLLECTIONS.NOTIFICATIONS).doc('n-big').set({ userId: 'uid-big' });
    await db.collection(COLLECTIONS.ESCALATION_TASKS).doc('et-big').set({ userId: 'uid-big' });

    // Seed 950 location updates for uid-big (must paginate in chunks <= 400)
    for (let i = 0; i < 950; i++) {
      await db.collection(COLLECTIONS.LOCATION_UPDATES).doc(`loc-${i}`).set({
        userId: 'uid-big',
        journeyId: 'j-big',
        latitude: 12.9,
        longitude: 77.6,
      });
    }

    // Seed another user's records to verify strict isolation
    await db.collection(COLLECTIONS.USERS).doc('uid-safe').set({
      uid: 'uid-safe',
      email: 'safe@herzone.app',
    });
    await db.collection(COLLECTIONS.LOCATION_UPDATES).doc('loc-safe').set({
      userId: 'uid-safe',
      journeyId: 'j-safe',
    });
    await db.collection(COLLECTIONS.SHARED_JOURNEYS).doc('tok-safe').set({
      ownerUid: 'uid-safe',
      journeyId: 'j-safe',
    });

    const result = await userService.deleteAccount('uid-big', db, mockAuth);
    expect(result.authDeleted).toBe(true);
    expect(deletedAuth).toEqual(['uid-big']);
    expect(result.deletedCounts[COLLECTIONS.LOCATION_UPDATES]).toBe(950);
    expect(result.deletedCounts[COLLECTIONS.SHARED_JOURNEYS]).toBe(2);
    expect(db.batchSizes.every((size) => size <= 400)).toBe(true);

    for (const col of Object.values(COLLECTIONS)) {
      const colMap = db.collections.get(col);
      const remainingBig = [...(colMap?.values() || [])].filter(
        (d) => d.userId === 'uid-big' || d.ownerUid === 'uid-big' || d.uid === 'uid-big' || d.journeyId === 'j-big'
      );
      expect(remainingBig).toHaveLength(0);
    }

    // Other user's data completely intact
    expect((await db.collection(COLLECTIONS.USERS).doc('uid-safe').get()).exists).toBe(true);
    expect((await db.collection(COLLECTIONS.LOCATION_UPDATES).doc('loc-safe').get()).exists).toBe(true);
    expect((await db.collection(COLLECTIONS.SHARED_JOURNEYS).doc('tok-safe').get()).exists).toBe(true);
  });

  it('reports partial failures safely and supports idempotent retry until Auth + root user deletion complete', async () => {
    const db = createInMemoryFirestore();
    let shouldFailAuth = true;
    const deletedAuth = [];
    const mockAuth = {
      async deleteUser(uid) {
        if (shouldFailAuth) {
          throw new Error('Transient Firebase Auth error');
        }
        deletedAuth.push(uid);
      },
    };

    await db.collection(COLLECTIONS.USERS).doc('uid-retry').set({
      uid: 'uid-retry',
      email: 'retry@herzone.app',
      fullName: 'Retry User',
    });
    await db.collection(COLLECTIONS.NOTIFICATIONS).doc('n-1').set({ userId: 'uid-retry' });
    await db.collection(COLLECTIONS.EMERGENCY_CONTACTS).doc('c-1').set({ userId: 'uid-retry' });

    // Failure during Firestore cleanup leaves users/{uid} + Auth intact for retry
    db.setFailOnCollectionDelete(COLLECTIONS.NOTIFICATIONS);
    await expect(userService.deleteAccount('uid-retry', db, mockAuth)).rejects.toMatchObject({
      code: 'ACCOUNT_DELETION_PARTIAL_FAILURE',
      details: expect.objectContaining({
        stage: 'firestore_cleanup',
        failedCollection: COLLECTIONS.NOTIFICATIONS,
      }),
    });
    expect(
      (await db.collection(COLLECTIONS.USERS).doc('uid-retry').get()).data().deletionStatus
    ).toBe('PARTIAL_FAILURE');
    expect(deletedAuth).toHaveLength(0);

    // Clear Firestore fault, trigger Auth delete failure
    db.setFailOnCollectionDelete(null);
    await expect(userService.deleteAccount('uid-retry', db, mockAuth)).rejects.toMatchObject({
      code: 'ACCOUNT_DELETION_AUTH_FAILED',
      details: expect.objectContaining({
        stage: 'firebase_auth_delete',
        authDeleted: false,
      }),
    });
    expect(
      (await db.collection(COLLECTIONS.USERS).doc('uid-retry').get()).data().deletionStatus
    ).toBe('AUTH_DELETE_FAILED');
    expect((await db.collection(COLLECTIONS.EMERGENCY_CONTACTS).doc('c-1').get()).exists).toBe(false);

    // Retry succeeds cleanly once Auth recovers
    shouldFailAuth = false;
    const finalResult = await userService.deleteAccount('uid-retry', db, mockAuth);
    expect(finalResult.authDeleted).toBe(true);
    expect(deletedAuth).toEqual(['uid-retry']);
    expect((await db.collection(COLLECTIONS.USERS).doc('uid-retry').get()).exists).toBe(false);
  });

  it('syncs contactSnapshot on active journeys only while preserving historical journey snapshots after contact update or delete', async () => {
    const db = createInMemoryFirestore();
    await db.collection(COLLECTIONS.USERS).doc('uid-c').set({
      uid: 'uid-c',
      email: 'c@herzone.app',
      fullName: 'Contact Owner',
    });

    const contact = await contactService.createContact(
      {
        userId: 'uid-c',
        payload: {
          name: 'Original Name',
          phone: '+91 9811111111',
          relationship: 'Sister',
          isPrimary: true,
        },
      },
      db
    );

    // Start and complete historical journey #1
    const { journey: j1 } = await journeyService.startJourney(
      {
        userId: 'uid-c',
        payload: {
          originAddress: 'Old Origin',
          originLat: 12.9,
          originLng: 77.6,
          destinationAddress: 'Old Dest',
          destinationLat: 12.95,
          destinationLng: 77.65,
          travelMode: 'CAR',
          expectedDurationMinutes: 20,
          contactIds: [contact.id],
        },
      },
      db
    );
    await journeyService.stopJourney({ userId: 'uid-c', journeyId: j1.id }, db);

    // Start active journey #2
    const { journey: j2 } = await journeyService.startJourney(
      {
        userId: 'uid-c',
        payload: {
          originAddress: 'New Origin',
          originLat: 12.91,
          originLng: 77.61,
          destinationAddress: 'New Dest',
          destinationLat: 12.96,
          destinationLng: 77.66,
          travelMode: 'TAXI',
          expectedDurationMinutes: 25,
          contactIds: [contact.id],
        },
      },
      db
    );

    // Update contact details while j2 is active
    await contactService.updateContact(
      {
        userId: 'uid-c',
        contactId: contact.id,
        payload: {
          name: 'Updated Name',
          phone: '+91 9899999999',
          relationship: 'Sister',
          isPrimary: true,
        },
      },
      db
    );

    const activeDetail = await journeyService.getJourneyById({ userId: 'uid-c', journeyId: j2.id }, db);
    expect(activeDetail.journeyContacts[0].contactSnapshot.name).toBe('Updated Name');
    expect(activeDetail.journeyContacts[0].contactSnapshot.phone).toBe('+91 9899999999');

    // Historical journey retains snapshot stored at the time, even if contact is later deleted
    await journeyService.stopJourney({ userId: 'uid-c', journeyId: j2.id }, db);
    await contactService.deleteContact({ userId: 'uid-c', contactId: contact.id }, db);

    const histDetail = await journeyService.getJourneyById({ userId: 'uid-c', journeyId: j1.id }, db);
    expect(histDetail.journeyContacts).toHaveLength(1);
    expect(histDetail.journeyContacts[0].contact.name).toBe('Original Name');

    const histList = await journeyService.listJourneys({ userId: 'uid-c' }, db);
    const histJ1 = histList.journeys.find((j) => j.id === j1.id);
    expect(histJ1.journeyContacts[0].contact.name).toBe('Original Name');
  });

  it('prevents concurrent startJourney calls from creating multiple ACTIVE journeys', async () => {
    const db = createInMemoryFirestore();
    await db.collection(COLLECTIONS.USERS).doc('uid-race').set({
      uid: 'uid-race',
      email: 'race@herzone.app',
      fullName: 'Race Tester',
    });
    const contact = await contactService.createContact(
      {
        userId: 'uid-race',
        payload: {
          name: 'Trusted Contact',
          phone: '+91 9800000001',
          relationship: 'Friend',
          isPrimary: true,
        },
      },
      db
    );

    const payload = {
      originAddress: 'Start',
      originLat: 12.9,
      originLng: 77.6,
      destinationAddress: 'End',
      destinationLat: 12.95,
      destinationLng: 77.65,
      travelMode: 'CAR',
      expectedDurationMinutes: 20,
      contactIds: [contact.id],
    };

    const results = await Promise.allSettled([
      journeyService.startJourney({ userId: 'uid-race', payload }, db),
      journeyService.startJourney({ userId: 'uid-race', payload }, db),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason.statusCode).toBe(409);

    const activeSnap = await db
      .collection(COLLECTIONS.JOURNEYS)
      .where('userId', '==', 'uid-race')
      .where('status', '==', 'ACTIVE')
      .get();
    expect(activeSnap.size).toBe(1);
  });

  it('recovers orphaned root user docs when Auth deletion succeeds but final users/{uid} delete fails without re-authentication', async () => {
    const baseDb = createInMemoryFirestore();
    const deletedAuthUsers = new Set();
    let failRootDeleteOnce = true;

    const mockAuth = {
      async deleteUser(uid) {
        deletedAuthUsers.add(uid);
      },
      async getUser(uid) {
        if (deletedAuthUsers.has(uid)) {
          const err = new Error('User not found');
          err.code = 'auth/user-not-found';
          throw err;
        }
        return { uid };
      },
    };

    const db = {
      ...baseDb,
      collection(name) {
        const col = baseDb.collection(name);
        if (name !== COLLECTIONS.USERS) return col;
        return {
          ...col,
          doc(id) {
            const ref = col.doc(id);
            const origDelete = ref.delete.bind(ref);
            return {
              ...ref,
              async delete() {
                if (id === 'uid-orphan' && failRootDeleteOnce) {
                  failRootDeleteOnce = false;
                  throw new Error('Simulated final root doc delete failure');
                }
                return origDelete();
              },
            };
          },
        };
      },
    };

    await baseDb.collection(COLLECTIONS.USERS).doc('uid-orphan').set({
      uid: 'uid-orphan',
      email: 'orphan@herzone.app',
      fullName: 'Orphan User',
      phone: '+91 9811111111',
    });

    await expect(userService.deleteAccount('uid-orphan', db, mockAuth)).rejects.toMatchObject({
      code: 'ACCOUNT_DELETION_PARTIAL_FAILURE',
      details: expect.objectContaining({
        stage: 'user_root_delete',
        authDeleted: true,
        recoveryEligible: true,
      }),
    });

    // Auth is already deleted, PII scrubbed, and doc marked for background recovery
    expect(deletedAuthUsers.has('uid-orphan')).toBe(true);
    const scrubbedSnap = await baseDb.collection(COLLECTIONS.USERS).doc('uid-orphan').get();
    expect(scrubbedSnap.exists).toBe(true);
    expect(scrubbedSnap.data().deletionStatus).toBe('ORPHANED_ROOT_PENDING_CLEANUP');
    expect(scrubbedSnap.data().email).toBe('');
    expect(scrubbedSnap.data().phone).toBe('');

    // Recovery runs without user authentication and removes remaining root document
    const recovery = await userService.recoverOrphanedAccountDeletions(db, mockAuth);
    expect(recovery.recoveredUids).toEqual(['uid-orphan']);
    expect(recovery.failedUids).toEqual([]);
    expect((await baseDb.collection(COLLECTIONS.USERS).doc('uid-orphan').get()).exists).toBe(false);
  });
});


