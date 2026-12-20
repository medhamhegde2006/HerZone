const { sendSuccess } = require('../utils/response');
const { fcmTokenSchema, updateProfileSchema } = require('../utils/validators');
const userService = require('../services/userService');

async function getProfile(req, res) {
  const user = await userService.getFullProfile(req.user.uid, {
    email: req.user.email,
    emailVerified: req.user.emailVerified,
    fullName: req.user.fullName,
  });

  return sendSuccess(res, {
    data: user,
  });
}

async function updateProfile(req, res) {
  const payload = updateProfileSchema.parse(req.body);
  const updated = await userService.updateProfile(req.user.uid, payload);

  return sendSuccess(res, {
    message: 'Profile updated successfully.',
    data: updated,
  });
}

async function getDashboardSummary(req, res) {
  const summary = await userService.getDashboardSummary(req.user.uid);
  return sendSuccess(res, {
    data: summary,
  });
}

async function deleteAccount(req, res) {
  await userService.deleteAccount(req.user.uid);
  return sendSuccess(res, {
    message: 'Your HerZone account and associated records have been permanently deleted.',
  });
}

async function registerFcmToken(req, res) {
  const { token } = fcmTokenSchema.parse(req.body);
  const result = await userService.registerFcmToken(req.user.uid, token);
  return sendSuccess(res, {
    message: 'Push notification token registered.',
    data: result,
  });
}

async function removeFcmToken(req, res) {
  const { token } = fcmTokenSchema.parse(req.body || {});
  const result = await userService.removeFcmToken(req.user.uid, token);
  return sendSuccess(res, {
    message: 'Push notification token removed.',
    data: result,
  });
}

module.exports = {
  getProfile,
  updateProfile,
  getDashboardSummary,
  deleteAccount,
  registerFcmToken,
  removeFcmToken,
};
