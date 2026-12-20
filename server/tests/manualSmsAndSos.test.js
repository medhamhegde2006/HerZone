import { describe, it, expect, beforeAll, vi, afterEach } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const sosService = require('../src/services/sosService');
const notificationService = require('../src/services/notificationService');
const contactService = require('../src/services/contactService');
const journeyService = require('../src/services/journeyService');
const { getConfig } = require('../src/config/env');
const { COLLECTIONS } = require('../src/models/firestoreSchema');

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

  const buildQuery = (col, filters = [], limitCount = null, orderSpec = null) => ({
    where(field, op, value) {
      return buildQuery(col, [...filters, { field, op, value }], limitCount, orderSpec);
    },
    orderBy(field, dir = 'asc') {
      return buildQuery(col, filters, limitCount, { field, dir });
    },
    limit(n) {
      return buildQuery(col, filters, n, orderSpec);
    },
    async get() {
      const map = ensure(col);
      let docs = [];
      for (const [id, data] of map.entries()) {
        const ok = filters.every(({ field, op, value }) => {
          const v = data[field];
          if (op === '==') return v === value;
          if (op === 'in') return Array.isArray(value) && value.includes(v);
          return true;
        });
        if (ok) docs.push(snap(id, docRef(col, id), data));
      }
      if (orderSpec) {
        docs.sort((a, b) => {
          const av = a.data()[orderSpec.field] || '';
          const bv = b.data()[orderSpec.field] || '';
          if (av < bv) return orderSpec.dir === 'desc' ? 1 : -1;
          if (av > bv) return orderSpec.dir === 'desc' ? -1 : 1;
          return 0;
        });
      }
      if (typeof limitCount === 'number') {
        docs = docs.slice(0, limitCount);
      }
      return { docs, empty: docs.length === 0, size: docs.length };
    },
  });

  return {
    collection: (name) => ({
      doc: (id) => docRef(name, id),
      where: (f, o, v) => buildQuery(name, [{ field: f, op: o, value: v }]),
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

describe('Manual SMS App Redirection & Recipient Targeting (Backend)', () => {
  beforeAll(() => {
    process.env.NODE_ENV = 'test';
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('removes automatic SMS gateway config and reports MANUAL_DEVICE_APP provider mode', () => {
    const cfg = getConfig();
    expect(cfg.sms).toBeUndefined();

    const status = notificationService.getNotificationProviderStatus();
    expect(status.sms).toEqual({
      configured: false,
      mode: 'MANUAL_DEVICE_APP',
      provider: 'Manual SMS app redirection (opens device SMS app from SOS dialog)',
    });
  });

  it('Dashboard SOS targets primary contacts when available and records MANUAL_REQUIRED without HTTP SMS webhook calls', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const db = createLocalFirestore();

    await db.collection(COLLECTIONS.USERS).doc('u-dash-1').set({
      uid: 'u-dash-1',
      fullName: 'Ananya',
      email: 'ananya@herzone.test',
      phone: '+91 9800000001',
      fcmTokens: [],
    });

    const primaryContact = await contactService.createContact(
      { userId: 'u-dash-1', payload: { name: 'Primary Mom', phone: '+91 9800000002', relationship: 'Mother', isPrimary: true } },
      db
    );
    await contactService.createContact(
      { userId: 'u-dash-1', payload: { name: 'Secondary Friend', phone: '+91 9800000003', relationship: 'Friend', isPrimary: false } },
      db
    );

    const event = await sosService.triggerSos(
      {
        userId: 'u-dash-1',
        latitude: 12.9981,
        longitude: 75.2742,
        undoWindowSeconds: 0,
        notes: 'Manual SOS test',
      },
      db
    );

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(event.deliveryLogs.attempts).toHaveLength(1);
    expect(event.deliveryLogs.attempts[0].contactId).toBe(primaryContact.id);
    expect(event.deliveryLogs.attempts[0].smsResult).toEqual({
      channel: 'SMS',
      status: 'MANUAL_REQUIRED',
      reason: 'Automatic SMS gateway removed; trigger manual SMS from device SOS dialog',
    });

    const notifSnap = await db.collection(COLLECTIONS.NOTIFICATIONS).where('userId', '==', 'u-dash-1').get();
    const sosNotif = notifSnap.docs.map((d) => d.data()).find((n) => n.type === 'EMERGENCY_ALERT_SENT');
    expect(sosNotif.message).toContain('Use manual SMS on your device');
  });

  it('Dashboard SOS falls back to all saved contacts when no primary contact is marked', async () => {
    const db = createLocalFirestore();
    await db.collection(COLLECTIONS.USERS).doc('u-dash-2').set({
      uid: 'u-dash-2',
      fullName: 'Divya',
      email: 'divya@herzone.test',
      fcmTokens: [],
    });

    await contactService.createContact(
      { userId: 'u-dash-2', payload: { name: 'Contact One', phone: '+91 9811111111', relationship: 'Sister', isPrimary: false } },
      db
    );
    await contactService.createContact(
      { userId: 'u-dash-2', payload: { name: 'Contact Two', phone: '+91 9822222222', relationship: 'Friend', isPrimary: false } },
      db
    );

    const event = await sosService.triggerSos(
      {
        userId: 'u-dash-2',
        latitude: 12.9,
        longitude: 74.9,
        undoWindowSeconds: 0,
      },
      db
    );

    expect(event.deliveryLogs.attempts).toHaveLength(2);
    expect(event.deliveryLogs.attempts.map((a) => a.contactName).sort()).toEqual(['Contact One', 'Contact Two']);
  });

  it('Active Journey SOS and missed check-in escalation target ONLY contacts selected for that journey', async () => {
    const db = createLocalFirestore();
    await db.collection(COLLECTIONS.USERS).doc('u-jrn').set({
      uid: 'u-jrn',
      fullName: 'Neha',
      email: 'neha@herzone.test',
      fcmTokens: [],
    });

    const unselectedPrimary = await contactService.createContact(
      { userId: 'u-jrn', payload: { name: 'Unselected Primary', phone: '+91 9833333331', relationship: 'Mother', isPrimary: true } },
      db
    );
    const journeySelected = await contactService.createContact(
      { userId: 'u-jrn', payload: { name: 'Journey Friend', phone: '+91 9833333332', relationship: 'Friend', isPrimary: false } },
      db
    );

    const { journey } = await journeyService.startJourney(
      {
        userId: 'u-jrn',
        payload: {
          originAddress: 'Ujire',
          originLat: 12.998,
          originLng: 75.274,
          destinationAddress: 'Dharmasthala',
          destinationLat: 12.952,
          destinationLng: 75.383,
          travelMode: 'CAR',
          expectedDurationMinutes: 30,
          contactIds: [journeySelected.id],
        },
      },
      db
    );

    const sosEvent = await sosService.triggerSos(
      {
        userId: 'u-jrn',
        journeyId: journey.id,
        latitude: 12.998,
        longitude: 75.274,
        undoWindowSeconds: 0,
      },
      db
    );

    expect(sosEvent.deliveryLogs.attempts).toHaveLength(1);
    expect(sosEvent.deliveryLogs.attempts[0].contactId).toBe(journeySelected.id);
    expect(sosEvent.deliveryLogs.attempts[0].contactId).not.toBe(unselectedPrimary.id);

    const missedCheckInEvent = await sosService.escalateFromCheckIn(
      {
        checkIn: {
          id: 'ci-missed-1',
          userId: 'u-jrn',
          journeyId: journey.id,
        },
        location: { latitude: 12.97, longitude: 75.31 },
        notes: 'Missed check-in escalation',
      },
      db
    );

    expect(missedCheckInEvent.deliveryLogs.attempts).toHaveLength(1);
    expect(missedCheckInEvent.deliveryLogs.attempts[0].contactId).toBe(journeySelected.id);
  });
});
