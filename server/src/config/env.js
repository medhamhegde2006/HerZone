const dotenv = require('dotenv');
const path = require('path');

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const { getFirebaseAdminConfigStatus } = require('./firebaseAdmin');

function validateEnv() {
  const firebaseStatus = getFirebaseAdminConfigStatus();
  if (!firebaseStatus.configured && process.env.NODE_ENV !== 'test') {
    console.warn(
      '[HerZone Warning] Firebase Admin SDK is not configured yet. Protected API routes will return 503 until GOOGLE_APPLICATION_CREDENTIALS or Firebase Admin env vars are set.'
    );
  }
  return {
    valid: true,
    firebaseConfigured: firebaseStatus.configured,
    firebaseMode: firebaseStatus.mode,
    missing: [],
    message: firebaseStatus.configured ? 'OK' : 'Firebase Admin SDK pending configuration',
  };
}

function getConfig() {
  return {
    nodeEnv: process.env.NODE_ENV || 'development',
    port: Number(process.env.PORT || 5000),
    frontendUrl: process.env.FRONTEND_URL || 'http://localhost:5173',
    checkInDeadlineMs: Number(process.env.CHECKIN_DEADLINE_MS || 120000),
    checkInSchedulerIntervalMs: Number(process.env.CHECKIN_SCHEDULER_INTERVAL_MS || 5000),
    routeDeviationThresholdMeters: Number(process.env.ROUTE_DEVIATION_THRESHOLD_MINUTES || process.env.ROUTE_DEVIATION_THRESHOLD_METERS || 500),
    unexpectedStopDurationMinutes: Number(process.env.UNEXPECTED_STOP_DURATION_MINUTES || 5),
    unexpectedStopRadiusMeters: Number(process.env.UNEXPECTED_STOP_RADIUS_METERS || 50),
    smtp: {
      host: process.env.SMTP_HOST || '',
      port: Number(process.env.SMTP_PORT || 587),
      secure: process.env.SMTP_SECURE === 'true',
      user: process.env.SMTP_USER || '',
      pass: process.env.SMTP_PASS || '',
      from: process.env.SMTP_FROM || 'HerZone Safety <no-reply@herzone.local>',
    },
    orsApiKey: (process.env.ORS_API_KEY || '').trim(),
  };
}

module.exports = {
  validateEnv,
  getConfig,
};
