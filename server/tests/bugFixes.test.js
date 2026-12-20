import { describe, it, expect, beforeAll } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const express = require('express');
const request = require('supertest');
const rateLimit = require('express-rate-limit');

const journeyService = require('../src/services/journeyService');
const checkInService = require('../src/services/checkInService');
const contactService = require('../src/services/contactService');
const settingsService = require('../src/services/settingsService');
const { COLLECTIONS, deterministicCheckInTaskId } = require('../src/models/firestoreSchema');

function createLocalFirestore() {
  const cols = new Map();
  let seq = 0;
  const ensure = (n) => {
    if (!cols.has(n)) cols.set(n, new Map());
    return cols.get(n);
  };
  const snap = (id, ref, data) => ({
    id,
    ref,
    exists: data !== undefined,
    data: () => (data !== undefined ? structuredClone(data) : undefined),
  });
  const docRef = (col, id) => {
    const map = ensure(col);
    const docId = id || `id_${++seq}`;
    const ref = {
      id: docId,
      async get() {
        return snap(docId, ref, map.get(docId));
      },
      async set(val, opts = {}) {
        const cur = map.get(docId);
        map.set(docId, opts.merge && cur ? { ...cur, ...structuredClone(val) } : structuredClone(val));
      },
      async update(val) {
        const cur = map.get(docId);
        if (!cur) throw new Error(`Missing ${col}/${docId}`);
        map.set(docId, { ...cur, ...structuredClone(val) });
      },
      async delete() {
        map.delete(docId);
      },
    };
    return ref;
  };
  const query = (col, filters = []) => ({
    where(field, op, value) {
      return query(col, [...filters, { field, op, value }]);
    },
    limit(n) {
      const q = query(col, filters);
      const origGet = q.get;
      q.get = async () => {
        const res = await origGet();
        return { docs: res.docs.slice(0, n), empty: res.docs.length === 0, size: Math.min(n, res.docs.length) };
      };
      return q;
    },
    async get() {
      const map = ensure(col);
      const docs = [];
      for (const [id, data] of map.entries()) {
        const ok = filters.every(({ field, op, value }) => {
          const v = data[field];
          if (op === '==') return v === value;
          if (op === 'in') return Array.isArray(value) && value.includes(v);
          return true;
        });
        if (ok) docs.push(snap(id, docRef(col, id), data));
      }
      return { docs, empty: docs.length === 0, size: docs.length };
    },
  });
  return {
    collection: (name) => ({
      doc: (id) => docRef(name, id),
      where: (f, o, v) => query(name, [{ field: f, op: o, value: v }]),
    }),
    batch: () => {
      const ops = [];
      return {
        set: (r, d, opts) => ops.push(() => r.set(d, opts)),
        update: (r, d) => ops.push(() => r.update(d)),
        delete: (r) => ops.push(() => r.delete()),
        commit: async () => {
          for (const op of ops) await op();
        },
      };
    },
    runTransaction: async (fn) => {
      const tx = {
        get: (t) => t.get(),
        set: (r, d, opts) => r.set(d, opts),
        update: (r, d) => r.update(d),
        delete: (r) => r.delete(),
      };
      return fn(tx);
    },
  };
}

