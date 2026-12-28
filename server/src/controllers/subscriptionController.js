const Subscription = require('../models/Subscription');
const Project = require('../models/Project');
const User = require('../models/User');
const { createNotification } = require('../services/notificationService');
const { isLedgerBankMethod, appendBankTransaction } = require('../utils/bankLedger');
const { mapSubscriptionPaymentMethod, logSubscriptionIncome } = require('../utils/financeSubscriptionIncome');
const { uploadedFileUrl } = require('../utils/uploadedFileUrl');

// ── helpers ────────────────────────────────────────────
const SUBSCRIPTION_TYPE_LABELS = {
  website_maintenance: 'Website Maintenance',
  app_maintenance: 'App Maintenance',
  hosting_domain: 'Hosting & Domain',
  social_media_facebook: 'Facebook Management',
  social_media_instagram: 'Instagram Management',
  social_media_tiktok: 'TikTok Marketing',
  social_media_management: 'Social Media Management',
  content_management: 'Content Management',
  technical_support: 'Technical Support',
  bug_fixing: 'Bug Fixing',
  seo_marketing: 'SEO & Marketing',
  custom: 'Custom Service',
};

function calendarDaysUntilDue(nextDueDate) {
  const due = new Date(nextDueDate);
  due.setHours(0, 0, 0, 0);
  const t0 = new Date();
  t0.setHours(0, 0, 0, 0);
  return Math.round((due - t0) / 86400000);
}

/** Full days past due (0 if still within the due calendar day). */
/**
 * Bill dates of a subscription, rebuilt from its schedule.
 * Every recorded payment moves nextDueDate one cycle forward (see recordPayment
 * and the upfront payment in createSubscription), so the bills before
 * nextDueDate are the paid ones (one per payment) and the bills from
 * nextDueDate onwards are unpaid.
 */
function shiftCycle(date, frequency, billingDay, dir) {
  const months = { quarterly: 3, semi_annual: 6, annual: 12 }[frequency] || 1;
  const d = new Date(date);
  d.setDate(1); // avoid 31 Jan + 1 month rolling into March
  d.setMonth(d.getMonth() + dir * months);
  const maxDays = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(billingDay || new Date(date).getDate(), maxDays));
  return d;
}

function subscriptionBills(sub, until) {
  const bills = [];
  if (!sub.nextDueDate || !(Number(sub.amount) > 0)) return bills;
  const freq = sub.billingFrequency || 'monthly';
  const day = Number(sub.billingDay) || new Date(sub.nextDueDate).getDate();
  const amount = Number(sub.amount);
  const end = sub.endDate ? new Date(sub.endDate) : null;

  // Paid bills: one cycle back for each payment
  let d = new Date(sub.nextDueDate);
  for (let i = 0; i < (sub.payments || []).length && i < 600; i++) {
    d = shiftCycle(d, freq, day, -1);
    bills.push({ dueDate: new Date(d), amount, paid: true });
  }
  // Unpaid bills: from nextDueDate forward until the end of the period asked for
  d = new Date(sub.nextDueDate);
  for (let i = 0; d <= until && (!end || d <= end) && i < 600; i++) {
    bills.push({ dueDate: new Date(d), amount, paid: false });
    d = shiftCycle(d, freq, day, 1);
  }
  return bills;
}

function calcOverdueDays(nextDueDate) {
  if (!nextDueDate) return 0;
  const now = new Date();
  const dueEnd = new Date(nextDueDate);
  dueEnd.setHours(23, 59, 59, 999);
  if (now <= dueEnd) return 0;
  return Math.ceil((now - dueEnd) / 86400000);
}

async function sendAdminSubscriptionReminders() {
  const subs = await Subscription.find({
    status: { $in: ['active', 'overdue'] },
    reminderDaysBefore: { $gte: 1, $lte: 120 },
  }).populate('client', 'name');

  const admins = await User.find({ role: { $in: ['admin', 'manager'] } }).select('_id');
  const adminIds = admins.map((a) => a._id);
  if (!subs.length || !adminIds.length) return;

  for (const sub of subs) {
    const n = Number(sub.reminderDaysBefore);
    if (!n) continue;
    const daysUntil = calendarDaysUntilDue(sub.nextDueDate);
    if (daysUntil !== n) continue;

    const dueKey = `${sub._id}-${new Date(sub.nextDueDate).toISOString().slice(0, 10)}`;
    if (String(sub.lastSubscriptionReminderDay || '') === dueKey) continue;

    await Subscription.updateOne({ _id: sub._id }, { $set: { lastSubscriptionReminderDay: dueKey } });

    const title = `Subscription due soon: ${sub.title}`;
    const msg = `${sub.client?.name || 'Client'} — "${sub.title}" is due in ${n} day(s) (due ${new Date(sub.nextDueDate).toLocaleDateString('en-LK')}).`;

    await Promise.all(
      adminIds.map((rid) =>
        createNotification({
          recipient: rid,
          title,
          message: msg,
          type: 'subscription',
          link: '/admin/subscriptions',
        })
      )
    );
  }
}

function advanceDueDate(current, frequency) {
  const d = new Date(current);
  switch (frequency) {
    case 'quarterly': d.setMonth(d.getMonth() + 3); break;
    case 'semi_annual': d.setMonth(d.getMonth() + 6); break;
    case 'annual': d.setFullYear(d.getFullYear() + 1); break;
    default: d.setMonth(d.getMonth() + 1); break;
  }
  return d;
}

/**
 * Computes live subscription financial billing and cycle state.
 * Accurately determines if current cycle is due, overdue, or paid.
 */
