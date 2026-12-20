const { getFirestoreDb } = require('../config/firebaseAdmin');
const {
  COLLECTIONS,
  buildUserDocument,
  buildUserSettingsDocument,
} = require('../models/firestoreSchema');
const { NotFoundError, ServiceUnavailableError } = require('../utils/errors');

function requireFirestore(dbOverride = null) {
  const db = dbOverride || getFirestoreDb();
  if (!db) {
    throw new ServiceUnavailableError(
      'Cloud Firestore is not configured on the server. Configure Firebase Admin credentials in server/.env.'
    );
  }
  return db;
}

function serializeTimestamp(val) {
  if (!val) return null;
  if (typeof val.toDate === 'function') return val.toDate().toISOString();
  if (val instanceof Date) return val.toISOString();
  return val;
}

function serializeUserDoc(data) {
  if (!data) return null;
  const { passwordHash: _ignored, ...safe } = data;
  return {
    ...safe,
    createdAt: serializeTimestamp(safe.createdAt),
    updatedAt: serializeTimestamp(safe.updatedAt),
  };
}

/**
 * Creates or synchronizes the authenticated user's profile under `users/{uid}`
 * and initializes default `userSettings/{uid}` atomically inside a Firestore transaction.
 * Always derives identity from the verified Firebase UID.
 */
async function syncUserProfile({
  uid,
  email,
  emailVerified = false,
  fullName = '',
  phone = '',
}, dbOverride = null) {
  const db = requireFirestore(dbOverride);
  const userRef = db.collection(COLLECTIONS.USERS).doc(uid);
  const settingsRef = db.collection(COLLECTIONS.USER_SETTINGS).doc(uid);

  const synced = await db.runTransaction(async (tx) => {
    const [userSnap, settingsSnap] = await Promise.all([
      tx.get(userRef),
      tx.get(settingsRef),
    ]);

    const now = new Date();

    if (!userSnap.exists) {
      const userDoc = buildUserDocument({
        uid,
        fullName: fullName || email.split('@')[0] || 'HerZone User',
        email,
        phone: phone || '',
        isVerified: Boolean(emailVerified),
        now,
      });
      tx.set(userRef, userDoc);

      if (!settingsSnap.exists) {
        tx.set(settingsRef, buildUserSettingsDocument({ uid, now }));
      }
      return userDoc;
    }

    const existing = userSnap.data();
    const updates = {
      email: email || existing.email,
      isVerified: Boolean(emailVerified || existing.isVerified),
      updatedAt: now,
    };

    if (fullName && fullName.trim()) {
      updates.fullName = fullName.trim();
    }
    if (phone && phone.trim()) {
      updates.phone = phone.trim();
    }

    tx.set(userRef, updates, { merge: true });

    if (!settingsSnap.exists) {
      tx.set(settingsRef, buildUserSettingsDocument({ uid, now }));
    }

    return { ...existing, ...updates, uid };
  });

  return serializeUserDoc(synced);
}

async function getUserProfile(uid, fallbackClaims = null, dbOverride = null) {
  const db = requireFirestore(dbOverride);
  const userRef = db.collection(COLLECTIONS.USERS).doc(uid);
  const snap = await userRef.get();

  if (!snap.exists) {
    if (fallbackClaims?.email) {
      return syncUserProfile(
        {
          uid,
          email: fallbackClaims.email,
          emailVerified: fallbackClaims.emailVerified,
          fullName: fallbackClaims.fullName,
        },
        db
      );
    }
    throw new NotFoundError('User profile not found in Firestore');
  }

  return serializeUserDoc({ uid, ...snap.data() });
}

async function updateUserProfile(uid, payload, dbOverride = null) {
  const db = requireFirestore(dbOverride);
  const userRef = db.collection(COLLECTIONS.USERS).doc(uid);
  const snap = await userRef.get();

  if (!snap.exists) {
    throw new NotFoundError('User profile not found in Firestore');
  }

  const updates = {
    fullName: payload.fullName,
    phone: payload.phone,
    dateOfBirth: payload.dateOfBirth || null,
    gender: payload.gender ?? null,
    updatedAt: new Date(),
  };

  if (payload.profilePhotoUrl !== undefined) {
    updates.profilePhotoUrl = payload.profilePhotoUrl;
  }

  await userRef.set(updates, { merge: true });
  const updatedSnap = await userRef.get();
  return serializeUserDoc({ uid, ...updatedSnap.data() });
}

module.exports = {
  syncUserProfile,
  getUserProfile,
  updateUserProfile,
  serializeUserDoc,
};
