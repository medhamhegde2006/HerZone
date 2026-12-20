const express = require('express');
const { asyncHandler } = require('../utils/response');
const { requireAuth } = require('../middleware/auth');
const { userApiLimiter } = require('../middleware/rateLimiter');
const userController = require('../controllers/userController');

const router = express.Router();

router.use(requireAuth, userApiLimiter);

router.get('/me', asyncHandler(userController.getProfile));
router.put('/me', asyncHandler(userController.updateProfile));
router.delete('/me', asyncHandler(userController.deleteAccount));
router.get('/dashboard', asyncHandler(userController.getDashboardSummary));
router.post('/fcm-token', asyncHandler(userController.registerFcmToken));
router.delete('/fcm-token', asyncHandler(userController.removeFcmToken));

module.exports = router;
