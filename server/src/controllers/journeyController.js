const { sendSuccess } = require('../utils/response');
const { createJourneySchema, stopJourneySchema } = require('../utils/validators');
const journeyService = require('../services/journeyService');

async function start(req, res) {
  const payload = createJourneySchema.parse(req.body);
  const result = await journeyService.startJourney({
    userId: req.user.uid,
    payload,
  });
  return sendSuccess(res, {
    status: 201,
    message: 'Journey started and location sharing is now active.',
    data: result.journey,
    meta: { contactNotificationLogs: result.contactNotificationLogs },
  });
}

async function getActive(req, res) {
  const journey = await journeyService.getActiveJourney(req.user.uid);
  return sendSuccess(res, { data: journey });
}

async function stop(req, res) {
  const { status } = stopJourneySchema.parse(req.body || {});
  const journey = await journeyService.stopJourney({
    userId: req.user.uid,
    journeyId: req.params.id,
    status,
  });
  return sendSuccess(res, {
    message: 'Journey stopped and location sharing has ended.',
    data: journey,
  });
}

async function list(req, res) {
  const { status, search, dateRange } = req.query;
  const result = await journeyService.listJourneys({
    userId: req.user.uid,
    status,
    search,
    dateRange,
  });
  return sendSuccess(res, {
    data: result.journeys,
    meta: { summary: result.summary },
  });
}

async function getById(req, res) {
  const journey = await journeyService.getJourneyById({
    userId: req.user.uid,
    journeyId: req.params.id,
  });
  return sendSuccess(res, { data: journey });
}

async function revokeShare(req, res) {
  const revoked = await journeyService.revokeShareLink({
    userId: req.user.uid,
    journeyId: req.params.id,
    shareToken: req.params.shareToken,
  });
  return sendSuccess(res, {
    message: 'Shared journey link revoked.',
    data: revoked,
  });
}

module.exports = {
  start,
  getActive,
  stop,
  list,
  getById,
  revokeShare,
};
