const { sendSuccess } = require('../utils/response');
const { checkInResponseSchema } = require('../utils/validators');
const checkInService = require('../services/checkInService');

async function listMyCheckIns(req, res) {
  const checkIns = await checkInService.listCheckInsForUser(req.user.uid);
  return sendSuccess(res, {
    data: checkIns,
    meta: { serverTime: new Date().toISOString() },
  });
}

async function getPendingCheckIn(req, res) {
  const pending = await checkInService.getPendingCheckInForUser(req.user.uid);
  return sendSuccess(res, {
    data: pending,
    meta: { serverTime: new Date().toISOString() },
  });
}

async function triggerManualCheckIn(req, res) {
  const checkIn = await checkInService.triggerCheckIn({
    journeyId: req.params.journeyId,
    userId: req.user.uid,
    reason: 'MANUAL',
    promptMessage: 'Are you safe?',
  });

  return sendSuccess(res, {
    status: 201,
    message: checkIn ? 'Safety check-in triggered.' : 'No active journey found for check-in.',
    data: checkIn,
    meta: { serverTime: new Date().toISOString() },
  });
}

async function respond(req, res) {
  const { response } = checkInResponseSchema.parse(req.body);
  const result = await checkInService.respondToCheckIn({
    checkInId: req.params.id,
    userId: req.user.uid,
    response,
  });

  return sendSuccess(res, {
    message:
      response === 'SAFE'
        ? 'Thank you. Your safety confirmation has been recorded.'
        : 'Help request recorded. Emergency notifications are being processed.',
    data: result,
  });
}

module.exports = {
  listMyCheckIns,
  getPendingCheckIn,
  triggerManualCheckIn,
  respond,
};
