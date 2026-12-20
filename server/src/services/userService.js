const {
  deleteQueryInBatches,
  getOptionalAdminAuth,
  requireDb,
  serializeDoc,
  serializeTimestamp,
} = require('../config/firestoreDb');
const { COLLECTIONS } = require('../models/firestoreSchema');
const { syncUserProfile } = require('./firebaseAuthService');
const { AppError, NotFoundError } = require('../utils/errors');

async function getFullProfile(uid, fallbackClaims = null, dbOverride = null) {
  const db = requireDb(dbOverride);
  const userSnap = await db.collection(COLLECTIONS.USERS).doc(uid).get();

  let user;
  if (!userSnap.exists || !userSnap.data()?.email) {
    if (fallbackClaims?.email) {
      user = await syncUserProfile(
        {
          uid,
          email: fallbackClaims.email,
          emailVerified: fallbackClaims.emailVerified,
          fullName: fallbackClaims.fullName,
        },
        db
      );
    } else {
      throw new NotFoundError('User profile not found');
    }
  } else {
    const raw = serializeDoc(userSnap);
    const { passwordHash: _ignored, ...safe } = raw;
    user = { ...safe, uid };
  }

  const [contactsSnap, journeysSnap] = await Promise.all([
    db.collection(COLLECTIONS.EMERGENCY_CONTACTS).where('userId', '==', uid).get(),
    db.collection(COLLECTIONS.JOURNEYS).where('userId', '==', uid).get(),
  ]);

  const emergencyContacts = contactsSnap.docs
    .map(serializeDoc)
    .sort((a, b) => {
      if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
      return String(a.createdAt || '').localeCompare(String(b.createdAt || ''));
    });

  return {
    ...user,
    emergencyContacts,
    _count: {
      journeys: journeysSnap.size,
      emergencyContacts: emergencyContacts.length,
    },
  };
}

async function updateProfile(uid, payload, dbOverride = null, authOverride = null) {
  const db = requireDb(dbOverride);
  const userRef = db.collection(COLLECTIONS.USERS).doc(uid);
  const snap = await userRef.get();

  if (!snap.exists || !snap.data()?.email) {
    throw new NotFoundError('User profile not found');
  }

  let parsedDob = null;
  if (payload.dateOfBirth) {
    const dt = new Date(payload.dateOfBirth);
    if (!Number.isNaN(dt.getTime())) {
      parsedDob = dt.toISOString().slice(0, 10);
    }
  }

  const updates = {
    fullName: payload.fullName,
    phone: payload.phone,
    dateOfBirth: parsedDob,
    gender: payload.gender ?? null,
    updatedAt: new Date(),
  };

  if (payload.profilePhotoUrl !== undefined) {
    updates.profilePhotoUrl = payload.profilePhotoUrl;
  }

  await userRef.set(updates, { merge: true });

  const adminAuth = getOptionalAdminAuth(authOverride);
  if (adminAuth && payload.fullName) {
    try {
      await adminAuth.updateUser(uid, { displayName: payload.fullName });
    } catch {
      // Non-fatal if Auth Emulator/user displayName sync fails
    }
  }

  const updated = serializeDoc(await userRef.get());
  const { passwordHash: _ignored, ...safe } = updated;
  return { ...safe, uid };
}

