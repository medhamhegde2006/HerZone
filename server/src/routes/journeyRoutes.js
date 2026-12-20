const express = require('express');
const { asyncHandler } = require('../utils/response');
const { requireAuth } = require('../middleware/auth');
const { userApiLimiter } = require('../middleware/rateLimiter');
const journeyController = require('../controllers/journeyController');

const router = express.Router();

router.use(requireAuth, userApiLimiter);

router.post('/', asyncHandler(journeyController.start));
router.get('/', asyncHandler(journeyController.list));
router.get('/active', asyncHandler(journeyController.getActive));
router.get('/:id', asyncHandler(journeyController.getById));
router.post('/:id/stop', asyncHandler(journeyController.stop));
router.post('/:id/shares/:shareToken/revoke', asyncHandler(journeyController.revokeShare));

module.exports = router;
