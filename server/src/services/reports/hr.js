const Employee = require('../../models/Employee');
const Payroll = require('../../models/Payroll');
const Advance = require('../../models/Advance');
const Loan = require('../../models/Loan');
const Attendance = require('../../models/Attendance');
const Leave = require('../../models/Leave');
const Performance = require('../../models/Performance');
const Application = require('../../models/Application');
const { sum, count, avg, pct, titleCase, oid, inRange, employeeMap, empInBranch } = require('./helpers');

const G = 'HR & Payroll';
const ACTIVE_EMP = ['active', 'internship', 'contract', 'on_leave'];

/** Payrolls whose month overlaps the period (payroll belongs to a month, not a day). */
async function payrollRows(ctx) {
  const emps = await employeeMap();
  const y1 = ctx.range.$gte.getFullYear(); const y2 = ctx.range.$lte.getFullYear();
  const q = { year: { $gte: y1, $lte: y2 } };
  if (ctx.filters.status) q.status = ctx.filters.status;
  const list = await Payroll.find(q).lean();
  return list.filter((p) => {
    const start = new Date(p.year, p.month - 1, 1);
    const end = new Date(p.year, p.month, 0, 23, 59, 59, 999);
    return start <= ctx.range.$lte && end >= ctx.range.$gte;
  }).map((p) => {
    const e = emps.get(String(p.employee)) || {};
    return {
      _emp: e, date: new Date(p.year, p.month - 1, 1), period: `${String(p.month).padStart(2, '0')}/${p.year}`,
      employeeNo: e.employeeNo || '', employee: e.name || '—', department: e.department || '',
      basic: Number(p.basicSalary || 0), allowances: Number(p.allowances || 0), overtime: Number(p.otPay || p.overtime || 0),
      bonus: Number(p.bonus || 0) + Number(p.commissions || 0) + Number(p.projectCommissions || 0) + Number(p.incentives || 0),
      gross: Number(p.grossSalary || 0), deductions: Number(p.totalDeductions || 0),
      epfEmployee: Number(p.epfEmployee || 0), epfEmployer: Number(p.epfEmployer || 0), etfEmployer: Number(p.etfEmployer || 0),
      tax: Number(p.incomeTaxDeduction || 0), net: Number(p.netSalary || 0), status: p.status, paidAt: p.paidAt,
    };
  }).filter((r) => empInBranch(r._emp, ctx.branch));
}

