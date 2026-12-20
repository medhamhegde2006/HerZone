const { sendSuccess } = require('../utils/response');
const { locationUpdateSchema } = require('../utils/validators');
const locationService = require('../services/locationService');

async function record(req, res) {
  const payload = locationUpdateSchema.parse(req.body);
  const result = await locationService.recordLocationUpdate({
    userId: req.user.uid,
    ...payload,
  });
  return sendSuccess(res, {
    status: 201,
    message: 'Location update recorded.',
    data: result,
  });
}

async function listForJourney(req, res) {
  const locations = await locationService.getJourneyLocations({
    userId: req.user.uid,
    journeyId: req.params.journeyId,
  });
  return sendSuccess(res, { data: locations });
}

async function getByShareToken(req, res) {
  const shared = await locationService.getSharedJourneyByToken(req.params.shareToken);
  return sendSuccess(res, { data: shared });
}

module.exports = {
  record,
  listForJourney,
  getByShareToken,
};
