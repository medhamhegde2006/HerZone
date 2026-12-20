const { sendSuccess } = require('../utils/response');
const { updateSettingsSchema } = require('../utils/validators');
const settingsService = require('../services/settingsService');

async function getSettings(req, res) {
  const data = await settingsService.getSettings(req.user.uid);
  return sendSuccess(res, { data });
}

async function updateSettings(req, res) {
  const payload = updateSettingsSchema.parse(req.body);
  const settings = await settingsService.updateSettings(req.user.uid, payload);

  return sendSuccess(res, {
    message: 'Settings saved successfully.',
    data: settings,
  });
}

async function clearLocationHistory(req, res) {
  const result = await settingsService.clearLocationHistory(req.user.uid);
  return sendSuccess(res, {
    message: `Cleared ${result.deletedCount} stored coordinate record(s) from past journeys.`,
    data: result,
  });
}

module.exports = {
  getSettings,
  updateSettings,
  clearLocationHistory,
};