async function getDashboardSummary(uid, dbOverride = null) {
  const db = requireDb(dbOverride);
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);

  const [
    journeysSnap,
    contactsSnap,
    notificationsSnap,
    checkInsSnap,
    emergencySnap,
  ] = await Promise.all([
    db.collection(COLLECTIONS.JOURNEYS).where('userId', '==', uid).get(),
    db.collection(COLLECTIONS.EMERGENCY_CONTACTS).where('userId', '==', uid).get(),
    db.collection(COLLECTIONS.NOTIFICATIONS).where('userId', '==', uid).get(),
    db.collection(COLLECTIONS.SAFETY_CHECK_INS).where('userId', '==', uid).get(),
    db.collection(COLLECTIONS.EMERGENCY_EVENTS).where('userId', '==', uid).get(),
  ]);

  const allJourneys = journeysSnap.docs
    .map(serializeDoc)
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

  const contactsMap = new Map(
    contactsSnap.docs.map((d) => {
      const c = serializeDoc(d);
      return [c.id, c];
    })
  );

  let activeJourney = allJourneys.find((j) => j.status === 'ACTIVE') || null;
  if (activeJourney) {
    const jcSnap = await db
      .collection(COLLECTIONS.JOURNEY_CONTACTS)
      .where('journeyId', '==', activeJourney.id)
      .get();

    const journeyContacts = jcSnap.docs.map((d) => {
      const jc = serializeDoc(d);
      return {
        ...jc,
        contact: contactsMap.get(jc.contactId) || jc.contactSnapshot || null,
      };
    });

    activeJourney = {
      ...activeJourney,
      journeyContacts,
      locationUpdates: activeJourney.latestLocation ? [activeJourney.latestLocation] : [],
      safetyCheckIns: [],
    };
  }

  const completedJourneysCount = allJourneys.filter((j) => j.status === 'COMPLETED').length;
  const recentJourneys = allJourneys
    .filter((j) => j.status !== 'ACTIVE')
    .slice(0, 4)
    .map((j) => ({
      id: j.id,
      originAddress: j.originAddress,
      destinationAddress: j.destinationAddress,
      travelMode: j.travelMode,
      status: j.status,
      startedAt: j.startedAt,
      endedAt: j.endedAt,
      expectedDurationMinutes: j.expectedDurationMinutes,
    }));

  const notifications = notificationsSnap.docs
    .map(serializeDoc)
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  const unreadNotificationsCount = notifications.filter((n) => !n.isRead).length;
  const recentNotifications = notifications.slice(0, 5);

  const checkIns = checkInsSnap.docs
    .map(serializeDoc)
    .sort((a, b) => String(b.triggeredAt || '').localeCompare(String(a.triggeredAt || '')));

  let latestCheckIn = checkIns[0] || null;
  if (latestCheckIn) {
    const matchedJourney = allJourneys.find((j) => j.id === latestCheckIn.journeyId);
    latestCheckIn = {
      ...latestCheckIn,
      journey: matchedJourney
        ? {
            originAddress: matchedJourney.originAddress,
            destinationAddress: matchedJourney.destinationAddress,
          }
        : null,
    };
  }

  const todayCheckInsCount = checkIns.filter((ci) => {
    const ts = serializeTimestamp(ci.triggeredAt);
    return ts && new Date(ts) >= startOfToday;
  }).length;

  const activeSos =
    emergencySnap.docs
      .map(serializeDoc)
      .sort((a, b) => String(b.triggeredAt || '').localeCompare(String(a.triggeredAt || '')))
      .find((e) => e.status === 'PENDING_UNDO' || e.status === 'ACTIVE') || null;

  return {
    activeJourney,
    contactsCount: contactsSnap.size,
    completedJourneysCount,
    recentJourneys,
    unreadNotificationsCount,
    recentNotifications,
    latestCheckIn,
    todayCheckInsCount,
    activeSos,
  };
}

