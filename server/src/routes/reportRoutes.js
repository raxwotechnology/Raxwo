const express = require('express');
const router = express.Router();
const { protect, authorize } = require('../middleware/auth');
const { getCatalog, runOne, runAll, logExport } = require('../controllers/reportController');

// Reports include salaries and company money: admin only.
router.get('/catalog', protect, authorize('admin'), getCatalog);
router.get('/full', protect, authorize('admin'), runAll);
router.get('/run/:key', protect, authorize('admin'), runOne);
router.post('/log-export', protect, authorize('admin'), logExport);

module.exports = router;