function computeSubscriptionBilling(sub, now = new Date()) {
  const amount = Number(sub.amount || 0);
  const totalPaid = (sub.payments || []).reduce((sum, p) => sum + Number(p.amount || 0), 0);
  const reminderDays = Number(sub.reminderDaysBefore) > 0 ? Number(sub.reminderDaysBefore) : 5;

  let overdueDays = 0;
  let cycleAmountDue = 0;
  let dynamicBilled = Number(sub.totalBilled || 0);

  // When a subscription is on HOLD, PAUSED, CANCELLED, or EXPIRED:
  // Payments must not accumulate while on hold until active again!
  if (['hold', 'paused', 'cancelled', 'expired'].includes(sub.status)) {
    return {
      totalPaid,
      dynamicBilled: totalPaid,
      remainingBalance: 0,
      overdueDays: 0,
      status: sub.status,
      cycleAmountDue: 0,
    };
  }

  if (sub.nextDueDate) {
    const dueMidnight = new Date(sub.nextDueDate);
    dueMidnight.setHours(0, 0, 0, 0);
    const todayMidnight = new Date(now);
    todayMidnight.setHours(0, 0, 0, 0);

    const daysUntilDue = Math.round((dueMidnight - todayMidnight) / 86400000);
    overdueDays = calcOverdueDays(sub.nextDueDate);

    if (overdueDays > 0) {
      // Past due date: at least 1 cycle is overdue
      let dueEnd = new Date(sub.nextDueDate);
      dueEnd.setHours(23, 59, 59, 999);
      let cycles = 1;
      let cursor = advanceDueDate(new Date(dueEnd), sub.billingFrequency || 'monthly');
      while (now > cursor) {
        cycles++;
        cursor = advanceDueDate(cursor, sub.billingFrequency || 'monthly');
      }
      cycleAmountDue = cycles * amount;
    } else if (daysUntilDue <= reminderDays || totalPaid === 0) {
      // Due today, within reminder window, or has never been paid
      cycleAmountDue = amount;
    } else {
      // Future cycle, outside reminder window, previous cycle was paid
      cycleAmountDue = 0;
    }
  } else if (totalPaid === 0 && amount > 0) {
    cycleAmountDue = amount;
  }

  dynamicBilled = Math.max(dynamicBilled, totalPaid + cycleAmountDue);
  if (dynamicBilled === 0 && amount > 0) dynamicBilled = amount;

  const remainingBalance = Math.max(0, dynamicBilled - totalPaid);

  let status = sub.status || 'active';
  if (['paused', 'cancelled', 'expired', 'hold'].includes(status)) {
    // Keep paused/cancelled/expired/hold
  } else if (overdueDays > 0 && remainingBalance > 0) {
    status = 'overdue';
  } else if (status === 'overdue' && (remainingBalance === 0 || overdueDays === 0)) {
    status = 'active';
  }

  return {
    totalPaid,
    dynamicBilled,
    remainingBalance,
    overdueDays,
    status,
    cycleAmountDue,
  };
}

// ── GET all subscriptions ──────────────────────────────
// Admin: all, Client: own
exports.getSubscriptions = async (req, res, next) => {
  try {
    const query = req.user.role === 'client' ? { client: req.user._id } : { client: { $ne: null } };

    if (req.query.status) query.status = req.query.status;
    if (req.query.type) query.subscriptionType = req.query.type;
    if (req.query.clientId && req.user.role !== 'client') query.client = req.query.clientId;

    const subs = await Subscription.find(query)
      .populate('client', 'name email phone')
      .populate('project', 'title status')
      .populate('previousProjects', 'title status')
      .select('-payments.recordedBy -adminNotes')
      .sort({ createdAt: -1 })
      .lean({ virtuals: true });

    if (req.user.role !== 'client') {
      setImmediate(() => {
        sendAdminSubscriptionReminders().catch(() => {});
      });
    }

    const now = new Date();

    // Compute live billing and overdue for each
    const enriched = subs.map((s) => {
      const obj = { ...s };
      const billing = computeSubscriptionBilling(s, now);

      obj.totalPaid = billing.totalPaid;
      obj.totalBilled = billing.dynamicBilled;
      obj.remainingBalance = billing.remainingBalance;
      obj.overdueDays = billing.overdueDays;
      obj.status = billing.status;

      obj.typeLabel = s.subscriptionType === 'custom' && s.customServiceType
        ? s.customServiceType
        : SUBSCRIPTION_TYPE_LABELS[s.subscriptionType] || s.subscriptionType;
      return obj;
    });

    // Filter out orphaned subscriptions (client was deleted from DB)
    const filtered = enriched.filter(s => s.client && s.client._id);

    res.json({ success: true, count: filtered.length, subscriptions: filtered });
  } catch (err) { next(err); }
};

// ── GET single subscription ───────────────────────────
exports.getSubscription = async (req, res, next) => {
  try {
    const sub = await Subscription.findById(req.params.id)
      .populate('client', 'name email phone')
      .populate('project', 'title status progress budget')
      .populate('previousProjects', 'title status')
      .populate('payments.recordedBy', 'name');
    if (!sub) return res.status(404).json({ success: false, message: 'Subscription not found' });
    if (req.user.role === 'client' && String(sub.client._id) !== String(req.user._id)) {
      return res.status(403).json({ success: false, message: 'Not authorized' });
    }
    const obj = sub.toObject();
    const now = new Date();
    const billing = computeSubscriptionBilling(sub, now);

    obj.totalPaid = billing.totalPaid;
    obj.totalBilled = billing.dynamicBilled;
    obj.remainingBalance = billing.remainingBalance;
    obj.overdueDays = billing.overdueDays;
    obj.status = billing.status;

    obj.typeLabel = sub.subscriptionType === 'custom' && sub.customServiceType
      ? sub.customServiceType
      : SUBSCRIPTION_TYPE_LABELS[sub.subscriptionType] || sub.subscriptionType;
    res.json({ success: true, subscription: obj });
  } catch (err) { next(err); }
};

