const express = require('express');
const router = express.Router();
const {
  getDashboard, getAdvancedAnalytics, getAIPredictions, auditWebsite,
  getNotifications, markRead, markSingleRead, getNotificationById,
  broadcastAnnouncement, sendBirthdayNotifications, getManagerDashboard,
  getProfitAnalysis, runProfitAiAnalysis, getGeminiStatus, saveGeminiConfig, runDomainAiAnalysis,
} = require('../controllers/analyticsController');
const { protect, authorize } = require('../middleware/auth');

router.get('/dashboard', protect, authorize('admin', 'manager'), getDashboard);
router.get('/manager-dashboard', protect, authorize('admin', 'manager'), getManagerDashboard);
router.get('/advanced', protect, authorize('admin', 'manager'), getAdvancedAnalytics);
router.get('/ai-predict', protect, authorize('admin', 'manager'), getAIPredictions);
router.get('/profit-analysis', protect, authorize('admin', 'manager'), getProfitAnalysis);
router.post('/profit-ai-analysis', protect, authorize('admin', 'manager'), runProfitAiAnalysis);
router.post('/ai-domain-analysis', protect, authorize('admin', 'manager'), runDomainAiAnalysis);
router.get('/gemini-config', protect, authorize('admin', 'manager'), getGeminiStatus);
router.post('/gemini-config', protect, authorize('admin'), saveGeminiConfig);
router.post('/website-audit', protect, authorize('admin', 'manager'), auditWebsite);
router.get('/notifications', protect, getNotifications);
router.put('/notifications/read', protect, markRead);
router.get('/notifications/:id', protect, getNotificationById);
router.put('/notifications/:id/read', protect, markSingleRead);
router.post('/notifications/broadcast', protect, authorize('admin'), broadcastAnnouncement);
router.post('/notifications/birthdays', protect, authorize('admin'), sendBirthdayNotifications);

module.exports = router;