async function deleteAccount(uid, dbOverride = null, authOverride = null) {
  const db = requireDb(dbOverride);
  const userRef = db.collection(COLLECTIONS.USERS).doc(uid);
  const settingsRef = db.collection(COLLECTIONS.USER_SETTINGS).doc(uid);
  const userSnap = await userRef.get();
  const hadUserDoc = userSnap.exists;

  if (hadUserDoc) {
    const now = new Date();
    await userRef.set(
      {
        deletionStatus: 'IN_PROGRESS',
        deletionRequestedAt: now,
        updatedAt: now,
      },
      { merge: true }
    );
  }

  const deletedCounts = {};
  let currentStep = 'sharedJourneys';

  try {
    // 1. Collect user's journey IDs to also catch any sharedJourneys linked only by journeyId
    const journeysQuery = db.collection(COLLECTIONS.JOURNEYS).where('userId', '==', uid);
    const journeysIdQuery =
      typeof journeysQuery.select === 'function' ? journeysQuery.select() : journeysQuery;
    const journeyIdSnap = await journeysIdQuery.get();
    const journeyIds = journeyIdSnap.docs.map((d) => d.id);

    // 2. Revoke & delete sharedJourneys first so live share links stop working immediately
    const sharedByOwner = await deleteQueryInBatches(
      db,
      db.collection(COLLECTIONS.SHARED_JOURNEYS).where('ownerUid', '==', uid)
    );
    let sharedTotal = sharedByOwner.deletedCount;

    for (let i = 0; i < journeyIds.length; i += 10) {
      const chunk = journeyIds.slice(i, i + 10);
      const byJourney = await deleteQueryInBatches(
        db,
        db.collection(COLLECTIONS.SHARED_JOURNEYS).where('journeyId', 'in', chunk)
      );
      sharedTotal += byJourney.deletedCount;
    }
    deletedCounts[COLLECTIONS.SHARED_JOURNEYS] = sharedTotal;

    // 3. Delete all remaining user-owned child collections in bounded 400-doc batches
    const orderedUserCollections = [
      COLLECTIONS.LOCATION_UPDATES,
      COLLECTIONS.SAFETY_CHECK_INS,
      COLLECTIONS.SAFETY_EVENTS,
      COLLECTIONS.EMERGENCY_EVENTS,
      COLLECTIONS.NOTIFICATIONS,
      COLLECTIONS.ESCALATION_TASKS,
      COLLECTIONS.JOURNEY_CONTACTS,
      COLLECTIONS.JOURNEYS,
      COLLECTIONS.EMERGENCY_CONTACTS,
    ];

    for (const col of orderedUserCollections) {
      currentStep = col;
      const res = await deleteQueryInBatches(
        db,
        db.collection(col).where('userId', '==', uid),
        { batchSize: 400 }
      );
      deletedCounts[col] = res.deletedCount;
    }

    // 4. Delete user settings document
    currentStep = COLLECTIONS.USER_SETTINGS;
    const settingsSnap = await settingsRef.get();
    if (settingsSnap.exists) {
      await settingsRef.delete();
      deletedCounts[COLLECTIONS.USER_SETTINGS] = 1;
    } else {
      deletedCounts[COLLECTIONS.USER_SETTINGS] = 0;
    }
  } catch (err) {
    if (typeof err?.deletedCount === 'number') {
      deletedCounts[currentStep] = (deletedCounts[currentStep] || 0) + err.deletedCount;
    }
    if (hadUserDoc) {
      await userRef
        .set(
          {
            deletionStatus: 'PARTIAL_FAILURE',
            failedCollection: currentStep,
            updatedAt: new Date(),
          },
          { merge: true }
        )
        .catch(() => {});
    }
    throw new AppError(
      'Account deletion did not complete across all collections. Please retry.',
      500,
      'ACCOUNT_DELETION_PARTIAL_FAILURE',
      {
        stage: 'firestore_cleanup',
        failedCollection: currentStep,
        deletedCounts,
      }
    );
  }

  // 5. Delete Firebase Auth user before removing root users/{uid} document so that
  // a failed Auth deletion keeps the account identifiable and retryable via DELETE /api/users/me,
  // while preventing stale Auth sessions from re-creating profiles in Firestore.
  let authDeleted = false;
  const adminAuth = getOptionalAdminAuth(authOverride);
  if (adminAuth) {
    try {
      await adminAuth.deleteUser(uid);
      authDeleted = true;
    } catch (err) {
      if (err?.code === 'auth/user-not-found') {
        authDeleted = true;
      } else {
        if (hadUserDoc) {
          await userRef
            .set(
              {
                deletionStatus: 'AUTH_DELETE_FAILED',
                updatedAt: new Date(),
              },
              { merge: true }
            )
            .catch(() => {});
        }
        throw new AppError(
          'Personal data was removed, but authentication removal failed. Please retry.',
          500,
          'ACCOUNT_DELETION_AUTH_FAILED',
          {
            stage: 'firebase_auth_delete',
            deletedCounts,
            authDeleted: false,
          }
        );
      }
    }
  }

  // 6. Remove root users/{uid} document last
  try {
    if (hadUserDoc || (await userRef.get()).exists) {
      await userRef.delete();
      deletedCounts[COLLECTIONS.USERS] = 1;
    } else {
      deletedCounts[COLLECTIONS.USERS] = 0;
    }
  } catch {
    // Firebase Auth user is already deleted so user cannot re-authenticate.
    // Scrub remaining PII fields best-effort and mark for unauthenticated background recovery.
    await userRef
      .set(
        {
          deletionStatus: 'ORPHANED_ROOT_PENDING_CLEANUP',
          authDeleted: true,
          fullName: '[Deleted Account]',
          email: '',
          phone: '',
          profilePhotoUrl: null,
          dateOfBirth: null,
          gender: null,
          fcmTokens: [],
          updatedAt: new Date(),
        },
        { merge: true }
      )
      .catch(() => {});

    throw new AppError(
      'Authentication account was deleted, but finalizing root user document removal failed.',
      500,
      'ACCOUNT_DELETION_PARTIAL_FAILURE',
      {
        stage: 'user_root_delete',
        deletedCounts,
        authDeleted,
        recoveryEligible: true,
      }
    );
  }

  return { deletedCounts, authDeleted };
}