// ── CREATE subscription (admin) ───────────────────────
exports.createSubscription = async (req, res, next) => {
  try {
    const payload = { ...req.body };
    if (payload.branch === '') payload.branch = null;
    if (payload.project === '') payload.project = null;
    if (!payload.subscriptionNo) delete payload.subscriptionNo;

    // Ensure valid client
    const client = await User.findById(payload.client);
    if (!client || client.role !== 'client') {
      return res.status(400).json({ success: false, message: 'Valid client required' });
    }

    // Calculate initial nextDueDate if not provided
    if (payload.nextDueDate) {
      const nd = new Date(payload.nextDueDate);
      if (!Number.isNaN(nd.getTime())) {
        nd.setHours(12, 0, 0, 0);
        payload.nextDueDate = nd;
      } else {
        delete payload.nextDueDate;
      }
    }
    if (!payload.nextDueDate) {
      const now = new Date();
      const billingDay = payload.billingDay || 1;
      const next = new Date(now.getFullYear(), now.getMonth() + 1, billingDay);
      next.setHours(12, 0, 0, 0);
      payload.nextDueDate = next;
    }

    // Set initial totalBilled to the amount (first billing cycle)
    payload.totalBilled = payload.amount || 0;

    const shouldRecordInitial = Boolean(
      payload.recordInitialPayment && payload.paymentMethod && Number(payload.amount) > 0
    );

    if (shouldRecordInitial) {
      payload.totalPaid = Number(payload.amount);
      payload.payments = [{
        amount: Number(payload.amount),
        method: payload.paymentMethod,
        bankAccount: payload.bankAccount || null,
        paidAt: new Date(),
        note: 'Initial setup payment'
      }];
      // Since first cycle is paid, advance nextDueDate to the next cycle
      let nextDue = advanceDueDate(payload.nextDueDate, payload.billingFrequency || 'monthly');
      if (payload.billingDay) {
        const maxDays = new Date(nextDue.getFullYear(), nextDue.getMonth() + 1, 0).getDate();
        nextDue.setDate(Math.min(payload.billingDay, maxDays));
      }
      nextDue.setHours(12, 0, 0, 0);
      payload.nextDueDate = nextDue;
    } else {
      payload.totalPaid = 0;
      payload.payments = [];
      delete payload.paymentMethod;
      delete payload.bankAccount;
    }

    const sub = await Subscription.create(payload);

    if (shouldRecordInitial) {
      await logSubscriptionIncome({
        sub,
        amount: payload.amount,
        date: new Date(),
        createdBy: req.user._id,
        kind: 'created',
        method: payload.paymentMethod,
        note: `Sub No: ${sub.subscriptionNo || ''} | Initial setup`,
        bankAccount: payload.bankAccount || null,
        syncPayment: false,
      });

      if (payload.bankAccount && isLedgerBankMethod(payload.paymentMethod)) {
        await appendBankTransaction(payload.bankAccount, {
          type: 'deposit',
          amount: payload.amount,
          description: `Subscription Setup: ${sub.subscriptionNo || sub.title}`,
          date: new Date(),
          recordedBy: req.user._id,
          moduleSource: 'subscriptions',
        });
      }
    }

    await createNotification({
      recipient: sub.client,
      title: 'New Subscription Created',
      message: `Subscription "${sub.title}" (${SUBSCRIPTION_TYPE_LABELS[sub.subscriptionType] || sub.subscriptionType}) has been set up. Monthly amount: LKR ${Number(sub.amount).toLocaleString()}.`,
      type: 'subscription',
      link: '/my-subscriptions',
    });

    const fresh = await Subscription.findById(sub._id)
      .populate('client', 'name email phone')
      .populate('project', 'title status');

    res.status(201).json({ success: true, subscription: fresh || sub });
  } catch (err) { next(err); }
};

// ── UPDATE subscription (admin) ───────────────────────
exports.updateSubscription = async (req, res, next) => {
  try {
    const existing = await Subscription.findById(req.params.id);
    if (!existing) return res.status(404).json({ success: false, message: 'Subscription not found' });

    const updates = { ...req.body };
    if (updates.branch === '') updates.branch = null;
    if (updates.project === '') updates.project = null;
    // Don't allow overwriting payments via update
    delete updates.payments;

    ['amount', 'billingDay', 'gracePeriodDays', 'reminderDaysBefore'].forEach((k) => {
      if (updates[k] !== undefined && updates[k] !== null && updates[k] !== '') {
        const num = Number(updates[k]);
        if (Number.isFinite(num)) updates[k] = num;
        else delete updates[k];
      }
    });
    if (updates.reminderDaysBefore === 0) updates.reminderDaysBefore = null;

    // Handle HOLD status logic: Stop payment accumulation while on hold until active again
    if (updates.status === 'hold') {
      updates.overdueDays = 0;
      const currentPaid = (existing.payments || []).reduce((sum, p) => sum + Number(p.amount || 0), 0);
      updates.totalPaid = currentPaid;
      updates.totalBilled = currentPaid;
    } else if (existing.status === 'hold' && updates.status === 'active') {
      // Resumed from hold! Restart nextDueDate from today so hold period payments are NOT accumulated
      const now = new Date();
      let restartDue = new Date(now);
      const bDay = updates.billingDay || existing.billingDay || 1;
      const maxDays = new Date(restartDue.getFullYear(), restartDue.getMonth() + 1, 0).getDate();
      restartDue.setDate(Math.min(bDay, maxDays));
      if (restartDue < now) {
        restartDue = advanceDueDate(restartDue, updates.billingFrequency || existing.billingFrequency || 'monthly');
        const maxDaysNext = new Date(restartDue.getFullYear(), restartDue.getMonth() + 1, 0).getDate();
        restartDue.setDate(Math.min(bDay, maxDaysNext));
      }
      restartDue.setHours(12, 0, 0, 0);
      updates.nextDueDate = restartDue;
      updates.overdueDays = 0;

      const currentPaid = (existing.payments || []).reduce((sum, p) => sum + Number(p.amount || 0), 0);
      const cycleAmount = Number(updates.amount !== undefined ? updates.amount : existing.amount) || 0;
      updates.totalPaid = currentPaid;
      updates.totalBilled = currentPaid + cycleAmount;
    }

    if (updates.nextDueDate) {
      const nd = new Date(updates.nextDueDate);
      if (!Number.isNaN(nd.getTime())) {
        nd.setHours(12, 0, 0, 0);
        updates.nextDueDate = nd;
      } else {
        delete updates.nextDueDate;
      }
    }

    const sub = await Subscription.findByIdAndUpdate(req.params.id, updates, { new: true, runValidators: true })
      .populate('client', 'name email phone')
      .populate('project', 'title status');

    // Notify client of important changes
    if (updates.amount !== undefined && Number(updates.amount) !== Number(existing.amount)) {
      await createNotification({
        recipient: sub.client._id || sub.client,
        title: 'Subscription Amount Updated',
        message: `Your "${sub.title}" subscription amount changed from LKR ${Number(existing.amount).toLocaleString()} to LKR ${Number(sub.amount).toLocaleString()}.`,
        type: 'subscription',
        link: '/my-subscriptions',
      });
    }
    if (updates.status && updates.status !== existing.status) {
      await createNotification({
        recipient: sub.client._id || sub.client,
        title: 'Subscription Status Changed',
        message: `Your "${sub.title}" subscription status is now "${sub.status}".`,
        type: 'subscription',
        link: '/my-subscriptions',
      });
    }

    res.json({ success: true, subscription: sub });
  } catch (err) { next(err); }
};

