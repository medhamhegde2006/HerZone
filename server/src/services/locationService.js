const { requireDb, serializeDoc, serializeValue } = require('../config/firestoreDb');
const {
  COLLECTIONS,
  buildLocationUpdateDocument,
} = require('../models/firestoreSchema');
const { BadRequestError, ForbiddenError, NotFoundError } = require('../utils/errors');
const { assessLocationUpdate } = require('./safetyMonitoringService');

async function recordLocationUpdate(
  {
    userId,
    journeyId,
    latitude,
    longitude,
    accuracy = null,
    speed = null,
    heading = null,
  },
  dbOverride = null
) {
  const db = requireDb(dbOverride);
  const journeyRef = db.collection(COLLECTIONS.JOURNEYS).doc(journeyId);
  const [journeySnap, settingsSnap, sharedSnap] = await Promise.all([
    journeyRef.get(),
    db.collection(COLLECTIONS.USER_SETTINGS).doc(userId).get(),
    db
      .collection(COLLECTIONS.SHARED_JOURNEYS)
      .where('journeyId', '==', journeyId)
      .where('ownerUid', '==', userId)
      .get(),
  ]);

  if (!journeySnap.exists) {
    throw new NotFoundError('Journey not found');
  }

  const journey = serializeDoc(journeySnap);
  if (journey.userId !== userId) {
    throw new ForbiddenError('You do not have permission to update this journey location');
  }

  if (
    (journey.status !== 'ACTIVE' && journey.status !== 'EMERGENCY') ||
    !journey.isLocationSharingActive
  ) {
    throw new BadRequestError('Location updates are only permitted while a journey is ACTIVE');
  }

  const now = new Date();
  const locRef = db.collection(COLLECTIONS.LOCATION_UPDATES).doc();
  const locDoc = buildLocationUpdateDocument({
    journeyId,
    userId,
    latitude,
    longitude,
    accuracy,
    speed,
    heading,
    now,
  });

  const latestLocation = {
    latitude,
    longitude,
    accuracy,
    recordedAt: now,
  };

  const userSettings = settingsSnap.exists ? serializeDoc(settingsSnap) : null;
  const sosOnlyMode = userSettings?.locationSharingMode === 'SOS_ONLY';
  const allowLiveShare = !sosOnlyMode || journey.status === 'EMERGENCY';

  const batch = db.batch();
  batch.set(locRef, locDoc);
  batch.update(journeyRef, {
    latestLocation,
    updatedAt: now,
  });

  for (const sDoc of sharedSnap.docs) {
    const sData = sDoc.data();
    if (sData.revokedAt == null) {
      batch.update(sDoc.ref, {
        sharingActive: allowLiveShare,
        latestLocation: allowLiveShare ? latestLocation : null,
        updatedAt: now,
      });
    }
  }

  await batch.commit();

  const serializedLoc = serializeValue({ id: locRef.id, ...locDoc });
  const safetyAssessment = await assessLocationUpdate(
    {
      journey,
      latestLocation: serializedLoc,
      userSettings,
    },
    db
  );

  return {
    locationUpdate: serializedLoc,
    safetyAssessment,
  };
}

async function getJourneyLocations({ userId, journeyId }, dbOverride = null) {
  const db = requireDb(dbOverride);
  const journeySnap = await db.collection(COLLECTIONS.JOURNEYS).doc(journeyId).get();

  if (!journeySnap.exists) {
    throw new NotFoundError('Journey not found');
  }
  if (journeySnap.data().userId !== userId) {
    throw new ForbiddenError('You do not have permission to view locations for this journey');
  }

  const locSnap = await db
    .collection(COLLECTIONS.LOCATION_UPDATES)
    .where('journeyId', '==', journeyId)
    .where('userId', '==', userId)
    .get();

  return locSnap.docs
    .map(serializeDoc)
    .sort((a, b) => String(b.recordedAt || '').localeCompare(String(a.recordedAt || '')))
    .slice(0, 200);
}

/**
 * Allows a trusted emergency contact holding an unguessable shareToken
 * to retrieve sanitized live coordinates ONLY while the journey is ACTIVE/EMERGENCY
 * and the share token has not been revoked.
 */
async function getSharedJourneyByToken(shareToken, dbOverride = null) {
  const db = requireDb(dbOverride);
  const sharedSnap = await db.collection(COLLECTIONS.SHARED_JOURNEYS).doc(shareToken).get();

  if (!sharedSnap.exists) {
    throw new NotFoundError('Invalid shared journey link');
  }

  const data = serializeDoc(sharedSnap);
  const isActiveStatus = data.status === 'ACTIVE' || data.status === 'EMERGENCY';
  const sharingAllowed = Boolean(data.sharingActive) && data.revokedAt == null && isActiveStatus;

  if (!sharingAllowed) {
    return {
      sharingActive: false,
      status: data.status,
      travelerName: data.travelerName,
      contactName: data.contactName,
      originAddress: data.originAddress,
      destinationAddress: data.destinationAddress,
      revokedAt: data.revokedAt || data.updatedAt || null,
      latestLocation: null,
    };
  }

  return {
    sharingActive: true,
    status: data.status,
    travelerName: data.travelerName,
    contactName: data.contactName,
    originAddress: data.originAddress,
    destinationAddress: data.destinationAddress,
    expectedArrivalAt: data.expectedArrivalAt,
    latestLocation: data.latestLocation || null,
  };
}

module.exports = {
  recordLocationUpdate,
  getJourneyLocations,
  getSharedJourneyByToken,
};
