const { requireDb, serializeDoc, serializeValue } = require('../config/firestoreDb');
const {
  COLLECTIONS,
  deterministicCheckInEmergencyId,
} = require('../models/firestoreSchema');
const {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} = require('../utils/errors');
const {
  createAndEmitNotification,
  notifyEmergencyContacts,
  summarizeDeliveryStatus,
} = require('./notificationService');

const pendingUndoTimers = new Map();

async function getContactsForEmergency(db, userId, journeyId) {
  if (journeyId) {
    const jcSnap = await db
      .collection(COLLECTIONS.JOURNEY_CONTACTS)
      .where('journeyId', '==', journeyId)
      .where('userId', '==', userId)
      .get();

    if (jcSnap.empty) {
      return [];
    }

    const contactsSnap = await db
      .collection(COLLECTIONS.EMERGENCY_CONTACTS)
      .where('userId', '==', userId)
      .get();
    const byId = new Map(contactsSnap.docs.map((d) => [d.id, serializeDoc(d)]));
    return jcSnap.docs
      .map((d) => {
        const jc = serializeDoc(d);
        return byId.get(jc.contactId) || jc.contactSnapshot || null;
      })
      .filter(Boolean);
  }

  // Dashboard SOS (no active journey): target primary emergency contacts, falling back to all if none marked primary
  const snap = await db
    .collection(COLLECTIONS.EMERGENCY_CONTACTS)
    .where('userId', '==', userId)
    .get();

  const allContacts = snap.docs
    .map(serializeDoc)
    .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
  const primaryContacts = allContacts.filter((c) => Boolean(c.isPrimary));
  return primaryContacts.length > 0 ? primaryContacts : allContacts;
}

async function dispatchEmergencyNotifications(eventId, dbOverride = null) {
  const db = requireDb(dbOverride);
  const eventRef = db.collection(COLLECTIONS.EMERGENCY_EVENTS).doc(eventId);

  const claimResult = await db.runTransaction(async (tx) => {
    const snap = await tx.get(eventRef);
    if (!snap.exists) {
      throw new NotFoundError('Emergency event not found');
    }

    const ev = snap.data();
    if (ev.status === 'CANCELLED' || ev.status === 'RESOLVED' || ev.dispatchClaimed === true) {
      return { shouldDispatch: false, event: serializeDoc(snap) };
    }

    const journeyRef = ev.journeyId ? db.collection(COLLECTIONS.JOURNEYS).doc(ev.journeyId) : null;
    const sharedQuery = ev.journeyId
      ? db
          .collection(COLLECTIONS.SHARED_JOURNEYS)
          .where('journeyId', '==', ev.journeyId)
          .where('ownerUid', '==', ev.userId)
      : null;

    const [userSnap, journeySnap, sharedSnap] = await Promise.all([
      tx.get(db.collection(COLLECTIONS.USERS).doc(ev.userId)),
      journeyRef ? tx.get(journeyRef) : Promise.resolve(null),
      sharedQuery ? tx.get(sharedQuery) : Promise.resolve(null),
    ]);

    const now = new Date();
    tx.set(
      eventRef,
      {
        status: 'ACTIVE',
        dispatchClaimed: true,
        dispatchedAt: now,
        updatedAt: now,
      },
      { merge: true }
    );

    if (journeySnap && journeySnap.exists && journeySnap.data().status === 'ACTIVE') {
      tx.update(journeyRef, {
        status: 'EMERGENCY',
        riskLevel: 'CRITICAL',
        updatedAt: now,
      });
    }

    if (sharedSnap && !sharedSnap.empty) {
      for (const sDoc of sharedSnap.docs) {
        if (sDoc.data().revokedAt == null) {
          tx.update(sDoc.ref, {
            status: 'EMERGENCY',
            sharingActive: true,
            updatedAt: now,
          });
        }
      }
    }

    return {
      shouldDispatch: true,
      event: serializeValue({ id: eventId, ...ev, status: 'ACTIVE' }),
      user: userSnap.exists ? serializeDoc(userSnap) : { fullName: 'HerZone User', phone: '' },
      journey: journeySnap && journeySnap.exists ? serializeDoc(journeySnap) : null,
    };
  });

  if (!claimResult.shouldDispatch) {
    return claimResult.event;
  }

  const { event, user, journey } = claimResult;
  const contacts = await getContactsForEmergency(db, event.userId, event.journeyId);

  const coordsText =
    event.latitude != null && event.longitude != null
      ? `Coordinates: ${Number(event.latitude).toFixed(6)}, ${Number(event.longitude).toFixed(6)} (https://www.openstreetmap.org/?mlat=${event.latitude}&mlon=${event.longitude})`
      : 'Coordinates unavailable (location permission or signal unavailable)';

  const journeyText = journey
    ? `Journey: ${journey.originAddress} -> ${journey.destinationAddress}`
    : 'Triggered outside an active journey';

  const triggerLabel =
    event.triggerType === 'SOS_BUTTON'
      ? 'SOS Emergency Alert'
      : event.triggerType === 'CHECKIN_HELP_REQUESTED'
        ? 'Safety Check-in: Help Requested'
        : 'Safety Check-in: No Response Within 2 Minutes';

  const alertMessage = `[HerZone Alert] ${triggerLabel} for ${user.fullName || 'HerZone User'} (${user.phone || 'N/A'}). ${journeyText}. ${coordsText}.`;

  const deliveryLogs = await notifyEmergencyContacts({
    contacts,
    subject: `HerZone Urgent Safety Alert — ${user.fullName || 'HerZone User'}`,
    message: alertMessage,
  });

  const summaryStatus = summarizeDeliveryStatus(deliveryLogs);

  await eventRef.set(
    {
      status: 'ACTIVE',
      deliveryLogs: {
        contactsNotifiedCount: contacts.length,
        summaryStatus,
        attempts: deliveryLogs,
      },
      updatedAt: new Date(),
    },
    { merge: true }
  );

  await createAndEmitNotification(
    {
      userId: event.userId,
      journeyId: event.journeyId || null,
      emergencyEventId: event.id,
      checkInId: event.checkInId || null,
      type: 'EMERGENCY_ALERT_SENT',
      title: 'Emergency Alert Processed',
      message:
        contacts.length === 0
          ? 'No emergency contacts configured. Please add trusted contacts.'
          : summaryStatus === 'SENT'
            ? `Emergency alert emailed to ${contacts.length} trusted contact(s). Use manual SMS on your device to message them directly.`
            : `Emergency event recorded for ${contacts.length} trusted contact(s). Email status: ${summaryStatus}. Use manual SMS on your device to message them directly.`,
      deliveryChannel: 'MULTI_CHANNEL',
      deliveryStatus: summaryStatus,
      metadata: {
        contactsCount: contacts.length,
        summaryStatus,
      },
    },
    db
  );

  return serializeDoc(await eventRef.get());
}

