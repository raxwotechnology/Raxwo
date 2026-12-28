const Invoice = require('../../models/Invoice');
const Quotation = require('../../models/Quotation');
const Subscription = require('../../models/Subscription');
const Cheque = require('../../models/Cheque');
const PettyCash = require('../../models/PettyCash');
const BankAccount = require('../../models/BankAccount');
const { getProfitLoss } = require('../../controllers/financeController');
const { sum, count, avg, pct, titleCase, branchQ, inRange, callHandler } = require('./helpers');

const G = 'Finance';
const isPayrollAutoEntry = (e) => e.type === 'expense' && /^Payroll ID:/i.test(String(e.note || '').trim());

/**
 * Every income and expense line for the period, from the same calculation as
 * Financial Reports. Salary comes from paid payroll runs (the auto payroll ledger rows
 * are skipped so salary is never counted twice).
 */
async function financeLines(ctx) {
  const pl = await callHandler(getProfitLoss, { from: ctx.from, to: ctx.to, ...(ctx.branch ? { branch: ctx.branch } : {}) });
  const line = (e, type) => ({
    date: e.date, type, category: e.category || 'Other', title: e.title || '',
    method: e.paymentMethod || '', source: titleCase(e.source || 'finance entry'), amount: Number(e.amount || 0),
  });
  const rows = [
    ...(pl.incomeEntries || []).map((e) => line(e, 'income')),
    ...(pl.expenseEntries || []).filter((e) => !isPayrollAutoEntry(e)).map((e) => line(e, 'expense')),
    ...(pl.payrollRuns || []).map((p) => ({
      date: p.paidAt, type: 'expense', category: 'Payroll',
      title: `Salary ${p.month}/${p.year} - ${p.employee?.userId?.name || 'Employee'}`,
      method: titleCase(p.paymentMethod || ''), source: 'Payroll', amount: Number(p.netSalary || 0),
    })),
  ];
  return rows.sort((a, b) => new Date(b.date) - new Date(a.date));
}

const LINE_COLUMNS = [
  { key: 'date', label: 'Date', type: 'date' },
  { key: 'type', label: 'Type', type: 'text' },
  { key: 'category', label: 'Category', type: 'text' },
  { key: 'title', label: 'Description', type: 'text' },
  { key: 'method', label: 'Payment method', type: 'text' },
  { key: 'source', label: 'Source', type: 'text' },
  { key: 'amount', label: 'Amount (LKR)', type: 'money' },
];
const isInc = (r) => r.type === 'income';
const isExp = (r) => r.type === 'expense';
const ACTIVE_INVOICE = (r) => !['cancelled', 'draft'].includes(r.status);
const WON = ['accepted', 'confirmed', 'converted'];

async function invoiceRows(ctx) {
  const q = { ...branchQ(ctx.branch), $or: [{ invoiceDate: ctx.range }, { invoiceDate: null, createdAt: ctx.range }] };
  if (ctx.filters.status) q.status = ctx.filters.status;
  const list = await Invoice.find(q).populate('client', 'name').populate('project', 'title').lean();
  return list.map((i) => ({
    invoiceNo: i.invoiceNo, date: i.invoiceDate || i.createdAt, client: i.client?.name || '—',
    project: i.project?.title || '', serviceType: i.serviceType || '', status: i.status,
    currency: i.currency || 'LKR', total: Number(i.total || 0), paid: Number(i.totalPaid || 0),
    balance: Number(i.remainingBalance || 0), dueDate: i.dueDate,
  }));
}

