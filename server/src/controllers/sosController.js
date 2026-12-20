const { sendSuccess } = require('../utils/response');
const { triggerSosSchema } = require('../utils/validators');
const sosService = require('../services/sosService');

async function trigger(req, res) {
  const payload = triggerSosSchema.parse(req.body || {});
  const event = await sosService.triggerSos({
    userId: req.user.uid,
    ...payload,
  });
  return sendSuccess(res, {
    status: 201,
    message:
      event.status === 'PENDING_UNDO'
        ? 'SOS initiated. Cancel within the undo window if triggered accidentally.'
        : 'Emergency SOS activated.',
    data: event,
  });
}

async function cancel(req, res) {
  const event = await sosService.cancelSos({
    eventId: req.params.id,
    userId: req.user.uid,
  });
  return sendSuccess(res, {
    message: 'Pending SOS alert cancelled.',
    data: event,
  });
}

async function dispatchImmediately(req, res) {
  const existing = await sosService.getSosEventById({
    userId: req.user.uid,
    eventId: req.params.id,
  });
  const event = await sosService.dispatchEmergencyNotifications(existing.id);
  return sendSuccess(res, {
    message: 'Emergency notifications dispatched.',
    data: event,
  });
}

async function resolve(req, res) {
  const event = await sosService.resolveSos({
    eventId: req.params.id,
    userId: req.user.uid,
  });
  return sendSuccess(res, {
    message: 'Emergency event marked as resolved.',
    data: event,
  });
}

async function listEvents(req, res) {
  const events = await sosService.listSosEvents(req.user.uid);
  return sendSuccess(res, { data: events });
}

module.exports = {
  trigger,
  cancel,
  dispatchImmediately,
  resolve,
  listEvents,
};
