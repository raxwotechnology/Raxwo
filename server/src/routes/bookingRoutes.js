const express = require('express');
const router = express.Router();
const { protect, authorize, optionalAuth } = require('../middleware/auth');
const {
  createBooking, getBookings, updateBooking, getUnseenBookingCount, markBookingsSeen,
} = require('../controllers/bookingController');

router.post('/', optionalAuth, createBooking);
router.get('/', protect, getBookings);
router.get('/unseen-count', protect, authorize('admin', 'manager'), getUnseenBookingCount);
router.post('/mark-seen', protect, authorize('admin', 'manager'), markBookingsSeen);
router.put('/:id', protect, authorize('admin', 'manager'), updateBooking);

module.exports = router;
