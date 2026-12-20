const crypto = require('crypto');

const COLLECTIONS = Object.freeze({
  USERS: 'users',
  USER_SETTINGS: 'userSettings',
  EMERGENCY_CONTACTS: 'emergencyContacts',
  JOURNEYS: 'journeys',
  JOURNEY_CONTACTS: 'journeyContacts',
  SHARED_JOURNEYS: 'sharedJourneys',
  LOCATION_UPDATES: 'locationUpdates',
  SAFETY_CHECK_INS: 'safetyCheckIns',
  SAFETY_EVENTS: 'safetyEvents',
  EMERGENCY_EVENTS: 'emergencyEvents',
  NOTIFICATIONS: 'notifications',
  ESCALATION_TASKS: 'escalationTasks',
});

const LOCATION_RETENTION_DAYS = 30;

function generateShareToken() {
  return crypto.randomBytes(24).toString('base64url');
}

/**
 * Deterministic EmergencyEvent ID for check-in escalations guarantees at-most-once
 * creation inside Firestore transactions.
 */
function deterministicCheckInEmergencyId(checkInId) {
  return `checkin_${checkInId}`;
}

/**
 * Deterministic escalation task ID avoids duplicate scheduled tasks for a check-in.
 */
function deterministicCheckInTaskId(checkInId) {
  return `task_checkin_${checkInId}`;
}

function computeLocationExpiresAt(fromDate = new Date(), retentionDays = LOCATION_RETENTION_DAYS) {
  return new Date(fromDate.getTime() + retentionDays * 24 * 60 * 60 * 1000);
}

function buildUserDocument({
  uid,
  fullName,
  email,
  phone = '',
  profilePhotoUrl = null,
  dateOfBirth = null,
  gender = null,
  isVerified = false,
  now = new Date(),
}) {
  return {
    uid,
    fullName,
    email,
    phone,
    profilePhotoUrl,
    dateOfBirth,
    gender,
    isVerified,
    fcmTokens: [],
    createdAt: now,
    updatedAt: now,
  };
}

function buildUserSettingsDocument({ uid, now = new Date() }) {
  return {
    userId: uid,
    notifyJourneyStart: true,
    notifyJourneyEnd: true,
    notifySafetyCheckIn: true,
    notifyEmergency: true,
    locationSharingMode: 'ACTIVE_JOURNEY_ONLY',
    routeDeviationThresholdMeters: 500,
    unexpectedStopMinutes: 5,
    checkInIntervalMinutes: 10,
    updatedAt: now,
  };
}

function buildEmergencyContactDocument({
  userId,
  name,
  phone,
  relationship,
  email = null,
  isPrimary = false,
  isVerified = false,
  now = new Date(),
}) {
  return {
    userId,
    name,
    nameLower: name.toLowerCase(),
    phone,
    relationship,
    relationshipLower: relationship.toLowerCase(),
    email: email || null,
    isPrimary: Boolean(isPrimary),
    isVerified: Boolean(isVerified),
    createdAt: now,
    updatedAt: now,
  };
}

function buildJourneyDocument({
  userId,
  originAddress,
  originLat,
  originLng,
  destinationAddress,
  destinationLat,
  destinationLng,
  travelMode,
  routeDistanceMeters = null,
  estimatedDurationMinutes = null,
  expectedDurationMinutes,
  plannedPolyline = null,
  routeSummary = null,
  selectedContactIds = [],
  expectedArrivalAt,
  checkInIntervalMinutes = 10,
  nextCheckInAt = null,
  now = new Date(),
}) {
  return {
    userId,
    originAddress,
    originAddressLower: originAddress.toLowerCase(),
    originLat,
    originLng,
    destinationAddress,
    destinationAddressLower: destinationAddress.toLowerCase(),
    destinationLat,
    destinationLng,
    travelMode,
    routeDistanceMeters,
    estimatedDurationMinutes,
    expectedDurationMinutes,
    plannedPolyline,
    routeSummary,
    status: 'ACTIVE',
    isLocationSharingActive: true,
    selectedContactIds: [...new Set(selectedContactIds)],
    latestLocation: {
      latitude: originLat,
      longitude: originLng,
      accuracy: null,
      recordedAt: now,
    },
    riskScore: 0,
    riskLevel: 'LOW',
    checkInIntervalMinutes,
    nextCheckInAt,
    startedAt: now,
    expectedArrivalAt,
    endedAt: null,
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Privacy-preserving projection for sharedJourneys/{shareToken}.
 * Explicitly strips owner email, owner phone, full contact list, risk internals,
 * and unrelated journey history.
 */
function buildSharedJourneyViewDocument({
  shareToken,
  journeyId,
  ownerUid,
  travelerName,
  contactId,
  contactName,
  originAddress,
  destinationAddress,
  expectedArrivalAt,
  latestLocation = null,
  sharingActive = true,
  status = 'ACTIVE',
  revokedAt = null,
  now = new Date(),
}) {
  return {
    shareToken,
    journeyId,
    ownerUid,
    travelerName,
    contactId,
    contactName,
    originAddress,
    destinationAddress,
    expectedArrivalAt,
    status,
    sharingActive: Boolean(sharingActive) && revokedAt === null && status === 'ACTIVE',
    latestLocation:
      Boolean(sharingActive) && revokedAt === null && status === 'ACTIVE' ? latestLocation : null,
    revokedAt,
    createdAt: now,
    updatedAt: now,
  };
}

function buildLocationUpdateDocument({
  journeyId,
  userId,
  latitude,
  longitude,
  accuracy = null,
  speed = null,
  heading = null,
  now = new Date(),
}) {
  return {
    journeyId,
    userId,
    latitude,
    longitude,
    accuracy,
    speed,
    heading,
    recordedAt: now,
    expiresAt: computeLocationExpiresAt(now),
  };
}

function buildEscalationTaskDocument({
  checkInId,
  journeyId,
  userId,
  executeAt,
  taskType = 'CHECKIN_TIMEOUT_ESCALATION',
  now = new Date(),
}) {
  return {
    taskType,
    checkInId,
    journeyId,
    userId,
    status: 'SCHEDULED', // SCHEDULED | PROCESSING | COMPLETED | CANCELLED
    executeAt,
    attempts: 0,
    cloudTaskName: null,
    processedAt: null,
    createdAt: now,
    updatedAt: now,
  };
}

module.exports = {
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
};
