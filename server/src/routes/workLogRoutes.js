const express = require('express');
const router = express.Router();
const { protect, authorize } = require('../middleware/auth');
const workLogController = require('../controllers/workLogController');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { getUploadsRoot } = require('../utils/uploadsPath');

// Multer storage for worklog files
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const dir = path.join(getUploadsRoot(), 'worklogs');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, `wl-${Date.now()}-${Math.round(Math.random() * 1e6)}${ext}`);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    // The file extension decides how the file is served back, so it must be on the list
    // (checking only the browser's MIME type let e.g. .html files through).
    const allowedExt = ['.jpeg', '.jpg', '.png', '.gif', '.webp', '.pdf', '.doc', '.docx', '.zip', '.xlsx', '.xls', '.csv', '.txt'];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowedExt.includes(ext)) return cb(null, true);
    cb(new Error('File type not allowed. Use images, PDF, Word, Excel, CSV, TXT or ZIP.'));
  }
});

router.use(protect);

// Employee routes — with file upload support
router.post('/my',
  authorize('developer', 'designer', 'marketing', 'manager', 'admin'),
  (req, res, next) => {
    upload.fields([{ name: 'screenshots', maxCount: 5 }, { name: 'attachments', maxCount: 3 }])(req, res, (err) => {
      if (err) {
        const message = err.code === 'LIMIT_FILE_SIZE' ? 'Each file must be 10 MB or smaller.'
          : err.code === 'LIMIT_UNEXPECTED_FILE' ? 'Too many files: up to 5 screenshots and 3 attachments.'
          : err.message;
        return res.status(400).json({ success: false, message });
      }
      next();
    });
  },
  workLogController.submitWorkLog
);
router.get('/my', authorize('developer', 'designer', 'marketing', 'manager', 'admin'), workLogController.getMyWorkLogs);

// Admin/Manager routes
router.get('/', authorize('admin', 'manager'), workLogController.getAllWorkLogs);
router.put('/bulk-approve', authorize('admin', 'manager'), workLogController.bulkApproveWorkLogs);
router.post('/:id/comments', authorize('admin', 'manager'), workLogController.addComment);
router.put('/:id/status', authorize('admin', 'manager'), workLogController.updateStatus);
router.put('/:id/approve', authorize('admin', 'manager'), workLogController.approveWorkLog);

module.exports = router;