// ── DELETE subscription (admin) ───────────────────────
exports.deleteSubscription = async (req, res, next) => {
  try {
    const sub = await Subscription.findById(req.params.id).populate('client', 'name email');
    if (!sub) return res.status(404).json({ success: false, message: 'Subscription not found' });

    const { createAuditLog } = require('./auditController');
    await createAuditLog({
      user: req.user,
      action: 'delete',
      module: 'subscriptions',
      entityId: sub._id,
      entityName: sub.title || sub.subscriptionNo,
      description: `Deleted subscription "${sub.title}" for ${sub.client?.name || 'client'} (collected LKR ${Number(sub.totalPaid || 0).toLocaleString()})`,
      changes: { before: sub.toObject() },
      severity: 'warning',
    });

    await sub.deleteOne();
    res.json({ success: true, message: 'Subscription deleted' });
  } catch (err) { next(err); }
};

// ── RECORD PAYMENT (admin) ───────────────────────────
exports.recordPayment = async (req, res, next) => {
  try {
    const {
      amount, method, reference, note, bankAccount,
      chequeNumber, chequeDate, chequeBank, chequeDrawer,
      paidAt,
    } = req.body;
    if (!amount || amount <= 0) return res.status(400).json({ success: false, message: 'Valid amount required' });

    const sub = await Subscription.findById(req.params.id);
    if (!sub) return res.status(404).json({ success: false, message: 'Subscription not found' });

    const m = method || 'cash';
    if (m === 'bank_transfer' && !bankAccount) {
      return res.status(400).json({ success: false, message: 'Select a bank account for bank transfer payments' });
    }
    if (m === 'cheque' && !chequeNumber) {
      return res.status(400).json({ success: false, message: 'Cheque number is required for cheque payments' });
    }
    const paymentDate = paidAt ? new Date(paidAt) : new Date();
    if (Number.isNaN(paymentDate.getTime())) {
      return res.status(400).json({ success: false, message: 'Invalid payment date' });
    }
    paymentDate.setHours(12, 0, 0, 0);

    sub.payments.push({
      amount: Number(amount),
      method: m,
      reference: reference || '',
      note: note || '',
      bankAccount: bankAccount || null,
      recordedBy: req.user._id,
      paidAt: paymentDate,
      chequeNumber: chequeNumber || '',
      chequeDate: chequeDate ? new Date(chequeDate) : undefined,
      chequeBank: chequeBank || '',
      chequeDrawer: chequeDrawer || '',
    });

    const totalPaid = sub.payments.reduce((s, p) => s + Number(p.amount || 0), 0);
    sub.totalPaid = totalPaid;

    // Advance nextDueDate from current nextDueDate
    let nextDue = sub.nextDueDate ? new Date(sub.nextDueDate) : new Date();
    nextDue = advanceDueDate(nextDue, sub.billingFrequency);
    if (sub.billingDay) {
      const maxDays = new Date(nextDue.getFullYear(), nextDue.getMonth() + 1, 0).getDate();
      nextDue.setDate(Math.min(sub.billingDay, maxDays));
    }
    nextDue.setHours(12, 0, 0, 0);
    sub.nextDueDate = nextDue;

    sub.totalBilled = totalPaid;
    sub.status = 'active';
    sub.overdueDays = 0;

    await sub.save();


    await logSubscriptionIncome({
      sub,
      amount: Number(amount),
      date: paymentDate,
      createdBy: req.user._id,
      kind: 'payment',
      method: m,
      note: `Sub No: ${sub.subscriptionNo || ''} | Ref: ${reference || '—'} | Method: ${m}`,
      reference: reference || '',
      bankAccount: bankAccount || null,
      syncPayment: false,
    });

    if (bankAccount && isLedgerBankMethod(m)) {
      const amt = Number(amount);
      await appendBankTransaction(bankAccount, {
        type: 'deposit',
        amount: amt,
        description: `Subscription Payment: ${sub.subscriptionNo || sub.title}`,
        date: paymentDate,
        reference: reference || '',
        recordedBy: req.user._id,
        moduleSource: 'subscriptions',
      });
    }

    await createNotification({
      recipient: sub.client?._id || sub.client,
      title: 'Payment Recorded',
      message: `Payment of LKR ${Number(amount).toLocaleString()} recorded for "${sub.title}". Remaining: LKR ${Math.max(0, sub.totalBilled - sub.totalPaid).toLocaleString()}.`,
      type: 'subscription',
      link: '/my-subscriptions',
      sms: false, email: false, // receipt email + SMS are sent below
    });

    const populatedSub = await Subscription.findById(sub._id).populate('client', 'name email phone');
    if (populatedSub?.client) {
      const client = populatedSub.client;

      // 1. Send Automated Email Receipt
      if (client.email) {
        const { sendSubscriptionPaymentReceiptEmail } = require('../services/emailService');
        sendSubscriptionPaymentReceiptEmail(client.email, client.name, populatedSub, {
          amount: Number(amount),
          date: paymentDate,
          method: m,
          reference: reference || ''
        }).catch(err => console.warn('[subscription recordPayment] Receipt email failed:', err.message));
      }

      // 2. Send Automated SMS Receipt
      let clientPhone = client.phone;
      if (!clientPhone && client._id) {
        const ClientProfile = require('../models/ClientProfile');
        const cp = await ClientProfile.findOne({ userId: client._id });
        clientPhone = cp?.primaryPhone || cp?.secondaryPhone;
      }

      if (clientPhone) {
        const { sendSubscriptionPaymentReceiptSms } = require('../services/smsService');
        sendSubscriptionPaymentReceiptSms(clientPhone, client.name, populatedSub.title, Number(amount), populatedSub.nextDueDate)
          .then(ok => console.log('[subscription recordPayment] Receipt SMS sent:', ok))
          .catch(err => console.warn('[subscription recordPayment] Receipt SMS failed:', err.message));
      }
    }

    res.json({ success: true, subscription: sub });
  } catch (err) { next(err); }
};

