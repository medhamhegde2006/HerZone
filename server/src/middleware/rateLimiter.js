const rateLimit = require('express-rate-limit');

const isTest = process.env.NODE_ENV === 'test';

function buildRateLimitHandler(code, message) {
  return (_req, res, _next, options) => {
    const retryAfterSec = Math.max(1, Math.ceil((options.windowMs || 60000) / 1000));
    if (!res.getHeader('Retry-After')) {
      res.setHeader('Retry-After', String(retryAfterSec));
    }
    res.status(options.statusCode || 429).json({
      success: false,
      code,
      message,
      retryAfterSeconds: retryAfterSec,
    });
  };
}

function userOrIpKey(prefix) {
  return (req) => {
    if (req.user?.uid) {
      return `${prefix}:uid:${req.user.uid}`;
    }
    return `${prefix}:ip:${req.ip || 'unknown'}`;
  };
}

// Global unauthenticated + baseline IP safety net
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isTest ? 10000 : 1000,
  standardHeaders: true,
  legacyHeaders: false,
  handler: buildRateLimitHandler(
    'RATE_LIMIT_EXCEEDED',
    'Too many requests from this network. Please slow down and try again shortly.'
  ),
});

// Per-user general API quota (isolated by verified Firebase UID after requireAuth)
const userApiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isTest ? 10000 : 400,
  keyGenerator: userOrIpKey('api'),
  standardHeaders: true,
  legacyHeaders: false,
  handler: buildRateLimitHandler(
    'RATE_LIMIT_EXCEEDED',
    'Too many requests. Please slow down and try again shortly.'
  ),
});

// Dedicated quota for continuous active-journey GPS location updates
const telemetryLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isTest ? 10000 : 300,
  keyGenerator: userOrIpKey('loc'),
  standardHeaders: true,
  legacyHeaders: false,
  handler: buildRateLimitHandler(
    'TELEMETRY_RATE_LIMIT_EXCEEDED',
    'Location updates are arriving too frequently. Throttling automatically.'
  ),
});

// Dedicated quota for token-gated trusted contact shared views
const sharedViewLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isTest ? 10000 : 180,
  standardHeaders: true,
  legacyHeaders: false,
  handler: buildRateLimitHandler(
    'SHARED_VIEW_RATE_LIMIT',
    'Too many shared-journey refreshes. Please wait a moment.'
  ),
});

// Auth endpoint protection (per-IP / per-UID)
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isTest ? 1000 : 80,
  keyGenerator: userOrIpKey('auth'),
  standardHeaders: true,
  legacyHeaders: false,
  handler: buildRateLimitHandler(
    'AUTH_RATE_LIMIT_EXCEEDED',
    'Too many authentication attempts. Please wait a moment and try again.'
  ),
});

// Dedicated quota for OpenRouteService geocoding & routing endpoints
const mapsLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isTest ? 10000 : 180,
  keyGenerator: userOrIpKey('maps'),
  standardHeaders: true,
  legacyHeaders: false,
  handler: buildRateLimitHandler(
    'MAPS_RATE_LIMIT_EXCEEDED',
    'Too many map search or route requests. Please wait a moment and try again.'
  ),
});

module.exports = {
  apiLimiter,
  userApiLimiter,
  telemetryLimiter,
  sharedViewLimiter,
  authLimiter,
  mapsLimiter,
};
