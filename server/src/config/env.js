const dotenv = require('dotenv');
const path = require('path');

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const { getFirebaseAdminConfigStatus } = require('./firebaseAdmin');

function normalizeOrigin(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    return parsed.origin;
  } catch {
    return trimmed;
  }
}

function parseCorsOrigins() {
  const rawList = [process.env.FRONTEND_URL || '', process.env.CORS_ORIGINS || '']
    .join(',')
    .split(',')
    .map(normalizeOrigin)
    .filter(Boolean);

  if (rawList.length === 0) {
    return ['http://localhost:5173'];
  }
  return [...new Set(rawList)];
}

function validateEnv() {
  const firebaseStatus = getFirebaseAdminConfigStatus();
  if (!firebaseStatus.configured && process.env.NODE_ENV !== 'test') {
    console.warn(
      '[HerZone Warning] Firebase Admin SDK is not configured yet. Protected API routes will return 503 until GOOGLE_APPLICATION_CREDENTIALS or Firebase Admin env vars are set.'
    );
  }
  if (process.env.NODE_ENV === 'production') {
    if (!process.env.FRONTEND_URL) {
      console.warn('[HerZone Warning] FRONTEND_URL is not set in production; CORS defaults to localhost.');
    }
    if (!process.env.ORS_API_KEY) {
      console.warn('[HerZone Warning] ORS_API_KEY is not set; OpenRouteService map endpoints will return 503.');
    }
    if (!process.env.FIREBASE_TASK_SECRET) {
      console.warn('[HerZone Warning] FIREBASE_TASK_SECRET is not set; /api/internal routes are disabled.');
    }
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
  const corsOrigins = parseCorsOrigins();
  const rawIntervalMs = Number(process.env.CHECKIN_SCHEDULER_INTERVAL_MS || 30000);
  const checkInSchedulerIntervalMs =
    process.env.NODE_ENV === 'test'
      ? rawIntervalMs
      : Math.max(10000, Number.isFinite(rawIntervalMs) ? rawIntervalMs : 30000);

  return {
    nodeEnv: process.env.NODE_ENV || 'development',
    port: Number(process.env.PORT || 5000),
    frontendUrl: corsOrigins[0],
    corsOrigins,
    checkInDeadlineMs: Number(process.env.CHECKIN_DEADLINE_MS || 120000),
    checkInSchedulerIntervalMs,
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
  normalizeOrigin,
  parseCorsOrigins,
  validateEnv,
  getConfig,
};
