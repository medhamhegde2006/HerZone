const express = require('express');
const { asyncHandler } = require('../utils/response');
const { requireAuth } = require('../middleware/auth');
const { authLimiter } = require('../middleware/rateLimiter');
const authController = require('../controllers/authController');

const router = express.Router();

router.use(requireAuth, authLimiter);

router.post('/sync-profile', asyncHandler(authController.syncProfile));
router.get('/session', asyncHandler(authController.getSession));
router.put('/profile', asyncHandler(authController.updateFirebaseProfile));
router.post('/logout', asyncHandler(authController.logout));

module.exports = router;
