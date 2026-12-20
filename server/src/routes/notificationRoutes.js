const express = require('express');
const { asyncHandler } = require('../utils/response');
const { requireAuth } = require('../middleware/auth');
const { userApiLimiter } = require('../middleware/rateLimiter');
const notificationController = require('../controllers/notificationController');

const router = express.Router();

router.use(requireAuth, userApiLimiter);

router.get('/', asyncHandler(notificationController.list));
router.patch('/read-all', asyncHandler(notificationController.markAllRead));
router.patch('/:id/read', asyncHandler(notificationController.markRead));

module.exports = router;
