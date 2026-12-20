const { requireDb, serializeDoc } = require('../config/firestoreDb');
const {
  COLLECTIONS,
  buildEmergencyContactDocument,
} = require('../models/firestoreSchema');
const {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} = require('../utils/errors');

function normalizePhoneDigits(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  return digits.length > 10 ? digits.slice(-10) : digits;
}

function assertNotSelfContact(userData, payload) {
  if (!userData) return;
  const userEmail = String(userData.email || '').trim().toLowerCase();
  const contactEmail = String(payload.email || '').trim().toLowerCase();
  if (userEmail && contactEmail && userEmail === contactEmail) {
    throw new BadRequestError(
      'You cannot add your own account email as an emergency contact. Please enter a trusted contact instead.'
    );
  }

  const userPhone = normalizePhoneDigits(userData.phone);
  const contactPhone = normalizePhoneDigits(payload.phone);
  if (userPhone && contactPhone && userPhone === contactPhone) {
    throw new BadRequestError(
      'You cannot add your own phone number as an emergency contact. Please enter a trusted contact instead.'
    );
  }
}

async function listContacts({ userId, search = '' }, dbOverride = null) {
  const db = requireDb(dbOverride);
  const snap = await db
    .collection(COLLECTIONS.EMERGENCY_CONTACTS)
    .where('userId', '==', userId)
    .get();

  let contacts = snap.docs.map(serializeDoc);

  const q = search.trim().toLowerCase();
  if (q) {
    contacts = contacts.filter(
      (c) =>
        (c.name || '').toLowerCase().includes(q) ||
        (c.relationship || '').toLowerCase().includes(q) ||
        (c.phone || '').toLowerCase().includes(q)
    );
  }

  contacts.sort((a, b) => {
    if (Boolean(a.isPrimary) !== Boolean(b.isPrimary)) {
      return a.isPrimary ? -1 : 1;
    }
    return String(a.createdAt || '').localeCompare(String(b.createdAt || ''));
  });

  return contacts;
}

async function createContact({ userId, payload }, dbOverride = null) {
  const db = requireDb(dbOverride);
  const contactsCol = db.collection(COLLECTIONS.EMERGENCY_CONTACTS);
  const userRef = db.collection(COLLECTIONS.USERS).doc(userId);
  const newRef = contactsCol.doc();

  const created = await db.runTransaction(async (tx) => {
    const now = new Date();
    const primaryQuery = contactsCol
      .where('userId', '==', userId)
      .where('isPrimary', '==', true);

    const [userSnap, primarySnap] = await Promise.all([
      tx.get(userRef),
      payload.isPrimary ? tx.get(primaryQuery) : Promise.resolve(null),
    ]);

    assertNotSelfContact(userSnap.exists ? userSnap.data() : null, payload);

    if (payload.isPrimary && primarySnap) {
      for (const doc of primarySnap.docs) {
        tx.update(doc.ref, { isPrimary: false, updatedAt: now });
      }
      tx.set(
        userRef,
        {
          primaryContactId: newRef.id,
          updatedAt: now,
        },
        { merge: true }
      );
    } else if (userSnap.exists) {
      tx.set(userRef, { updatedAt: now }, { merge: true });
    }

    const docData = buildEmergencyContactDocument({
      userId,
      name: payload.name,
      phone: payload.phone,
      relationship: payload.relationship,
      email: payload.email || null,
      isPrimary: Boolean(payload.isPrimary),
      now,
    });

    tx.set(newRef, docData);
    return { id: newRef.id, ...docData };
  });

  return {
    ...created,
    createdAt: created.createdAt.toISOString(),
    updatedAt: created.updatedAt.toISOString(),
  };
}