// ── ADD AGREEMENT (admin) ─────────────────────────────
exports.addAgreement = async (req, res, next) => {
  try {
    const sub = await Subscription.findById(req.params.id);
    if (!sub) return res.status(404).json({ success: false, message: 'Subscription not found' });

    if (!req.file) {
      return res.status(400).json({ success: false, message: 'No file uploaded' });
    }

    const fileUrl = uploadedFileUrl(req.file, 'agreements');
    const agreement = {
      title: req.body.title || 'Subscription Agreement',
      type: req.body.type || 'service',
      fileUrl,
      fileName: req.file.originalname,
      validFrom: req.body.validFrom || undefined,
      validUntil: req.body.validUntil || undefined,
      notes: req.body.notes || '',
    };

    sub.agreements.push(agreement);
    await sub.save();

    // Also push to CRM Agreements so it appears in the client's agreement history
    const Agreement = require('../models/Agreement');
    await Agreement.create({
      agreementType: 'subscription_service',
      title: agreement.title,
      client: sub.client,
      subscription: sub._id,
      content: `Subscription Agreement attached for: ${sub.title}<br/>${agreement.notes || ''}`,
      fileUrl,
      status: 'finalised',
      createdBy: req.user._id,
      agreementDate: agreement.validFrom || new Date(),
    });

    res.json({ success: true, message: 'Agreement added and synced to CRM', subscription: sub });
  } catch (err) { next(err); }
};

exports.removeAgreement = async (req, res, next) => {
  try {
    const sub = await Subscription.findById(req.params.id);
    if (!sub) return res.status(404).json({ success: false, message: 'Subscription not found' });

    sub.agreements = sub.agreements.filter(a => String(a._id) !== req.params.agreementId);
    await sub.save();

    res.json({ success: true, message: 'Agreement removed', subscription: sub });
  } catch (err) { next(err); }
};

// ── BULK SEND HISTORY (admin) ─────────────────────────
exports.bulkSendHistory = async (req, res, next) => {
  try {
    const { subscriptionIds = [], methods = ['email'] } = req.body;
    if (!Array.isArray(subscriptionIds) || subscriptionIds.length === 0) {
      return res.status(400).json({ success: false, message: 'Select at least one subscription' });
    }

    const emailService = require('../services/emailService');
    const smsService = require('../services/smsService');
    const results = [];

    for (const id of subscriptionIds) {
      const sub = await Subscription.findById(id).populate('client', 'name email phone');
      if (!sub?.client) {
        results.push({ id, success: false, message: 'Subscription or client not found' });
        continue;
      }
      const client = sub.client;
      let sentEmail = false;
      let sentSms = false;
      try {
        if (methods.includes('email') && client.email) {
          await emailService.sendSubscriptionHistoryEmail(client.email, client.name, sub);
          sentEmail = true;
        }
        if (methods.includes('sms') && client.phone) {
          await smsService.sendSubscriptionHistorySms(client.phone, client.name, sub.title, sub.totalPaid);
          sentSms = true;
        }
        if (!sentEmail && !sentSms) {
          results.push({ id, success: false, message: 'No valid contact methods' });
        } else {
          results.push({ id, success: true, sentEmail, sentSms, title: sub.title });
        }
      } catch (err) {
        results.push({ id, success: false, message: err.message || 'Send failed' });
      }
    }

    const ok = results.filter((r) => r.success).length;
    res.json({
      success: ok > 0,
      message: `Sent ${ok} of ${subscriptionIds.length} subscription invoice(s)`,
      results,
    });
  } catch (err) { next(err); }
};

// ── SEND HISTORY (admin) ──────────────────────────────
exports.sendHistory = async (req, res, next) => {
  try {
    const sub = await Subscription.findById(req.params.id).populate('client', 'name email phone');
    if (!sub) return res.status(404).json({ success: false, message: 'Subscription not found' });

    const client = sub.client;
    if (!client) return res.status(400).json({ success: false, message: 'Client not associated with this subscription' });

    const methods = req.body.methods || ['email'];
    const emailService = require('../services/emailService');
    const smsService = require('../services/smsService');

    let sentEmail = false;
    let sentSms = false;

    if (methods.includes('email') && client.email) {
      await emailService.sendSubscriptionHistoryEmail(client.email, client.name, sub);
      sentEmail = true;
    }

    if (methods.includes('sms') && client.phone) {
      await smsService.sendSubscriptionHistorySms(client.phone, client.name, sub.title, sub.totalPaid);
      sentSms = true;
    }

    if (!sentEmail && !sentSms) {
      return res.status(400).json({ success: false, message: 'No valid contact methods found for client.' });
    }

    res.json({ success: true, message: 'History sent successfully' });
  } catch (err) { next(err); }
};

