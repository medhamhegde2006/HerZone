import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';

const require = createRequire(import.meta.url);
const {
  COLLECTIONS,
  LOCATION_RETENTION_DAYS,
  generateShareToken,
  deterministicCheckInEmergencyId,
  deterministicCheckInTaskId,
  computeLocationExpiresAt,
  buildUserDocument,
  buildUserSettingsDocument,
  buildEmergencyContactDocument,
  buildJourneyDocument,
  buildSharedJourneyViewDocument,
  buildLocationUpdateDocument,
  buildEscalationTaskDocument,
} = require('../src/models/firestoreSchema');

describe('Firestore Schema, Privacy Model, and Rules Structure', () => {
  it('exposes all redesigned Firestore collections without password or OTP tables', () => {
    expect(COLLECTIONS.USERS).toBe('users');
    expect(COLLECTIONS.SHARED_JOURNEYS).toBe('sharedJourneys');
    expect(COLLECTIONS.ESCALATION_TASKS).toBe('escalationTasks');
    expect(Object.values(COLLECTIONS)).not.toContain('refreshTokens');
    expect(Object.values(COLLECTIONS)).not.toContain('passwordResetOtps');
  });

  it('never includes passwordHash in user documents and initializes empty fcmTokens', () => {
    const userDoc = buildUserDocument({
      uid: 'firebase-uid-123',
      fullName: 'Maya Lin',
      email: 'maya@herzone.app',
      phone: '+91 9876543210',
    });

    expect(userDoc.uid).toBe('firebase-uid-123');
    expect(userDoc.passwordHash).toBeUndefined();
    expect(userDoc.fcmTokens).toEqual([]);

    const settings = buildUserSettingsDocument({ uid: 'firebase-uid-123' });
    expect(settings.userId).toBe('firebase-uid-123');
    expect(settings.locationSharingMode).toBe('ACTIVE_JOURNEY_ONLY');
  });

  it('builds contact and journey documents with lowercase search fields and scoped state', () => {
    const contact = buildEmergencyContactDocument({
      userId: 'uid-1',
      name: 'Elena Patel',
      phone: '+91 9998887776',
      relationship: 'Sister',
      isPrimary: true,
    });
    expect(contact.nameLower).toBe('elena patel');
    expect(contact.relationshipLower).toBe('sister');

    const now = new Date('2026-12-06T12:00:00Z');
    const journey = buildJourneyDocument({
      userId: 'uid-1',
      originAddress: 'Union Station',
      originLat: 12.97,
      originLng: 77.59,
      destinationAddress: 'Oakwood Terrace',
      destinationLat: 12.98,
      destinationLng: 77.6,
      travelMode: 'WALKING',
      expectedDurationMinutes: 25,
      selectedContactIds: ['c1', 'c1', 'c2'],
      expectedArrivalAt: new Date(now.getTime() + 25 * 60000),
      now,
    });

    expect(journey.status).toBe('ACTIVE');
    expect(journey.isLocationSharingActive).toBe(true);
    expect(journey.selectedContactIds).toEqual(['c1', 'c2']);
    expect(journey.latestLocation.latitude).toBe(12.97);
  });

  it('sanitizes sharedJourneys view and strips coordinates when revoked or stopped', () => {
    const token = generateShareToken();
    expect(token.length).toBeGreaterThanOrEqual(28);

    const activeView = buildSharedJourneyViewDocument({
      shareToken: token,
      journeyId: 'j-1',
      ownerUid: 'uid-1',
      travelerName: 'Maya Lin',
      contactId: 'c-1',
      contactName: 'Elena Patel',
      originAddress: 'Union Station',
      destinationAddress: 'Oakwood Terrace',
      expectedArrivalAt: new Date(),
      latestLocation: { latitude: 12.97, longitude: 77.59 },
      sharingActive: true,
      status: 'ACTIVE',
      revokedAt: null,
    });

    expect(activeView.sharingActive).toBe(true);
    expect(activeView.latestLocation).toEqual({ latitude: 12.97, longitude: 77.59 });
    expect(activeView.email).toBeUndefined();
    expect(activeView.phone).toBeUndefined();
    expect(activeView.selectedContactIds).toBeUndefined();

    const stoppedView = buildSharedJourneyViewDocument({
      ...activeView,
      status: 'COMPLETED',
      sharingActive: false,
    });
    expect(stoppedView.sharingActive).toBe(false);
    expect(stoppedView.latestLocation).toBeNull();

    const revokedView = buildSharedJourneyViewDocument({
      ...activeView,
      revokedAt: new Date(),
    });
    expect(revokedView.sharingActive).toBe(false);
    expect(revokedView.latestLocation).toBeNull();
  });

  it('produces deterministic idempotent IDs and 30-day retention TTL on location updates', () => {
    expect(deterministicCheckInEmergencyId('chk_42')).toBe('checkin_chk_42');
    expect(deterministicCheckInTaskId('chk_42')).toBe('task_checkin_chk_42');

    const now = new Date('2026-12-06T00:00:00Z');
    const loc = buildLocationUpdateDocument({
      journeyId: 'j-1',
      userId: 'uid-1',
      latitude: 12.97,
      longitude: 77.59,
      now,
    });
    const expectedExpiry = computeLocationExpiresAt(now, LOCATION_RETENTION_DAYS);
    expect(loc.expiresAt.getTime()).toBe(expectedExpiry.getTime());
    expect(Math.round((loc.expiresAt - now) / (24 * 60 * 60 * 1000))).toBe(30);

    const task = buildEscalationTaskDocument({
      checkInId: 'chk_42',
      journeyId: 'j-1',
      userId: 'uid-1',
      executeAt: new Date(now.getTime() + 120000),
      now,
    });
    expect(task.status).toBe('SCHEDULED');
  });

  it('validates firestore.indexes.json structure and firestore.rules privacy guards', () => {
    const repoRoot = path.resolve(process.cwd(), '..');
    const indexesJson = JSON.parse(
      fs.readFileSync(path.join(repoRoot, 'firestore.indexes.json'), 'utf8')
    );
    expect(Array.isArray(indexesJson.indexes)).toBe(true);
    expect(indexesJson.indexes.length).toBeGreaterThanOrEqual(15);

    const rules = fs.readFileSync(path.join(repoRoot, 'firestore.rules'), 'utf8');
    expect(rules).toContain('match /sharedJourneys/{shareToken}');
    expect(rules).toContain('allow list: if false;');
    expect(rules).toContain('match /escalationTasks/{taskId}');
    expect(rules).toContain('match /emergencyEvents/{eventId}');
  });
});
