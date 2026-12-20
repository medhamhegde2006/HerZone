const express = require('express');
const { asyncHandler } = require('../utils/response');
const { requireAuth } = require('../middleware/auth');
const { sharedViewLimiter, telemetryLimiter } = require('../middleware/rateLimiter');
const locationController = require('../controllers/locationController');

const router = express.Router();

// Authorized shared link endpoint for selected emergency contacts (token-gated, active journey only)
router.get('/shared/:shareToken', sharedViewLimiter, asyncHandler(locationController.getByShareToken));

router.use(requireAuth, telemetryLimiter);
router.post('/', asyncHandler(locationController.record));
router.get('/journey/:journeyId', asyncHandler(locationController.listForJourney));

module.exports = router;
