const express = require('express');
const router = express.Router();
const { protect, authorize } = require('../middleware/auth');
const SmsLog = require('../models/SmsLog');
const { sendSms } = require('../services/smsService');
const SiteSetting = require('../models/SiteSetting');
const { containsRegex } = require('../utils/safeQuery');

// Get SMS logs
router.get('/logs', protect, authorize('admin', 'manager'), async (req, res, next) => {
  try {
    const { status, module, search } = req.query;
    const query = {};
    if (status) query.status = status;
    if (module) query.module = module;
    const regex = containsRegex(search);
    if (regex) {
      query.$or = [
        { recipientName: regex },
        { recipientPhone: regex },
      ];
    }
    
    const logs = await SmsLog.find(query).sort({ createdAt: -1 }).limit(100);
    res.json({ success: true, count: logs.length, logs });
  } catch (err) { next(err); }
});

// Send custom SMS
router.post('/send-custom', protect, authorize('admin', 'manager'), async (req, res, next) => {
  try {
    const { recipients, message } = req.body;
    if (!recipients || !Array.isArray(recipients) || recipients.length === 0) {
      return res.status(400).json({ success: false, message: 'No recipients provided' });
    }
    if (!message) {
      return res.status(400).json({ success: false, message: 'Message is required' });
    }

    const results = await Promise.all(recipients.map(r => sendSms(r.phone, message, r.name, 'custom')));
    const sent = results.filter(Boolean).length;
    const failed = recipients.length - sent;
    if (!sent) {
      return res.status(502).json({ success: false, sent, failed, message: 'No SMS were sent — check SMS Logs for the reason (e.g. no SMS credit or invalid numbers).' });
    }
    res.json({ success: true, sent, failed, message: failed ? `Sent ${sent} of ${recipients.length} SMS (${failed} failed — see SMS Logs)` : `SMS sent to ${sent} recipient${sent === 1 ? '' : 's'}` });
  } catch (err) { next(err); }
});

// Resend failed SMS
router.post('/resend/:id', protect, authorize('admin', 'manager'), async (req, res, next) => {
  try {
    const log = await SmsLog.findById(req.params.id);
    if (!log) return res.status(404).json({ success: false, message: 'Log not found' });
    
    const success = await sendSms(log.recipientPhone, log.message, log.recipientName, log.module);
    if (!success) {
      return res.status(502).json({ success: false, message: 'SMS resend failed — see the newest SMS log row for the reason.' });
    }
    res.json({ success: true, message: 'SMS resent successfully' });
  } catch (err) { next(err); }
});

// Get preferences
router.get('/preferences', protect, authorize('admin'), async (req, res, next) => {
  try {
    const settings = await SiteSetting.findOne();
    res.json({ 
      success: true, 
      smsEnabled: settings?.smsEnabled ?? true,
      smsModules: settings?.smsModules || { payroll: true, leave: true, project: true, hr: true, finance: true }
    });
  } catch (err) { next(err); }
});

// Update preferences
router.put('/preferences', protect, authorize('admin'), async (req, res, next) => {
  try {
    const { smsEnabled, smsModules } = req.body;
    let settings = await SiteSetting.findOne();
    if (!settings) {
      settings = new SiteSetting();
    }
    settings.smsEnabled = smsEnabled !== undefined ? smsEnabled : settings.smsEnabled;
    if (smsModules) {
      settings.smsModules = { ...settings.smsModules, ...smsModules };
    }
    await settings.save();
    res.json({ success: true, message: 'Preferences updated', settings });
  } catch (err) { next(err); }
});

module.exports = router;
