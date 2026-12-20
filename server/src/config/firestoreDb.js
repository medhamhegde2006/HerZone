const { getAdminAuth, getFirestoreDb } = require('./firebaseAdmin');
const { ServiceUnavailableError } = require('../utils/errors');

function requireDb(dbOverride = null) {
  const db = dbOverride || getFirestoreDb();
  if (!db) {
    throw new ServiceUnavailableError(
      'Cloud Firestore is not configured on the server. Configure Firebase Admin credentials or Emulator Suite in server/.env.'
    );
  }
  return db;
}

function getOptionalAdminAuth(authOverride = null) {
  return authOverride || getAdminAuth();
}

function serializeTimestamp(val) {
  if (!val) return null;
  if (typeof val.toDate === 'function') return val.toDate().toISOString();
  if (val instanceof Date) return val.toISOString();
  return val;
}

function serializeValue(val) {
  if (val === null || val === undefined) return val;
  if (typeof val?.toDate === 'function' || val instanceof Date) {
    return serializeTimestamp(val);
  }
  if (Array.isArray(val)) {
    return val.map(serializeValue);
  }
  if (typeof val === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      out[k] = serializeValue(v);
    }
    return out;
  }
  return val;
}

function serializeDoc(docSnap) {
  if (!docSnap || !docSnap.exists) return null;
  const data = serializeValue(docSnap.data());
  return {
    id: docSnap.id,
    ...data,
  };
}

/**
 * Deletes an array of Firestore DocumentReferences safely in batches of 450
 * (respecting Firestore's 500 operations-per-batch limit).
 */
async function commitBatchDelete(db, refs = []) {
  if (!refs.length) return 0;
  const CHUNK_SIZE = 450;
  let deleted = 0;

  for (let i = 0; i < refs.length; i += CHUNK_SIZE) {
    const chunk = refs.slice(i, i + CHUNK_SIZE);
    const batch = db.batch();
    for (const ref of chunk) {
      batch.delete(ref);
    }
    try {
      await batch.commit();
      deleted += chunk.length;
    } catch (err) {
      err.deletedCount = deleted;
      err.totalRequested = refs.length;
      throw err;
    }
  }

  return deleted;
}

/**
 * Deletes all documents matching a Firestore query using bounded pagination
 * so arbitrarily large collections stay under Firestore's 500-op WriteBatch limit
 * and never load unbounded document sets into memory at once.
 */
async function deleteQueryInBatches(db, baseQuery, { batchSize = 400 } = {}) {
  let deletedCount = 0;

  while (true) {
    const limited = typeof baseQuery.limit === 'function' ? baseQuery.limit(batchSize) : baseQuery;
    const projected = typeof limited.select === 'function' ? limited.select() : limited;
    const snap = await projected.get();

    if (!snap || snap.empty || !snap.docs.length) {
      break;
    }

    const batch = db.batch();
    for (const doc of snap.docs) {
      batch.delete(doc.ref);
    }

    try {
      await batch.commit();
      deletedCount += snap.docs.length;
    } catch (err) {
      err.deletedCount = deletedCount;
      throw err;
    }

    if (typeof baseQuery.limit !== 'function' || snap.docs.length < batchSize) {
      break;
    }
  }

  return { deletedCount };
}

module.exports = {
  requireDb,
  getOptionalAdminAuth,
  serializeTimestamp,
  serializeValue,
  serializeDoc,
  commitBatchDelete,
  deleteQueryInBatches,
};