describe('HerZone Comprehensive Bug Fix Verification (Backend)', () => {
  beforeAll(() => {
    process.env.NODE_ENV = 'test';
  });

  it('automatically schedules interval check-ins, avoids duplicates, reschedules on SAFE, and cancels on stopJourney', async () => {
    const db = createLocalFirestore();
    await db.collection(COLLECTIONS.USERS).doc('u-auto').set({
      uid: 'u-auto',
      fullName: 'Meera',
      email: 'meera@herzone.test',
      phone: '+91 9800000010',
      fcmTokens: [],
    });
    await settingsService.updateSettings('u-auto', { checkInIntervalMinutes: 5 }, db);
    const contact = await contactService.createContact(
      { userId: 'u-auto', payload: { name: 'Kavya', phone: '+91 9800000011', relationship: 'Sister', isPrimary: true } },
      db
    );

    const { journey } = await journeyService.startJourney(
      {
        userId: 'u-auto',
        payload: {
          originAddress: 'Origin A',
          originLat: 12.93,
          originLng: 77.62,
          destinationAddress: 'Dest B',
          destinationLat: 12.97,
          destinationLng: 77.64,
          travelMode: 'CAR',
          expectedDurationMinutes: 45,
          contactIds: [contact.id],
        },
      },
      db
    );

    expect(journey.checkInIntervalMinutes).toBe(5);
    expect(journey.nextCheckInAt).toBeTruthy();

    // Simulate reaching the scheduled interval
    await db.collection(COLLECTIONS.JOURNEYS).doc(journey.id).update({
      nextCheckInAt: new Date(Date.now() - 2000),
    });

    const firstPending = await checkInService.getPendingCheckInForUser('u-auto', db);
    expect(firstPending).toBeTruthy();
    expect(firstPending.reason).toBe('PERIODIC_SAFETY_CHECK');

    // Calling again (e.g., page refresh / reconnect) must NOT create a duplicate check-in
    const secondPoll = await checkInService.checkOverdueJourneys(db);
    expect(secondPoll).toHaveLength(0);
    const allCheckIns = await db.collection(COLLECTIONS.SAFETY_CHECK_INS).where('journeyId', '==', journey.id).get();
    expect(allCheckIns.size).toBe(1);

    // Responding SAFE schedules next periodic check-in cleanly
    const safeRes = await checkInService.respondToCheckIn(
      { checkInId: firstPending.id, userId: 'u-auto', response: 'SAFE' },
      db
    );
    expect(safeRes.checkIn.status).toBe('SAFE');
    expect(safeRes.checkIn.nextCheckInAt).toBeTruthy();

    // Trigger another due check-in and verify stopJourney cancels pending check-ins & future scheduling
    await db.collection(COLLECTIONS.JOURNEYS).doc(journey.id).update({
      nextCheckInAt: new Date(Date.now() - 2000),
    });
    const nextPending = await checkInService.getPendingCheckInForUser('u-auto', db);
    expect(nextPending).toBeTruthy();

    const stopped = await journeyService.stopJourney(
      { userId: 'u-auto', journeyId: journey.id, status: 'COMPLETED' },
      db
    );
    expect(stopped.nextCheckInAt).toBeNull();
    expect(stopped.isLocationSharingActive).toBe(false);

    const pendingSnap = await db.collection(COLLECTIONS.SAFETY_CHECK_INS).doc(nextPending.id).get();
    expect(pendingSnap.data().status).toBe('CANCELLED');
    const taskSnap = await db.collection(COLLECTIONS.ESCALATION_TASKS).doc(deterministicCheckInTaskId(nextPending.id)).get();
    expect(taskSnap.data().status).toBe('CANCELLED');
  });

  it('rejects adding or updating an emergency contact with the logged-in user own email or phone', async () => {
    const db = createLocalFirestore();
    await db.collection(COLLECTIONS.USERS).doc('u-self').set({
      uid: 'u-self',
      fullName: 'Ananya',
      email: 'ananya@herzone.test',
      phone: '+91 9811112222',
    });

    await expect(
      contactService.createContact(
        {
          userId: 'u-self',
          payload: { name: 'Ananya', phone: '+91 9811113333', relationship: 'mother', email: 'ananya@herzone.test' },
        },
        db
      )
    ).rejects.toMatchObject({ statusCode: 400 });

    await expect(
      contactService.createContact(
        {
          userId: 'u-self',
          payload: { name: 'Ananya', phone: '9811112222', relationship: 'mother' },
        },
        db
      )
    ).rejects.toMatchObject({ statusCode: 400 });

    const valid = await contactService.createContact(
      {
        userId: 'u-self',
        payload: { name: 'Sunita', phone: '+91 9822223333', relationship: 'Mother', isPrimary: true },
      },
      db
    );
    expect(valid.name).toBe('Sunita');

    await expect(
      contactService.updateContact(
        {
          userId: 'u-self',
          contactId: valid.id,
          payload: { name: 'Sunita', phone: '+91 9822223333', relationship: 'Mother', email: 'ANANYA@herzone.test' },
        },
        db
      )
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it('isolates per-UID rate limiting across authenticated users while preserving Retry-After 429 protection', async () => {
    const app = express();
    app.use((req, _res, next) => {
      req.user = { uid: req.headers['x-test-uid'] };
      next();
    });
    const uidLimiter = rateLimit({
      windowMs: 60000,
      max: 2,
      keyGenerator: (req) => req.user?.uid || req.ip,
      standardHeaders: true,
      handler: (_req, res) => {
        res.setHeader('Retry-After', '60');
        res.status(429).json({ success: false, code: 'RATE_LIMIT_EXCEEDED' });
      },
    });
    app.get('/limited', uidLimiter, (_req, res) => res.json({ ok: true }));

    // Exhaust User A quota (2 allowed, 3rd blocked with 429 + Retry-After)
    expect((await request(app).get('/limited').set('x-test-uid', 'user-A')).status).toBe(200);
    expect((await request(app).get('/limited').set('x-test-uid', 'user-A')).status).toBe(200);
    const blocked = await request(app).get('/limited').set('x-test-uid', 'user-A');
    expect(blocked.status).toBe(429);
    expect(blocked.headers['retry-after']).toBe('60');

    // User B from the exact same IP is NOT blocked by User A's traffic
    expect((await request(app).get('/limited').set('x-test-uid', 'user-B')).status).toBe(200);
  });
});
