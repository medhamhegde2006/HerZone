const express = require('express');
const { asyncHandler } = require('../utils/response');
const { requireAuth } = require('../middleware/auth');
const { mapsLimiter } = require('../middleware/rateLimiter');
const mapController = require('../controllers/mapController');

const router = express.Router();

router.use(requireAuth, mapsLimiter);

router.get('/autocomplete', asyncHandler(mapController.autocomplete));
router.get('/reverse', asyncHandler(mapController.reverse));
router.post('/route', asyncHandler(mapController.route));

module.exports = router;