/**
 * Recovers accounts where Firebase Auth deletion succeeded before the final
 * users/{uid} document deletion failed. Does not require the deleted user to re-authenticate.
 * Always verifies that the Firebase Auth user no longer exists before finalizing removal.
 */
async function recoverOrphanedAccountDeletions(dbOverride = null, authOverride = null) {
  const db = requireDb(dbOverride);
  const adminAuth = getOptionalAdminAuth(authOverride);
  const snap = await db
    .collection(COLLECTIONS.USERS)
    .where('deletionStatus', '==', 'ORPHANED_ROOT_PENDING_CLEANUP')
    .get();

  const recoveredUids = [];
  const failedUids = [];

  for (const docSnap of snap.docs) {
    const uid = docSnap.id;
    try {
      if (adminAuth) {
        let authStillExists = false;
        try {
          await adminAuth.getUser(uid);
          authStillExists = true;
        } catch (err) {
          if (err?.code !== 'auth/user-not-found') {
            throw err;
          }
        }
        if (authStillExists) {
          continue; // Never delete an account that still exists in Firebase Auth
        }
      }

      await deleteAccount(uid, db, adminAuth);
      recoveredUids.push(uid);
    } catch {
      failedUids.push(uid);
    }
  }

  return { recoveredUids, failedUids };
}

async function registerFcmToken(uid, token, dbOverride = null) {
  const db = requireDb(dbOverride);
  const userRef = db.collection(COLLECTIONS.USERS).doc(uid);

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(userRef);
    const existingTokens = snap.exists && Array.isArray(snap.data()?.fcmTokens)
      ? snap.data().fcmTokens
      : [];
    const nextTokens = [...new Set([...existingTokens, token])].slice(-10);
    tx.set(
      userRef,
      {
        fcmTokens: nextTokens,
        updatedAt: new Date(),
      },
      { merge: true }
    );
  });

  return { registered: true };
}

async function removeFcmToken(uid, token, dbOverride = null) {
  const db = requireDb(dbOverride);
  const userRef = db.collection(COLLECTIONS.USERS).doc(uid);

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(userRef);
    if (!snap.exists) return;
    const existingTokens = Array.isArray(snap.data()?.fcmTokens) ? snap.data().fcmTokens : [];
    tx.set(
      userRef,
      {
        fcmTokens: existingTokens.filter((t) => t !== token),
        updatedAt: new Date(),
      },
      { merge: true }
    );
  });

  return { removed: true };
}

module.exports = {
  getFullProfile,
  updateProfile,
  getDashboardSummary,
  deleteAccount,
  recoverOrphanedAccountDeletions,
  registerFcmToken,
  removeFcmToken,
};