async function triggerSos(
  {
    userId,
    journeyId = null,
    latitude = null,
    longitude = null,
    addressSnapshot = null,
    undoWindowSeconds = 5,
  },
  dbOverride = null
) {
  const db = requireDb(dbOverride);
  const now = new Date();
  const hasUndo = undoWindowSeconds > 0;
  const undoDeadlineAt = hasUndo ? new Date(now.getTime() + undoWindowSeconds * 1000) : null;

  const created = await db.runTransaction(async (tx) => {
    const userRef = db.collection(COLLECTIONS.USERS).doc(userId);
    const activeEventsQuery = db
      .collection(COLLECTIONS.EMERGENCY_EVENTS)
      .where('userId', '==', userId)
      .where('status', 'in', ['PENDING_UNDO', 'ACTIVE']);

    const explicitJourneyRef = journeyId ? db.collection(COLLECTIONS.JOURNEYS).doc(journeyId) : null;
    const activeJourneyQuery = !journeyId
      ? db
          .collection(COLLECTIONS.JOURNEYS)
          .where('userId', '==', userId)
          .where('status', 'in', ['ACTIVE', 'EMERGENCY'])
      : null;

    const [userSnap, activeEventsSnap, explicitJourneySnap, activeJourneySnap] = await Promise.all([
      tx.get(userRef),
      tx.get(activeEventsQuery),
      explicitJourneyRef ? tx.get(explicitJourneyRef) : Promise.resolve(null),
      activeJourneyQuery ? tx.get(activeJourneyQuery) : Promise.resolve(null),
    ]);

    if (!activeEventsSnap.empty) {
      throw new ConflictError('An emergency SOS alert is already active or pending confirmation.');
    }

    let resolvedJourneyId = null;
    let journeyData = null;

    if (explicitJourneySnap) {
      if (!explicitJourneySnap.exists || explicitJourneySnap.data().userId !== userId) {
        throw new NotFoundError('Journey not found for this user');
      }
      resolvedJourneyId = explicitJourneySnap.id;
      journeyData = explicitJourneySnap.data();
    } else if (activeJourneySnap && !activeJourneySnap.empty) {
      resolvedJourneyId = activeJourneySnap.docs[0].id;
      journeyData = activeJourneySnap.docs[0].data();
    }

    let lat = latitude;
    let lng = longitude;
    if ((lat == null || lng == null) && journeyData?.latestLocation) {
      lat = journeyData.latestLocation.latitude ?? null;
      lng = journeyData.latestLocation.longitude ?? null;
    }

    let sharedSnap = null;
    if (resolvedJourneyId && !hasUndo) {
      sharedSnap = await tx.get(
        db
          .collection(COLLECTIONS.SHARED_JOURNEYS)
          .where('journeyId', '==', resolvedJourneyId)
          .where('ownerUid', '==', userId)
      );
    }

    const eventRef = db.collection(COLLECTIONS.EMERGENCY_EVENTS).doc();
    const eventDoc = {
      userId,
      journeyId: resolvedJourneyId,
      checkInId: null,
      triggerType: 'SOS_BUTTON',
      status: hasUndo ? 'PENDING_UNDO' : 'ACTIVE',
      dispatchClaimed: false,
      latitude: lat,
      longitude: lng,
      addressSnapshot: addressSnapshot || null,
      undoDeadlineAt,
      deliveryLogs: null,
      triggeredAt: now,
      resolvedAt: null,
      updatedAt: now,
    };

    tx.set(eventRef, eventDoc);
    tx.set(userRef, { updatedAt: now }, { merge: true });

    if (resolvedJourneyId && !hasUndo && journeyData?.status === 'ACTIVE') {
      tx.update(db.collection(COLLECTIONS.JOURNEYS).doc(resolvedJourneyId), {
        status: 'EMERGENCY',
        riskLevel: 'CRITICAL',
        updatedAt: now,
      });
      if (sharedSnap && !sharedSnap.empty) {
        for (const sDoc of sharedSnap.docs) {
          if (sDoc.data().revokedAt == null) {
            tx.update(sDoc.ref, { status: 'EMERGENCY', sharingActive: true, updatedAt: now });
          }
        }
      }
    }

    return serializeValue({ id: eventRef.id, ...eventDoc });
  });

  await createAndEmitNotification(
    {
      userId,
      journeyId: created.journeyId,
      emergencyEventId: created.id,
      type: 'SOS_ACTIVATED',
      title: 'SOS Activated',
      message: hasUndo
        ? `Emergency SOS initiated. You have ${undoWindowSeconds}s to cancel if triggered accidentally.`
        : 'Emergency SOS activated. Notifying your trusted contacts.',
      deliveryChannel: 'IN_APP',
      deliveryStatus: 'DELIVERED',
    },
    db
  );

  if (hasUndo) {
    const timer = setTimeout(async () => {
      pendingUndoTimers.delete(created.id);
      try {
        const snap = await db.collection(COLLECTIONS.EMERGENCY_EVENTS).doc(created.id).get();
        if (snap.exists && snap.data().status === 'PENDING_UNDO') {
          await dispatchEmergencyNotifications(created.id, db);
        }
      } catch (err) {
        console.error('[SOS Undo Timer Error]', err);
      }
    }, undoWindowSeconds * 1000);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
    pendingUndoTimers.set(created.id, timer);
    return created;
  }

  return dispatchEmergencyNotifications(created.id, db);
}

