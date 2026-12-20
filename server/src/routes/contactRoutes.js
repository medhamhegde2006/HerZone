const express = require('express');
const { asyncHandler } = require('../utils/response');
const { requireAuth } = require('../middleware/auth');
const { userApiLimiter } = require('../middleware/rateLimiter');
const contactController = require('../controllers/contactController');

const router = express.Router();

router.use(requireAuth, userApiLimiter);

router.get('/', asyncHandler(contactController.listContacts));
router.post('/', asyncHandler(contactController.createContact));
router.put('/:id', asyncHandler(contactController.updateContact));
router.delete('/:id', asyncHandler(contactController.deleteContact));

module.exports = router;