module.exports = [
  {
    key: 'profit_loss', group: G, title: 'Profit & Loss',
    description: 'All income and expenses with net profit — same figures as Financial Reports.',
    dateLabel: 'Transaction date', filters: ['branch'],
    rows: financeLines, columns: LINE_COLUMNS,
    kpis: [
      { key: 'income', label: 'Total income', calc: (r) => sum(r, 'amount', isInc) },
      { key: 'expense', label: 'Total expenses', better: 'down', calc: (r) => sum(r, 'amount', isExp) },
      { key: 'net', label: 'Net profit', calc: (r) => sum(r, 'amount', isInc) - sum(r, 'amount', isExp) },
      { key: 'margin', label: 'Profit margin', type: 'percent', calc: (r) => { const i = sum(r, 'amount', isInc); return i ? pct(i - sum(r, 'amount', isExp), i) : 0; } },
    ],
    trend: { date: 'date', label: 'Income vs expenses', series: [{ label: 'Income', value: 'amount', where: isInc }, { label: 'Expenses', value: 'amount', where: isExp }] },
    breakdown: { by: (r) => `${r.type === 'income' ? 'Income' : 'Expense'} · ${r.category}`, value: 'amount', label: 'By category' },
    top: { by: 'amount', label: 'Largest transactions', columns: ['date', 'type', 'title', 'amount'] },
  },
  {
    key: 'income', group: G, title: 'Income',
    description: 'Every income line: invoices, subscriptions, cheques, petty cash and other income.',
    dateLabel: 'Received date', filters: ['branch'],
    rows: async (ctx) => (await financeLines(ctx)).filter(isInc), columns: LINE_COLUMNS,
    kpis: [
      { key: 'total', label: 'Total income', calc: (r) => sum(r, 'amount') },
      { key: 'count', label: 'Transactions', type: 'number', calc: (r) => count(r) },
      { key: 'avg', label: 'Average transaction', calc: (r) => avg(r, 'amount') },
    ],
    trend: { date: 'date', label: 'Income over time', series: [{ label: 'Income', value: 'amount' }] },
    breakdown: { by: 'category', value: 'amount', label: 'By category' },
    top: { by: 'amount', label: 'Largest income', columns: ['date', 'category', 'title', 'amount'] },
  },
  {
    key: 'expenses', group: G, title: 'Expenses',
    description: 'Every expense line: payroll, advances, loans, cheques, petty cash and other expenses.',
    dateLabel: 'Paid date', filters: ['branch'],
    rows: async (ctx) => (await financeLines(ctx)).filter(isExp), columns: LINE_COLUMNS,
    kpis: [
      { key: 'total', label: 'Total expenses', better: 'down', calc: (r) => sum(r, 'amount') },
      { key: 'payroll', label: 'Payroll', better: 'down', calc: (r) => sum(r, 'amount', (x) => x.category === 'Payroll') },
      { key: 'other', label: 'Other expenses', better: 'down', calc: (r) => sum(r, 'amount', (x) => x.category !== 'Payroll') },
      { key: 'count', label: 'Transactions', type: 'number', better: 'down', calc: (r) => count(r) },
    ],
    trend: { date: 'date', label: 'Expenses over time', series: [{ label: 'Expenses', value: 'amount' }] },
    breakdown: { by: 'category', value: 'amount', label: 'By category' },
    top: { by: 'amount', label: 'Largest expenses', columns: ['date', 'category', 'title', 'amount'] },
  },
  {
    key: 'invoices', group: G, title: 'Invoices',
    description: 'Invoices issued in the period with paid and outstanding amounts.',
    dateLabel: 'Invoice date',
    filters: ['branch', { key: 'status', label: 'Status', options: ['unpaid', 'partial', 'paid', 'overdue', 'draft', 'cancelled'] }],
    rows: invoiceRows,
    columns: [
      { key: 'invoiceNo', label: 'Invoice', type: 'text' }, { key: 'date', label: 'Date', type: 'date' },
      { key: 'client', label: 'Client', type: 'text' }, { key: 'project', label: 'Project', type: 'text' },
      { key: 'serviceType', label: 'Service', type: 'text' }, { key: 'status', label: 'Status', type: 'status' },
      { key: 'currency', label: 'Currency', type: 'text' }, { key: 'total', label: 'Total', type: 'money' },
      { key: 'paid', label: 'Paid', type: 'money' }, { key: 'balance', label: 'Balance', type: 'money' },
      { key: 'dueDate', label: 'Due date', type: 'date' },
    ],
    kpis: [
      { key: 'invoiced', label: 'Invoiced', calc: (r) => sum(r, 'total', ACTIVE_INVOICE) },
      { key: 'collected', label: 'Collected on these', calc: (r) => sum(r, 'paid', ACTIVE_INVOICE) },
      { key: 'outstanding', label: 'Outstanding', better: 'down', calc: (r) => sum(r, 'balance', ACTIVE_INVOICE) },
      { key: 'count', label: 'Invoices', type: 'number', calc: (r) => count(r, ACTIVE_INVOICE) },
      { key: 'avg', label: 'Average invoice', calc: (r) => avg(r, 'total', ACTIVE_INVOICE) },
      { key: 'collection', label: 'Collection rate', type: 'percent', calc: (r) => pct(sum(r, 'paid', ACTIVE_INVOICE), sum(r, 'total', ACTIVE_INVOICE)) },
    ],
    trend: { date: 'date', label: 'Invoiced vs collected', series: [{ label: 'Invoiced', value: 'total', where: ACTIVE_INVOICE }, { label: 'Collected', value: 'paid', where: ACTIVE_INVOICE }] },
    breakdown: { by: (r) => titleCase(r.status), value: 'total', label: 'By status' },
    top: { by: 'total', label: 'Largest invoices', columns: ['invoiceNo', 'client', 'status', 'total'], where: ACTIVE_INVOICE },
    notes: ['Draft and cancelled invoices are listed but not counted in the totals.'],
  },
  {
    key: 'invoice_payments', group: G, title: 'Invoice payments received',
    description: 'Every payment recorded against an invoice in the period.',
    dateLabel: 'Payment date', filters: ['branch'],
    rows: async (ctx) => {
      const list = await Invoice.find({ ...branchQ(ctx.branch), status: { $nin: ['cancelled', 'draft'] }, 'payments.date': ctx.range })
        .select('invoiceNo client payments currency').populate('client', 'name').lean();
      const rows = [];
      for (const i of list) {
        for (const p of i.payments || []) {
          if (!inRange(p.date, ctx.range)) continue;
          rows.push({ date: p.date, invoiceNo: i.invoiceNo, client: i.client?.name || '—', kind: p.isAdvance ? 'Advance' : 'Payment', method: titleCase(p.method || ''), reference: p.reference || '', currency: i.currency || 'LKR', amount: Number(p.amount || 0) });
        }
      }
      return rows.sort((a, b) => new Date(b.date) - new Date(a.date));
    },
    columns: [
      { key: 'date', label: 'Date', type: 'date' }, { key: 'invoiceNo', label: 'Invoice', type: 'text' },
      { key: 'client', label: 'Client', type: 'text' }, { key: 'kind', label: 'Kind', type: 'text' },
      { key: 'method', label: 'Method', type: 'text' }, { key: 'reference', label: 'Reference', type: 'text' },
      { key: 'currency', label: 'Currency', type: 'text' }, { key: 'amount', label: 'Amount', type: 'money' },
    ],
    kpis: [
      { key: 'total', label: 'Collected', calc: (r) => sum(r, 'amount') },
      { key: 'count', label: 'Payments', type: 'number', calc: (r) => count(r) },
      { key: 'avg', label: 'Average payment', calc: (r) => avg(r, 'amount') },
    ],
    trend: { date: 'date', label: 'Collections over time', series: [{ label: 'Collected', value: 'amount' }] },
    breakdown: { by: 'method', value: 'amount', label: 'By payment method' },
    top: { by: 'amount', label: 'Largest payments', columns: ['date', 'invoiceNo', 'client', 'amount'] },
  },
  {
    key: 'receivables', group: G, title: 'Outstanding & overdue invoices',
    description: 'Money clients still owe on the "To" date, grouped by how late it is (aging).',
    dated: false, dateLabel: 'As of the "To" date', filters: ['branch'],
    rows: async (ctx) => {
      const asOf = ctx.range.$lte;
      const list = await Invoice.find({
        ...branchQ(ctx.branch), status: { $nin: ['cancelled', 'draft', 'paid'] }, remainingBalance: { $gt: 0 },
        $or: [{ invoiceDate: { $lte: asOf } }, { invoiceDate: null, createdAt: { $lte: asOf } }],
      }).populate('client', 'name').lean();
      return list.map((i) => {
        const due = i.dueDate ? new Date(i.dueDate) : null;
        const late = due ? Math.floor((asOf - due) / 86400000) : 0;
        let aging = 'Not yet due';
        if (due && late > 90) aging = 'Over 90 days late';
        else if (due && late > 60) aging = '61–90 days late';
        else if (due && late > 30) aging = '31–60 days late';
        else if (due && late > 0) aging = '1–30 days late';
        return { invoiceNo: i.invoiceNo, client: i.client?.name || '—', date: i.invoiceDate || i.createdAt, dueDate: i.dueDate, daysLate: Math.max(0, late), aging, currency: i.currency || 'LKR', total: Number(i.total || 0), paid: Number(i.totalPaid || 0), balance: Number(i.remainingBalance || 0) };
      }).sort((a, b) => b.daysLate - a.daysLate);
    },
    columns: [
      { key: 'invoiceNo', label: 'Invoice', type: 'text' }, { key: 'client', label: 'Client', type: 'text' },
      { key: 'date', label: 'Invoice date', type: 'date' }, { key: 'dueDate', label: 'Due date', type: 'date' },
      { key: 'daysLate', label: 'Days late', type: 'number' }, { key: 'aging', label: 'Aging', type: 'text' },
      { key: 'currency', label: 'Currency', type: 'text' }, { key: 'total', label: 'Total', type: 'money' },
      { key: 'paid', label: 'Paid', type: 'money' }, { key: 'balance', label: 'Outstanding', type: 'money' },
    ],
    kpis: [
      { key: 'outstanding', label: 'Total outstanding', better: 'down', calc: (r) => sum(r, 'balance') },
      { key: 'overdue', label: 'Overdue amount', better: 'down', calc: (r) => sum(r, 'balance', (x) => x.daysLate > 0) },
      { key: 'count', label: 'Unpaid invoices', type: 'number', better: 'down', calc: (r) => count(r) },
      { key: 'over90', label: 'Over 90 days late', better: 'down', calc: (r) => sum(r, 'balance', (x) => x.daysLate > 90) },
    ],
    breakdown: { by: 'aging', value: 'balance', label: 'Aging' },
    top: { by: 'balance', label: 'Biggest debts', columns: ['invoiceNo', 'client', 'daysLate', 'balance'] },
  },
  {
    key: 'quotations', group: G, title: 'Quotations',
    description: 'Quotations created in the period and how many turned into business.',
    dateLabel: 'Quotation date',
    filters: ['branch', { key: 'status', label: 'Status', options: ['draft', 'sent', 'accepted', 'confirmed', 'rejected', 'expired', 'converted'] }],
    rows: async (ctx) => {
      const q = { ...branchQ(ctx.branch), $or: [{ quotationDate: ctx.range }, { quotationDate: null, createdAt: ctx.range }] };
      if (ctx.filters.status) q.status = ctx.filters.status;
      const list = await Quotation.find(q).populate('client', 'name').populate('convertedToInvoice', 'invoiceNo').lean();
      return list.map((x) => ({ quotationNo: x.quotationNo, date: x.quotationDate || x.createdAt, client: x.client?.name || '—', title: x.title || '', serviceType: x.serviceType || '', status: x.status, currency: x.currency || 'LKR', total: Number(x.total || 0), invoiceNo: x.convertedToInvoice?.invoiceNo || '' }));
    },
    columns: [
      { key: 'quotationNo', label: 'Quotation', type: 'text' }, { key: 'date', label: 'Date', type: 'date' },
      { key: 'client', label: 'Client', type: 'text' }, { key: 'title', label: 'Title', type: 'text' },
      { key: 'serviceType', label: 'Service', type: 'text' }, { key: 'status', label: 'Status', type: 'status' },
      { key: 'currency', label: 'Currency', type: 'text' }, { key: 'total', label: 'Total', type: 'money' },
      { key: 'invoiceNo', label: 'Invoice', type: 'text' },
    ],
    kpis: [
      { key: 'count', label: 'Quotations', type: 'number', calc: (r) => count(r) },
      { key: 'value', label: 'Total quoted', calc: (r) => sum(r, 'total') },
      { key: 'won', label: 'Won (accepted / converted)', type: 'number', calc: (r) => count(r, (x) => WON.includes(x.status)) },
      {
        key: 'winRate', label: 'Win rate', type: 'percent', hint: 'Won ÷ (won + rejected + expired)',
        calc: (r) => pct(count(r, (x) => WON.includes(x.status)), count(r, (x) => [...WON, 'rejected', 'expired'].includes(x.status))),
      },
    ],
    trend: { date: 'date', label: 'Quoted value over time', series: [{ label: 'Quoted', value: 'total' }] },
    breakdown: { by: (r) => titleCase(r.status), value: 'total', label: 'By status' },
    top: { by: 'total', label: 'Largest quotations', columns: ['quotationNo', 'client', 'status', 'total'] },
  },
  {
    key: 'subscriptions', group: G, title: 'Subscriptions',
    description: 'All subscriptions now, with monthly recurring revenue (MRR).',
    dated: false, dateLabel: 'Current status',
    filters: ['branch', { key: 'status', label: 'Status', options: ['active', 'overdue', 'hold', 'paused', 'cancelled', 'expired'] }],
    rows: async (ctx) => {
      const q = { ...branchQ(ctx.branch) };
      if (ctx.filters.status) q.status = ctx.filters.status;
      const months = { monthly: 1, quarterly: 3, semi_annual: 6, annual: 12 };
      const list = await Subscription.find(q).populate('client', 'name').lean();
      return list.map((s) => ({
        subscriptionNo: s.subscriptionNo, title: s.title, client: s.client?.name || '—',
        type: titleCase(s.subscriptionType === 'custom' ? (s.customServiceType || 'custom') : s.subscriptionType),
        frequency: titleCase(s.billingFrequency), status: s.status, amount: Number(s.amount || 0),
        mrr: Number(s.amount || 0) / (months[s.billingFrequency] || 1), nextDueDate: s.nextDueDate,
        totalPaid: Number(s.totalPaid || 0), overdueDays: Number(s.overdueDays || 0),
      }));
    },
    columns: [
      { key: 'subscriptionNo', label: 'No.', type: 'text' }, { key: 'title', label: 'Title', type: 'text' },
      { key: 'client', label: 'Client', type: 'text' }, { key: 'type', label: 'Type', type: 'text' },
      { key: 'frequency', label: 'Billing', type: 'text' }, { key: 'status', label: 'Status', type: 'status' },
      { key: 'amount', label: 'Amount', type: 'money' }, { key: 'mrr', label: 'Monthly value', type: 'money' },
      { key: 'nextDueDate', label: 'Next due', type: 'date' }, { key: 'totalPaid', label: 'Paid to date', type: 'money' },
      { key: 'overdueDays', label: 'Days overdue', type: 'number' },
    ],
    kpis: [
      { key: 'active', label: 'Active subscriptions', type: 'number', calc: (r) => count(r, (x) => x.status === 'active') },
      { key: 'mrr', label: 'Monthly recurring revenue', hint: 'Active + overdue, converted to a monthly amount', calc: (r) => sum(r, 'mrr', (x) => ['active', 'overdue'].includes(x.status)) },
      { key: 'overdue', label: 'Overdue', type: 'number', better: 'down', calc: (r) => count(r, (x) => x.status === 'overdue') },
      { key: 'paid', label: 'Paid to date (all)', calc: (r) => sum(r, 'totalPaid') },
    ],
    breakdown: { by: 'type', value: 'mrr', label: 'Monthly value by type', where: (x) => ['active', 'overdue'].includes(x.status) },
    top: { by: 'mrr', label: 'Most valuable subscriptions', columns: ['subscriptionNo', 'client', 'status', 'mrr'] },
  },
  {
    key: 'subscription_payments', group: G, title: 'Subscription payments',
    description: 'Payments recorded on subscriptions in the period.',
    dateLabel: 'Payment date', filters: ['branch'],
    rows: async (ctx) => {
      const list = await Subscription.find({ ...branchQ(ctx.branch), 'payments.paidAt': ctx.range }).select('subscriptionNo title client payments').populate('client', 'name').lean();
      const rows = [];
      for (const s of list) {
        for (const p of s.payments || []) {
          if (!inRange(p.paidAt, ctx.range)) continue;
          rows.push({ date: p.paidAt, subscriptionNo: s.subscriptionNo, title: s.title, client: s.client?.name || '—', method: titleCase(p.method || ''), reference: p.reference || '', amount: Number(p.amount || 0) });
        }
      }
      return rows.sort((a, b) => new Date(b.date) - new Date(a.date));
    },
    columns: [
      { key: 'date', label: 'Date', type: 'date' }, { key: 'subscriptionNo', label: 'No.', type: 'text' },
      { key: 'title', label: 'Subscription', type: 'text' }, { key: 'client', label: 'Client', type: 'text' },
      { key: 'method', label: 'Method', type: 'text' }, { key: 'reference', label: 'Reference', type: 'text' },
      { key: 'amount', label: 'Amount', type: 'money' },
    ],
    kpis: [
      { key: 'total', label: 'Collected', calc: (r) => sum(r, 'amount') },
      { key: 'count', label: 'Payments', type: 'number', calc: (r) => count(r) },
    ],
    trend: { date: 'date', label: 'Collections over time', series: [{ label: 'Collected', value: 'amount' }] },
    breakdown: { by: 'client', value: 'amount', label: 'By client' },
    top: { by: 'amount', label: 'Largest payments', columns: ['date', 'client', 'title', 'amount'] },
  },
  {
    key: 'cheques', group: G, title: 'Cheques',
    description: 'Incoming and outgoing cheques by cheque date and status.',
    dateLabel: 'Cheque date',
    filters: ['branch', { key: 'status', label: 'Status', options: ['pending', 'deposited', 'cleared', 'bounced', 'cancelled'] }, { key: 'direction', label: 'Direction', options: ['received', 'issued'] }],
    rows: async (ctx) => {
      const q = { ...branchQ(ctx.branch), chequeDate: ctx.range };
      if (ctx.filters.status) q.status = ctx.filters.status;
      if (ctx.filters.direction) q.direction = ctx.filters.direction;
      const list = await Cheque.find(q).populate('bankAccount', 'bankName accountNumber').lean();
      return list.map((c) => ({
        date: c.chequeDate, chequeNumber: c.chequeNumber,
        direction: ['issued', 'outgoing'].includes(c.direction) ? 'Outgoing' : 'Incoming', status: c.status,
        party: c.drawerOrPayee || '', source: titleCase(c.source),
        bank: c.bankAccount ? `${c.bankAccount.bankName} ${c.bankAccount.accountNumber}` : (c.bankName || ''), amount: Number(c.amount || 0),
      }));
    },
    columns: [
      { key: 'date', label: 'Cheque date', type: 'date' }, { key: 'chequeNumber', label: 'Cheque no.', type: 'text' },
      { key: 'direction', label: 'Direction', type: 'text' }, { key: 'status', label: 'Status', type: 'status' },
      { key: 'party', label: 'Drawer / payee', type: 'text' }, { key: 'source', label: 'Source', type: 'text' },
      { key: 'bank', label: 'Bank account', type: 'text' }, { key: 'amount', label: 'Amount', type: 'money' },
    ],
    kpis: [
      { key: 'in', label: 'Incoming cleared', calc: (r) => sum(r, 'amount', (x) => x.direction === 'Incoming' && ['cleared', 'deposited', 'paid', 'received'].includes(x.status)) },
      { key: 'out', label: 'Outgoing cleared', better: 'down', calc: (r) => sum(r, 'amount', (x) => x.direction === 'Outgoing' && ['cleared', 'deposited', 'paid'].includes(x.status)) },
      { key: 'pending', label: 'Pending amount', better: 'down', calc: (r) => sum(r, 'amount', (x) => x.status === 'pending') },
      { key: 'bounced', label: 'Bounced cheques', type: 'number', better: 'down', calc: (r) => count(r, (x) => x.status === 'bounced') },
    ],
    trend: { date: 'date', label: 'Cheques in vs out', series: [{ label: 'Incoming', value: 'amount', where: (x) => x.direction === 'Incoming' }, { label: 'Outgoing', value: 'amount', where: (x) => x.direction === 'Outgoing' }] },
    breakdown: { by: (r) => titleCase(r.status), value: 'amount', label: 'By status' },
    top: { by: 'amount', label: 'Largest cheques', columns: ['chequeNumber', 'direction', 'status', 'amount'] },
  },
  {
    key: 'petty_cash', group: G, title: 'Petty cash',
    description: 'Petty cash top-ups and spending.',
    dateLabel: 'Date', filters: ['branch', { key: 'type', label: 'In / out', options: ['in', 'out'] }],
    rows: async (ctx) => {
      const q = { ...branchQ(ctx.branch), date: ctx.range };
      if (ctx.filters.type) q.type = ctx.filters.type;
      const list = await PettyCash.find(q).sort({ date: -1 }).lean();
      return list.map((p) => ({ date: p.date, type: p.type === 'in' ? 'In' : 'Out', category: titleCase(p.category), description: p.description, paidTo: p.paidTo || '', method: titleCase(p.paymentType), amount: Number(p.amount || 0) }));
    },
    columns: [
      { key: 'date', label: 'Date', type: 'date' }, { key: 'type', label: 'In / out', type: 'text' },
      { key: 'category', label: 'Category', type: 'text' }, { key: 'description', label: 'Description', type: 'text' },
      { key: 'paidTo', label: 'Paid to', type: 'text' }, { key: 'method', label: 'Method', type: 'text' },
      { key: 'amount', label: 'Amount', type: 'money' },
    ],
    kpis: [
      { key: 'in', label: 'Cash in', calc: (r) => sum(r, 'amount', (x) => x.type === 'In') },
      { key: 'out', label: 'Cash out', better: 'down', calc: (r) => sum(r, 'amount', (x) => x.type === 'Out') },
      { key: 'net', label: 'Net', calc: (r) => sum(r, 'amount', (x) => x.type === 'In') - sum(r, 'amount', (x) => x.type === 'Out') },
    ],
    trend: { date: 'date', label: 'Petty cash in vs out', series: [{ label: 'In', value: 'amount', where: (x) => x.type === 'In' }, { label: 'Out', value: 'amount', where: (x) => x.type === 'Out' }] },
    breakdown: { by: 'category', value: 'amount', label: 'Spending by category', where: (x) => x.type === 'Out' },
    top: { by: 'amount', label: 'Largest spending', columns: ['date', 'category', 'description', 'amount'], where: (x) => x.type === 'Out' },
  },
  {
    key: 'bank_transactions', group: G, title: 'Bank transactions',
    description: 'Every deposit and withdrawal on company bank accounts.',
    dateLabel: 'Transaction date', filters: ['branch'],
    rows: async (ctx) => {
      const list = await BankAccount.find({ ...branchQ(ctx.branch) }).select('bankName accountNumber transactions').lean();
      const rows = [];
      for (const a of list) {
        for (const t of a.transactions || []) {
          if (!inRange(t.date, ctx.range)) continue;
          const credit = t.type === 'deposit' || t.type === 'transfer_in';
          rows.push({ date: t.date, bank: `${a.bankName} ${a.accountNumber}`, direction: credit ? 'Deposit' : 'Withdrawal', description: t.description || '', module: titleCase(t.moduleSource || 'manual'), amount: Number(t.amount || 0), balanceAfter: Number(t.balanceAfter || 0) });
        }
      }
      return rows.sort((a, b) => new Date(b.date) - new Date(a.date));
    },
    columns: [
      { key: 'date', label: 'Date', type: 'date' }, { key: 'bank', label: 'Account', type: 'text' },
      { key: 'direction', label: 'Type', type: 'text' }, { key: 'description', label: 'Description', type: 'text' },
      { key: 'module', label: 'From', type: 'text' }, { key: 'amount', label: 'Amount', type: 'money' },
      { key: 'balanceAfter', label: 'Balance after', type: 'money' },
    ],
    kpis: [
      { key: 'in', label: 'Deposits', calc: (r) => sum(r, 'amount', (x) => x.direction === 'Deposit') },
      { key: 'out', label: 'Withdrawals', better: 'down', calc: (r) => sum(r, 'amount', (x) => x.direction === 'Withdrawal') },
      { key: 'net', label: 'Net flow', calc: (r) => sum(r, 'amount', (x) => x.direction === 'Deposit') - sum(r, 'amount', (x) => x.direction === 'Withdrawal') },
      { key: 'count', label: 'Transactions', type: 'number', calc: (r) => count(r) },
    ],
    trend: { date: 'date', label: 'Deposits vs withdrawals', series: [{ label: 'Deposits', value: 'amount', where: (x) => x.direction === 'Deposit' }, { label: 'Withdrawals', value: 'amount', where: (x) => x.direction === 'Withdrawal' }] },
    breakdown: { by: 'module', value: 'amount', label: 'By source' },
    top: { by: 'amount', label: 'Largest transactions', columns: ['date', 'bank', 'direction', 'amount'] },
  },
  {
    key: 'bank_accounts', group: G, title: 'Bank account balances',
    description: 'Current balance of every company bank account.',
    dated: false, dateLabel: 'Current balance', filters: ['branch'],
    rows: async (ctx) => {
      const list = await BankAccount.find({ ...branchQ(ctx.branch) }).select('bankName accountNumber accountHolder accountType branchName currentBalance currency isActive').lean();
      return list.map((a) => ({ bank: a.bankName, accountNumber: a.accountNumber, holder: a.accountHolder, type: titleCase(a.accountType), branchName: a.branchName || '', status: a.isActive === false ? 'inactive' : 'active', currency: a.currency || 'LKR', balance: Number(a.currentBalance || 0) }));
    },
    columns: [
      { key: 'bank', label: 'Bank', type: 'text' }, { key: 'accountNumber', label: 'Account no.', type: 'text' },
      { key: 'holder', label: 'Holder', type: 'text' }, { key: 'type', label: 'Type', type: 'text' },
      { key: 'branchName', label: 'Bank branch', type: 'text' }, { key: 'status', label: 'Status', type: 'status' },
      { key: 'currency', label: 'Currency', type: 'text' }, { key: 'balance', label: 'Balance', type: 'money' },
    ],
    kpis: [
      { key: 'total', label: 'Total balance', calc: (r) => sum(r, 'balance', (x) => x.status === 'active') },
      { key: 'count', label: 'Active accounts', type: 'number', calc: (r) => count(r, (x) => x.status === 'active') },
    ],
    breakdown: { by: 'bank', value: 'balance', label: 'Balance by bank', where: (x) => x.status === 'active' },
  },
];