async function cancelSos({ eventId, userId }, dbOverride = null) {
  const db = requireDb(dbOverride);
  const eventRef = db.collection(COLLECTIONS.EMERGENCY_EVENTS).doc(eventId);

  const updated = await db.runTransaction(async (tx) => {
    const snap = await tx.get(eventRef);
    if (!snap.exists) {
      throw new NotFoundError('Emergency event not found');
    }
    const existing = snap.data();
    if (existing.userId !== userId) {
      throw new ForbiddenError('You do not have permission to cancel this emergency event');
    }
    if (existing.status !== 'PENDING_UNDO') {
      throw new BadRequestError('Only pending SOS alerts within the undo window can be cancelled');
    }

    const now = new Date();
    tx.update(eventRef, {
      status: 'CANCELLED',
      resolvedAt: now,
      updatedAt: now,
    });

    return serializeValue({ id: eventId, ...existing, status: 'CANCELLED', resolvedAt: now });
  });

  const timer = pendingUndoTimers.get(eventId);
  if (timer) {
    clearTimeout(timer);
    pendingUndoTimers.delete(eventId);
  }

  return updated;
}

async function resolveSos({ eventId, userId }, dbOverride = null) {
  const db = requireDb(dbOverride);
  const eventRef = db.collection(COLLECTIONS.EMERGENCY_EVENTS).doc(eventId);

  const updated = await db.runTransaction(async (tx) => {
    const snap = await tx.get(eventRef);
    if (!snap.exists) {
      throw new NotFoundError('Emergency event not found');
    }
    const existing = snap.data();
    if (existing.userId !== userId) {
      throw new ForbiddenError('You do not have permission to resolve this emergency event');
    }

    const now = new Date();
    tx.update(eventRef, {
      status: 'RESOLVED',
      resolvedAt: now,
      updatedAt: now,
    });

    return serializeValue({ id: eventId, ...existing, status: 'RESOLVED', resolvedAt: now });
  });

  const timer = pendingUndoTimers.get(eventId);
  if (timer) {
    clearTimeout(timer);
    pendingUndoTimers.delete(eventId);
  }

  return updated;
}