// ── BILLING OVERVIEW (admin dashboard) ────────────────
exports.getBillingOverview = async (req, res, next) => {
  try {
    const { branch, month, startDate, endDate } = req.query;
    let subMatch = { status: { $in: ['active', 'overdue'] }, client: { $ne: null } };
    if (branch && branch !== 'undefined' && branch !== 'null') {
      subMatch.branch = branch;
    }

    const subs = await Subscription.find(subMatch)
      .populate('client', 'name email')
      .populate('project', 'title');

    const now = new Date();

    // Determine target period for monthly isolation
    let rangeStart, rangeEnd;
    if (startDate && endDate) {
      const [sy, sm, sd] = startDate.split('-').map(Number);
      const [ey, em, ed] = endDate.split('-').map(Number);
      if (sy && sm && sd && ey && em && ed) {
        rangeStart = new Date(sy, sm - 1, sd, 0, 0, 0, 0);
        rangeEnd = new Date(ey, em - 1, ed, 23, 59, 59, 999);
      } else {
        rangeStart = new Date(startDate);
        rangeStart.setHours(0, 0, 0, 0);
        rangeEnd = new Date(endDate);
        rangeEnd.setHours(23, 59, 59, 999);
      }
    } else if (month) {
      const [y, m] = month.split('-').map(Number);
      if (y && m) {
        rangeStart = new Date(y, m - 1, 1, 0, 0, 0);
        rangeEnd = new Date(y, m, 0, 23, 59, 59, 999);
      }
    }
    if (!rangeStart || !rangeEnd || isNaN(rangeStart.getTime())) {
      rangeStart = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0);
      rangeEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
    }

    let totalMRR = 0;
    let totalOverdue = 0;         // all unpaid bills already past due (any month)
    let totalOverdueSubs = 0;
    let totalCollected = 0;
    let monthlyCollected = 0;     // money received in the period
    let expectedInPeriod = 0;     // all bills due in the period (paid + unpaid)
    let billsInPeriod = 0;
    let paidBillsAmount = 0;
    let pendingPayments = 0;      // bills due in the period, date not passed yet
    let pendingCount = 0;
    let overduePayments = 0;      // bills due in the period, date passed, unpaid
    let overdueCount = 0;
    let carriedOver = 0;          // unpaid bills from before the period
    let carriedOverCount = 0;
    const until = new Date(Math.max(rangeEnd.getTime(), now.getTime()));

    const clientSummaries = {};

    subs.forEach((s) => {
      let amount = s.amount || 0;
      let totalPaid = s.totalPaid || 0;

      // Monthly Recurring Revenue
      let monthlyEquiv = amount;
      if (s.billingFrequency === 'quarterly') monthlyEquiv = amount / 3;
      else if (s.billingFrequency === 'semi_annual') monthlyEquiv = amount / 6;
      else if (s.billingFrequency === 'annual') monthlyEquiv = amount / 12;
      totalMRR += monthlyEquiv;

      // Calculate total & monthly collected from payment records
      let collectedInPeriod = 0;
      (s.payments || []).forEach((p) => {
        const pAmt = p.amount || 0;
        totalCollected += pAmt;
        if (p.paidAt) {
          const pd = new Date(p.paidAt);
          if (pd >= rangeStart && pd <= rangeEnd) {
            collectedInPeriod += pAmt;
            monthlyCollected += pAmt;
          }
        }
      });

      // Fallback if payments array is empty but totalPaid > 0
      if ((!s.payments || s.payments.length === 0) && totalPaid > 0) {
        totalCollected += totalPaid;
      }

      // Bills that fall due in the chosen period, and their state
      const bills = subscriptionBills(s, until);
      let subOverdueTotal = 0;
      let periodDue = 0, periodPending = 0, periodOverdue = 0, periodPaid = 0;
      let periodBillDate = null, periodOverdueDays = 0;
      bills.forEach((b) => {
        const late = !b.paid ? calcOverdueDays(b.dueDate) : 0;
        if (late > 0) subOverdueTotal += b.amount;
        if (b.dueDate < rangeStart) {
          if (!b.paid) { carriedOver += b.amount; carriedOverCount++; }
          return;
        }
        if (b.dueDate > rangeEnd) return;
        periodDue += b.amount;
        billsInPeriod++;
        if (!periodBillDate || b.dueDate < periodBillDate) periodBillDate = b.dueDate;
        if (b.paid) periodPaid += b.amount;
        else if (late > 0) { periodOverdue += b.amount; overdueCount++; periodOverdueDays = Math.max(periodOverdueDays, late); }
        else { periodPending += b.amount; pendingCount++; }
      });
      expectedInPeriod += periodDue;
      paidBillsAmount += periodPaid;
      pendingPayments += periodPending;
      overduePayments += periodOverdue;
      if (subOverdueTotal > 0) { totalOverdue += subOverdueTotal; totalOverdueSubs++; }

      const overdue = calcOverdueDays(s.nextDueDate);
      const periodRemaining = periodPending + periodOverdue;
      const periodStatus = periodOverdue > 0 ? 'overdue' : periodPending > 0 ? 'pending' : periodDue > 0 ? 'paid' : 'none';

      // Skip orphaned subscriptions (client was deleted) from client grouping
      if (!s.client || !s.client._id) return;

      const clientId = String(s.client._id);
      if (!clientSummaries[clientId]) {
        clientSummaries[clientId] = {
          client: s.client,
          subscriptions: [],
          totalDue: 0,
          totalPaid: 0,
          overdueAmount: 0,
          overdueSubs: 0,
        };
      }
      clientSummaries[clientId].subscriptions.push({
        _id: s._id,
        title: s.title,
        type: s.subscriptionType,
        typeLabel: s.subscriptionType === 'custom' && s.customServiceType
          ? s.customServiceType
          : SUBSCRIPTION_TYPE_LABELS[s.subscriptionType] || s.subscriptionType,
        amount: s.amount,
        billingFrequency: s.billingFrequency,
        // state of this subscription's bill(s) in the chosen period
        periodStatus,                 // 'paid' | 'pending' | 'overdue' | 'none' (no bill this period)
        periodDue,
        periodBillDate,
        periodOverdueDays,
        status: periodStatus,
        overdueDays: overdue,
        nextDueDate: s.nextDueDate,
        remaining: periodRemaining,
        collectedThisMonth: collectedInPeriod,
      });
      clientSummaries[clientId].totalDue += periodDue;
      clientSummaries[clientId].totalPaid += collectedInPeriod;
      clientSummaries[clientId].pendingAmount = (clientSummaries[clientId].pendingAmount || 0) + periodPending;
      if (periodOverdue > 0) {
        clientSummaries[clientId].overdueAmount += periodOverdue;
        clientSummaries[clientId].overdueSubs++;
      }
    });

    // Hosting renewals coming up (next 30 days)
    const thirtyDaysOut = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    const hostingRenewals = await Subscription.find({
      'hostingDetails.expiryDate': { $lte: thirtyDaysOut, $gte: now },
      status: { $in: ['active', 'overdue'] },
      ...(subMatch.branch ? { branch: subMatch.branch } : {}),
    }).populate('client', 'name email').populate('project', 'title');

    // Monthly revenue for chart (last 12 months)
    const monthlyRevenue = [];
    for (let i = 11; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const monthStart = new Date(d.getFullYear(), d.getMonth(), 1);
      const monthEnd = new Date(d.getFullYear(), d.getMonth() + 1, 0, 23, 59, 59);
      let revenue = 0;
      subs.forEach((s) => {
        (s.payments || []).forEach((p) => {
          const pd = new Date(p.paidAt);
          if (pd >= monthStart && pd <= monthEnd) revenue += p.amount;
        });
      });
      monthlyRevenue.push({
        month: d.toLocaleString('default', { month: 'short' }),
        year: d.getFullYear(),
        revenue,
      });
    }

    // Subscription type distribution
    const typeDist = {};
    subs.forEach((s) => {
      const label = s.subscriptionType === 'custom' && s.customServiceType
        ? s.customServiceType
        : SUBSCRIPTION_TYPE_LABELS[s.subscriptionType] || s.subscriptionType;
      typeDist[label] = (typeDist[label] || 0) + 1;
    });

    const result = {
      totalMRR: Math.round(totalMRR),
      totalOverdue: Math.round(totalOverdue),
      totalCollected: Math.round(totalCollected),
      monthlyCollected: Math.round(monthlyCollected),
      totalOverdueSubs,
      expectedInPeriod: Math.round(expectedInPeriod),
      billsInPeriod,
      paidBillsAmount: Math.round(paidBillsAmount),
      pendingPayments: Math.round(pendingPayments),
      pendingCount,
      overduePayments: Math.round(overduePayments),
      overdueCount,
      carriedOver: Math.round(carriedOver),
      carriedOverCount,
      activeCount: subs.filter(s => s.status === 'active').length,
      totalSubscriptions: subs.length,
      clientSummaries: Object.values(clientSummaries),
      hostingRenewals,
      monthlyRevenue,
      typeDist: Object.entries(typeDist).map(([name, value]) => ({ name, value })),
      selectedPeriod: {
        // local dates (toISOString is UTC and would show the day before in Sri Lanka)
        startDate: `${rangeStart.getFullYear()}-${String(rangeStart.getMonth() + 1).padStart(2, '0')}-${String(rangeStart.getDate()).padStart(2, '0')}`,
        endDate: `${rangeEnd.getFullYear()}-${String(rangeEnd.getMonth() + 1).padStart(2, '0')}-${String(rangeEnd.getDate()).padStart(2, '0')}`,
      },
    };

    res.json({
      success: true,
      overview: result,
    });
  } catch (err) { next(err); }
};

