const User = require('../../models/User');
const ClientProfile = require('../../models/ClientProfile');
const Invoice = require('../../models/Invoice');
const Booking = require('../../models/Booking');
const Project = require('../../models/Project');
const WorkLog = require('../../models/WorkLog');
const Request = require('../../models/Request');
const ToolAssignment = require('../../models/ToolAssignment');
const AuditLog = require('../../models/AuditLog');
const { sum, count, avg, pct, titleCase, branchQ, inRange, employeeMap, empInBranch } = require('./helpers');

const DONE_PROJECT = ['completed', 'completed_payment_pending', 'paid_completed'];

module.exports = [
  // ── Sales & Clients ──────────────────────────────────────────────
  {
    key: 'clients', group: 'Sales & Clients', title: 'Clients',
    description: 'Every client with what they were invoiced and paid in the period, plus lifetime balance.',
    dateLabel: 'Invoice date', filters: ['branch', { key: 'status', label: 'Client status', options: ['Active', 'Lead', 'Prospect', 'Inactive', 'Lost'] }],
    rows: async (ctx) => {
      const users = await User.find({ role: 'client', ...branchQ(ctx.branch) }).select('name email phone isActive createdAt').lean();
      const profiles = await ClientProfile.find({}).select('userId companyName clientType industry clientSource status').lean();
      const profileByUser = new Map(profiles.map((p) => [String(p.userId), p]));
      const invoices = await Invoice.find({ status: { $nin: ['cancelled', 'draft'] } }).select('client total totalPaid remainingBalance invoiceDate createdAt payments').lean();
      const stats = new Map();
      for (const i of invoices) {
        const k = String(i.client);
        const s = stats.get(k) || { invoiced: 0, paid: 0, balance: 0, lifetime: 0 };
        const d = i.invoiceDate || i.createdAt;
        if (inRange(d, ctx.range)) s.invoiced += Number(i.total || 0);
        for (const p of i.payments || []) if (inRange(p.date, ctx.range)) s.paid += Number(p.amount || 0);
        s.balance += Number(i.remainingBalance || 0);
        s.lifetime += Number(i.totalPaid || 0);
        stats.set(k, s);
      }
      return users.map((u) => {
        const p = profileByUser.get(String(u._id)) || {};
        const s = stats.get(String(u._id)) || { invoiced: 0, paid: 0, balance: 0, lifetime: 0 };
        return { name: u.name, company: p.companyName || '', email: u.email, phone: u.phone || '', type: p.clientType || '', industry: p.industry || '', source: titleCase(p.clientSource || ''), status: p.status || (u.isActive === false ? 'Inactive' : 'Active'), since: u.createdAt, invoiced: s.invoiced, paid: s.paid, balance: s.balance, lifetime: s.lifetime };
      }).filter((r) => !ctx.filters.status || r.status === ctx.filters.status);
    },
    columns: [
      { key: 'name', label: 'Client', type: 'text' }, { key: 'company', label: 'Company', type: 'text' },
      { key: 'email', label: 'Email', type: 'text' }, { key: 'phone', label: 'Phone', type: 'text' },
      { key: 'type', label: 'Type', type: 'text' }, { key: 'source', label: 'Source', type: 'text' },
      { key: 'status', label: 'Status', type: 'status' }, { key: 'since', label: 'Client since', type: 'date' },
      { key: 'invoiced', label: 'Invoiced (period)', type: 'money' }, { key: 'paid', label: 'Paid (period)', type: 'money' },
      { key: 'balance', label: 'Owes now', type: 'money' }, { key: 'lifetime', label: 'Paid lifetime', type: 'money' },
    ],
    kpis: [
      { key: 'clients', label: 'Clients', type: 'number', calc: (r) => count(r) },
      { key: 'new', label: 'New clients', type: 'number', calc: (r, ctx) => count(r, (x) => inRange(x.since, ctx.range)) },
      { key: 'buying', label: 'Clients invoiced', type: 'number', calc: (r) => count(r, (x) => x.invoiced > 0) },
      { key: 'revenue', label: 'Paid in period', calc: (r) => sum(r, 'paid') },
      { key: 'owed', label: 'Owed to us now', better: 'down', calc: (r) => sum(r, 'balance') },
    ],
    breakdown: { by: (r) => r.source || 'Not set', label: 'Clients by source' },
    top: { by: 'paid', label: 'Top clients by payments', columns: ['name', 'company', 'paid', 'balance'] },
    compare: false,
  },
  {
    key: 'bookings', group: 'Sales & Clients', title: 'Bookings',
    description: 'Service and product bookings made from the website in the period.',
    dateLabel: 'Booked on', filters: [{ key: 'status', label: 'Status', options: ['pending', 'confirmed', 'in_progress', 'completed', 'cancelled', 'rejected'] }],
    rows: async (ctx) => {
      const q = { createdAt: ctx.range };
      if (ctx.filters.status) q.status = ctx.filters.status;
      const list = await Booking.find(q).populate('client', 'name email').lean();
      return list.map((b) => ({ date: b.createdAt, client: b.client?.name || b.guestName || 'Guest', email: b.client?.email || b.guestEmail || '', kind: titleCase(b.bookingType), service: b.service || b.productDetails?.title || '', status: b.status, payment: titleCase(b.paymentStatus), preferredDate: b.preferredDate, budget: Number(b.budget || 0), amount: Number(b.amount || 0) }));
    },
    columns: [
      { key: 'date', label: 'Booked', type: 'date' }, { key: 'client', label: 'Client', type: 'text' },
      { key: 'email', label: 'Email', type: 'text' }, { key: 'kind', label: 'Kind', type: 'text' },
      { key: 'service', label: 'Service / product', type: 'text' }, { key: 'status', label: 'Status', type: 'status' },
      { key: 'payment', label: 'Payment', type: 'text' }, { key: 'preferredDate', label: 'Preferred date', type: 'date' },
      { key: 'budget', label: 'Budget', type: 'money' }, { key: 'amount', label: 'Amount', type: 'money' },
    ],
    kpis: [
      { key: 'count', label: 'Bookings', type: 'number', calc: (r) => count(r) },
      { key: 'confirmed', label: 'Confirmed or done', type: 'number', calc: (r) => count(r, (x) => ['confirmed', 'in_progress', 'completed'].includes(x.status)) },
      { key: 'conversion', label: 'Conversion rate', type: 'percent', calc: (r) => pct(count(r, (x) => ['confirmed', 'in_progress', 'completed'].includes(x.status)), r.length) },
      { key: 'pending', label: 'Waiting for reply', type: 'number', better: 'down', calc: (r) => count(r, (x) => x.status === 'pending') },
      { key: 'budget', label: 'Total budget', calc: (r) => sum(r, 'budget') },
    ],
    trend: { date: 'date', label: 'Bookings over time', type: 'number', series: [{ label: 'Bookings' }] },
    breakdown: { by: (r) => r.service || 'Other', label: 'Most requested' },
    top: { by: 'budget', label: 'Largest budgets', columns: ['date', 'client', 'service', 'budget'] },
  },
  // ── Projects & Operations ────────────────────────────────────────
  {
    key: 'projects', group: 'Projects & Operations', title: 'Projects',
    description: 'All projects now: progress, deadlines, budget vs invoiced vs paid, and team cost.',
    dated: false, dateLabel: 'Current status',
    filters: ['branch', { key: 'status', label: 'Status', options: ['planning', 'active', 'on_hold', 'overdue', 'completed', 'completed_payment_pending', 'paid_completed', 'cancelled'] }],
    rows: async (ctx) => {
      const q = { ...branchQ(ctx.branch) };
      if (ctx.filters.status) q.status = ctx.filters.status;
      const list = await Project.find(q).populate('client', 'name').populate('projectManager', 'name').lean();
      const invIds = list.flatMap((p) => [p.invoice, ...(p.linkedInvoices || [])]).filter(Boolean);
      const invoices = await Invoice.find({ _id: { $in: invIds }, status: { $nin: ['cancelled', 'draft'] } }).select('total totalPaid').lean();
      const invById = new Map(invoices.map((i) => [String(i._id), i]));
      const now = new Date();
      return list.map((p) => {
        const ids = [...new Set([p.invoice, ...(p.linkedInvoices || [])].filter(Boolean).map(String))];
        const inv = ids.map((id) => invById.get(id)).filter(Boolean);
        const teamCost = (p.salaryAllocations || []).reduce((s, a) => s + Number(a.amount || 0) + Number(a.commission || 0), 0);
        const late = p.deadline && new Date(p.deadline) < now && !DONE_PROJECT.includes(p.status) && p.status !== 'cancelled';
        return { title: p.title, client: p.client?.name || '—', manager: p.projectManager?.name || '', serviceType: p.serviceType || '', status: p.status, priority: p.priority || '', progress: Number(p.progress || 0), start: p.startDate, deadline: p.deadline, late: late ? 'Yes' : 'No', team: (p.salaryAllocations || []).length || (p.assignedEmployees || []).length, budget: Number(p.budget || 0), invoiced: inv.reduce((s, i) => s + Number(i.total || 0), 0), paid: inv.reduce((s, i) => s + Number(i.totalPaid || 0), 0), teamCost };
      });
    },
    columns: [
      { key: 'title', label: 'Project', type: 'text' }, { key: 'client', label: 'Client', type: 'text' },
      { key: 'manager', label: 'Manager', type: 'text' }, { key: 'serviceType', label: 'Service', type: 'text' },
      { key: 'status', label: 'Status', type: 'status' }, { key: 'priority', label: 'Priority', type: 'text' },
      { key: 'progress', label: 'Progress %', type: 'number' }, { key: 'start', label: 'Start', type: 'date' },
      { key: 'deadline', label: 'Deadline', type: 'date' }, { key: 'late', label: 'Past deadline', type: 'text' },
      { key: 'team', label: 'Team size', type: 'number' }, { key: 'budget', label: 'Budget', type: 'money' },
      { key: 'invoiced', label: 'Invoiced', type: 'money' }, { key: 'paid', label: 'Paid', type: 'money' },
      { key: 'teamCost', label: 'Team cost', type: 'money' },
    ],
    kpis: [
      { key: 'active', label: 'Active projects', type: 'number', calc: (r) => count(r, (x) => ['planning', 'active', 'on_hold', 'overdue'].includes(x.status)) },
      { key: 'done', label: 'Completed', type: 'number', calc: (r) => count(r, (x) => DONE_PROJECT.includes(x.status)) },
      { key: 'late', label: 'Past deadline', type: 'number', better: 'down', calc: (r) => count(r, (x) => x.late === 'Yes') },
      { key: 'invoiced', label: 'Invoiced', calc: (r) => sum(r, 'invoiced') },
      { key: 'paid', label: 'Collected', calc: (r) => sum(r, 'paid') },
      { key: 'margin', label: 'Collected minus team cost', calc: (r) => sum(r, 'paid') - sum(r, 'teamCost') },
    ],
    breakdown: { by: (r) => titleCase(r.status), label: 'By status' },
    top: { by: 'invoiced', label: 'Biggest projects', columns: ['title', 'client', 'status', 'invoiced'] },
  },
  {
    key: 'work_logs', group: 'Projects & Operations', title: 'Daily work logs',
    description: 'Hours logged by staff per day and their approval status.',
    dateLabel: 'Work date', filters: ['branch', { key: 'approvalStatus', label: 'Approval', options: ['pending', 'approved', 'rejected'] }],
    rows: async (ctx) => {
      const emps = await employeeMap();
      const q = { date: ctx.range };
      if (ctx.filters.approvalStatus) q.approvalStatus = ctx.filters.approvalStatus;
      const list = await WorkLog.find(q).lean();
      return list.map((w) => {
        const e = emps.get(String(w.employee));
        return { _emp: e, date: w.date, employee: e?.name || '—', role: titleCase(w.employeeRole), tasks: (w.tasks || []).length, taskNames: (w.tasks || []).map((t) => t.taskName).filter(Boolean).join('; '), hours: Number(w.totalHours || (w.tasks || []).reduce((s, t) => s + Number(t.hours || 0), 0)), approval: w.approvalStatus || 'pending', blockers: w.blockers || '' };
      }).filter((r) => empInBranch(r._emp, ctx.branch)).sort((a, b) => new Date(b.date) - new Date(a.date));
    },
    columns: [
      { key: 'date', label: 'Date', type: 'date' }, { key: 'employee', label: 'Employee', type: 'text' },
      { key: 'role', label: 'Role', type: 'text' }, { key: 'tasks', label: 'Tasks', type: 'number' },
      { key: 'taskNames', label: 'Task names', type: 'text' }, { key: 'hours', label: 'Hours', type: 'hours' },
      { key: 'approval', label: 'Approval', type: 'status' }, { key: 'blockers', label: 'Blockers', type: 'text' },
    ],
    kpis: [
      { key: 'hours', label: 'Hours logged', type: 'hours', calc: (r) => sum(r, 'hours') },
      { key: 'logs', label: 'Logs submitted', type: 'number', calc: (r) => count(r) },
      { key: 'avg', label: 'Average hours / log', type: 'hours', calc: (r) => avg(r, 'hours') },
      { key: 'pending', label: 'Waiting for approval', type: 'number', better: 'down', calc: (r) => count(r, (x) => x.approval === 'pending') },
    ],
    trend: { date: 'date', label: 'Hours logged over time', type: 'hours', series: [{ label: 'Hours', value: 'hours' }] },
    breakdown: { by: 'employee', value: 'hours', type: 'hours', label: 'Hours by employee' },
    top: { by: 'hours', label: 'Longest logs', columns: ['date', 'employee', 'tasks', 'hours'] },
  },
  {
    key: 'requests', group: 'Projects & Operations', title: 'Staff requests',
    description: 'Letters, tools and other requests from staff, and how they were handled.',
    dateLabel: 'Requested on', filters: [{ key: 'status', label: 'Status', options: ['pending', 'manager_approved', 'admin_approved', 'rejected'] }],
    rows: async (ctx) => {
      const emps = await employeeMap();
      const q = { createdAt: ctx.range };
      if (ctx.filters.status) q.status = ctx.filters.status;
      const list = await Request.find(q).lean();
      return list.map((r) => ({ date: r.createdAt, employee: emps.get(String(r.employee))?.name || '—', type: titleCase(r.type), subject: r.subject || '', status: r.status, updated: r.updatedAt }));
    },
    columns: [
      { key: 'date', label: 'Requested', type: 'date' }, { key: 'employee', label: 'Employee', type: 'text' },
      { key: 'type', label: 'Type', type: 'text' }, { key: 'subject', label: 'Subject', type: 'text' },
      { key: 'status', label: 'Status', type: 'status' }, { key: 'updated', label: 'Last update', type: 'date' },
    ],
    kpis: [
      { key: 'count', label: 'Requests', type: 'number', calc: (r) => count(r) },
      { key: 'approved', label: 'Approved', type: 'number', calc: (r) => count(r, (x) => x.status === 'admin_approved') },
      { key: 'pending', label: 'Still open', type: 'number', better: 'down', calc: (r) => count(r, (x) => ['pending', 'manager_approved'].includes(x.status)) },
    ],
    trend: { date: 'date', label: 'Requests over time', type: 'number', series: [{ label: 'Requests' }] },
    breakdown: { by: 'type', label: 'By type' },
  },
  {
    key: 'tool_assignments', group: 'Projects & Operations', title: 'Tool assignments',
    description: 'Software and accounts given to staff. Passwords and licence keys are never included.',
    dated: false, dateLabel: 'Current status', filters: [{ key: 'status', label: 'Status', options: ['active', 'pending', 'revoked'] }],
    rows: async (ctx) => {
      const emps = await employeeMap();
      const q = {};
      if (ctx.filters.status) q.status = ctx.filters.status;
      const list = await ToolAssignment.find(q).select('-accountPassword -licenseKey').lean();
      return list.map((t) => ({ employee: emps.get(String(t.employee))?.name || '—', tool: t.toolName, type: titleCase(t.toolType), status: t.status, assigned: t.createdAt, expires: t.expiresAt }));
    },
    columns: [
      { key: 'employee', label: 'Employee', type: 'text' }, { key: 'tool', label: 'Tool', type: 'text' },
      { key: 'type', label: 'Type', type: 'text' }, { key: 'status', label: 'Status', type: 'status' },
      { key: 'assigned', label: 'Assigned', type: 'date' }, { key: 'expires', label: 'Expires', type: 'date' },
    ],
    kpis: [
      { key: 'active', label: 'Active tools', type: 'number', calc: (r) => count(r, (x) => x.status === 'active') },
      { key: 'expiring', label: 'Expiring in 30 days', type: 'number', better: 'down', calc: (r) => count(r, (x) => x.status === 'active' && x.expires && new Date(x.expires) - new Date() < 30 * 86400000) },
      { key: 'people', label: 'Staff with tools', type: 'number', calc: (r) => new Set(r.filter((x) => x.status === 'active').map((x) => x.employee)).size },
    ],
    breakdown: { by: 'type', label: 'Active tools by type', where: (x) => x.status === 'active' },
  },
  // ── System ───────────────────────────────────────────────────────
  {
    key: 'audit_log', group: 'System', title: 'Audit log',
    description: 'Who did what in the system (logins, approvals, payments, deletions).',
    dateLabel: 'Date',
    filters: [{ key: 'action', label: 'Action', options: ['create', 'update', 'delete', 'approve', 'reject', 'pay', 'export', 'login', 'logout', 'view'] }, { key: 'severity', label: 'Severity', options: ['info', 'warning', 'critical'] }],
    rows: async (ctx) => {
      const q = { createdAt: ctx.range };
      if (ctx.filters.action) q.action = ctx.filters.action;
      if (ctx.filters.severity) q.severity = ctx.filters.severity;
      const list = await AuditLog.find(q).select('-changes -userAgent').sort({ createdAt: -1 }).limit(20000).lean();
      return list.map((a) => ({ date: a.createdAt, user: a.userName || '—', role: titleCase(a.userRole), action: titleCase(a.action), module: titleCase(a.module), entity: a.entityName || '', description: a.description || '', severity: a.severity || 'info' }));
    },
    columns: [
      { key: 'date', label: 'Date & time', type: 'datetime' }, { key: 'user', label: 'User', type: 'text' },
      { key: 'role', label: 'Role', type: 'text' }, { key: 'action', label: 'Action', type: 'text' },
      { key: 'module', label: 'Module', type: 'text' }, { key: 'entity', label: 'Record', type: 'text' },
      { key: 'description', label: 'Details', type: 'text' }, { key: 'severity', label: 'Severity', type: 'status' },
    ],
    kpis: [
      { key: 'events', label: 'Events', type: 'number', calc: (r) => count(r) },
      { key: 'users', label: 'Active users', type: 'number', calc: (r) => new Set(r.map((x) => x.user)).size },
      { key: 'deletes', label: 'Deletions', type: 'number', better: 'down', calc: (r) => count(r, (x) => x.action === 'Delete') },
      { key: 'critical', label: 'Critical events', type: 'number', better: 'down', calc: (r) => count(r, (x) => x.severity === 'critical') },
    ],
    trend: { date: 'date', label: 'Activity over time', type: 'number', series: [{ label: 'Events' }] },
    breakdown: { by: 'module', label: 'By module' },
  },
];

