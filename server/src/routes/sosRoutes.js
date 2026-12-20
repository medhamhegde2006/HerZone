const express = require('express');
const { asyncHandler } = require('../utils/response');
const { requireAuth } = require('../middleware/auth');
const { userApiLimiter } = require('../middleware/rateLimiter');
const sosController = require('../controllers/sosController');

const router = express.Router();

router.use(requireAuth, userApiLimiter);

router.get('/', asyncHandler(sosController.listEvents));
router.post('/trigger', asyncHandler(sosController.trigger));
router.post('/:id/cancel', asyncHandler(sosController.cancel));
router.post('/:id/dispatch', asyncHandler(sosController.dispatchImmediately));
router.post('/:id/resolve', asyncHandler(sosController.resolve));

module.exports = router;