// ── CHECK & UPDATE OVERDUE (cron-like) ────────────────
exports.processOverdue = async (req, res, next) => {
  try {
    const subs = await Subscription.find({ status: { $in: ['active', 'overdue'] } });
    let updated = 0;
    const now = new Date();

    for (const sub of subs) {
      const billing = computeSubscriptionBilling(sub, now);

      const hasChanged =
        sub.status !== billing.status ||
        sub.overdueDays !== billing.overdueDays ||
        sub.totalPaid !== billing.totalPaid ||
        sub.totalBilled !== billing.dynamicBilled;

      if (hasChanged) {
        const wasOverdue = sub.status === 'overdue';
        sub.status = billing.status;
        sub.overdueDays = billing.overdueDays;
        sub.lastOverdueCheck = now;
        sub.totalPaid = billing.totalPaid;
        sub.totalBilled = billing.dynamicBilled;
        await sub.save();
        updated++;

        if (!wasOverdue && billing.status === 'overdue' && billing.overdueDays > 0) {
          await createNotification({
            recipient: sub.client,
            title: '⚠️ Subscription Overdue',
            message: `Your "${sub.title}" subscription is ${billing.overdueDays} day(s) overdue. Please make payment to avoid service interruption.`,
            type: 'subscription',
            link: '/my-subscriptions',
          });
        }
      }
    }

    if (res && typeof res.json === 'function') {
      return res.json({ success: true, message: `Processed ${subs.length} subscriptions, ${updated} updated` });
    }
    return { success: true, message: `Processed ${subs.length} subscriptions, ${updated} updated` };
  } catch (err) {
    if (next && typeof next === 'function') return next(err);
    console.error('[processOverdue Error]:', err);
  }
};