module.exports = [
  {
    key: 'employees', group: G, title: 'Employees',
    description: 'Everyone on the staff list now, with joiners and leavers in the period.',
    dated: false, dateLabel: 'Current staff',
    filters: ['branch', { key: 'status', label: 'Status', options: ['active', 'internship', 'contract', 'on_leave', 'resigned', 'terminated', 'inactive', 'suspended'] }],
    rows: async (ctx) => {
      const q = {};
      if (oid(ctx.branch)) q.branch = oid(ctx.branch);
      if (ctx.filters.status) q.status = ctx.filters.status;
      const list = await Employee.find(q).populate('userId', 'name email').populate('branch', 'name').lean();
      return list.map((e) => ({
        employeeNo: e.employeeNo || '', name: e.userId?.name || '—', email: e.userId?.email || '',
        department: e.department || '', designation: e.designation || '', type: titleCase(e.employmentType),
        status: e.status, branch: e.branch?.name || '', joined: e.joinedDate, left: e.resignationDate,
        basicSalary: Number(e.basicSalary || 0), allowances: Number(e.allowances || 0),
      }));
    },
    columns: [
      { key: 'employeeNo', label: 'Emp no.', type: 'text' }, { key: 'name', label: 'Name', type: 'text' },
      { key: 'email', label: 'Email', type: 'text' }, { key: 'department', label: 'Department', type: 'text' },
      { key: 'designation', label: 'Designation', type: 'text' }, { key: 'type', label: 'Type', type: 'text' },
      { key: 'status', label: 'Status', type: 'status' }, { key: 'branch', label: 'Branch', type: 'text' },
      { key: 'joined', label: 'Joined', type: 'date' }, { key: 'left', label: 'Left', type: 'date' },
      { key: 'basicSalary', label: 'Basic salary', type: 'money' }, { key: 'allowances', label: 'Allowances', type: 'money' },
    ],
    kpis: [
      { key: 'headcount', label: 'Active headcount', type: 'number', calc: (r) => count(r, (x) => ACTIVE_EMP.includes(x.status)) },
      { key: 'joiners', label: 'Joined in period', type: 'number', calc: (r, ctx) => count(r, (x) => inRange(x.joined, ctx.range)) },
      { key: 'leavers', label: 'Left in period', type: 'number', better: 'down', calc: (r, ctx) => count(r, (x) => inRange(x.left, ctx.range)) },
      { key: 'payroll', label: 'Monthly basic + allowances', calc: (r) => sum(r, 'basicSalary', (x) => ACTIVE_EMP.includes(x.status)) + sum(r, 'allowances', (x) => ACTIVE_EMP.includes(x.status)) },
      { key: 'avg', label: 'Average basic salary', calc: (r) => avg(r, 'basicSalary', (x) => ACTIVE_EMP.includes(x.status)) },
    ],
    breakdown: { by: (r) => r.department || 'No department', label: 'Active staff by department', where: (x) => ACTIVE_EMP.includes(x.status) },
    top: { by: 'basicSalary', label: 'Highest basic salaries', columns: ['name', 'department', 'designation', 'basicSalary'], where: (x) => ACTIVE_EMP.includes(x.status) },
  },
  {
    key: 'payroll', group: G, title: 'Payroll',
    description: 'Salary sheets for the months in the period: gross, deductions and net pay.',
    dateLabel: 'Payroll month',
    filters: ['branch', { key: 'status', label: 'Status', options: ['draft', 'reviewed', 'approved', 'paid'] }],
    rows: payrollRows,
    columns: [
      { key: 'period', label: 'Month', type: 'text' }, { key: 'employeeNo', label: 'Emp no.', type: 'text' },
      { key: 'employee', label: 'Employee', type: 'text' }, { key: 'department', label: 'Department', type: 'text' },
      { key: 'basic', label: 'Basic', type: 'money' }, { key: 'allowances', label: 'Allowances', type: 'money' },
      { key: 'overtime', label: 'Overtime', type: 'money' }, { key: 'bonus', label: 'Bonus & commission', type: 'money' },
      { key: 'gross', label: 'Gross', type: 'money' }, { key: 'deductions', label: 'Deductions', type: 'money' },
      { key: 'net', label: 'Net pay', type: 'money' }, { key: 'status', label: 'Status', type: 'status' },
      { key: 'paidAt', label: 'Paid on', type: 'date' },
    ],
    kpis: [
      { key: 'gross', label: 'Total gross', better: 'down', calc: (r) => sum(r, 'gross') },
      { key: 'net', label: 'Total net pay', better: 'down', calc: (r) => sum(r, 'net') },
      { key: 'cost', label: 'Employer cost', better: 'down', hint: 'Gross + employer EPF 12% + ETF 3%', calc: (r) => sum(r, 'gross') + sum(r, 'epfEmployer') + sum(r, 'etfEmployer') },
      { key: 'paid', label: 'Paid so far', calc: (r) => sum(r, 'net', (x) => x.status === 'paid') },
      { key: 'unpaid', label: 'Still to pay', better: 'down', calc: (r) => sum(r, 'net', (x) => x.status !== 'paid') },
      { key: 'count', label: 'Payslips', type: 'number', calc: (r) => count(r) },
    ],
    trend: { date: 'date', label: 'Payroll by month', series: [{ label: 'Gross', value: 'gross' }, { label: 'Net', value: 'net' }] },
    breakdown: { by: (r) => r.department || 'No department', value: 'net', label: 'Net pay by department' },
    top: { by: 'net', label: 'Highest net pay', columns: ['period', 'employee', 'department', 'net'] },
  },
  {
    key: 'epf_etf', group: G, title: 'EPF / ETF',
    description: 'Statutory EPF (employee 8%, employer 12%) and ETF (3%) contributions from payroll.',
    dateLabel: 'Payroll month', filters: ['branch'],
    rows: payrollRows,
    columns: [
      { key: 'period', label: 'Month', type: 'text' }, { key: 'employeeNo', label: 'Emp no.', type: 'text' },
      { key: 'employee', label: 'Employee', type: 'text' }, { key: 'basic', label: 'Basic', type: 'money' },
      { key: 'epfEmployee', label: 'EPF employee', type: 'money' }, { key: 'epfEmployer', label: 'EPF employer', type: 'money' },
      { key: 'etfEmployer', label: 'ETF employer', type: 'money' }, { key: 'status', label: 'Payroll status', type: 'status' },
    ],
    kpis: [
      { key: 'epfEmp', label: 'EPF employee (8%)', calc: (r) => sum(r, 'epfEmployee') },
      { key: 'epfEr', label: 'EPF employer (12%)', calc: (r) => sum(r, 'epfEmployer') },
      { key: 'etf', label: 'ETF employer (3%)', calc: (r) => sum(r, 'etfEmployer') },
      { key: 'total', label: 'Total to pay', calc: (r) => sum(r, 'epfEmployee') + sum(r, 'epfEmployer') + sum(r, 'etfEmployer') },
    ],
    trend: { date: 'date', label: 'Contributions by month', series: [{ label: 'EPF', value: (x) => x.epfEmployee + x.epfEmployer }, { label: 'ETF', value: 'etfEmployer' }] },
    breakdown: { by: 'employee', value: (x) => x.epfEmployee + x.epfEmployer + x.etfEmployer, label: 'By employee' },
  },
  {
    key: 'advances_loans', group: G, title: 'Advances & loans',
    description: 'Salary advances and staff loans given in the period, with what is still owed.',
    dateLabel: 'Given on', filters: ['branch', { key: 'kind', label: 'Kind', options: ['advance', 'loan'] }],
    rows: async (ctx) => {
      const emps = await employeeMap();
      const rows = [];
      if (ctx.filters.kind !== 'loan') {
        for (const a of await Advance.find({ date: ctx.range }).lean()) {
          const e = emps.get(String(a.employee));
          if (!empInBranch(e, ctx.branch)) continue;
          rows.push({ date: a.date, kind: 'Advance', employee: e?.name || '—', department: e?.department || '', reason: a.reason || '', amount: Number(a.amount || 0), recovered: Number(a.totalRecovered || 0), outstanding: Number(a.outstandingBalance ?? a.amount ?? 0), status: a.status });
        }
      }
      if (ctx.filters.kind !== 'advance') {
        for (const l of await Loan.find({ startDate: ctx.range }).lean()) {
          const e = emps.get(String(l.employee));
          if (!empInBranch(e, ctx.branch)) continue;
          rows.push({ date: l.startDate, kind: 'Loan', employee: e?.name || '—', department: e?.department || '', reason: l.reason || '', amount: Number(l.totalAmount || 0), recovered: Number(l.totalPaid || 0), outstanding: Number(l.outstandingBalance || 0), status: l.status });
        }
      }
      return rows.sort((a, b) => new Date(b.date) - new Date(a.date));
    },
    columns: [
      { key: 'date', label: 'Date', type: 'date' }, { key: 'kind', label: 'Kind', type: 'text' },
      { key: 'employee', label: 'Employee', type: 'text' }, { key: 'department', label: 'Department', type: 'text' },
      { key: 'reason', label: 'Reason', type: 'text' }, { key: 'amount', label: 'Amount', type: 'money' },
      { key: 'recovered', label: 'Recovered', type: 'money' }, { key: 'outstanding', label: 'Outstanding', type: 'money' },
      { key: 'status', label: 'Status', type: 'status' },
    ],
    kpis: [
      { key: 'advances', label: 'Advances given', better: 'down', calc: (r) => sum(r, 'amount', (x) => x.kind === 'Advance') },
      { key: 'loans', label: 'Loans given', better: 'down', calc: (r) => sum(r, 'amount', (x) => x.kind === 'Loan') },
      { key: 'recovered', label: 'Recovered', calc: (r) => sum(r, 'recovered') },
      { key: 'outstanding', label: 'Still owed', better: 'down', calc: (r) => sum(r, 'outstanding') },
    ],
    trend: { date: 'date', label: 'Given over time', series: [{ label: 'Advances', value: 'amount', where: (x) => x.kind === 'Advance' }, { label: 'Loans', value: 'amount', where: (x) => x.kind === 'Loan' }] },
    breakdown: { by: 'employee', value: 'outstanding', label: 'Still owed by employee' },
    top: { by: 'outstanding', label: 'Largest balances', columns: ['employee', 'kind', 'amount', 'outstanding'] },
  },
  {
    key: 'attendance', group: G, title: 'Attendance',
    description: 'Daily attendance: presence, lateness, hours worked and overtime.',
    dateLabel: 'Date',
    filters: ['branch', { key: 'status', label: 'Status', options: ['present', 'present_short', 'late', 'half_day', 'short_leave', 'leave', 'absent'] }],
    rows: async (ctx) => {
      const emps = await employeeMap();
      const q = { date: ctx.range };
      if (ctx.filters.status) q.status = ctx.filters.status;
      const list = await Attendance.find(q).lean();
      return list.map((a) => {
        const e = emps.get(String(a.employee));
        return { _emp: e, date: a.date, employee: e?.name || '—', department: e?.department || '', status: a.status, checkIn: a.checkIn, checkOut: a.checkOut, hours: Number(a.totalWorkedHours || 0), otHours: Number(a.otHours || 0), deductions: Number(a.lateDeductionAmount || 0) + Number(a.hourlyDeductionAmount || 0) };
      }).filter((r) => empInBranch(r._emp, ctx.branch)).sort((a, b) => new Date(b.date) - new Date(a.date));
    },
    columns: [
      { key: 'date', label: 'Date', type: 'date' }, { key: 'employee', label: 'Employee', type: 'text' },
      { key: 'department', label: 'Department', type: 'text' }, { key: 'status', label: 'Status', type: 'status' },
      { key: 'checkIn', label: 'Check in', type: 'time' }, { key: 'checkOut', label: 'Check out', type: 'time' },
      { key: 'hours', label: 'Hours worked', type: 'hours' }, { key: 'otHours', label: 'OT hours', type: 'hours' },
      { key: 'deductions', label: 'Late / hourly deductions', type: 'money' },
    ],
    kpis: [
      { key: 'rate', label: 'Attendance rate', type: 'percent', hint: 'Present, late, short or half day ÷ all records', calc: (r) => pct(count(r, (x) => ['present', 'present_short', 'late', 'half_day', 'short_leave'].includes(x.status)), r.length) },
      { key: 'absent', label: 'Absent days', type: 'number', better: 'down', calc: (r) => count(r, (x) => x.status === 'absent') },
      { key: 'late', label: 'Late arrivals', type: 'number', better: 'down', calc: (r) => count(r, (x) => x.status === 'late') },
      { key: 'avgHours', label: 'Average hours / day', type: 'hours', calc: (r) => avg(r, 'hours', (x) => x.hours > 0) },
      { key: 'ot', label: 'Overtime hours', type: 'hours', calc: (r) => sum(r, 'otHours') },
    ],
    trend: { date: 'date', label: 'Daily attendance', type: 'number', series: [{ label: 'Present', where: (x) => ['present', 'present_short', 'late', 'half_day', 'short_leave'].includes(x.status) }, { label: 'Absent', where: (x) => x.status === 'absent' }] },
    breakdown: { by: (r) => titleCase(r.status), label: 'By status' },
    top: { by: 'hours', label: 'Longest days', columns: ['date', 'employee', 'hours', 'otHours'] },
  },
  {
    key: 'leaves', group: G, title: 'Leaves',
    description: 'Leave requests starting in the period, by type and approval status.',
    dateLabel: 'Leave start date',
    filters: ['branch', { key: 'status', label: 'Status', options: ['pending', 'approved', 'rejected'] }, { key: 'leaveType', label: 'Type', options: ['annual', 'casual', 'medical', 'sick', 'half_day', 'short_leave', 'no_pay', 'maternity', 'paternity', 'unpaid'] }],
    rows: async (ctx) => {
      const emps = await employeeMap();
      const q = { startDate: ctx.range };
      if (ctx.filters.status) q.status = ctx.filters.status;
      if (ctx.filters.leaveType) q.leaveType = ctx.filters.leaveType;
      const list = await Leave.find(q).lean();
      return list.map((l) => {
        const e = emps.get(String(l.employee));
        return { _emp: e, date: l.startDate, employee: e?.name || '—', department: e?.department || '', leaveType: titleCase(l.leaveType), start: l.startDate, end: l.endDate, days: Number(l.days || 0), status: l.status, reason: l.reason || '' };
      }).filter((r) => empInBranch(r._emp, ctx.branch)).sort((a, b) => new Date(b.date) - new Date(a.date));
    },
    columns: [
      { key: 'employee', label: 'Employee', type: 'text' }, { key: 'department', label: 'Department', type: 'text' },
      { key: 'leaveType', label: 'Type', type: 'text' }, { key: 'start', label: 'From', type: 'date' },
      { key: 'end', label: 'To', type: 'date' }, { key: 'days', label: 'Days', type: 'number' },
      { key: 'status', label: 'Status', type: 'status' }, { key: 'reason', label: 'Reason', type: 'text' },
    ],
    kpis: [
      { key: 'days', label: 'Approved leave days', type: 'number', better: 'down', calc: (r) => sum(r, 'days', (x) => x.status === 'approved') },
      { key: 'requests', label: 'Requests', type: 'number', calc: (r) => count(r) },
      { key: 'pending', label: 'Waiting for approval', type: 'number', better: 'down', calc: (r) => count(r, (x) => x.status === 'pending') },
      { key: 'approval', label: 'Approval rate', type: 'percent', calc: (r) => pct(count(r, (x) => x.status === 'approved'), count(r, (x) => x.status !== 'pending')) },
    ],
    trend: { date: 'date', label: 'Leave days over time', type: 'number', series: [{ label: 'Approved days', value: 'days', where: (x) => x.status === 'approved' }] },
    breakdown: { by: 'leaveType', value: 'days', type: 'number', label: 'Days by leave type', where: (x) => x.status === 'approved' },
    top: { by: 'days', label: 'Most days taken', columns: ['employee', 'leaveType', 'days', 'status'], where: (x) => x.status === 'approved' },
  },
  {
    key: 'performance', group: G, title: 'Performance',
    description: 'Monthly performance scores for the months in the period.',
    dateLabel: 'Review month', filters: [],
    rows: async (ctx) => {
      const list = await Performance.find({ year: { $gte: ctx.range.$gte.getFullYear(), $lte: ctx.range.$lte.getFullYear() } }).populate('developer', 'name').populate('project', 'title').lean();
      return list.filter((p) => {
        const start = new Date(p.year, p.month - 1, 1);
        const end = new Date(p.year, p.month, 0, 23, 59, 59, 999);
        return start <= ctx.range.$lte && end >= ctx.range.$gte;
      }).map((p) => ({ date: new Date(p.year, p.month - 1, 1), period: `${String(p.month).padStart(2, '0')}/${p.year}`, employee: p.developer?.name || '—', project: p.project?.title || '', tasks: Number(p.tasksCompleted || 0), commits: Number(p.commits || 0), quality: Number(p.codeQuality || 0), collaboration: Number(p.collaboration || 0), score: Number(p.score || 0) }));
    },
    columns: [
      { key: 'period', label: 'Month', type: 'text' }, { key: 'employee', label: 'Employee', type: 'text' },
      { key: 'project', label: 'Project', type: 'text' }, { key: 'tasks', label: 'Tasks done', type: 'number' },
      { key: 'commits', label: 'Commits', type: 'number' }, { key: 'quality', label: 'Code quality', type: 'number' },
      { key: 'collaboration', label: 'Collaboration', type: 'number' }, { key: 'score', label: 'Score', type: 'number' },
    ],
    kpis: [
      { key: 'avg', label: 'Average score', type: 'number', calc: (r) => avg(r, 'score') },
      { key: 'tasks', label: 'Tasks completed', type: 'number', calc: (r) => sum(r, 'tasks') },
      { key: 'reviews', label: 'Reviews', type: 'number', calc: (r) => count(r) },
    ],
    trend: { date: 'date', label: 'Tasks completed by month', type: 'number', series: [{ label: 'Tasks', value: 'tasks' }] },
    breakdown: { by: 'employee', value: 'score', agg: 'avg', type: 'number', label: 'Average score by employee' },
    top: { by: 'score', label: 'Top performers', columns: ['period', 'employee', 'tasks', 'score'] },
  },
  {
    key: 'recruitment', group: G, title: 'Recruitment',
    description: 'Job applications received in the period and how far they got.',
    dateLabel: 'Applied on',
    filters: [{ key: 'status', label: 'Status', options: ['new', 'reviewing', 'shortlisted', 'interview', 'offered', 'hired', 'rejected'] }],
    rows: async (ctx) => {
      const q = { createdAt: ctx.range };
      if (ctx.filters.status) q.status = ctx.filters.status;
      const list = await Application.find(q).populate('job', 'title department').lean();
      return list.map((a) => ({ date: a.createdAt, name: a.name, email: a.email, job: a.job?.title || '—', department: a.job?.department || '', experienceYears: Number(a.experienceYears || 0), matchScore: Number(a.matchScore || 0), status: a.status, interviewDate: a.interviewDate }));
    },
    columns: [
      { key: 'date', label: 'Applied', type: 'date' }, { key: 'name', label: 'Candidate', type: 'text' },
      { key: 'email', label: 'Email', type: 'text' }, { key: 'job', label: 'Job', type: 'text' },
      { key: 'department', label: 'Department', type: 'text' }, { key: 'experienceYears', label: 'Experience (yrs)', type: 'number' },
      { key: 'matchScore', label: 'Match score', type: 'number' }, { key: 'status', label: 'Status', type: 'status' },
      { key: 'interviewDate', label: 'Interview', type: 'date' },
    ],
    kpis: [
      { key: 'apps', label: 'Applications', type: 'number', calc: (r) => count(r) },
      { key: 'interviews', label: 'Interviewed', type: 'number', calc: (r) => count(r, (x) => ['interview', 'offered', 'hired'].includes(x.status)) },
      { key: 'hired', label: 'Hired', type: 'number', calc: (r) => count(r, (x) => x.status === 'hired') },
      { key: 'hireRate', label: 'Hire rate', type: 'percent', calc: (r) => pct(count(r, (x) => x.status === 'hired'), r.length) },
      { key: 'match', label: 'Average match score', type: 'number', calc: (r) => avg(r, 'matchScore') },
    ],
    trend: { date: 'date', label: 'Applications over time', type: 'number', series: [{ label: 'Applications' }] },
    breakdown: { by: (r) => titleCase(r.status), label: 'Pipeline by stage' },
    top: { by: 'matchScore', label: 'Best matching candidates', columns: ['name', 'job', 'status', 'matchScore'] },
  },
];
