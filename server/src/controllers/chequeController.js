const mongoose = require('mongoose');
const Cheque = require('../models/Cheque');
const PettyCash = require('../models/PettyCash');
const { syncChequeBankLedger, reverseChequeBankLedger, statusNeedsBankLedger } = require('../utils/chequeLedger');

function normalizeDirection(d) {
  const v = String(d || '').toLowerCase();
  if (v === 'incoming') return 'received';
  if (v === 'outgoing') return 'issued';
  return v;
}

const MODULE_LABEL = { payroll: 'Payroll', advance: 'Advances', petty_cash: 'Petty Cash' };

/**
 * Which module owns this cheque's money ('' = the Cheques page itself).
 * Older records have no managedBy, so recognise them by how those modules created them.
 */
function chequeOwner(cheque, pettyCashChequeIds) {
  if (cheque.managedBy) return cheque.managedBy;
  const notes = String(cheque.notes || '');
  if (cheque.source === 'payroll' && /^Salary \d/.test(notes)) return 'payroll';
  if (cheque.source === 'payroll' && /^Advance:/.test(notes)) return 'advance';
  if (pettyCashChequeIds && pettyCashChequeIds.has(String(cheque._id))) return 'petty_cash';
  return '';
}

async function pettyCashChequeIdSet() {
  const ids = await PettyCash.distinct('linkedCheque', { linkedCheque: { $ne: null } });
  return new Set(ids.map(String));
}

function ownedChequeMessage(owner) {
  return `This cheque was created from ${MODULE_LABEL[owner] || owner}. Change its amount, bank or status there, so the bank balance and reports stay correct.`;
}

exports.getCheque = async (req, res, next) => {
  try {
    const cheque = await Cheque.findById(req.params.id)
      .populate('bankAccount', 'bankName accountNumber accountHolder branchName currentBalance')
      .populate('linkedSubscription', 'title subscriptionNo status nextDueDate')
      .populate('linkedInvoice', 'invoiceNo status total remainingBalance')
      .populate('recordedBy', 'name email')
      .populate('branch', 'name')
      .lean();
    if (!cheque) return res.status(404).json({ success: false, message: 'Cheque not found' });
    cheque.managedBy = chequeOwner(cheque, await pettyCashChequeIdSet());
    res.json({ success: true, cheque });
  } catch (err) { next(err); }
};

exports.listCheques = async (req, res, next) => {
  try {
    const q = {};
    if (req.query.status) q.status = req.query.status;
    if (req.query.source) q.source = req.query.source;
    if (req.query.direction) q.direction = normalizeDirection(req.query.direction);
    if (req.query.branch) q.branch = req.query.branch;
    if (req.query.paymentType) q.paymentType = req.query.paymentType;
    if (req.query.fromDate || req.query.toDate) {
      q.chequeDate = {};
      if (req.query.fromDate) q.chequeDate.$gte = new Date(req.query.fromDate);
      if (req.query.toDate) {
        const end = new Date(req.query.toDate);
        end.setHours(23, 59, 59, 999);
        q.chequeDate.$lte = end;
      }
    }

    const cheques = await Cheque.find(q)
      .populate('bankAccount', 'bankName accountNumber accountHolder branchName currentBalance')
      .populate('linkedSubscription', 'title subscriptionNo status nextDueDate')
      .populate('linkedInvoice', 'invoiceNo status total remainingBalance')
      .populate('recordedBy', 'name email')
      .populate('branch', 'name')
      .sort({ chequeDate: -1, createdAt: -1 })
      .lean();

    const pettyIds = await pettyCashChequeIdSet();
    cheques.forEach((c) => { c.managedBy = chequeOwner(c, pettyIds); });

    res.json({ success: true, count: cheques.length, cheques });
  } catch (err) { next(err); }
};

exports.createCheque = async (req, res, next) => {
  try {
    const body = { ...req.body };
    body.direction = normalizeDirection(body.direction);
    if (!body.amount || Number(body.amount) <= 0) {
      return res.status(400).json({ success: false, message: 'Valid amount required' });
    }
    if (!body.chequeNumber?.trim()) {
      return res.status(400).json({ success: false, message: 'Cheque number required' });
    }
    if (!body.bankAccount) body.bankAccount = undefined;

    const newStatus = String(body.status || 'pending').toLowerCase();
    if (statusNeedsBankLedger(newStatus, body.direction) && !body.bankAccount) {
      return res.status(400).json({
        success: false,
        message: 'Bank account is required when cheque status is paid, cleared, or deposited',
      });
    }

    const doc = await Cheque.create({
      ...body,
      recordedBy: req.user._id,
    });

    let ledgerAction = null;
    if (body.bankAccount && statusNeedsBankLedger(doc.status, doc.direction)) {
      ledgerAction = await syncChequeBankLedger(doc, { recordedBy: req.user._id });
    }

    const populated = await Cheque.findById(doc._id)
      .populate('bankAccount', 'bankName accountNumber currentBalance')
      .populate('recordedBy', 'name');
    res.status(201).json({ success: true, cheque: populated, ledgerAction });
  } catch (err) { next(err); }
};

