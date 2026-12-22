const Notification = require('../models/Notification');
const User = require('../models/User');
const { emitToUser } = require('../socket');
const { sendSms } = require('./smsService');
const { resolveNotificationLink } = require('../utils/notificationLink');

/**
 * Who gets what (company rule):
 *  - Customers (role "client"): in-app + email + SMS
 *  - Employees and all other staff: in-app + email only — never SMS
 *
 * Options for callers:
 *  - email: false → this flow already sends its own detailed email (invoice, payslip, leave decision …)
 *  - sms:   false → this flow already sends its own SMS (invoice, quotation, payment receipt …)
 * Without these the customer would get the same news twice.
 */
const NO_EXTERNAL_TYPES = new Set(['birthday']);

async function sendExternal(notif, { title, message, type, link, sms, email }) {
  if (NO_EXTERNAL_TYPES.has(type)) return;
  const user = await User.findById(notif.recipient).select('name email phone role isActive').lean();
  if (!user || user.isActive === false) return;
  const isCustomer = user.role === 'client';

  if (email !== false && user.email) {
    const { sendNotificationEmail } = require('./emailService');
    const path = resolveNotificationLink(link, user.role, notif._id);
    await sendNotificationEmail({ to: user.email, name: user.name, title, message, path, module: type })
      .catch((err) => console.error('[Notify] email error:', err.message));
  }

  if (isCustomer && sms !== false) {
    const SiteSetting = require('../models/SiteSetting');
    const settings = await SiteSetting.findOne().select('smsEnabled smsModules').lean();
    const smsEnabled = settings ? settings.smsEnabled !== false : true;
    const moduleEnabled = settings?.smsModules?.[type] ?? true;
    let phone = user.phone;
    if (!phone) {
      const ClientProfile = require('../models/ClientProfile');
      const cp = await ClientProfile.findOne({ userId: user._id }).select('primaryPhone secondaryPhone').lean();
      phone = cp?.primaryPhone || cp?.secondaryPhone;
    }
    if (smsEnabled && moduleEnabled && phone) {
      await sendSms(phone, `Raxwo: ${title} - ${message}`, user.name || 'Client', type)
        .catch((err) => console.error('[Notify] SMS error:', err.message));
    }
  }
}

async function createNotification({
  recipient,
  title,
  message,
  type = 'system',
  link = '',
  sms,
  email,
}) {
  if (!recipient || !title || !message) return null;
  const notif = await Notification.create({ recipient, title, message, type, link });
  emitToUser(recipient, 'notification:new', notif);

  // Email/SMS run in the background so a slow mail or SMS server never holds up the user's action
  sendExternal(notif, { title, message, type, link, sms, email })
    .catch((error) => console.error('[Notify] external notification error:', error.message));

  return notif;
}

module.exports = { createNotification };