// ── CREATE INVOICE FROM PAYMENT (admin) ─────────────────
exports.createInvoiceFromPayment = async (req, res, next) => {
  try {
    const sub = await Subscription.findById(req.params.id);
    if (!sub) return res.status(404).json({ success: false, message: 'Subscription not found' });
    const payment = sub.payments.id(req.params.paymentId);
    if (!payment) return res.status(404).json({ success: false, message: 'Payment not found' });
    
    const Invoice = require('../models/Invoice');
    
    // Check if an invoice already exists for this exact payment (compare timestamps)
    const existingInvoice = await Invoice.findOne({
      subscriptionRef: sub._id,
      invoiceDate: new Date(payment.paidAt),
      subtotal: payment.amount
    });
    
    if (existingInvoice) {
      return res.json({ success: true, message: 'Invoice retrieved', invoice: existingInvoice });
    }

    const SiteSetting = require('../models/SiteSetting');
    const settings = await SiteSetting.findOne();
    
    let signatures = {};
    if (settings) {
      if (req.body.withSeal && settings.sealUrl) {
        signatures.seal = { data: settings.sealUrl, note: '' };
      }
      if (settings.signatures && settings.signatures.director && settings.signatures.director.url) {
        signatures.authorizer = {
          data: settings.signatures.director.url,
          name: settings.quotationDirectorName || '',
          title: settings.signatures.director.label || 'Director'
        };
      }
    }

    let invoice = null;
    let attempts = 0;
    while (attempts < 3) {
      try {
        const { generateAutoInvoiceNo } = require('../utils/allocateInvoiceNoFromQuotation');
        const invoiceNo = await generateAutoInvoiceNo('INV');

        invoice = await Invoice.create({
          client: sub.client,
          project: sub.project,
          invoiceNo,
          invoiceDate: payment.paidAt,
          dueDate: payment.paidAt,
          serviceType: 'Subscription',
          source: 'subscription',
          subscriptionRef: sub._id,
          items: [{
            description: `Subscription Payment - ${sub.title}`,
            quantity: 1,
            unitPrice: payment.amount,
            total: payment.amount
          }],
          subtotal: payment.amount,
          total: payment.amount,
          status: 'paid',
          paymentMethod: payment.method,
          bankAccount: payment.bankAccount,
          notes: `Generated from subscription ${sub.subscriptionNo || sub.title} payment (${payment.reference || payment.note || 'No ref'})`,
          createdBy: req.user._id,
          signatures,
          payments: [{
            amount: payment.amount,
            date: payment.paidAt,
            method: payment.method,
            reference: payment.reference,
            notes: payment.note,
            bankAccount: payment.bankAccount,
            recordedBy: payment.recordedBy,
            isAdvance: false
          }]
        });
        break; // Success
      } catch (e) {
        if (e.code === 11000 && attempts < 2) {
          // If a race condition occurred and another request took this invoiceNo, retry.
          // Also check if the invoice was literally just created by the competing request
          const justCreated = await Invoice.findOne({
            subscriptionRef: sub._id,
            invoiceDate: new Date(payment.paidAt),
            subtotal: payment.amount
          });
          if (justCreated) {
            invoice = justCreated;
            break;
          }
          attempts++;
        } else {
          throw e;
        }
      }
    }

    res.json({ success: true, message: 'Invoice retrieved', invoice });
  } catch (err) { next(err); }
};

// ── SEND PAYMENT RECEIPT (admin) ───────────────────────
exports.sendPaymentReceipt = async (req, res, next) => {
  try {
    const sub = await Subscription.findById(req.params.id).populate('client', 'name email phone');
    if (!sub) return res.status(404).json({ success: false, message: 'Subscription not found' });
    const payment = sub.payments.id(req.params.paymentId);
    if (!payment) return res.status(404).json({ success: false, message: 'Payment not found' });
    
    const methods = req.body.methods || ['email'];
    const smsService = require('../services/smsService');
    const client = sub.client;

    let sentEmail = false;
    let sentSms = false;

    if (methods.includes('email') && client.email) {
      const { sendMail } = require('../utils/mailer');
      const html = `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
          <h2 style="color: #2563eb;">Payment Receipt</h2>
          <p>Dear ${client.name},</p>
          <p>We have received your payment of <strong>LKR ${payment.amount.toLocaleString()}</strong> for subscription <strong>${sub.title}</strong>.</p>
          <table style="width: 100%; border-collapse: collapse; margin-top: 15px;">
            <tr><td style="padding: 8px; border-bottom: 1px solid #e2e8f0;">Date</td><td style="padding: 8px; border-bottom: 1px solid #e2e8f0; font-weight: bold;">${new Date(payment.paidAt).toLocaleDateString()}</td></tr>
            <tr><td style="padding: 8px; border-bottom: 1px solid #e2e8f0;">Method</td><td style="padding: 8px; border-bottom: 1px solid #e2e8f0; font-weight: bold;">${payment.method.replace('_', ' ').toUpperCase()}</td></tr>
            ${payment.reference ? `<tr><td style="padding: 8px; border-bottom: 1px solid #e2e8f0;">Reference</td><td style="padding: 8px; border-bottom: 1px solid #e2e8f0; font-weight: bold;">${payment.reference}</td></tr>` : ''}
          </table>
          <p style="margin-top: 20px;">Thank you for your business!</p>
          <p style="font-size: 12px; color: #64748b;">— Raxwo Team</p>
        </div>
      `;
      await sendMail({
        to: client.email,
        subject: `Payment Receipt - ${sub.title}`,
        html,
        text: `We have received your payment of LKR ${payment.amount} for ${sub.title}.`
      });
      sentEmail = true;
    }

    if (methods.includes('sms') && client.phone) {
      const msg = `Dear ${client.name}, we received LKR ${payment.amount.toLocaleString()} for subscription "${sub.title}". Thank you!`;
      await smsService.sendSms(client.phone, msg, client.name, 'subscription');
      sentSms = true;
    }

    if (!sentEmail && !sentSms) return res.status(400).json({ success: false, message: 'No valid contact methods.' });
    
    res.json({ success: true, message: 'Receipt sent successfully' });
  } catch (err) { next(err); }
};

// ── CLIENT: get my subscription summary ───────────────
exports.getMySubscriptionSummary = async (req, res, next) => {
  try {
    const subs = await Subscription.find({ client: req.user._id })
      .populate('project', 'title status progress')
      .populate('previousProjects', 'title status')
      .sort({ createdAt: -1 });

    let totalDue = 0;
    let totalPaid = 0;
    let overdueCount = 0;
    const now = new Date();

    const enriched = subs.map((s) => {
      const obj = s.toObject();
      const billing = computeSubscriptionBilling(s, now);

      obj.totalPaid = billing.totalPaid;
      obj.totalBilled = billing.dynamicBilled;
      obj.remainingBalance = billing.remainingBalance;
      obj.overdueDays = billing.overdueDays;
      obj.status = billing.status;
      obj.typeLabel = SUBSCRIPTION_TYPE_LABELS[s.subscriptionType] || s.subscriptionType;

      totalDue += billing.dynamicBilled;
      totalPaid += billing.totalPaid;
      if (obj.overdueDays > 0) overdueCount++;
      return obj;
    });

    res.json({
      success: true,
      subscriptions: enriched,
      summary: {
        total: enriched.length,
        active: enriched.filter(s => s.status === 'active').length,
        overdue: overdueCount,
        totalDue,
        totalPaid,
        remaining: Math.max(0, totalDue - totalPaid),
      },
    });
  } catch (err) { next(err); }
};
