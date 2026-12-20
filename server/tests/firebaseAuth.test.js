import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const express = require('express');
const request = require('supertest');
const { createAuthMiddleware } = require('../src/middleware/auth');
const { errorHandler } = require('../src/middleware/errorHandler');
const { syncUserProfile, getUserProfile, updateUserProfile } = require('../src/services/firebaseAuthService');
const { createApp } = require('../src/app');

function createInMemoryFirestoreMock() {
  const store = new Map();

  function docRef(collectionName, docId) {
    const key = `${collectionName}/${docId}`;
    return {
      id: docId,
      async get() {
        const val = store.get(key);
        return {
          exists: val !== undefined,
          id: docId,
          data: () => (val ? { ...val } : undefined),
        };
      },
      async set(data, options = {}) {
        if (options.merge && store.has(key)) {
          store.set(key, { ...store.get(key), ...data });
        } else {
          store.set(key, { ...data });
        }
      },
    };
  }

  return {
    store,
    collection(name) {
      return {
        doc(id) {
          return docRef(name, id);
        },
      };
    },
    async runTransaction(fn) {
      const tx = {
        get: (ref) => ref.get(),
        set: (ref, data, opts) => ref.set(data, opts),
      };
      return fn(tx);
    },
  };
}

describe('Firebase Auth Middleware & Ownership Enforcement', () => {
  it('rejects requests with missing, invalid, expired, or revoked tokens', async () => {
    const mockAdminAuth = {
      async verifyIdToken(token) {
        if (token === 'expired') {
          const err = new Error('Token expired');
          err.code = 'auth/id-token-expired';
          throw err;
        }
        if (token === 'revoked') {
          const err = new Error('Token revoked');
          err.code = 'auth/id-token-revoked';
          throw err;
        }
        if (token === 'valid-uid-a') {
          return { uid: 'uid-a', email: 'asha@herzone.app', email_verified: true, name: 'Asha' };
        }
        const err = new Error('Invalid token');
        err.code = 'auth/argument-error';
        throw err;
      },
    };

    const testApp = express();
    testApp.use(express.json());
    testApp.get('/protected', createAuthMiddleware(mockAdminAuth), (req, res) => {
      res.json({ uid: req.user.uid, email: req.user.email });
    });
    testApp.use(errorHandler);

    const noToken = await request(testApp).get('/protected');
    expect(noToken.status).toBe(401);

    const badToken = await request(testApp).get('/protected').set('Authorization', 'Bearer bad');
    expect(badToken.status).toBe(401);

    const expired = await request(testApp).get('/protected').set('Authorization', 'Bearer expired');
    expect(expired.status).toBe(401);
    expect(expired.body.message).toMatch(/expired/i);

    const revoked = await request(testApp).get('/protected').set('Authorization', 'Bearer revoked');
    expect(revoked.status).toBe(401);
    expect(revoked.body.message).toMatch(/revoked/i);

    const valid = await request(testApp)
      .get('/protected')
      .set('Authorization', 'Bearer valid-uid-a');
    expect(valid.status).toBe(200);
    expect(valid.body.uid).toBe('uid-a');
  });

  it('protects all existing application routes against unauthenticated requests', async () => {
    const app = createApp();
    const endpoints = [
      ['get', '/api/auth/session'],
      ['post', '/api/auth/sync-profile'],
      ['get', '/api/contacts'],
      ['get', '/api/journeys'],
      ['get', '/api/notifications'],
      ['get', '/api/settings'],
      ['post', '/api/sos/trigger'],
    ];

    for (const [method, url] of endpoints) {
      const res = await request(app)[method](url);
      expect(res.status).toBe(401);
    }
  });

  it('syncs Firestore users/{uid} without passwordHash and prevents cross-user spoofing', async () => {
    const db = createInMemoryFirestoreMock();

    // User A syncs profile
    const profileA = await syncUserProfile(
      {
        uid: 'uid-a',
        email: 'asha@herzone.app',
        emailVerified: true,
        fullName: 'Asha Rao',
        phone: '+91 9876543210',
      },
      db
    );
    expect(profileA.uid).toBe('uid-a');
    expect(profileA.passwordHash).toBeUndefined();
    expect(db.store.has('userSettings/uid-a')).toBe(true);

    // User B attempts to overwrite with User A's UID in payload; service strictly keys on verified UID
    const profileB = await syncUserProfile(
      {
        uid: 'uid-b',
        email: 'bella@herzone.app',
        emailVerified: false,
        fullName: 'Bella Sen',
        phone: '+91 9000011111',
      },
      db
    );
    expect(profileB.uid).toBe('uid-b');

    await updateUserProfile(
      'uid-b',
      { fullName: 'Bella Updated', phone: '+91 9000022222', uid: 'uid-a' },
      db
    );

    const freshA = await getUserProfile('uid-a', null, db);
    const freshB = await getUserProfile('uid-b', null, db);
    expect(freshA.fullName).toBe('Asha Rao');
    expect(freshB.fullName).toBe('Bella Updated');
    expect(freshB.uid).toBe('uid-b');
  });
});
