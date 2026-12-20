const express = require('express');
const { asyncHandler } = require('../utils/response');
const { requireAuth } = require('../middleware/auth');
const { userApiLimiter } = require('../middleware/rateLimiter');
const checkInController = require('../controllers/checkInController');

const router = express.Router();

router.use(requireAuth, userApiLimiter);

router.get('/', asyncHandler(checkInController.listMyCheckIns));
router.get('/pending', asyncHandler(checkInController.getPendingCheckIn));
router.post('/journey/:journeyId/trigger', asyncHandler(checkInController.triggerManualCheckIn));
router.post('/:id/respond', asyncHandler(checkInController.respond));

module.exports = router;
