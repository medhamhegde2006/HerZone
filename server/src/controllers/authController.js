const { sendSuccess } = require('../utils/response');
const { syncProfileSchema, updateProfileSchema } = require('../utils/validators');
const { getAdminAuth } = require('../config/firebaseAdmin');
const firebaseAuthService = require('../services/firebaseAuthService');
const userService = require('../services/userService');

async function syncProfile(req, res) {
  const payload = syncProfileSchema.parse(req.body || {});
  const profile = await firebaseAuthService.syncUserProfile({
    uid: req.user.uid,
    email: req.user.email,
    emailVerified: req.user.emailVerified,
    fullName: payload.fullName || req.user.fullName,
    phone: payload.phone || '',
  });
  return sendSuccess(res, {
    status: 200,
    message: 'User profile synchronized in Firestore.',
    data: profile,
  });
}

async function getSession(req, res) {
  const profile = await userService.getFullProfile(req.user.uid, {
    email: req.user.email,
    emailVerified: req.user.emailVerified,
    fullName: req.user.fullName,
  });
  return sendSuccess(res, {
    status: 200,
    message: 'Authenticated session active.',
    data: profile,
  });
}

async function updateFirebaseProfile(req, res) {
  const payload = updateProfileSchema.parse(req.body);
  await userService.updateProfile(req.user.uid, payload);
  const fullProfile = await userService.getFullProfile(req.user.uid);
  return sendSuccess(res, {
    status: 200,
    message: 'Profile updated successfully.',
    data: fullProfile,
  });
}

async function logout(req, res) {
  const adminAuth = getAdminAuth();
  if (adminAuth && req.user?.uid) {
    try {
      await adminAuth.revokeRefreshTokens(req.user.uid);
    } catch {
      // Ignore revocation failure in emulator/offline conditions
    }
  }
  return sendSuccess(res, {
    status: 200,
    message: 'Logged out successfully.',
  });
}

module.exports = {
  syncProfile,
  getSession,
  updateFirebaseProfile,
  logout,
};