exports.updateCheque = async (req, res, next) => {
  try {
    const cheque = await Cheque.findById(req.params.id);
    if (!cheque) return res.status(404).json({ success: false, message: 'Cheque not found' });

    const updates = { ...req.body };
    delete updates.ledgerPosted; delete updates.ledgerPostedAt; delete updates.ledgerPostedStatus; delete updates.managedBy;
    if (updates.direction) updates.direction = normalizeDirection(updates.direction);
    if (updates.bankAccount === '') updates.bankAccount = null;
    if (updates.amount != null && !(Number(updates.amount) > 0)) {
      return res.status(400).json({ success: false, message: 'Valid amount required' });
    }

    const nextStatus = updates.status != null ? String(updates.status).toLowerCase() : cheque.status;
    const direction = updates.direction || cheque.direction;
    const nextAmount = updates.amount != null ? Number(updates.amount) : Number(cheque.amount || 0);
    const bankId = updates.bankAccount !== undefined ? updates.bankAccount : cheque.bankAccount;

    // Did anything that moves money change?
    const moneyChanged = nextStatus !== cheque.status
      || direction !== cheque.direction
      || nextAmount !== Number(cheque.amount || 0)
      || String(bankId || '') !== String(cheque.bankAccount || '');

    const owner = chequeOwner(cheque, await pettyCashChequeIdSet());
    if (owner && moneyChanged) {
      return res.status(400).json({ success: false, message: ownedChequeMessage(owner) });
    }

    const needsLedger = statusNeedsBankLedger(nextStatus, direction);
    if (needsLedger && !bankId) {
      return res.status(400).json({
        success: false,
        message: 'Select a bank account before marking this cheque as paid or cleared',
      });
    }

    // 1) Undo the old bank entry (using the OLD amount/bank) when the cheque no longer
    //    counts (bounced, cancelled, back to pending) or its amount/bank/direction changed.
    let reversed = false;
    if (cheque.ledgerPosted && moneyChanged) {
      const stillSamePosting = needsLedger
        && direction === cheque.direction
        && nextAmount === Number(cheque.amount || 0)
        && String(bankId || '') === String(cheque.bankAccount || '');
      if (!stillSamePosting) {
        reversed = (await reverseChequeBankLedger(cheque, { recordedBy: req.user._id })) === 'reversed';
      }
    }

    Object.assign(cheque, updates);
    await cheque.save();

    // 2) Post the new bank entry if the cheque now counts and is not posted.
    let posted = null;
    // (never for cheques owned by Payroll/Advances/Petty Cash: that module already moved the money)
    if (!owner && cheque.bankAccount && needsLedger && !cheque.ledgerPosted) {
      posted = await syncChequeBankLedger(cheque, { recordedBy: req.user._id });
    }
    const ledgerAction = reversed && posted ? 'adjusted' : (reversed ? 'reversed' : posted);

    const populated = await Cheque.findById(cheque._id)
      .populate('bankAccount', 'bankName accountNumber currentBalance')
      .populate('recordedBy', 'name');

    res.json({
      success: true,
      cheque: populated,
      ledgerAction,
      bankUpdated: Boolean(ledgerAction),
    });
  } catch (err) { next(err); }
};

exports.deleteCheque = async (req, res, next) => {
  try {
    const c = await Cheque.findById(req.params.id);
    if (!c) return res.status(404).json({ success: false, message: 'Cheque not found' });
    const owner = chequeOwner(c, await pettyCashChequeIdSet());
    if (owner) return res.status(400).json({ success: false, message: ownedChequeMessage(owner) });
    // Give the money back to / take it from the bank before the record disappears
    if (c.ledgerPosted) await reverseChequeBankLedger(c, { recordedBy: req.user._id });
    await Cheque.findByIdAndDelete(c._id);
    res.json({ success: true, message: 'Deleted' });
  } catch (err) { next(err); }
};
