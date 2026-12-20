import { describe, it, expect, beforeAll } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const request = require('supertest');
const { createApp } = require('../src/app');
const { resetFirebaseAdminForTests } = require('../src/config/firebaseAdmin');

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
  if (!res.ok) throw new Error(`Emulator user creation failed: ${JSON.stringify(data)}`);
  return { uid: data.localId, idToken: data.idToken, email };
}

describe.skipIf(!hasEmulators)('Stages 6–8 End-to-End Firebase Emulator Integration', () => {
  let app;
  let userA;
  let userB;
  let contactId;
  let journeyId;
  let shareToken;

  beforeAll(async () => {
    process.env.FIREBASE_PROJECT_ID = process.env.FIREBASE_PROJECT_ID || 'herzone-b91aa';
    process.env.FIREBASE_TASK_SECRET = 'test-emulator-secret-123';
    resetFirebaseAdminForTests();
    app = createApp();
    userA = await createEmulatorUser('stage68a');
    userB = await createEmulatorUser('stage68b');

    await request(app)
      .post('/api/auth/sync-profile')
      .set('Authorization', `Bearer ${userA.idToken}`)
      .send({ fullName: 'Asha EndToEnd', phone: '+91 9876543210' });

    const contactRes = await request(app)
      .post('/api/contacts')
      .set('Authorization', `Bearer ${userA.idToken}`)
      .send({
        name: 'Meera Trust',
        phone: '+91 9811112222',
        relationship: 'Mother',
        isPrimary: true,
      });
    contactId = contactRes.body.data.id;
  });

  it('starts journey with sharedJourneys token, updates GPS locations, detects route deviation, and denies cross-user history reads', async () => {
    const startRes = await request(app)
      .post('/api/journeys')
      .set('Authorization', `Bearer ${userA.idToken}`)
      .send({
        originAddress: 'MG Road',
        originLat: 12.9756,
        originLng: 77.6066,
        destinationAddress: 'Indiranagar',
        destinationLat: 12.9784,
        destinationLng: 77.6408,
        travelMode: 'CAR',
        expectedDurationMinutes: 25,
        contactIds: [contactId],
      });
    expect(startRes.status).toBe(201);
    journeyId = startRes.body.data.id;
    shareToken = startRes.body.data.journeyContacts[0].shareToken;
    expect(shareToken).toBeTruthy();

    // Token-gated shared view works for contact while active
    const sharedActive = await request(app).get(`/api/locations/shared/${shareToken}`);
    expect(sharedActive.status).toBe(200);
    expect(sharedActive.body.data.sharingActive).toBe(true);
    expect(sharedActive.body.data.travelerName).toBe('Asha EndToEnd');

    // Invalid share token returns 404
    const badShare = await request(app).get('/api/locations/shared/nonexistent-token-999');
    expect(badShare.status).toBe(404);

    // Record accurate off-route GPS coordinate -> triggers ROUTE_DEVIATION + risk update + check-in
    const locRes = await request(app)
      .post('/api/locations')
      .set('Authorization', `Bearer ${userA.idToken}`)
      .send({
        journeyId,
        latitude: 13.03,
        longitude: 77.68,
        accuracy: 12,
      });
    expect(locRes.status).toBe(201);
    expect(locRes.body.data.safetyAssessment.riskScore).toBeGreaterThanOrEqual(30);
    expect(
      locRes.body.data.safetyAssessment.events.some((e) => e.eventType === 'ROUTE_DEVIATION')
    ).toBe(true);

    // Updated live location reflected on shared view
    const sharedUpdated = await request(app).get(`/api/locations/shared/${shareToken}`);
    expect(sharedUpdated.status).toBe(200);
    expect(sharedUpdated.body.data.latestLocation.latitude).toBe(13.03);

    // User B cannot view User A's journey location history
    const crossLocs = await request(app)
      .get(`/api/locations/journey/${journeyId}`)
      .set('Authorization', `Bearer ${userB.idToken}`);
    expect(crossLocs.status).toBe(403);
  });

  it('handles safety check-ins, SOS trigger/cancel/duplicate guard, FCM token registration, notifications, and share revocation on stop', async () => {
    // Pending check-in was created by route deviation above
    const pendingRes = await request(app)
      .get('/api/check-ins/pending')
      .set('Authorization', `Bearer ${userA.idToken}`);
    expect(pendingRes.status).toBe(200);
    expect(pendingRes.body.data.status).toBe('PENDING');

    const safeRes = await request(app)
      .post(`/api/check-ins/${pendingRes.body.data.id}/respond`)
      .set('Authorization', `Bearer ${userA.idToken}`)
      .send({ response: 'SAFE' });
    expect(safeRes.status).toBe(200);
    expect(safeRes.body.data.checkIn.status).toBe('SAFE');

    // Manual SOS trigger, duplicate block (409), cancel, and instant SOS resolve
    const sosRes = await request(app)
      .post('/api/sos/trigger')
      .set('Authorization', `Bearer ${userA.idToken}`)
      .send({ journeyId, undoWindowSeconds: 5 });
    expect(sosRes.status).toBe(201);
    expect(sosRes.body.data.status).toBe('PENDING_UNDO');

    const dupSos = await request(app)
      .post('/api/sos/trigger')
      .set('Authorization', `Bearer ${userA.idToken}`)
      .send({ journeyId, undoWindowSeconds: 5 });
    expect(dupSos.status).toBe(409);

    const cancelRes = await request(app)
      .post(`/api/sos/${sosRes.body.data.id}/cancel`)
      .set('Authorization', `Bearer ${userA.idToken}`);
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.data.status).toBe('CANCELLED');

    // Register & remove FCM token
    const fcmReg = await request(app)
      .post('/api/users/fcm-token')
      .set('Authorization', `Bearer ${userA.idToken}`)
      .send({ token: 'fcm_device_token_sample_123456' });
    expect(fcmReg.status).toBe(200);

    // Notifications list & mark all read
    const notifRes = await request(app)
      .get('/api/notifications')
      .set('Authorization', `Bearer ${userA.idToken}`);
    expect(notifRes.status).toBe(200);
    expect(notifRes.body.data.length).toBeGreaterThanOrEqual(3);

    const readAll = await request(app)
      .patch('/api/notifications/read-all')
      .set('Authorization', `Bearer ${userA.idToken}`);
    expect(readAll.status).toBe(200);

    // Internal scheduler endpoint rejects missing/wrong secret and accepts valid secret
    const badInternal = await request(app).post('/api/internal/process-escalations');
    expect(badInternal.status).toBe(403);

    const goodInternal = await request(app)
      .post('/api/internal/process-escalations')
      .set('x-herzone-task-secret', 'test-emulator-secret-123');
    expect(goodInternal.status).toBe(200);

    // Stopping journey immediately revokes sharedJourneys coordinates
    const stopRes = await request(app)
      .post(`/api/journeys/${journeyId}/stop`)
      .set('Authorization', `Bearer ${userA.idToken}`)
      .send({ status: 'COMPLETED' });
    expect(stopRes.status).toBe(200);

    const sharedAfterStop = await request(app).get(`/api/locations/shared/${shareToken}`);
    expect(sharedAfterStop.status).toBe(200);
    expect(sharedAfterStop.body.data.sharingActive).toBe(false);
    expect(sharedAfterStop.body.data.latestLocation).toBeNull();
  });
});
