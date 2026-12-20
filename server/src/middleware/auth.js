const {
  getAdminAuth,
  getFirebaseAdminConfigStatus,
} = require('../config/firebaseAdmin');
const { ServiceUnavailableError, UnauthorizedError } = require('../utils/errors');

async function verifyFirebaseIdToken(token, adminAuthOverride = null) {
  if (!token) {
    throw new UnauthorizedError('Authentication token is missing');
  }

  const adminAuth = adminAuthOverride || getAdminAuth();
  if (!adminAuth) {
    throw new ServiceUnavailableError(
      'Firebase Admin SDK is not configured on the server. Configure GOOGLE_APPLICATION_CREDENTIALS or Firebase Emulator variables.'
    );
  }

  const { usingEmulators } = getFirebaseAdminConfigStatus();
  const checkRevoked = !usingEmulators;

  let decoded;
  try {
    decoded = await adminAuth.verifyIdToken(token, checkRevoked);
  } catch (err) {
    const code = err?.code || '';
    if (code === 'auth/id-token-expired') {
      throw new UnauthorizedError('Session expired. Please sign in again.');
    }
    if (code === 'auth/id-token-revoked') {
      throw new UnauthorizedError('Session has been revoked. Please sign in again.');
    }
    throw new UnauthorizedError('Invalid Firebase authentication token');
  }

  if (!decoded?.uid) {
    throw new UnauthorizedError('Verified token does not contain a valid Firebase UID');
  }

  return {
    uid: decoded.uid,
    id: decoded.uid,
    email: decoded.email || '',
    emailVerified: Boolean(decoded.email_verified),
    fullName: decoded.name || '',
  };
}

function createAuthMiddleware(adminAuthOverride = null) {
  return async function requireAuth(req, _res, next) {
    try {
      const authHeader = req.headers.authorization || '';
      const [scheme, token] = authHeader.split(' ');

      if (scheme !== 'Bearer' || !token) {
        return next(new UnauthorizedError('Authorization Bearer token is required'));
      }

      const user = await verifyFirebaseIdToken(token, adminAuthOverride);
      req.user = user;
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

const requireAuth = createAuthMiddleware();

module.exports = {
  requireAuth,
  createAuthMiddleware,
  verifyFirebaseIdToken,
};