async function escalateFromCheckIn({ checkIn, triggerType }, dbOverride = null) {
  const db = requireDb(dbOverride);
  const emergencyId = deterministicCheckInEmergencyId(checkIn.id);
  const emergencyRef = db.collection(COLLECTIONS.EMERGENCY_EVENTS).doc(emergencyId);

  await db.runTransaction(async (tx) => {
    const existingSnap = await tx.get(emergencyRef);
    if (existingSnap.exists) {
      return; // Idempotent at-most-once escalation
    }

    const journeyRef = checkIn.journeyId
      ? db.collection(COLLECTIONS.JOURNEYS).doc(checkIn.journeyId)
      : null;
    const journeySnap = journeyRef ? await tx.get(journeyRef) : null;
    const latestLoc = journeySnap && journeySnap.exists ? journeySnap.data().latestLocation || null : null;

    const now = new Date();
    tx.set(emergencyRef, {
      userId: checkIn.userId,
      journeyId: checkIn.journeyId || null,
      checkInId: checkIn.id,
      triggerType,
      status: 'ACTIVE',
      dispatchClaimed: false,
      latitude: latestLoc?.latitude ?? null,
      longitude: latestLoc?.longitude ?? null,
      deliveryLogs: null,
      triggeredAt: now,
      resolvedAt: null,
      updatedAt: now,
    });

    if (journeySnap && journeySnap.exists && journeySnap.data().status === 'ACTIVE') {
      tx.update(journeyRef, {
        status: 'EMERGENCY',
        riskLevel: 'CRITICAL',
        updatedAt: now,
      });
    }
  });

  return dispatchEmergencyNotifications(emergencyId, db);
}

async function listSosEvents(userId, dbOverride = null) {
  const db = requireDb(dbOverride);
  const snap = await db
    .collection(COLLECTIONS.EMERGENCY_EVENTS)
    .where('userId', '==', userId)
    .get();

  return snap.docs
    .map(serializeDoc)
    .sort((a, b) => String(b.triggeredAt || '').localeCompare(String(a.triggeredAt || '')))
    .slice(0, 30);
}

async function getSosEventById({ userId, eventId }, dbOverride = null) {
  const db = requireDb(dbOverride);
  const snap = await db.collection(COLLECTIONS.EMERGENCY_EVENTS).doc(eventId).get();
  if (!snap.exists || snap.data().userId !== userId) {
    throw new NotFoundError('Emergency event not found');
  }
  return serializeDoc(snap);
}

function clearAllPendingSosTimers() {
  for (const timer of pendingUndoTimers.values()) {
    clearTimeout(timer);
  }
  pendingUndoTimers.clear();
}

module.exports = {
  triggerSos,
  cancelSos,
  resolveSos,
  dispatchEmergencyNotifications,
  escalateFromCheckIn,
  listSosEvents,
  getSosEventById,
  clearAllPendingSosTimers,
};
