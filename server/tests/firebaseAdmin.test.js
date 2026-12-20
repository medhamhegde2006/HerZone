import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const {
  normalizePrivateKey,
  getFirebaseAdminConfigStatus,
  initializeFirebaseAdmin,
  resetFirebaseAdminForTests,
} = require('../src/config/firebaseAdmin');

describe('Firebase Admin SDK Configuration', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    resetFirebaseAdminForTests();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    resetFirebaseAdminForTests();
  });

  it('normalizes escaped newlines in PEM private keys', () => {
    const raw = '-----BEGIN PRIVATE KEY-----\\nABC\\n-----END PRIVATE KEY-----\\n';
    expect(normalizePrivateKey(raw)).toBe(
      '-----BEGIN PRIVATE KEY-----\nABC\n-----END PRIVATE KEY-----\n'
    );
  });

  it('reports UNCONFIGURED and returns null when no Firebase Admin credentials exist', () => {
    delete process.env.FIREBASE_PROJECT_ID;
    delete process.env.GCLOUD_PROJECT;
    delete process.env.FIREBASE_CLIENT_EMAIL;
    delete process.env.FIREBASE_PRIVATE_KEY;
    delete process.env.GOOGLE_APPLICATION_CREDENTIALS;
    delete process.env.FIRESTORE_EMULATOR_HOST;
    delete process.env.FIREBASE_AUTH_EMULATOR_HOST;

    const status = getFirebaseAdminConfigStatus();
    expect(status.configured).toBe(false);
    expect(status.mode).toBe('UNCONFIGURED');
    expect(initializeFirebaseAdmin()).toBeNull();
  });

  it('detects EMULATOR mode when emulator host and projectId are provided', () => {
    process.env.FIREBASE_PROJECT_ID = 'herzone-demo-test';
    process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080';
    delete process.env.FIREBASE_CLIENT_EMAIL;
    delete process.env.FIREBASE_PRIVATE_KEY;

    const status = getFirebaseAdminConfigStatus();
    expect(status.configured).toBe(true);
    expect(status.mode).toBe('EMULATOR');
    expect(status.projectId).toBe('herzone-demo-test');
  });
});
