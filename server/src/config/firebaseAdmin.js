const fs = require('fs');
const path = require('path');
const {
  applicationDefault,
  cert,
  getApp,
  getApps,
  initializeApp,
} = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore } = require('firebase-admin/firestore');
const { getMessaging } = require('firebase-admin/messaging');

function normalizePrivateKey(rawKey) {
  if (!rawKey || typeof rawKey !== 'string') return '';
  return rawKey.replace(/\\n/g, '\n');
}

function resolveCredentialsFilePath(rawPath) {
  if (!rawPath || typeof rawPath !== 'string') return null;
  const trimmed = rawPath.trim();
  if (!trimmed) return null;
  if (fs.existsSync(trimmed)) return path.resolve(trimmed);
  const serverRelative = path.resolve(__dirname, '../../', trimmed);
  if (fs.existsSync(serverRelative)) return serverRelative;
  return null;
}

function getFirebaseAdminConfigStatus() {
  const projectId = process.env.FIREBASE_PROJECT_ID || process.env.GCLOUD_PROJECT || '';
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL || '';
  const privateKey = normalizePrivateKey(process.env.FIREBASE_PRIVATE_KEY || '');
  const rawAdcPath = process.env.GOOGLE_APPLICATION_CREDENTIALS || '';
  const resolvedAdcPath = resolveCredentialsFilePath(rawAdcPath);
  const usingEmulators = Boolean(
    process.env.FIRESTORE_EMULATOR_HOST || process.env.FIREBASE_AUTH_EMULATOR_HOST
  );

  const hasServiceAccount = Boolean(projectId && clientEmail && privateKey);
  const hasValidAdcFile = Boolean(resolvedAdcPath);
  const configured = hasServiceAccount || hasValidAdcFile || (usingEmulators && Boolean(projectId));

  let mode = 'UNCONFIGURED';
  if (hasServiceAccount) mode = 'SERVICE_ACCOUNT_ENV';
  else if (hasValidAdcFile) mode = 'APPLICATION_DEFAULT_CREDENTIALS';
  else if (usingEmulators && projectId) mode = 'EMULATOR';

  return {
    configured,
    mode,
    projectId: projectId || null,
    usingEmulators,
    adcPathConfigured: Boolean(rawAdcPath.trim()),
    adcFileExists: hasValidAdcFile,
  };
}

let initializedApp = null;

function initializeFirebaseAdmin() {
  if (initializedApp) return initializedApp;

  const existingApps = getApps();
  if (existingApps.length > 0) {
    initializedApp = getApp();
    return initializedApp;
  }

  const status = getFirebaseAdminConfigStatus();
  if (!status.configured) {
    return null;
  }

  const projectId = process.env.FIREBASE_PROJECT_ID || process.env.GCLOUD_PROJECT;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey = normalizePrivateKey(process.env.FIREBASE_PRIVATE_KEY);

  if (projectId && clientEmail && privateKey) {
    initializedApp = initializeApp({
      credential: cert({
        projectId,
        clientEmail,
        privateKey,
      }),
      projectId,
    });
  } else if (status.mode === 'APPLICATION_DEFAULT_CREDENTIALS') {
    const resolvedAdcPath = resolveCredentialsFilePath(process.env.GOOGLE_APPLICATION_CREDENTIALS);
    if (resolvedAdcPath) {
      process.env.GOOGLE_APPLICATION_CREDENTIALS = resolvedAdcPath;
    }
    initializedApp = initializeApp({
      credential: applicationDefault(),
      ...(projectId ? { projectId } : {}),
    });
  } else {
    // Emulator mode: avoid slow GCE metadata lookup timeouts on local dev machines
    if (!process.env.METADATA_SERVER_DETECTION) {
      process.env.METADATA_SERVER_DETECTION = 'none';
    }
    initializedApp = initializeApp({ projectId });
  }

  return initializedApp;
}

function getAdminAuth() {
  const app = initializeFirebaseAdmin();
  return app ? getAuth(app) : null;
}

function getFirestoreDb() {
  const app = initializeFirebaseAdmin();
  return app ? getFirestore(app) : null;
}

function getMessagingClient() {
  const app = initializeFirebaseAdmin();
  return app ? getMessaging(app) : null;
}

function resetFirebaseAdminForTests() {
  initializedApp = null;
}

module.exports = {
  normalizePrivateKey,
  resolveCredentialsFilePath,
  getFirebaseAdminConfigStatus,
  initializeFirebaseAdmin,
  getAdminAuth,
  getFirestoreDb,
  getMessagingClient,
  resetFirebaseAdminForTests,
};
