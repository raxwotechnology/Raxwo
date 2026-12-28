const express = require('express');
const router = express.Router();
const { getSocialAnalytics, postSocialAnalytics, runSocialAiAnalysis } = require('../controllers/socialController');
const { protect, authorize } = require('../middleware/auth');

// GET uses server env; POST accepts manual credentials from AI Analyzer UI
router.get('/', protect, getSocialAnalytics);
router.post('/', protect, postSocialAnalytics);
router.post('/ai-analysis', protect, authorize('admin', 'manager'), runSocialAiAnalysis);

module.exports = router;