async function updateContact({ userId, contactId, payload }, dbOverride = null) {
  const db = requireDb(dbOverride);
  const contactsCol = db.collection(COLLECTIONS.EMERGENCY_CONTACTS);
  const contactRef = contactsCol.doc(contactId);
  const userRef = db.collection(COLLECTIONS.USERS).doc(userId);

  const updated = await db.runTransaction(async (tx) => {
    const primaryQuery = contactsCol
      .where('userId', '==', userId)
      .where('isPrimary', '==', true);
    const activeJourneysQuery = db
      .collection(COLLECTIONS.JOURNEYS)
      .where('userId', '==', userId)
      .where('status', 'in', ['ACTIVE', 'EMERGENCY']);
    const jcQuery = db
      .collection(COLLECTIONS.JOURNEY_CONTACTS)
      .where('userId', '==', userId)
      .where('contactId', '==', contactId);

    const [snap, userSnap, primarySnap, activeJourneysSnap, jcSnap] = await Promise.all([
      tx.get(contactRef),
      tx.get(userRef),
      payload.isPrimary ? tx.get(primaryQuery) : Promise.resolve(null),
      tx.get(activeJourneysQuery),
      tx.get(jcQuery),
    ]);

    if (!snap.exists) {
      throw new NotFoundError('Emergency contact not found');
    }

    const existing = snap.data();
    if (existing.userId !== userId) {
      throw new ForbiddenError('You do not have permission to update this emergency contact');
    }

    assertNotSelfContact(userSnap.exists ? userSnap.data() : null, payload);

    const now = new Date();
    if (payload.isPrimary && primarySnap) {
      for (const doc of primarySnap.docs) {
        if (doc.id !== contactId) {
          tx.update(doc.ref, { isPrimary: false, updatedAt: now });
        }
      }
      tx.set(
        userRef,
        {
          primaryContactId: contactId,
          updatedAt: now,
        },
        { merge: true }
      );
    } else if (
      payload.isPrimary === false &&
      userSnap.exists &&
      userSnap.data()?.primaryContactId === contactId
    ) {
      tx.set(
        userRef,
        {
          primaryContactId: null,
          updatedAt: now,
        },
        { merge: true }
      );
    }

    const updates = {
      name: payload.name,
      nameLower: payload.name.toLowerCase(),
      phone: payload.phone,
      relationship: payload.relationship,
      relationshipLower: payload.relationship.toLowerCase(),
      email: payload.email || null,
      isPrimary: Boolean(payload.isPrimary),
      updatedAt: now,
    };

    tx.set(contactRef, updates, { merge: true });

    // Sync contactSnapshot on ACTIVE / EMERGENCY journeys while preserving historical snapshots
    const activeJourneyIds = new Set(activeJourneysSnap.docs.map((d) => d.id));
    if (activeJourneyIds.size > 0 && jcSnap) {
      const updatedSnapshot = {
        id: contactId,
        name: updates.name,
        phone: updates.phone,
        relationship: updates.relationship,
        email: updates.email,
      };
      for (const jcDoc of jcSnap.docs) {
        if (activeJourneyIds.has(jcDoc.data().journeyId)) {
          tx.update(jcDoc.ref, { contactSnapshot: updatedSnapshot });
        }
      }
    }

    return {
      id: contactId,
      ...existing,
      ...updates,
      createdAt:
        typeof existing.createdAt?.toDate === 'function'
          ? existing.createdAt.toDate().toISOString()
          : existing.createdAt instanceof Date
            ? existing.createdAt.toISOString()
            : existing.createdAt,
      updatedAt: now.toISOString(),
    };
  });

  return updated;
}

async function deleteContact({ userId, contactId }, dbOverride = null) {
  const db = requireDb(dbOverride);
  const contactRef = db.collection(COLLECTIONS.EMERGENCY_CONTACTS).doc(contactId);
  const userRef = db.collection(COLLECTIONS.USERS).doc(userId);

  await db.runTransaction(async (tx) => {
    const activeJourneysQuery = db
      .collection(COLLECTIONS.JOURNEYS)
      .where('userId', '==', userId)
      .where('status', 'in', ['ACTIVE', 'EMERGENCY']);

    const [userSnap, snap, activeJourneysSnap] = await Promise.all([
      tx.get(userRef),
      tx.get(contactRef),
      tx.get(activeJourneysQuery),
    ]);

    if (!snap.exists) {
      throw new NotFoundError('Emergency contact not found');
    }
    if (snap.data().userId !== userId) {
      throw new ForbiddenError('You do not have permission to delete this emergency contact');
    }

    const inActiveWorkflow = activeJourneysSnap.docs.some((d) => {
      const selected = d.data().selectedContactIds || [];
      return selected.includes(contactId);
    });

    if (inActiveWorkflow) {
      throw new ConflictError(
        'Cannot delete this contact while they are selected for an active or emergency journey.'
      );
    }

    const now = new Date();
    tx.delete(contactRef);

    // Touch users/{uid} inside transaction so concurrent startJourney requests
    // referencing this contact serialize cleanly and see its deletion.
    // Historical journeyContacts documents and contactSnapshots are preserved for audit history
    // and cleaned up when the user deletes their account.
    const userUpdates = { updatedAt: now };
    if (userSnap.exists && userSnap.data()?.primaryContactId === contactId) {
      userUpdates.primaryContactId = null;
    }
    tx.set(userRef, userUpdates, { merge: true });
  });
}

module.exports = {
  listContacts,
  createContact,
  updateContact,
  deleteContact,
};
