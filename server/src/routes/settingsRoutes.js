const express = require('express');
const { asyncHandler } = require('../utils/response');
const { requireAuth } = require('../middleware/auth');
const { userApiLimiter } = require('../middleware/rateLimiter');
const settingsController = require('../controllers/settingsController');

const router = express.Router();

router.use(requireAuth, userApiLimiter);

router.get('/', asyncHandler(settingsController.getSettings));
router.put('/', asyncHandler(settingsController.updateSettings));
router.delete('/location-history', asyncHandler(settingsController.clearLocationHistory));

module.exports = router;
