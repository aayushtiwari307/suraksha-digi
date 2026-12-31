'use strict';

const express = require('express');
const router = express.Router();
const { analyzeMessage } = require('../controllers/messageAnalysisController');
const protect = require('../middleware/authMiddleware');
const { verifyElderOwnership } = require('../middleware/ownershipMiddleware');
const { messageAnalysisLimiter } = require('../middleware/rateLimiter');

// General-message analysis is separate from transaction SMS ingestion.
// Auth, per-IP limiting and elder ownership are required before storage.
router.post('/analyze', protect, messageAnalysisLimiter, verifyElderOwnership, analyzeMessage);

module.exports = router;
