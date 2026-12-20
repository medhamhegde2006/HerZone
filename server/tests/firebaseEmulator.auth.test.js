import { describe, it, expect, beforeAll } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const request = require('supertest');
const { createApp } = require('../src/app');
const { getFirestoreDb, resetFirebaseAdminForTests } = require('../src/config/firebaseAdmin');
const { COLLECTIONS } = require('../src/models/firestoreSchema');

const hasEmulators = Boolean(
  process.env.FIREBASE_AUTH_EMULATOR_HOST && process.env.FIRESTORE_EMULATOR_HOST
);

async function authEmulatorCall(endpoint, body) {
  const host = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  const res = await fetch(`http://${host}/identitytoolkit.googleapis.com/v1/${endpoint}?key=fake-api-key`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  return { ok: res.ok, status: res.status, data };
}

describe.skipIf(!hasEmulators)('Firebase Auth + Firestore Emulator Integration (Stage 4)', () => {
  let app;
  let userA;
  let userB;

  beforeAll(() => {
    process.env.FIREBASE_PROJECT_ID = process.env.FIREBASE_PROJECT_ID || 'herzone-b91aa';
    resetFirebaseAdminForTests();
    app = createApp();
  });

  it('registers users in Auth Emulator, signs in, rejects invalid credentials, and triggers password reset', async () => {
    const emailA = `asha.${Date.now()}@herzone.test`;
    const emailB = `bella.${Date.now()}@herzone.test`;

    const regA = await authEmulatorCall('accounts:signUp', {
      email: emailA,
      password: 'Password#123',
      returnSecureToken: true,
    });
    expect(regA.ok).toBe(true);
    expect(regA.data.localId).toBeTruthy();
    expect(regA.data.idToken).toBeTruthy();
    userA = { uid: regA.data.localId, idToken: regA.data.idToken, email: emailA };

    const regB = await authEmulatorCall('accounts:signUp', {
      email: emailB,
      password: 'Password#123',
      returnSecureToken: true,
    });
    expect(regB.ok).toBe(true);
    userB = { uid: regB.data.localId, idToken: regB.data.idToken, email: emailB };

    // Invalid credentials must fail
    const badLogin = await authEmulatorCall('accounts:signInWithPassword', {
      email: emailA,
      password: 'WrongPassword!',
      returnSecureToken: true,
    });
    expect(badLogin.ok).toBe(false);

    // Valid login succeeds
    const goodLogin = await authEmulatorCall('accounts:signInWithPassword', {
      email: emailA,
      password: 'Password#123',
      returnSecureToken: true,
    });
    expect(goodLogin.ok).toBe(true);
    userA.idToken = goodLogin.data.idToken;

    // Password reset email request succeeds in Auth Emulator
    const resetRes = await authEmulatorCall('accounts:sendOobCode', {
      requestType: 'PASSWORD_RESET',
      email: emailA,
    });
    expect(resetRes.ok).toBe(true);
  });

  it('verifies Firebase ID tokens in Express, syncs Firestore users/{uid}, and blocks cross-user spoofing', async () => {
    // Missing or invalid token rejected
    const missingRes = await request(app).get('/api/auth/session');
    expect(missingRes.status).toBe(401);

    const invalidRes = await request(app)
      .get('/api/auth/session')
      .set('Authorization', 'Bearer not-a-real-jwt');
    expect(invalidRes.status).toBe(401);

    // Sync User A profile with real Emulator ID token
    const syncA = await request(app)
      .post('/api/auth/sync-profile')
      .set('Authorization', `Bearer ${userA.idToken}`)
      .send({ fullName: 'Asha Rao', phone: '+91 9876543210', uid: 'spoofed-uid' });
    expect(syncA.status).toBe(200);
    expect(syncA.body.data.uid).toBe(userA.uid);
    expect(syncA.body.data.passwordHash).toBeUndefined();

    // Sync User B while trying to spoof User A's UID -> must write ONLY to User B
    const syncB = await request(app)
      .post('/api/auth/sync-profile')
      .set('Authorization', `Bearer ${userB.idToken}`)
      .send({ fullName: 'Bella Sen', phone: '+91 9123456789', uid: userA.uid });
    expect(syncB.status).toBe(200);
    expect(syncB.body.data.uid).toBe(userB.uid);

    // Confirm Firestore Emulator holds isolated docs for User A and User B
    const db = getFirestoreDb();
    const docA = await db.collection(COLLECTIONS.USERS).doc(userA.uid).get();
    const docB = await db.collection(COLLECTIONS.USERS).doc(userB.uid).get();
    expect(docA.exists).toBe(true);
    expect(docA.data().fullName).toBe('Asha Rao');
    expect(docA.data().passwordHash).toBeUndefined();
    expect(docB.exists).toBe(true);
    expect(docB.data().fullName).toBe('Bella Sen');

    // Session endpoint returns authenticated user's profile
    const sessionA = await request(app)
      .get('/api/auth/session')
      .set('Authorization', `Bearer ${userA.idToken}`);
    expect(sessionA.status).toBe(200);
    expect(sessionA.body.data.uid).toBe(userA.uid);

    // Profile update modifies only authenticated UID
    const updateA = await request(app)
      .put('/api/auth/profile')
      .set('Authorization', `Bearer ${userA.idToken}`)
      .send({ fullName: 'Asha Updated', phone: '+91 9876543210' });
    expect(updateA.status).toBe(200);
    expect(updateA.body.data.fullName).toBe('Asha Updated');

    // Logout succeeds
    const logoutRes = await request(app)
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${userA.idToken}`);
    expect(logoutRes.status).toBe(200);
  }, 20000);
});
