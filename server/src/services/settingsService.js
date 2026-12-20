const {
  commitBatchDelete,
  requireDb,
  serializeDoc,
} = require('../config/firestoreDb');
const {
  COLLECTIONS,
  buildUserSettingsDocument,
} = require('../models/firestoreSchema');
const { getNotificationProviderStatus } = require('./notificationService');

async function getSettings(userId, dbOverride = null) {
  const db = requireDb(dbOverride);
  const settingsRef = db.collection(COLLECTIONS.USER_SETTINGS).doc(userId);
  let settingsSnap = await settingsRef.get();

  if (!settingsSnap.exists) {
    const defaults = buildUserSettingsDocument({ uid: userId });
    await settingsRef.set(defaults);
    settingsSnap = await settingsRef.get();
  }

  const settings = serializeDoc(settingsSnap);

  const [activeJourneysSnap, contactsSnap, locationsSnap] = await Promise.all([
    db
      .collection(COLLECTIONS.JOURNEYS)
      .where('userId', '==', userId)
      .where('status', '==', 'ACTIVE')
      .get(),
    db.collection(COLLECTIONS.EMERGENCY_CONTACTS).where('userId', '==', userId).get(),
    db.collection(COLLECTIONS.LOCATION_UPDATES).where('userId', '==', userId).get(),
  ]);

  const activeDoc = activeJourneysSnap.docs[0];
  const activeJourney = activeDoc
    ? {
        id: activeDoc.id,
        destinationAddress: activeDoc.data().destinationAddress,
        isLocationSharingActive: activeDoc.data().isLocationSharingActive,
      }
    : null;

  return {
    settings,
    privacyStatus: {
      activeJourney,
      contactsCount: contactsSnap.size,
      locationRecordsCount: locationsSnap.size,
      providers: getNotificationProviderStatus(),
    },
  };
}

async function updateSettings(userId, payload, dbOverride = null) {
  const db = requireDb(dbOverride);
  const settingsRef = db.collection(COLLECTIONS.USER_SETTINGS).doc(userId);
  const snap = await settingsRef.get();

  const now = new Date();
  if (!snap.exists) {
    const defaults = buildUserSettingsDocument({ uid: userId, now });
    await settingsRef.set({ ...defaults, ...payload, userId, updatedAt: now });
  } else {
    await settingsRef.set({ ...payload, userId, updatedAt: now }, { merge: true });
  }

  return serializeDoc(await settingsRef.get());
}

async function clearLocationHistory(userId, dbOverride = null) {
  const db = requireDb(dbOverride);

  const [activeJourneysSnap, locationsSnap] = await Promise.all([
    db
      .collection(COLLECTIONS.JOURNEYS)
      .where('userId', '==', userId)
      .where('status', '==', 'ACTIVE')
      .get(),
    db.collection(COLLECTIONS.LOCATION_UPDATES).where('userId', '==', userId).get(),
  ]);

  const activeIds = new Set(activeJourneysSnap.docs.map((d) => d.id));
  const refsToDelete = locationsSnap.docs
    .filter((d) => !activeIds.has(d.data().journeyId))
    .map((d) => d.ref);

  const deletedCount = await commitBatchDelete(db, refsToDelete);
  return { deletedCount };
}

module.exports = {
  getSettings,
  updateSettings,
  clearLocationHistory,
};
