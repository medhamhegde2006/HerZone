import { describe, it, expect, beforeAll } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const request = require('supertest');
const { createApp } = require('../src/app');
const {
  getAdminAuth,
  getFirestoreDb,
  resetFirebaseAdminForTests,
} = require('../src/config/firebaseAdmin');
const { COLLECTIONS } = require('../src/models/firestoreSchema');

const hasEmulators = Boolean(
  process.env.FIREBASE_AUTH_EMULATOR_HOST && process.env.FIRESTORE_EMULATOR_HOST
);

async function createEmulatorUser(prefix) {
  const host = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  const email = `${prefix}.${Date.now()}.${Math.floor(Math.random() * 1000)}@herzone.test`;
  const res = await fetch(
    `http://${host}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-api-key`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        password: 'Password#123',
        returnSecureToken: true,
      }),
    }
  );
  const data = await res.json();
  if (!res.ok) {
    throw new Error(`Failed to create emulator user: ${JSON.stringify(data)}`);
  }
  return { uid: data.localId, idToken: data.idToken, email };
}

describe.skipIf(!hasEmulators)('Stage 5 Backend Firestore + Auth Emulator Integration', () => {
  let app;
  let userA;
  let userB;
  let contactA1Id;
  let contactA2Id;
  let journeyAId;

  beforeAll(async () => {
    process.env.FIREBASE_PROJECT_ID = process.env.FIREBASE_PROJECT_ID || 'herzone-b91aa';
    resetFirebaseAdminForTests();
    app = createApp();
    userA = await createEmulatorUser('stage5a');
    userB = await createEmulatorUser('stage5b');

    await request(app)
      .post('/api/auth/sync-profile')
      .set('Authorization', `Bearer ${userA.idToken}`)
      .send({ fullName: 'Asha Stage5', phone: '+91 9876543210' });

    await request(app)
      .post('/api/auth/sync-profile')
      .set('Authorization', `Bearer ${userB.idToken}`)
      .send({ fullName: 'Bella Stage5', phone: '+91 9876500000' });
  });

  it('rejects unauthenticated requests across Stage 5 endpoints', async () => {
    const [u, c, s, j] = await Promise.all([
      request(app).get('/api/users/me'),
      request(app).get('/api/contacts'),
      request(app).get('/api/settings'),
      request(app).get('/api/journeys'),
    ]);
    expect(u.status).toBe(401);
    expect(c.status).toBe(401);
    expect(s.status).toBe(401);
    expect(j.status).toBe(401);
  });

  it('reads and updates user profile, exposes session + dashboard summary from Firestore', async () => {
    const meRes = await request(app)
      .get('/api/users/me')
      .set('Authorization', `Bearer ${userA.idToken}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.data.uid).toBe(userA.uid);
    expect(Array.isArray(meRes.body.data.emergencyContacts)).toBe(true);
    expect(meRes.body.data._count).toEqual({ journeys: 0, emergencyContacts: 0 });

    const sessionRes = await request(app)
      .get('/api/auth/session')
      .set('Authorization', `Bearer ${userA.idToken}`);
    expect(sessionRes.status).toBe(200);
    expect(sessionRes.body.data._count).toEqual({ journeys: 0, emergencyContacts: 0 });

    const updateRes = await request(app)
      .put('/api/users/me')
      .set('Authorization', `Bearer ${userA.idToken}`)
      .send({
        fullName: 'Asha Menon',
        phone: '+91 9876543211',
        dateOfBirth: '1997-08-20',
        gender: 'Female',
      });
    expect(updateRes.status).toBe(200);
    expect(updateRes.body.data.fullName).toBe('Asha Menon');
    expect(updateRes.body.data.dateOfBirth).toBe('1997-08-20');

    const dashRes = await request(app)
      .get('/api/users/dashboard')
      .set('Authorization', `Bearer ${userA.idToken}`);
    expect(dashRes.status).toBe(200);
    expect(dashRes.body.data.contactsCount).toBe(0);
    expect(dashRes.body.data.activeJourney).toBeNull();
  });

  it('creates, updates, searches, and enforces ownership & primary-toggle on emergency contacts', async () => {
    const badRes = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${userA.idToken}`)
      .send({ name: 'X', phone: 'bad', relationship: 'S' });
    expect(badRes.status).toBe(400);

    const create1 = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${userA.idToken}`)
      .send({
        name: 'Meera Menon',
        phone: '+91 9811111111',
        relationship: 'Mother',
        email: 'meera@example.com',
        isPrimary: true,
      });
    expect(create1.status).toBe(201);
    contactA1Id = create1.body.data.id;
    expect(create1.body.data.isPrimary).toBe(true);

    const create2 = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${userA.idToken}`)
      .send({
        name: 'Kavya Nair',
        phone: '+91 9822222222',
        relationship: 'Sister',
        isPrimary: true,
      });
    expect(create2.status).toBe(201);
    contactA2Id = create2.body.data.id;

    const listRes = await request(app)
      .get('/api/contacts')
      .set('Authorization', `Bearer ${userA.idToken}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data).toHaveLength(2);
    const c1 = listRes.body.data.find((c) => c.id === contactA1Id);
    const c2 = listRes.body.data.find((c) => c.id === contactA2Id);
    expect(c1.isPrimary).toBe(false);
    expect(c2.isPrimary).toBe(true);

    const searchRes = await request(app)
      .get('/api/contacts?search=kavya')
      .set('Authorization', `Bearer ${userA.idToken}`);
    expect(searchRes.status).toBe(200);
    expect(searchRes.body.data).toHaveLength(1);
    expect(searchRes.body.data[0].id).toBe(contactA2Id);

    // Cross-user update and delete forbidden
    const crossUpdate = await request(app)
      .put(`/api/contacts/${contactA1Id}`)
      .set('Authorization', `Bearer ${userB.idToken}`)
      .send({ name: 'Hijack', phone: '+91 9999999999', relationship: 'Other' });
    expect(crossUpdate.status).toBe(403);

    const missingUpdate = await request(app)
      .put('/api/contacts/nonexistent-contact-id')
      .set('Authorization', `Bearer ${userA.idToken}`)
      .send({ name: 'Missing', phone: '+91 9999999999', relationship: 'Other' });
    expect(missingUpdate.status).toBe(404);

    const validUpdate = await request(app)
      .put(`/api/contacts/${contactA1Id}`)
      .set('Authorization', `Bearer ${userA.idToken}`)
      .send({
        name: 'Meera R. Menon',
        phone: '+91 9811111119',
        relationship: 'Mother',
        isPrimary: false,
      });
    expect(validUpdate.status).toBe(200);
    expect(validUpdate.body.data.name).toBe('Meera R. Menon');
  });

  it('starts, enforces single-active + ownership, blocks contact deletion while active, stops, and filters journeys', async () => {
    // User B cannot start a journey using User A's contactId
    const crossContactJourney = await request(app)
      .post('/api/journeys')
      .set('Authorization', `Bearer ${userB.idToken}`)
      .send({
        originAddress: 'Origin B',
        originLat: 12.91,
        originLng: 77.61,
        destinationAddress: 'Dest B',
        destinationLat: 12.95,
        destinationLng: 77.65,
        travelMode: 'CAR',
        expectedDurationMinutes: 20,
        contactIds: [contactA1Id],
      });
    expect(crossContactJourney.status).toBe(400);

    // Start journey for User A using Firestore Auto-IDs
    const startRes = await request(app)
      .post('/api/journeys')
      .set('Authorization', `Bearer ${userA.idToken}`)
      .send({
        originAddress: 'MG Road Metro',
        originLat: 12.9756,
        originLng: 77.6066,
        destinationAddress: 'Indiranagar 100ft Road',
        destinationLat: 12.9784,
        destinationLng: 77.6408,
        travelMode: 'TAXI',
        routeDistanceMeters: 4200,
        estimatedDurationMinutes: 18,
        expectedDurationMinutes: 25,
        contactIds: [contactA2Id],
      });
    expect(startRes.status).toBe(201);
    journeyAId = startRes.body.data.id;
    expect(startRes.body.data.status).toBe('ACTIVE');
    expect(startRes.body.data.journeyContacts).toHaveLength(1);
    expect(startRes.body.data.journeyContacts[0].shareToken).toBeTruthy();

    // Second active journey returns 409 Conflict
    const conflictRes = await request(app)
      .post('/api/journeys')
      .set('Authorization', `Bearer ${userA.idToken}`)
      .send({
        originAddress: 'Somewhere',
        originLat: 12.91,
        originLng: 77.61,
        destinationAddress: 'Elsewhere',
        destinationLat: 12.92,
        destinationLng: 77.62,
        travelMode: 'WALKING',
        expectedDurationMinutes: 15,
        contactIds: [contactA2Id],
      });
    expect(conflictRes.status).toBe(409);

    // Active journey endpoint
    const activeRes = await request(app)
      .get('/api/journeys/active')
      .set('Authorization', `Bearer ${userA.idToken}`);
    expect(activeRes.status).toBe(200);
    expect(activeRes.body.data.id).toBe(journeyAId);

    // Selected contact cannot be deleted while journey is ACTIVE
    const deleteBlocked = await request(app)
      .delete(`/api/contacts/${contactA2Id}`)
      .set('Authorization', `Bearer ${userA.idToken}`);
    expect(deleteBlocked.status).toBe(409);

    // Cross-user view & stop denied
    const crossGet = await request(app)
      .get(`/api/journeys/${journeyAId}`)
      .set('Authorization', `Bearer ${userB.idToken}`);
    expect(crossGet.status).toBe(403);

    const crossStop = await request(app)
      .post(`/api/journeys/${journeyAId}/stop`)
      .set('Authorization', `Bearer ${userB.idToken}`)
      .send({ status: 'COMPLETED' });
    expect(crossStop.status).toBe(403);

    // Stop journey as User A
    const stopRes = await request(app)
      .post(`/api/journeys/${journeyAId}/stop`)
      .set('Authorization', `Bearer ${userA.idToken}`)
      .send({ status: 'COMPLETED' });
    expect(stopRes.status).toBe(200);
    expect(stopRes.body.data.status).toBe('COMPLETED');
    expect(stopRes.body.data.isLocationSharingActive).toBe(false);

    // List & detail queries
    const listRes = await request(app)
      .get('/api/journeys?status=COMPLETED&search=indiranagar&dateRange=7d')
      .set('Authorization', `Bearer ${userA.idToken}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data).toHaveLength(1);
    expect(listRes.body.meta.summary.completed).toBe(1);

    const detailRes = await request(app)
      .get(`/api/journeys/${journeyAId}`)
      .set('Authorization', `Bearer ${userA.idToken}`);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.data.id).toBe(journeyAId);

    // Contact can be deleted after journey completes
    const deleteAllowed = await request(app)
      .delete(`/api/contacts/${contactA2Id}`)
      .set('Authorization', `Bearer ${userA.idToken}`);
    expect(deleteAllowed.status).toBe(200);
  });

  it('retrieves, updates settings, and clears non-active location history', async () => {
    const getRes = await request(app)
      .get('/api/settings')
      .set('Authorization', `Bearer ${userA.idToken}`);
    expect(getRes.status).toBe(200);
    expect(getRes.body.data.settings.locationSharingMode).toBe('ACTIVE_JOURNEY_ONLY');

    const badUpdate = await request(app)
      .put('/api/settings')
      .set('Authorization', `Bearer ${userA.idToken}`)
      .send({ routeDeviationThresholdMeters: 10 });
    expect(badUpdate.status).toBe(400);

    const updateRes = await request(app)
      .put('/api/settings')
      .set('Authorization', `Bearer ${userA.idToken}`)
      .send({
        locationSharingMode: 'SOS_ONLY',
        routeDeviationThresholdMeters: 750,
        unexpectedStopMinutes: 10,
      });
    expect(updateRes.status).toBe(200);
    expect(updateRes.body.data.locationSharingMode).toBe('SOS_ONLY');
    expect(updateRes.body.data.routeDeviationThresholdMeters).toBe(750);

    // Seed historical location update for completed journeyAId
    const db = getFirestoreDb();
    await db.collection(COLLECTIONS.LOCATION_UPDATES).add({
      userId: userA.uid,
      journeyId: journeyAId,
      latitude: 12.976,
      longitude: 77.61,
      recordedAt: new Date(),
    });

    const clearRes = await request(app)
      .delete('/api/settings/location-history')
      .set('Authorization', `Bearer ${userA.idToken}`);
    expect(clearRes.status).toBe(200);
    expect(clearRes.body.data.deletedCount).toBe(1);
  });

  it('returns emergencyContacts and _count from PUT /api/auth/profile and preserves historical journeySnapshots', async () => {
    const profileRes = await request(app)
      .put('/api/auth/profile')
      .set('Authorization', `Bearer ${userA.idToken}`)
      .send({
        fullName: 'Asha Menon Updated',
        phone: '+91 9876543211',
        dateOfBirth: '1997-08-20',
        gender: 'Female',
      });
    expect(profileRes.status).toBe(200);
    expect(profileRes.body.data.fullName).toBe('Asha Menon Updated');
    expect(Array.isArray(profileRes.body.data.emergencyContacts)).toBe(true);
    expect(profileRes.body.data._count).toEqual({ journeys: 1, emergencyContacts: 1 });

    // contactA2Id was deleted after journeyAId completed; historical journey still retains contact snapshot
    const detailRes = await request(app)
      .get(`/api/journeys/${journeyAId}`)
      .set('Authorization', `Bearer ${userA.idToken}`);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.data.journeyContacts).toHaveLength(1);
    expect(detailRes.body.data.journeyContacts[0].contact.name).toBe('Kavya Nair');

    const listRes = await request(app)
      .get('/api/journeys')
      .set('Authorization', `Bearer ${userA.idToken}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data[0].journeyContacts).toHaveLength(1);
    expect(listRes.body.data[0].journeyContacts[0].contact.name).toBe('Kavya Nair');
  });

  let contactBId;

  it('serializes concurrent primary contact creations so only one remains isPrimary in Firestore Emulator', async () => {
    const [pc1, pc2] = await Promise.all([
      request(app)
        .post('/api/contacts')
        .set('Authorization', `Bearer ${userB.idToken}`)
        .send({ name: 'B Primary 1', phone: '+91 9800011111', relationship: 'Mother', isPrimary: true }),
      request(app)
        .post('/api/contacts')
        .set('Authorization', `Bearer ${userB.idToken}`)
        .send({ name: 'B Primary 2', phone: '+91 9800022222', relationship: 'Sister', isPrimary: true }),
    ]);
    expect(pc1.status).toBe(201);
    expect(pc2.status).toBe(201);
    contactBId = pc1.body.data.id;

    const bContactsRes = await request(app)
      .get('/api/contacts')
      .set('Authorization', `Bearer ${userB.idToken}`);
    const primaries = bContactsRes.body.data.filter((c) => c.isPrimary);
    expect(primaries).toHaveLength(1);
  }, 15000);

  it('prevents two simultaneous POST /api/journeys calls from creating two ACTIVE journeys in Firestore Emulator', async () => {
    const journeyPayload = {
      originAddress: 'HSR Layout',
      originLat: 12.9121,
      originLng: 77.6446,
      destinationAddress: 'Electronic City',
      destinationLat: 12.8452,
      destinationLng: 77.6602,
      travelMode: 'CAR',
      expectedDurationMinutes: 30,
      contactIds: [contactBId],
    };

    const [jRes1, jRes2] = await Promise.all([
      request(app)
        .post('/api/journeys')
        .set('Authorization', `Bearer ${userB.idToken}`)
        .send(journeyPayload),
      request(app)
        .post('/api/journeys')
        .set('Authorization', `Bearer ${userB.idToken}`)
        .send(journeyPayload),
    ]);

    const statuses = [jRes1.status, jRes2.status].sort();
    expect(statuses).toEqual([201, 409]);

    const db = getFirestoreDb();
    const activeSnap = await db
      .collection(COLLECTIONS.JOURNEYS)
      .where('userId', '==', userB.uid)
      .where('status', '==', 'ACTIVE')
      .get();
    expect(activeSnap.size).toBe(1);

    const winnerId = jRes1.status === 201 ? jRes1.body.data.id : jRes2.body.data.id;
    const stopRes = await request(app)
      .post(`/api/journeys/${winnerId}/stop`)
      .set('Authorization', `Bearer ${userB.idToken}`)
      .send({ status: 'COMPLETED' });
    expect(stopRes.status).toBe(200);
  }, 15000);

  it('serializes concurrent DELETE /api/contacts/:id against POST /api/journeys in Firestore Emulator', async () => {
    const journeyPayload = {
      originAddress: 'Indiranagar',
      originLat: 12.9784,
      originLng: 77.6408,
      destinationAddress: 'Whitefield',
      destinationLat: 12.9698,
      destinationLng: 77.75,
      travelMode: 'TAXI',
      expectedDurationMinutes: 35,
      contactIds: [contactBId],
    };

    const [delRace, startRace] = await Promise.all([
      request(app)
        .delete(`/api/contacts/${contactBId}`)
        .set('Authorization', `Bearer ${userB.idToken}`),
      request(app)
        .post('/api/journeys')
        .set('Authorization', `Bearer ${userB.idToken}`)
        .send(journeyPayload),
    ]);

    const validOutcomes =
      (delRace.status === 200 && startRace.status === 400) ||
      (delRace.status === 409 && startRace.status === 201);
    expect(validOutcomes).toBe(true);
  }, 15000);

  it('deletes account across all user-owned Firestore collections and Auth without touching other users', async () => {
    const db = getFirestoreDb();

    // Seed additional collection records for userA to verify complete cleanup
    await db.collection(COLLECTIONS.SHARED_JOURNEYS).doc(`tok_${Date.now()}`).set({
      ownerUid: userA.uid,
      journeyId: journeyAId,
      sharingActive: false,
      revokedAt: new Date(),
    });
    await db.collection(COLLECTIONS.SAFETY_CHECK_INS).add({ userId: userA.uid, journeyId: journeyAId });
    await db.collection(COLLECTIONS.SAFETY_EVENTS).add({ userId: userA.uid, journeyId: journeyAId });
    await db.collection(COLLECTIONS.EMERGENCY_EVENTS).add({ userId: userA.uid, journeyId: journeyAId });
    await db.collection(COLLECTIONS.NOTIFICATIONS).add({ userId: userA.uid, journeyId: journeyAId });
    await db.collection(COLLECTIONS.ESCALATION_TASKS).add({ userId: userA.uid, journeyId: journeyAId });

    const deleteRes = await request(app)
      .delete('/api/users/me')
      .set('Authorization', `Bearer ${userA.idToken}`);
    expect(deleteRes.status).toBe(200);

    const userDoc = await db.collection(COLLECTIONS.USERS).doc(userA.uid).get();
    expect(userDoc.exists).toBe(false);
    const settingsDoc = await db.collection(COLLECTIONS.USER_SETTINGS).doc(userA.uid).get();
    expect(settingsDoc.exists).toBe(false);

    const userIdCols = [
      COLLECTIONS.EMERGENCY_CONTACTS,
      COLLECTIONS.JOURNEYS,
      COLLECTIONS.JOURNEY_CONTACTS,
      COLLECTIONS.LOCATION_UPDATES,
      COLLECTIONS.SAFETY_CHECK_INS,
      COLLECTIONS.SAFETY_EVENTS,
      COLLECTIONS.EMERGENCY_EVENTS,
      COLLECTIONS.NOTIFICATIONS,
      COLLECTIONS.ESCALATION_TASKS,
    ];
    for (const col of userIdCols) {
      const snap = await db.collection(col).where('userId', '==', userA.uid).get();
      expect(snap.size).toBe(0);
    }
    const sharedSnap = await db
      .collection(COLLECTIONS.SHARED_JOURNEYS)
      .where('ownerUid', '==', userA.uid)
      .get();
    expect(sharedSnap.size).toBe(0);

    // User B's account and contacts remain completely intact
    expect((await db.collection(COLLECTIONS.USERS).doc(userB.uid).get()).exists).toBe(true);
    const userBContacts = await db
      .collection(COLLECTIONS.EMERGENCY_CONTACTS)
      .where('userId', '==', userB.uid)
      .get();
    expect(userBContacts.size).toBeGreaterThanOrEqual(1);

    await expect(getAdminAuth().getUser(userA.uid)).rejects.toThrow();
  });
});

