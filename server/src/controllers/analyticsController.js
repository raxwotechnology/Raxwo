const User = require('../models/User');
const Employee = require('../models/Employee');
const Project = require('../models/Project');
const Payroll = require('../models/Payroll');
const Application = require('../models/Application');
const Invoice = require('../models/Invoice');
const Leave = require('../models/Leave');
const Notification = require('../models/Notification');
const Attendance = require('../models/Attendance');
const Subscription = require('../models/Subscription');
const FinanceEntry = require('../models/FinanceEntry');
const Advance = require('../models/Advance');
const Loan = require('../models/Loan');
const BankAccount = require('../models/BankAccount');
const PettyCash = require('../models/PettyCash');
const Request = require('../models/Request');
const WorkLog = require('../models/WorkLog');
const SignatureRequest = require('../models/SignatureRequest');
const { createNotification } = require('../services/notificationService');
const { isTopManagerOrAdmin } = require('../utils/userPermissions');
const { getManagerScope } = require('../utils/managerScope');
const { getGeminiConfig, testGeminiApiKey, analyzeProfitWithGemini, analyzeDomainWithGemini, maskKey } = require('../services/geminiService');
const SiteSetting = require('../models/SiteSetting');
const mongoose = require('mongoose');
const axios = require('axios');

const dateRange = (start, end) => ({
  $gte: start ? new Date(start) : new Date(new Date().getFullYear(), 0, 1),
  $lte: end ? new Date(end + 'T23:59:59.999Z') : new Date(),
});
const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

// ─── Helpers to generate match conditions with optional branch ──────────────
const getEmpMatch = (branchId) => branchId ? { branch: branchId } : {};
const getProjMatch = (branchId) => branchId ? { branch: branchId } : {};
const getInvMatch = (branchId) => branchId ? { branch: branchId } : {};
const getFinMatch = (branchId) => branchId ? { branch: branchId } : {};
const getSubMatch = (branchId) => branchId ? { branch: branchId } : {};

async function getEmpIds(branchId) {
  if (!branchId) return null;
  const emps = await Employee.find({ branch: branchId }).select('_id');
  return emps.map(e => e._id);
}

// @desc    Admin dashboard analytics
// @route   GET /api/analytics/dashboard
exports.getDashboard = async (req, res, next) => {
  try {
    const { branch } = req.query;
    const now = new Date();
    const currentYear = now.getFullYear();
    const monthStart = new Date(currentYear, now.getMonth(), 1);
    const monthEnd = new Date(currentYear, now.getMonth() + 1, 0, 23, 59, 59, 999);

    const isTopMgr = isTopManagerOrAdmin(req.user);

    let empMatch = getEmpMatch(branch);
    let projMatch = getProjMatch(branch);
    const invMatch = getInvMatch(branch);
    const finMatch = getFinMatch(branch);
    const subMatch = getSubMatch(branch);
    let relatedEmpMatch = {};

    if (!isTopMgr) {
      empMatch = { ...empMatch, manager: req.user._id };
      const assignedEmps = await Employee.find(empMatch).select('_id');
      const assignedEmpIds = assignedEmps.map(e => e._id);
      relatedEmpMatch = { employee: { $in: assignedEmpIds } };
      projMatch = {
        ...projMatch,
        $or: [
          { projectManager: req.user._id },
          { teamMembers: req.user._id },
          { leader: req.user._id }
        ]
      };
    } else {
      const branchEmpIds = await getEmpIds(branch);
      relatedEmpMatch = branchEmpIds ? { employee: { $in: branchEmpIds } } : {};
    }

    const [
      totalEmployees, activeEmployees, internCount,
      totalProjects, activeProjects, completedProjects, pendingProjects,
      totalUsers, clientCount,
      totalApplications, newApplications,
      pendingLeaves, insufficientLeaves,
      totalSubscriptions, activeSubscriptions, overdueSubscriptions,
      pendingInvoices, draftPayrolls, adminCount,
      pendingRequests, pendingWorkLogs,
    ] = await Promise.all([
      Employee.countDocuments(empMatch),
      Employee.countDocuments({ ...empMatch, status: { $in: ['active', 'internship', 'contract', 'on_leave'] } }),
      Employee.countDocuments({ ...empMatch, employmentType: 'intern', status: 'internship' }),
      Project.countDocuments(projMatch),
      Project.countDocuments({ ...projMatch, status: 'active' }),
      Project.countDocuments({ ...projMatch, status: 'completed' }),
      Project.countDocuments({ ...projMatch, status: 'planning' }),
      User.countDocuments(),
      User.countDocuments({ role: 'client' }),
      Application.countDocuments(),
      Application.countDocuments({ status: 'new' }),
      Leave.countDocuments({ ...relatedEmpMatch, status: 'pending' }),
      Leave.countDocuments({ ...relatedEmpMatch, status: 'pending', insufficientBalance: true }),
      Subscription.countDocuments(subMatch),
      Subscription.countDocuments({ ...subMatch, status: 'active' }),
      Subscription.countDocuments({ ...subMatch, status: 'overdue' }),
      Invoice.countDocuments({ ...invMatch, status: 'unpaid' }),
      Payroll.countDocuments({ ...relatedEmpMatch, status: 'draft' }),
      User.countDocuments({ role: 'admin' }),
      Request.countDocuments({ status: 'pending' }),
      WorkLog.countDocuments({ approvalStatus: 'pending' }),
    ]);

    // Outstanding advance & loan balances
    const [advResult, loanResult] = await Promise.all([
      Advance.aggregate([{ $match: { ...relatedEmpMatch, status: 'active' } }, { $group: { _id: null, total: { $sum: '$outstandingBalance' } } }]),
      Loan.aggregate([{ $match: { ...relatedEmpMatch, status: 'active' } }, { $group: { _id: null, total: { $sum: '$outstandingBalance' } } }]),
    ]);
    const outstandingAdvances = advResult[0]?.total || 0;
    const outstandingLoans = loanResult[0]?.total || 0;

    // Expiring interns (internship.endDate within next 7 days)
    const next7 = new Date(now.getTime() + 7 * 86400000);
    const expiredInterns = await Employee.countDocuments({
      ...empMatch,
      employmentType: 'intern', status: 'internship',
      'internship.endDate': { $lte: next7 },
    });

    // Revenue this year (from paid invoices)
    const [revenueData, expenseData] = await Promise.all([
      Invoice.aggregate([
        { $match: { ...invMatch, status: 'paid', createdAt: { $gte: new Date(`${currentYear}-01-01`) } } },
        { $group: { _id: { $month: '$createdAt' }, total: { $sum: '$total' } } },
        { $sort: { '_id': 1 } }
      ]),
      FinanceEntry.aggregate([
        { $match: { ...finMatch, type: 'expense', date: { $gte: new Date(`${currentYear}-01-01`) } } },
        { $group: { _id: { $month: '$date' }, total: { $sum: '$amount' } } },
        { $sort: { '_id': 1 } }
      ]),
    ]);

    const totalRevenue = revenueData.reduce((s, d) => s + d.total, 0);
    const totalExpenses = expenseData.reduce((s, d) => s + d.total, 0);

    const subscriptionRevenue = await Subscription.aggregate([
      { $match: { ...subMatch, status: { $in: ['active', 'paid'] } } },
      { $group: { _id: null, total: { $sum: '$amount' } } }
    ]);

    const payrollCost = await Payroll.aggregate([
      { $match: { ...relatedEmpMatch, year: currentYear, status: { $in: ['approved', 'paid'] } } },
      { $group: { _id: '$month', total: { $sum: '$netSalary' } } },
      { $sort: { '_id': 1 } }
    ]);

    const [attendanceByStatus, attendanceToday] = await Promise.all([
      Attendance.aggregate([
        { $match: { ...relatedEmpMatch, date: { $gte: monthStart, $lte: monthEnd } } },
        { $group: { _id: '$status', count: { $sum: 1 } } },
        { $sort: { count: -1 } }
      ]),
      Attendance.aggregate([
        { $match: { ...relatedEmpMatch, date: { $gte: new Date(now.toDateString()), $lte: new Date(now.toDateString() + ' 23:59:59') } } },
        { $group: { _id: '$status', count: { $sum: 1 } } }
      ]),
    ]);

    const salaryDistribution = await Employee.aggregate([
      { $match: { ...empMatch, status: 'active' } },
      {
        $bucket: {
          groupBy: '$basicSalary',
          boundaries: [0, 50000, 100000, 150000, 200000, 300000, 999999999],
          default: '300000+',
          output: { count: { $sum: 1 }, avg: { $avg: '$basicSalary' } }
        }
      }
    ]);

    const projectProgress = await Project.aggregate([
      { $match: projMatch },
      {
        $bucket: {
          groupBy: '$progress',
          boundaries: [0, 25, 50, 75, 100, 101],
          default: 'unknown',
          output: { count: { $sum: 1 } }
        }
      }
    ]);

    const invoiceStats = await Invoice.aggregate([
      { $match: invMatch },
      { $group: { _id: null, totalUnpaid: { $sum: { $cond: [{ $eq: ['$status', 'unpaid'] }, '$remainingBalance', 0] } } } }
    ]);
    const outstandingInvoiceTotal = invoiceStats[0]?.totalUnpaid || 0;

    const [
      totalInvoices,
      paidInvoicesCount,
      pendingPaymentsAgg,
      bankAccountsBalanceAgg,
      financeIncomeTotalAgg,
      financeExpenseTotalAgg,
      allInvoicesAgg,
      allPayrollAgg,
      revToday,
      expToday,
      revMonth,
      expMonth,
      finances,
      pettyCashRows,
    ] = await Promise.all([
      Invoice.countDocuments(invMatch),
      Invoice.countDocuments({ ...invMatch, status: 'paid' }),
      Invoice.aggregate([
        { $match: { ...invMatch, status: { $in: ['unpaid', 'partial', 'overdue'] } } },
        { $group: { _id: null, total: { $sum: '$remainingBalance' } } },
      ]),
      BankAccount.aggregate([
        ...(branch ? [{ $match: { branch, isActive: true } }] : [{ $match: { isActive: true } }]),
        { $group: { _id: null, total: { $sum: '$currentBalance' } } },
      ]),
      FinanceEntry.aggregate([
        { $match: { ...finMatch, type: 'income' } },
        { $group: { _id: null, total: { $sum: '$amount' } } },
      ]),
      FinanceEntry.aggregate([
        { $match: { ...finMatch, type: 'expense' } },
        { $group: { _id: null, total: { $sum: '$amount' } } },
      ]),
      // All-time revenue (previously sequential awaits — now parallel)
      Invoice.aggregate([{ $match: { ...invMatch, status: 'paid' } }, { $group: { _id: null, total: { $sum: '$total' } } }]),
      Payroll.aggregate([{ $match: { ...relatedEmpMatch, status: { $in: ['approved', 'paid'] } } }, { $group: { _id: null, total: { $sum: '$netSalary' } } }]),
      // Daily & Monthly (previously a separate Promise.all — merged here)
      Invoice.aggregate([{ $match: { ...invMatch, status: 'paid', createdAt: { $gte: new Date(now.toDateString()) } } }, { $group: { _id: null, total: { $sum: '$total' } } }]),
      FinanceEntry.aggregate([{ $match: { ...finMatch, type: 'expense', date: { $gte: new Date(now.toDateString()) } } }, { $group: { _id: null, total: { $sum: '$amount' } } }]),
      Invoice.aggregate([{ $match: { ...invMatch, status: 'paid', createdAt: { $gte: monthStart } } }, { $group: { _id: null, total: { $sum: '$total' } } }]),
      FinanceEntry.aggregate([{ $match: { ...finMatch, type: 'expense', date: { $gte: monthStart } } }, { $group: { _id: null, total: { $sum: '$amount' } } }]),
      // Finance method breakdown (previously a separate await)
      FinanceEntry.aggregate([
        { $match: finMatch },
        { $group: { _id: { method: '$paymentMethod', type: '$type' }, total: { $sum: '$amount' } } },
      ]),
      // PettyCash (previously a separate await)
      PettyCash.find(branch ? { branch } : {}).select('type amount paymentType').lean(),
    ]);

    const pendingPaymentsTotal = pendingPaymentsAgg[0]?.total || 0;
    const bankAccountsTotalBalance = bankAccountsBalanceAgg[0]?.total || 0;
    const financeIncomeTotal = financeIncomeTotalAgg[0]?.total || 0;
    const financeExpenseTotal = financeExpenseTotalAgg[0]?.total || 0;

    // All-time revenue & expense
    const allInvoiceTotal = allInvoicesAgg[0]?.total || 0;
    const allPayrollTotal = allPayrollAgg[0]?.total || 0;
    const allTimeRevenue = allInvoiceTotal + financeIncomeTotal + (subscriptionRevenue[0]?.total || 0);
    const allTimeExpense = financeExpenseTotal + allPayrollTotal;

    // Daily & Monthly
    const revenueToday = revToday[0]?.total || 0;
    const expenseToday = expToday[0]?.total || 0;
    const revenueMonth = revMonth[0]?.total || 0;
    const expenseMonth = (expMonth[0]?.total || 0) + payrollCost.find(p => p._id === now.getMonth() + 1)?.total || 0;

    // Cash/Bank balance breakdown
    let bankIn = 0, bankOut = 0, cashIn = 0, cashOut = 0;
    finances.forEach(f => {
      const method = f._id.method?.toLowerCase() || 'cash';
      if (method.includes('bank') || method.includes('transfer')) {
        if (f._id.type === 'income') bankIn += f.total; else bankOut += f.total;
      } else {
        if (f._id.type === 'income') cashIn += f.total; else cashOut += f.total;
      }
    });

    const bankBalance = bankAccountsTotalBalance;
    const cashBalance = cashIn - cashOut;

    // PettyCash balance
    const pettyCashCashRows = pettyCashRows.filter(
      (t) => !t.paymentType || String(t.paymentType).toLowerCase() === 'cash',
    );
    const pettyCashIn = pettyCashCashRows.filter((t) => t.type === 'in').reduce((s, t) => s + Number(t.amount || 0), 0);
    const pettyCashOut = pettyCashCashRows.filter((t) => t.type === 'out').reduce((s, t) => s + Number(t.amount || 0), 0);
    const pettyCashBalance = pettyCashIn - pettyCashOut;

    const [projectStatus, deptDist, recentProjects, recentApplications, followUps] = await Promise.all([
      Project.aggregate([{ $match: projMatch }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
      Employee.aggregate([{ $match: empMatch }, { $group: { _id: '$department', count: { $sum: 1 } } }, { $sort: { count: -1 } }]),
      Project.find(projMatch).sort({ createdAt: -1 }).limit(5).populate('client', 'name'),
      Application.find().sort({ createdAt: -1 }).limit(5).populate('job', 'title'),
      require('../models/ClientProfile').aggregate([
        { $match: { 'notes.followUpDate': { $lte: new Date(now.toDateString() + ' 23:59:59') } } },
        { $unwind: '$notes' },
        { $match: { 'notes.followUpDate': { $lte: new Date(now.toDateString() + ' 23:59:59') } } },
        { $sort: { 'notes.followUpDate': -1 } },
        { $limit: 10 }
      ]),

    ]);

    res.json({
      success: true,
      kpis: {
        totalEmployees, activeEmployees, internCount, adminCount,
        totalProjects, activeProjects, completedProjects, pendingProjects,
        totalUsers, clientCount,
        totalApplications, newApplications,
        pendingLeaves, insufficientLeaves,
        totalSubscriptions, activeSubscriptions, overdueSubscriptions,
        pendingInvoices, draftPayrolls,
        pendingRequests, pendingWorkLogs,
        outstandingAdvances, outstandingLoans, expiredInterns,
        totalRevenue, totalExpenses,
        netProfit: totalRevenue - totalExpenses,
        subscriptionRevenue: subscriptionRevenue[0]?.total || 0,
        
        // Advanced Financials
        revenueToday,
        expenseToday,
        revenueMonth,
        expenseMonth,
        revenueQuarter: revenueData.reduce((s, d) => s + d.total, 0), // YTD for now
        expenseQuarter: expenseData.reduce((s, d) => s + d.total, 0), // YTD for now
        outstandingInvoiceTotal,
        bankBalance,
        cashBalance,
        pettyCashBalance,
        totalInvoices,
        paidInvoicesCount,
        pendingPaymentsTotal,
        bankAccountsTotalBalance,
        financeIncomeTotal,
        financeExpenseTotal,
        allTimeRevenue,
        allTimeExpense,
      },
      charts: {
        revenueData, expenseData, payrollCost,
        attendanceByStatus, attendanceToday,
        salaryDistribution, projectProgress, projectStatus, deptDist,
      },
      recent: { recentProjects, recentApplications, followUps }
    });
  } catch (err) { next(err); }
};

// @desc    Advanced analytics with date range
// @route   GET /api/analytics/advanced
exports.getAdvancedAnalytics = async (req, res, next) => {
  try {
    const { startDate, endDate, branch } = req.query;
    const range = dateRange(startDate, endDate);

    const empMatch = getEmpMatch(branch);
    const projMatch = getProjMatch(branch);
    const invMatch = getInvMatch(branch);
    
    const branchEmpIds = await getEmpIds(branch);
    const relatedEmpMatch = branchEmpIds ? { employee: { $in: branchEmpIds } } : {};

    const [
      projectsByType, revenueByClient, topEmployees,
      leaveByType, attendanceTrend, payrollTrend,
      invoiceStatus, clientActivity,
    ] = await Promise.all([
      Project.aggregate([
        { $match: { ...projMatch, $or: [{ createdAt: range }, { startDate: range }] } },
        { $group: { _id: '$serviceType', count: { $sum: 1 }, totalBudget: { $sum: '$budget' } } },
        { $sort: { count: -1 } }
      ]),
      Invoice.aggregate([
        { $match: { ...invMatch, status: 'paid', createdAt: range } },
        { $group: { _id: '$client', total: { $sum: '$total' } } },
        { $sort: { total: -1 } }, { $limit: 10 },
        { $lookup: { from: 'users', localField: '_id', foreignField: '_id', as: 'clientInfo' } },
        { $unwind: { path: '$clientInfo', preserveNullAndEmptyArrays: true } },
        { $project: { name: '$clientInfo.name', total: 1 } }
      ]),
      Employee.aggregate([
        { $match: empMatch },
        { $lookup: { from: 'payrolls', localField: '_id', foreignField: 'employee', as: 'payrolls' } },
        { $addFields: { totalEarned: { $sum: '$payrolls.netSalary' } } },
        { $lookup: { from: 'users', localField: 'userId', foreignField: '_id', as: 'user' } },
        { $unwind: '$user' },
        { $project: { name: '$user.name', department: 1, designation: 1, totalEarned: 1 } },
        { $sort: { totalEarned: -1 } }, { $limit: 10 }
      ]),
      Leave.aggregate([
        { $match: { ...relatedEmpMatch, startDate: range } },
        { $group: { _id: '$leaveType', count: { $sum: 1 }, totalDays: { $sum: '$days' } } },
        { $sort: { totalDays: -1 } }
      ]),
      Attendance.aggregate([
        { $match: { ...relatedEmpMatch, date: range } },
        { $group: { _id: { $month: '$date' }, present: { $sum: { $cond: [{ $eq: ['$status', 'present'] }, 1, 0] } }, absent: { $sum: { $cond: [{ $eq: ['$status', 'absent'] }, 1, 0] } }, leave: { $sum: { $cond: [{ $eq: ['$status', 'leave'] }, 1, 0] } } } },
        { $sort: { '_id': 1 } }
      ]),
      Payroll.aggregate([
        { $match: { ...relatedEmpMatch, createdAt: range } },
        { $group: { _id: { month: '$month', year: '$year' }, totalNet: { $sum: '$netSalary' }, totalGross: { $sum: '$grossSalary' }, count: { $sum: 1 } } },
        { $sort: { '_id.year': 1, '_id.month': 1 } }
      ]),
      Invoice.aggregate([
        { $match: { ...invMatch, createdAt: range } },
        { $group: { _id: '$status', count: { $sum: 1 }, total: { $sum: '$total' } } }
      ]),
      Project.aggregate([
        { $match: { ...projMatch, createdAt: range } },
        { $lookup: { from: 'users', localField: 'client', foreignField: '_id', as: 'clientInfo' } },
        { $unwind: { path: '$clientInfo', preserveNullAndEmptyArrays: true } },
        { $group: { _id: '$client', name: { $first: '$clientInfo.name' }, projects: { $sum: 1 }, totalBudget: { $sum: '$budget' } } },
        { $sort: { projects: -1 } }, { $limit: 10 }
      ]),
    ]);

    res.json({
      success: true,
      projectsByType,
      revenueByClient,
      topEmployees,
      leaveByType,
      attendanceTrend: attendanceTrend.map(d => ({ month: months[d._id - 1], ...d })),
      payrollTrend: payrollTrend.map(d => ({ label: `${months[d._id.month - 1]} ${d._id.year}`, ...d })),
      invoiceStatus,
      clientActivity,
    });
  } catch (err) { next(err); }
};

// @desc    AI predictions endpoint
// @route   GET /api/analytics/ai-predict
exports.getAIPredictions = async (req, res, next) => {
  try {
    const { months: monthsBack = 6, branch } = req.query;
    const lookback = parseInt(monthsBack);
    const now = new Date();
    const fromDate = new Date(now.getFullYear(), now.getMonth() - lookback, 1);

    const invMatch = getInvMatch(branch);
    const projMatch = getProjMatch(branch);
    const branchEmpIds = await getEmpIds(branch);
    const relatedEmpMatch = branchEmpIds ? { employee: { $in: branchEmpIds } } : {};

    // Historical revenue
    const historicalRevenue = await Invoice.aggregate([
      { $match: { ...invMatch, status: 'paid', createdAt: { $gte: fromDate } } },
      { $group: { _id: { month: { $month: '$createdAt' }, year: { $year: '$createdAt' } }, total: { $sum: '$total' } } },
      { $sort: { '_id.year': 1, '_id.month': 1 } }
    ]);

    // Historical payroll
    const historicalPayroll = await Payroll.aggregate([
      { $match: { ...relatedEmpMatch, status: { $in: ['approved', 'paid'] }, createdAt: { $gte: fromDate } } },
      { $group: { _id: { month: '$month', year: '$year' }, total: { $sum: '$netSalary' } } },
      { $sort: { '_id.year': 1, '_id.month': 1 } }
    ]);

    // Historical projects
    const historicalProjects = await Project.aggregate([
      { $match: { ...projMatch, createdAt: { $gte: fromDate } } },
      { $group: { _id: { month: { $month: '$createdAt' }, year: { $year: '$createdAt' } }, count: { $sum: 1 } } },
      { $sort: { '_id.year': 1, '_id.month': 1 } }
    ]);

    const predict = (dataPoints) => {
      if (dataPoints.length < 2) return { trend: 0, nextValue: 0, growthRate: 0 };
      const n = dataPoints.length;
      const values = dataPoints.map(d => d.value);
      const avg = values.reduce((a, b) => a + b, 0) / n;
      const last = values[n - 1];
      const prev = values[n - 2];
      const trend = prev > 0 ? ((last - prev) / prev) * 100 : 0;
      const recentAvg = values.slice(-3).reduce((a, b) => a + b, 0) / Math.min(3, n);
      const nextValue = Math.round(recentAvg * (1 + trend / 200));
      return { trend: Math.round(trend * 10) / 10, nextValue, avg: Math.round(avg), growthRate: trend };
    };

    const revPoints = historicalRevenue.map(d => ({ label: `${months[d._id.month - 1]} ${d._id.year}`, value: d.total }));
    const payrollPoints = historicalPayroll.map(d => ({ label: `${months[d._id.month - 1]} ${d._id.year}`, value: d.total }));
    const projectPoints = historicalProjects.map(d => ({ label: `${months[d._id.month - 1]} ${d._id.year}`, value: d.count }));

    const revPrediction = predict(revPoints);
    const payrollPrediction = predict(payrollPoints);
    const projectPrediction = predict(projectPoints);

    const nextMonthName = months[now.getMonth() === 11 ? 0 : now.getMonth() + 1];

    const suggestions = [];
    if (revPrediction.trend > 10) suggestions.push({ type: 'positive', icon: '📈', message: `Revenue is trending upward by ${revPrediction.trend}%. Predicted next month revenue: LKR ${revPrediction.nextValue.toLocaleString()}.` });
    else if (revPrediction.trend < -5) suggestions.push({ type: 'warning', icon: '📉', message: `Revenue decline detected (${revPrediction.trend}%). Consider reviewing project pipeline and client outreach.` });
    else suggestions.push({ type: 'neutral', icon: '📊', message: `Revenue is stable. Predicted ${nextMonthName} revenue: LKR ${revPrediction.nextValue.toLocaleString()}.` });

    if (payrollPrediction.trend > 15) suggestions.push({ type: 'warning', icon: '💰', message: `Payroll costs are rising fast (+${payrollPrediction.trend}%). Review staffing levels and OT allocation.` });
    if (projectPrediction.trend > 20) suggestions.push({ type: 'positive', icon: '🚀', message: `Project intake is growing by ${projectPrediction.trend}%. Plan capacity accordingly.` });
    if (projectPrediction.trend < -10) suggestions.push({ type: 'warning', icon: '⚠️', message: `New project intake is declining. Focus on sales and business development.` });

    const netProfitTrend = revPrediction.trend - payrollPrediction.trend;
    if (netProfitTrend > 5) suggestions.push({ type: 'positive', icon: '✅', message: `Net profit margin is improving. Revenue growth outpacing payroll costs.` });

    res.json({
      success: true,
      historical: { revenue: revPoints, payroll: payrollPoints, projects: projectPoints },
      predictions: {
        revenue: { ...revPrediction, label: `${nextMonthName} Revenue` },
        payroll: { ...payrollPrediction, label: `${nextMonthName} Payroll` },
        projects: { ...projectPrediction, label: `${nextMonthName} Projects` },
      },
      suggestions,
      period: { from: fromDate.toISOString(), to: now.toISOString(), months: lookback },
    });
  } catch (err) {
    console.error('[ai-predict] Business analytics failed:', err.message);
    next(err);
  }
};

exports.getNotifications = async (req, res, next) => {
  try {
    const notifications = await Notification.find({ recipient: req.user._id })
      .sort({ createdAt: -1 })
      .limit(20)
      .lean();
    res.json({ success: true, notifications: notifications || [] });
  } catch (err) { next(err); }
};

exports.markRead = async (req, res, next) => {
  try {
    await Notification.updateMany({ recipient: req.user._id, read: false }, { read: true, readAt: new Date() });
    res.json({ success: true });
  } catch (err) { next(err); }
};

exports.markSingleRead = async (req, res, next) => {
  try {
    const notification = await Notification.findOneAndUpdate(
      { _id: req.params.id, recipient: req.user._id },
      { read: true, readAt: new Date() }, { new: true }
    );
    if (!notification) return res.status(404).json({ success: false, message: 'Not found' });
    res.json({ success: true, notification });
  } catch (err) { next(err); }
};

exports.getNotificationById = async (req, res, next) => {
  try {
    const notification = await Notification.findOne({ _id: req.params.id, recipient: req.user._id });
    if (!notification) return res.status(404).json({ success: false, message: 'Not found' });
    res.json({ success: true, notification });
  } catch (err) { next(err); }
};

exports.broadcastAnnouncement = async (req, res, next) => {
  try {
    const { title, message, roles = [] } = req.body;
    const query = roles.length ? { role: { $in: roles }, isActive: true } : { isActive: true };
    const users = await User.find(query).select('_id');
    await Promise.all(users.map(u => createNotification({ recipient: u._id, title: title || 'Announcement', message: message || 'New announcement.', type: 'system' })));
    res.json({ success: true, notified: users.length });
  } catch (err) { next(err); }
};

exports.sendBirthdayNotifications = async (req, res, next) => {
  try {
    const now = new Date();
    const employees = await Employee.find().populate('userId', 'name _id');
    const birthdayUsers = employees.filter(e => e.dob && new Date(e.dob).getMonth() === now.getMonth() && new Date(e.dob).getDate() === now.getDate());
    const allUsers = await User.find({ isActive: true }).select('_id');
    for (const p of birthdayUsers) {
      await Promise.all(allUsers.map(u => createNotification({ recipient: u._id, title: 'Team Birthday', message: `Today is ${p.userId?.name}'s birthday! 🎂`, type: 'birthday' })));
    }
    res.json({ success: true, birthdays: birthdayUsers.length });
  } catch (err) { next(err); }
};

// Dynamic Real-Time Website Auditor & Scraper Endpoint
exports.auditWebsite = async (req, res, next) => {
  try {
    let { url } = req.body;
    if (!url || typeof url !== 'string' || !url.trim()) {
      return res.status(400).json({ success: false, message: 'Website URL is required' });
    }

    url = url.trim();
    if (!url.startsWith('http://') && !url.startsWith('https://')) {
      url = 'https://' + url;
    }

    let parsedUrl;
    try {
      parsedUrl = new URL(url);
    } catch {
      return res.status(400).json({ success: false, message: 'Invalid URL format' });
    }

    const startTime = Date.now();
    let response;
    let fetchError = null;

    try {
      response = await axios.get(parsedUrl.href, {
        timeout: 9000,
        maxRedirects: 5,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36 RaxwoSEOAudit/1.0',
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.5'
        },
        validateStatus: () => true
      });
    } catch (err) {
      fetchError = err;
    }

    const responseTimeMs = Date.now() - startTime;
    const isHttps = parsedUrl.protocol === 'https:';
    const statusCode = response ? response.status : 0;
    const html = (response && typeof response.data === 'string') ? response.data : '';
    const headers = response?.headers || {};

    // HTML Metadata Extraction
    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const title = titleMatch ? titleMatch[1].trim() : '';
    const titleLength = title.length;

    const metaDescMatch = html.match(/<meta\s+[^>]*name=["']description["'][^>]*content=["']([\s\S]*?)["']/i) ||
                          html.match(/<meta\s+[^>]*content=["']([\s\S]*?)["'][^>]*name=["']description["']/i);
    const description = metaDescMatch ? metaDescMatch[1].trim() : '';
    const descriptionLength = description.length;

    const hasViewport = /<meta\s+[^>]*name=["']viewport["']/i.test(html);
    const hasCanonical = /<link\s+[^>]*rel=["']canonical["']/i.test(html);
    const hasFavicon = /<link\s+[^>]*rel=["'](icon|shortcut icon|apple-touch-icon)["']/i.test(html);
    const hasOgImage = /<meta\s+[^>]*property=["']og:image["']/i.test(html) || /<meta\s+[^>]*content=["'][^"']*og:image["']/i.test(html);

    // Headings Count
    const h1Matches = html.match(/<h1[^>]*>[\s\S]*?<\/h1>/gi) || [];
    const h1Count = h1Matches.length;

    const h2Matches = html.match(/<h2[^>]*>[\s\S]*?<\/h2>/gi) || [];
    const h2Count = h2Matches.length;

    const h3Matches = html.match(/<h3[^>]*>[\s\S]*?<\/h3>/gi) || [];
    const h3Count = h3Matches.length;

    // Image Alt Tags Analysis
    const imgMatches = html.match(/<img\s+[^>]*>/gi) || [];
    const totalImages = imgMatches.length;
    let imagesWithoutAlt = 0;
    imgMatches.forEach(imgTag => {
      const altMatch = imgTag.match(/alt=["']([\s\S]*?)["']/i);
      if (!altMatch || !altMatch[1].trim()) {
        imagesWithoutAlt++;
      }
    });

    // Security Headers
    const hasHsts = Boolean(headers['strict-transport-security']);
    const hasCsp = Boolean(headers['content-security-policy']);
    const hasXFrame = Boolean(headers['x-frame-options']);

    // Dynamic Score Calculation
    let seoDeductions = 0;
    if (!title) seoDeductions += 18;
    else if (titleLength < 25 || titleLength > 65) seoDeductions += 8;

    if (!description) seoDeductions += 18;
    else if (descriptionLength < 70 || descriptionLength > 160) seoDeductions += 8;

    if (h1Count === 0) seoDeductions += 12;
    else if (h1Count > 2) seoDeductions += 6;

    if (!hasCanonical) seoDeductions += 10;
    if (!hasOgImage) seoDeductions += 8;
    if (totalImages > 0 && (imagesWithoutAlt / totalImages) > 0.3) seoDeductions += 10;
    if (!hasFavicon) seoDeductions += 6;

    const seoScore = Math.max(38, Math.min(99, 100 - seoDeductions));

    // Speed Score
    let speedScore = 95;
    if (responseTimeMs > 2500) speedScore = 48;
    else if (responseTimeMs > 1500) speedScore = 62;
    else if (responseTimeMs > 800) speedScore = 76;
    else if (responseTimeMs > 400) speedScore = 86;
    else speedScore = 96;

    if (statusCode !== 200 && statusCode !== 0) speedScore -= 18;
    speedScore = Math.max(30, Math.min(99, speedScore));

    // Mobile Score
    let mobileScore = 95;
    if (!hasViewport) mobileScore -= 35;
    mobileScore = Math.max(35, Math.min(99, mobileScore));

    // Security Score
    let securityScore = 98;
    if (!isHttps) securityScore -= 45;
    if (!hasHsts) securityScore -= 12;
    if (!hasXFrame && !hasCsp) securityScore -= 10;
    securityScore = Math.max(30, Math.min(99, securityScore));

    // Accessibility Score
    let accessibilityScore = 92;
    if (totalImages > 0) {
      const altRatio = (totalImages - imagesWithoutAlt) / totalImages;
      accessibilityScore = Math.round(50 + altRatio * 45);
    }
    accessibilityScore = Math.max(40, Math.min(99, accessibilityScore));

    // UI/UX & Content Scores
    const uiuxScore = Math.min(98, Math.max(50, Math.round((mobileScore + speedScore) / 2)));
    const contentScore = Math.min(98, Math.max(45, Math.round((seoScore * 0.6) + (h2Count > 2 ? 20 : 10) + (description ? 15 : 0))));

    // Build Dynamic Issues Array
    const issues = [];
    if (!isHttps) {
      issues.push(`🔒 Security Risk: Website uses unencrypted HTTP protocol (HTTPS required)`);
    }
    if (!title) {
      issues.push(`❌ Missing <title> tag on ${parsedUrl.hostname}`);
    } else if (titleLength < 25) {
      issues.push(`⚠️ Suboptimal Title Length: Title is ${titleLength} chars (recommended: 30–60 chars)`);
    } else if (titleLength > 65) {
      issues.push(`⚠️ Title Length Exceeded: Title is ${titleLength} chars (recommended: 30–60 chars)`);
    }

    if (!description) {
      issues.push(`❌ Meta Description Missing: <meta name="description"> is missing on ${parsedUrl.hostname}`);
    } else if (descriptionLength < 70) {
      issues.push(`⚠️ Short Meta Description: Description is ${descriptionLength} chars (recommended: 70–160 chars)`);
    } else if (descriptionLength > 160) {
      issues.push(`⚠️ Long Meta Description: Description is ${descriptionLength} chars (recommended: 70–160 chars)`);
    }

    if (h1Count === 0) {
      issues.push(`❌ Missing <h1> Main Heading: No <h1> tag found on the audited URL`);
    } else if (h1Count > 2) {
      issues.push(`⚠️ Multiple <h1> Tags: Found ${h1Count} <h1> headings (recommended: exactly 1 <h1>)`);
    }

    if (totalImages > 0 && imagesWithoutAlt > 0) {
      issues.push(`🖼️ Image Accessibility: ${imagesWithoutAlt} out of ${totalImages} images lack alt text attributes`);
    }

    if (!hasViewport) {
      issues.push(`📱 Mobile Responsiveness: Missing <meta name="viewport"> viewport scaling tag`);
    }

    if (!hasCanonical) {
      issues.push(`🔗 Duplicate Content Risk: Missing <link rel="canonical"> tag`);
    }

    if (!hasOgImage) {
      issues.push(`📢 Social Preview Issue: Missing og:image meta tag for social media sharing cards`);
    }

    if (responseTimeMs > 800) {
      issues.push(`⏱️ Latency Alert: Server response time is ${responseTimeMs}ms (recommended: <500ms)`);
    }

    if (statusCode !== 200 && statusCode !== 0) {
      issues.push(`⚠️ HTTP Server Status: Returned status code ${statusCode}`);
    }

    if (fetchError) {
      issues.push(`⚠️ Network Fetch Warning: ${fetchError.message}`);
    }

    if (issues.length === 0) {
      issues.push(`✅ Excellent! No critical SEO, accessibility, or security issues found on ${parsedUrl.hostname}`);
    }

    // Build Dynamic Suggestions Array
    const suggestions = [];
    if (!description) {
      suggestions.push(`Add a targeted <meta name="description"> between 70–160 characters describing ${parsedUrl.hostname}.`);
    }
    if (imagesWithoutAlt > 0) {
      suggestions.push(`Add descriptive alt attributes to all ${imagesWithoutAlt} un-annotated image tags to improve accessibility and image search indexation.`);
    }
    if (responseTimeMs > 500) {
      suggestions.push(`Optimize TTFB and server response time (currently ${responseTimeMs}ms) using browser caching, CDN delivery, and HTTP compression.`);
    }
    if (!hasOgImage) {
      suggestions.push(`Add an og:image meta tag with a 1200x630px high-resolution banner image for attractive social media shares.`);
    }
    if (h1Count !== 1) {
      suggestions.push(`Ensure exactly one <h1> tag is present on the page containing your primary target focus keyword.`);
    }
    if (!isHttps) {
      suggestions.push(`Install an SSL/TLS certificate and force automatic HTTP to HTTPS redirection.`);
    }
    if (!hasCanonical) {
      suggestions.push(`Add <link rel="canonical" href="${parsedUrl.origin}/" /> to avoid search engine duplicate indexing.`);
    }
    suggestions.push(`Implement Schema.org JSON-LD structured data (Organization / WebSite) for rich Google Search snippet snippets.`);
    suggestions.push(`Convert standard PNG/JPEG images to modern WebP or AVIF formats for smaller payload size.`);

    res.json({
      success: true,
      url: parsedUrl.href,
      domain: parsedUrl.hostname,
      audit: {
        domain: parsedUrl.hostname,
        protocol: parsedUrl.protocol,
        statusCode,
        responseTimeMs,
        seoScore,
        speedScore,
        mobileScore,
        securityScore,
        accessibilityScore,
        uiuxScore,
        contentScore,
        meta: {
          title,
          titleLength,
          description,
          descriptionLength,
          h1Count,
          h2Count,
          h3Count,
          totalImages,
          imagesWithoutAlt,
          hasViewport,
          hasCanonical,
          hasFavicon,
          hasOgImage,
          isHttps
        },
        issues,
        suggestions
      }
    });
  } catch (err) {
    console.error('[auditWebsite Error]:', err.message);
    next(err);
  }
};

// @desc    Project Manager specific dashboard analytics & metrics
// @route   GET /api/analytics/manager-dashboard
exports.getManagerDashboard = async (req, res, next) => {
  try {
    const scope = await getManagerScope(req.user);
    const isTopMgr = scope.isAll;

    // 1. Projects for Manager
    let projQuery = {};
    if (!isTopMgr) {
      projQuery = {
        $or: [
          { projectManager: req.user._id },
          { assignedEmployees: req.user._id },
          { _id: { $in: scope.projectIds } }
        ]
      };
    }

    const projects = await Project.find(projQuery)
      .populate('client', 'name email phone companyName')
      .sort({ updatedAt: -1 })
      .lean();

    const projectIds = projects.map(p => p._id);

    // 2. Financials from linked Invoices for these projects
    const invoices = await Invoice.find({ project: { $in: projectIds } })
      .select('invoiceNo total totalPaid remainingBalance status currency project')
      .lean();

    const invoiceByProj = {};
    let totalInvoiced = 0;
    let totalPaid = 0;
    let pendingPayments = 0;

    invoices.forEach(inv => {
      const pId = String(inv.project);
      if (!invoiceByProj[pId]) invoiceByProj[pId] = [];
      invoiceByProj[pId].push(inv);
      totalInvoiced += Number(inv.total || 0);
      totalPaid += Number(inv.totalPaid || 0);
      pendingPayments += Number(inv.remainingBalance || 0);
    });

    const totalProjectBudget = projects.reduce((sum, p) => sum + (Number(p.budget) || 0), 0);
    const activeProjects = projects.filter(p => p.status === 'active').length;
    const completedProjects = projects.filter(p => ['completed', 'paid_completed'].includes(p.status)).length;
    const overdueProjects = projects.filter(p => p.status === 'overdue').length;

    // Attach invoice stats to projects for frontend table
    const projectsWithFinance = projects.map(p => {
      const projInvs = invoiceByProj[String(p._id)] || [];
      const projPaid = projInvs.reduce((acc, i) => acc + (Number(i.totalPaid) || 0), 0);
      const projDue = projInvs.reduce((acc, i) => acc + (Number(i.remainingBalance) || 0), 0);
      return {
        _id: p._id,
        title: p.title,
        status: p.status,
        progress: p.progress || 0,
        budget: p.budget || 0,
        deadline: p.deadline,
        serviceType: p.serviceType,
        totalPaid: projPaid,
        remainingBalance: projDue,
        clientName: p.client?.name || 'Internal',
      };
    });

    // 3. Manager's Personal Advances
    let managerAdvances = [];
    if (scope.ownEmployeeId) {
      managerAdvances = await Advance.find({ employee: scope.ownEmployeeId }).lean();
    }
    const managerAdvanceTotal = managerAdvances.reduce((sum, a) => sum + (Number(a.amount) || 0), 0);
    const managerAdvanceRecovered = managerAdvances.reduce((sum, a) => sum + (Number(a.totalRecovered) || 0), 0);
    const managerAdvanceBalance = managerAdvances.reduce((sum, a) => sum + (Number(a.outstandingBalance) || 0), 0);

    // 4. Team Members & Today's Attendance
    const empQuery = isTopMgr ? {} : { _id: { $in: scope.employeeIds } };
    const teamEmployees = await Employee.find({
      ...empQuery,
      status: { $in: ['active', 'internship', 'contract', 'on_leave'] }
    })
      .populate('userId', 'name email avatar role isActive')
      .populate('manager', 'name')
      .select('userId employeeNo designation department employmentType status manager profilePhoto')
      .lean();

    const validTeamEmployees = teamEmployees.filter(e => e.userId && e.userId.isActive !== false);

    // Today's attendance range (local today)
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const todayEnd = new Date();
    todayEnd.setHours(23, 59, 59, 999);

    const attendances = await Attendance.find({
      employee: { $in: validTeamEmployees.map(e => e._id) },
      date: { $gte: todayStart, $lte: todayEnd }
    }).lean();

    const attMap = new Map(attendances.map(a => [String(a.employee), a]));

    let presentCount = 0;
    let lateCount = 0;
    let halfDayCount = 0;
    let shortLeaveCount = 0;
    let absentCount = 0;
    let onLeaveCount = 0;

    const teamAttendanceList = validTeamEmployees.map(emp => {
      const att = attMap.get(String(emp._id));
      const status = att ? att.status : 'not_marked';
      if (status === 'present') presentCount++;
      else if (status === 'late') lateCount++;
      else if (status === 'half_day') halfDayCount++;
      else if (status === 'short_leave') shortLeaveCount++;
      else if (status === 'absent') absentCount++;
      else if (status === 'leave') onLeaveCount++;

      return {
        employeeId: emp._id,
        name: emp.userId?.name || 'Employee',
        avatar: emp.profilePhoto || emp.userId?.avatar,
        designation: emp.designation || 'Staff',
        department: emp.department || 'General',
        employmentType: emp.employmentType,
        status,
        checkIn: att?.checkIn || null,
        checkOut: att?.checkOut || null,
        totalWorkedHours: att?.totalWorkedHours || 0,
      };
    });

    // 5. Pending Actions (scoped to PM's subordinates)
    const pendingScopeIds = validTeamEmployees.map(e => e._id);

    const [pendingLeaves, pendingWorkLogs, pendingRequests] = await Promise.all([
      Leave.find({ employee: { $in: pendingScopeIds }, status: 'pending' })
        .populate({ path: 'employee', populate: { path: 'userId', select: 'name avatar' } })
        .sort({ createdAt: -1 })
        .limit(10)
        .lean(),
      WorkLog.find({ employee: { $in: pendingScopeIds }, approvalStatus: 'pending' })
        .populate({ path: 'employee', populate: { path: 'userId', select: 'name avatar' } })
        .sort({ date: -1 })
        .limit(10)
        .lean(),
      SignatureRequest.find({ employeeId: { $in: pendingScopeIds }, status: 'pending' })
        .allowDiskUse(true)
        .select('_id requestRef title documentType urgency status requester employeeId employeeName employeeEmail createdAt')
        .sort({ createdAt: -1 })
        .limit(10)
        .lean(),
    ]);

    res.json({
      success: true,
      kpis: {
        totalProjects: projects.length,
        activeProjects,
        completedProjects,
        overdueProjects,
        totalBudget: totalProjectBudget,
        totalInvoiced,
        totalPaid,
        pendingPayments,
        managerAdvanceTotal,
        managerAdvanceRecovered,
        managerAdvanceBalance,
        totalTeamMembers: validTeamEmployees.length,
        pendingLeavesCount: pendingLeaves.length,
        pendingWorkLogsCount: pendingWorkLogs.length,
        pendingRequestsCount: pendingRequests.length,
      },
      attendance: {
        presentCount,
        lateCount,
        halfDayCount,
        shortLeaveCount,
        absentCount,
        onLeaveCount,
        totalMarked: attendances.length,
        teamList: teamAttendanceList,
      },
      projects: projectsWithFinance,
      pendingActions: {
        leaves: pendingLeaves,
        workLogs: pendingWorkLogs,
        signatureRequests: pendingRequests,
      },
    });
  } catch (err) {
    next(err);
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// PROFIT ANALYSIS (Past 3 Months + Current Month + Next 3 Months Forecast)
// & Custom Date Range Breakdown + Gemini Pro AI Analysis
// ─────────────────────────────────────────────────────────────────────────────

function parseDateSafe(str, fallback, endOfDay = false) {
  if (!str) return fallback;
  const parts = String(str).split('-').map(Number);
  if (parts.length === 3 && parts[0] && parts[1] && parts[2]) {
    return endOfDay
      ? new Date(parts[0], parts[1] - 1, parts[2], 23, 59, 59, 999)
      : new Date(parts[0], parts[1] - 1, parts[2], 0, 0, 0, 0);
  }
  const d = new Date(str);
  if (Number.isNaN(d.getTime())) return fallback;
  if (endOfDay) d.setHours(23, 59, 59, 999);
  else d.setHours(0, 0, 0, 0);
  return d;
}

function monthKey(year, month1) {
  return `${year}-${String(month1).padStart(2, '0')}`;
}

function listMonthsBetween(startDate, endDate) {
  const result = [];
  const cursor = new Date(startDate.getFullYear(), startDate.getMonth(), 1);
  const last = new Date(endDate.getFullYear(), endDate.getMonth(), 1);
  let safety = 0;
  while (cursor <= last && safety < 60) {
    result.push({
      year: cursor.getFullYear(),
      month: cursor.getMonth() + 1,
      key: monthKey(cursor.getFullYear(), cursor.getMonth() + 1),
      label: `${months[cursor.getMonth()]} ${cursor.getFullYear()}`,
    });
    cursor.setMonth(cursor.getMonth() + 1);
    safety += 1;
  }
  return result;
}

function forecastSeriesNextThree(pastThreeMonths, nextThreeLabels, pipeline = {}) {
  const revVals = pastThreeMonths.map((m) => Number(m.revenue || 0));
  const expVals = pastThreeMonths.map((m) => Number(m.expenses || 0));
  const hasHistory = revVals.some((v) => v > 0) || expVals.some((v) => v > 0);

  // Weighted moving average (oldest=1, mid=2, newest=3)
  const weightedAvg = (vals) => {
    const weights = vals.map((_, i) => i + 1);
    const wSum = weights.reduce((a, b) => a + b, 0);
    return wSum ? vals.reduce((s, v, i) => s + v * weights[i], 0) / wSum : 0;
  };

  // Linear slope per month over the 3-month window
  const slope = (vals) => {
    if (vals.length < 2) return 0;
    const rawSlope = (vals[vals.length - 1] - vals[0]) / (vals.length - 1);
    // Dampen extreme spikes to keep projections realistic
    const base = Math.max(weightedAvg(vals), 1);
    const maxStep = base * 0.25;
    return Math.max(-maxStep, Math.min(maxStep, rawSlope * 0.55));
  };

  const baseRev = weightedAvg(revVals);
  const baseExp = weightedAvg(expVals);
  const revSlope = slope(revVals);
  const expSlope = slope(expVals);

  // Factor in known recurring subscriptions if history is small
  const subMonthlyBoost = !hasHistory ? Number(pipeline.activeSubscriptionsTotal || 0) : 0;

  return nextThreeLabels.map((m, idx) => {
    const step = idx + 1;
    const projectedRevenue = Math.max(0, Math.round(baseRev + revSlope * step + subMonthlyBoost));
    const projectedExpense = Math.max(0, Math.round(baseExp + expSlope * step));
    const projectedProfit = projectedRevenue - projectedExpense;
    const marginPct = projectedRevenue > 0 ? Math.round((projectedProfit / projectedRevenue) * 1000) / 10 : 0;
    return {
      ...m,
      projectedRevenue,
      projectedExpense,
      projectedProfit,
      marginPct,
      confidence: hasHistory ? (step === 1 ? 'high' : step === 2 ? 'medium' : 'low') : 'low',
      type: 'forecast',
    };
  });
}

async function computeProfitAnalysisData({ startDateStr, endDateStr, branch }) {
  const now = new Date();
  const defaultStart = new Date(now.getFullYear(), 0, 1, 0, 0, 0, 0);
  const defaultEnd = new Date(now.getFullYear(), 11, 31, 23, 59, 59, 999);
  const rangeStart = parseDateSafe(startDateStr, defaultStart, false);
  const rangeEnd = parseDateSafe(endDateStr, defaultEnd, true);

  // Anchor past 3M / selected month / next 3M forecast to the selected end month (or current month if unset)
  const refAnchor = endDateStr ? rangeEnd : now;
  const refYear = refAnchor.getFullYear();
  const refMonth = refAnchor.getMonth() + 1; // 1-12

  // Past 3 full months window before the reference month (e.g. if Nov 2026 -> Aug, Sep, Oct 2026)
  const pastStart = new Date(refYear, refMonth - 4, 1, 0, 0, 0, 0);
  const currentMonthEnd = new Date(refYear, refMonth, 0, 23, 59, 59, 999);

  // Combined query window covering both custom range and past 3 + current month
  const queryStart = rangeStart < pastStart ? rangeStart : pastStart;
  const queryEnd = rangeEnd > currentMonthEnd ? rangeEnd : currentMonthEnd;

  // Proper ObjectId cast for aggregate $match
  const hasValidBranch = branch && mongoose.Types.ObjectId.isValid(branch);
  const branchObjId = hasValidBranch ? new mongoose.Types.ObjectId(branch) : null;
  const branchMatch = branchObjId ? { branch: branchObjId } : {};

  let payrollEmpMatch = {};
  if (branchObjId) {
    const emps = await Employee.find({ branch: branchObjId }).select('_id').lean();
    payrollEmpMatch = { employee: { $in: emps.map((e) => e._id) } };
  }

  const [
    paidInvoices,
    financeEntries,
    payrollRows,
    unpaidInvoicesAgg,
    activeSubsAgg,
    activeEmployeesCount,
  ] = await Promise.all([
    Invoice.aggregate([
      {
        $match: {
          ...branchMatch,
          status: 'paid',
          $or: [
            { invoiceDate: { $gte: queryStart, $lte: queryEnd } },
            { invoiceDate: null, createdAt: { $gte: queryStart, $lte: queryEnd } },
          ],
        },
      },
      {
        $addFields: {
          effectiveDate: { $ifNull: ['$invoiceDate', '$createdAt'] },
        },
      },
      {
        $group: {
          _id: { year: { $year: '$effectiveDate' }, month: { $month: '$effectiveDate' } },
          total: { $sum: { $ifNull: ['$total', 0] } },
          count: { $sum: 1 },
        },
      },
    ]),
    FinanceEntry.aggregate([
      {
        $match: {
          ...branchMatch,
          date: { $gte: queryStart, $lte: queryEnd },
        },
      },
      {
        $group: {
          _id: {
            year: { $year: '$date' },
            month: { $month: '$date' },
            type: '$type',
          },
          total: { $sum: { $ifNull: ['$amount', 0] } },
          count: { $sum: 1 },
        },
      },
    ]),
    Payroll.aggregate([
      {
        $match: {
          ...payrollEmpMatch,
          status: { $in: ['approved', 'paid'] },
        },
      },
      {
        $group: {
          _id: { year: '$year', month: '$month' },
          total: { $sum: { $ifNull: ['$netSalary', 0] } },
          count: { $sum: 1 },
        },
      },
    ]),
    Invoice.aggregate([
      {
        $match: {
          ...branchMatch,
          status: { $in: ['unpaid', 'partial', 'overdue'] },
        },
      },
      {
        $group: {
          _id: null,
          total: { $sum: { $ifNull: ['$remainingBalance', 0] } },
          count: { $sum: 1 },
        },
      },
    ]),
    Subscription.aggregate([
      {
        $match: {
          ...branchMatch,
          status: { $in: ['active', 'paid'] },
        },
      },
      {
        $group: {
          _id: null,
          total: { $sum: { $ifNull: ['$amount', 0] } },
          count: { $sum: 1 },
        },
      },
    ]),
    Employee.countDocuments({
      ...(branchObjId ? { branch: branchObjId } : {}),
      status: { $in: ['active', 'internship', 'contract', 'on_leave'] },
    }),
  ]);

  // Index monthly buckets
  const bucketMap = new Map();
  const ensureBucket = (year, month) => {
    const k = monthKey(year, month);
    if (!bucketMap.has(k)) {
      bucketMap.set(k, {
        year,
        month,
        key: k,
        label: `${months[month - 1]} ${year}`,
        invoiceRevenue: 0,
        invoiceCount: 0,
        financeIncome: 0,
        incomeEntryCount: 0,
        financeExpense: 0,
        expenseEntryCount: 0,
        payrollExpense: 0,
        payrollCount: 0,
      });
    }
    return bucketMap.get(k);
  };

  paidInvoices.forEach((d) => {
    const b = ensureBucket(d._id.year, d._id.month);
    b.invoiceRevenue += Number(d.total || 0);
    b.invoiceCount += Number(d.count || 0);
  });

  financeEntries.forEach((d) => {
    const b = ensureBucket(d._id.year, d._id.month);
    if (d._id.type === 'income') {
      b.financeIncome += Number(d.total || 0);
      b.incomeEntryCount += Number(d.count || 0);
    } else if (d._id.type === 'expense') {
      b.financeExpense += Number(d.total || 0);
      b.expenseEntryCount += Number(d.count || 0);
    }
  });

  payrollRows.forEach((d) => {
    if (!d._id?.year || !d._id?.month) return;
    const b = ensureBucket(d._id.year, d._id.month);
    b.payrollExpense += Number(d.total || 0);
    b.payrollCount += Number(d.count || 0);
  });

  const finalizeBucket = (year, month, type = 'actual') => {
    const k = monthKey(year, month);
    const raw = bucketMap.get(k) || {
      year,
      month,
      key: k,
      label: `${months[month - 1]} ${year}`,
      invoiceRevenue: 0,
      invoiceCount: 0,
      financeIncome: 0,
      incomeEntryCount: 0,
      financeExpense: 0,
      expenseEntryCount: 0,
      payrollExpense: 0,
      payrollCount: 0,
    };
    const revenue = Math.round(raw.invoiceRevenue + raw.financeIncome);
    const expenses = Math.round(raw.financeExpense + raw.payrollExpense);
    const profit = revenue - expenses;
    const marginPct = revenue > 0 ? Math.round((profit / revenue) * 1000) / 10 : 0;
    return {
      ...raw,
      revenue,
      expenses,
      profit,
      marginPct,
      type,
    };
  };

  // Past 3 full months
  const pastThreeMonths = [];
  for (let i = 3; i >= 1; i -= 1) {
    const d = new Date(refYear, refMonth - 1 - i, 1);
    pastThreeMonths.push(finalizeBucket(d.getFullYear(), d.getMonth() + 1, 'actual'));
  }

  // Current month
  const currentMonth = finalizeBucket(refYear, refMonth, 'current');

  // Next 3 month labels
  const nextThreeLabels = [];
  for (let i = 1; i <= 3; i += 1) {
    const d = new Date(refYear, refMonth - 1 + i, 1);
    nextThreeLabels.push({
      year: d.getFullYear(),
      month: d.getMonth() + 1,
      key: monthKey(d.getFullYear(), d.getMonth() + 1),
      label: `${months[d.getMonth()]} ${d.getFullYear()}`,
    });
  }

  const pipeline = {
    unpaidInvoicesTotal: Math.round(unpaidInvoicesAgg[0]?.total || 0),
    unpaidInvoicesCount: unpaidInvoicesAgg[0]?.count || 0,
    activeSubscriptionsTotal: Math.round(activeSubsAgg[0]?.total || 0),
    activeSubscriptionsCount: activeSubsAgg[0]?.count || 0,
    activeEmployeesCount,
  };

  const nextThreeMonthsForecast = forecastSeriesNextThree(pastThreeMonths, nextThreeLabels, pipeline);

  // Selected custom date range summary (exact date-filtered totals + monthly breakdown)
  const rangeMonthsMeta = listMonthsBetween(rangeStart, rangeEnd);
  const rangeMonthlyBreakdown = rangeMonthsMeta.map((m) => finalizeBucket(m.year, m.month, 'range'));

  // Exact date-level totals for the selected range
  const [rangeInvExact, rangeFinExact] = await Promise.all([
    Invoice.aggregate([
      {
        $match: {
          ...branchMatch,
          status: 'paid',
          $or: [
            { invoiceDate: { $gte: rangeStart, $lte: rangeEnd } },
            { invoiceDate: null, createdAt: { $gte: rangeStart, $lte: rangeEnd } },
          ],
        },
      },
      { $group: { _id: null, total: { $sum: { $ifNull: ['$total', 0] } }, count: { $sum: 1 } } },
    ]),
    FinanceEntry.aggregate([
      { $match: { ...branchMatch, date: { $gte: rangeStart, $lte: rangeEnd } } },
      { $group: { _id: '$type', total: { $sum: { $ifNull: ['$amount', 0] } }, count: { $sum: 1 } } },
    ]),
  ]);

  const rInvTotal = Math.round(rangeInvExact[0]?.total || 0);
  const rInvCount = rangeInvExact[0]?.count || 0;
  const rFinIncome = Math.round(rangeFinExact.find((x) => x._id === 'income')?.total || 0);
  const rFinIncCount = rangeFinExact.find((x) => x._id === 'income')?.count || 0;
  const rFinExpense = Math.round(rangeFinExact.find((x) => x._id === 'expense')?.total || 0);
  const rFinExpCount = rangeFinExact.find((x) => x._id === 'expense')?.count || 0;
  const rPayrollTotal = Math.round(rangeMonthlyBreakdown.reduce((s, m) => s + Number(m.payrollExpense || 0), 0));
  const rPayrollCount = rangeMonthlyBreakdown.reduce((s, m) => s + Number(m.payrollCount || 0), 0);
  const rRevenue = rInvTotal + rFinIncome;
  const rExpenses = rFinExpense + rPayrollTotal;
  const rProfit = rRevenue - rExpenses;
  const rMarginPct = rRevenue > 0 ? Math.round((rProfit / rRevenue) * 1000) / 10 : 0;

  const pastTotalRevenue = pastThreeMonths.reduce((s, m) => s + m.revenue, 0);
  const pastTotalExpenses = pastThreeMonths.reduce((s, m) => s + m.expenses, 0);
  const pastTotalProfit = pastThreeMonths.reduce((s, m) => s + m.profit, 0);
  const forecastTotalRevenue = nextThreeMonthsForecast.reduce((s, m) => s + m.projectedRevenue, 0);
  const forecastTotalExpenses = nextThreeMonthsForecast.reduce((s, m) => s + m.projectedExpense, 0);
  const forecastTotalProfit = nextThreeMonthsForecast.reduce((s, m) => s + m.projectedProfit, 0);

  const growthVsPastPct = pastTotalProfit !== 0
    ? Math.round(((forecastTotalProfit - pastTotalProfit) / Math.abs(pastTotalProfit)) * 1000) / 10
    : (forecastTotalProfit > 0 ? 100 : 0);

  const geminiCfg = await getGeminiConfig();

  return {
    referenceMonth: `${months[refMonth - 1]} ${refYear}`,
    pastThreeMonths,
    currentMonth,
    nextThreeMonthsForecast,
    summary: {
      pastTotalRevenue,
      pastTotalExpenses,
      pastTotalProfit,
      pastAvgProfit: Math.round(pastTotalProfit / 3),
      forecastTotalRevenue,
      forecastTotalExpenses,
      forecastTotalProfit,
      forecastAvgProfit: Math.round(forecastTotalProfit / 3),
      growthVsPastPct,
    },
    selectedRange: {
      startDate: `${rangeStart.getFullYear()}-${String(rangeStart.getMonth() + 1).padStart(2, '0')}-${String(rangeStart.getDate()).padStart(2, '0')}`,
      endDate: `${rangeEnd.getFullYear()}-${String(rangeEnd.getMonth() + 1).padStart(2, '0')}-${String(rangeEnd.getDate()).padStart(2, '0')}`,
      summary: {
        invoiceRevenue: rInvTotal,
        invoiceCount: rInvCount,
        financeIncome: rFinIncome,
        incomeEntryCount: rFinIncCount,
        financeExpense: rFinExpense,
        expenseEntryCount: rFinExpCount,
        payrollExpense: rPayrollTotal,
        payrollCount: rPayrollCount,
        revenue: rRevenue,
        expenses: rExpenses,
        profit: rProfit,
        marginPct: rMarginPct,
      },
      monthlyBreakdown: rangeMonthlyBreakdown,
    },
    pipeline,
    geminiStatus: {
      configured: geminiCfg.configured,
      model: geminiCfg.model,
      maskedKey: geminiCfg.maskedKey,
      source: geminiCfg.source,
    },
  };
}

// @desc    Get past 3M + current + next 3M profit analysis & custom date range summary
// @route   GET /api/analytics/profit-analysis
exports.getProfitAnalysis = async (req, res, next) => {
  try {
    const { startDate, endDate, branch } = req.query;
    const data = await computeProfitAnalysisData({ startDateStr: startDate, endDateStr: endDate, branch });
    res.json({ success: true, ...data });
  } catch (err) {
    console.error('[profit-analysis] failed:', err.message);
    next(err);
  }
};

// @desc    Run Gemini Pro AI profit analysis (past 3M + next 3M forecast)
// @route   POST /api/analytics/profit-ai-analysis
exports.runProfitAiAnalysis = async (req, res, next) => {
  try {
    const { startDate, endDate, branch } = req.body || {};
    const financialData = await computeProfitAnalysisData({ startDateStr: startDate, endDateStr: endDate, branch });
    const aiResult = await analyzeProfitWithGemini(financialData);

    // Replace baseline forecast with Gemini's projected values when AI succeeded
    const mergedForecast = financialData.nextThreeMonthsForecast.map((base, idx) => {
      const aiRow = aiResult.analysis?.nextThreeMonthsForecast?.[idx];
      if (!aiRow) return base;
      const rev = Number(aiRow.projectedRevenue ?? base.projectedRevenue);
      const exp = Number(aiRow.projectedExpense ?? base.projectedExpense);
      const prof = Number(aiRow.projectedProfit ?? (rev - exp));
      return {
        ...base,
        projectedRevenue: rev,
        projectedExpense: exp,
        projectedProfit: prof,
        marginPct: rev > 0 ? Math.round((prof / rev) * 1000) / 10 : 0,
        confidence: aiRow.confidence || base.confidence,
        rationale: aiRow.rationale || '',
      };
    });

    const forecastTotalRevenue = mergedForecast.reduce((s, m) => s + m.projectedRevenue, 0);
    const forecastTotalExpenses = mergedForecast.reduce((s, m) => s + m.projectedExpense, 0);
    const forecastTotalProfit = mergedForecast.reduce((s, m) => s + m.projectedProfit, 0);
    const pastTotalProfit = financialData.summary.pastTotalProfit;

    res.json({
      success: true,
      ...financialData,
      nextThreeMonthsForecast: mergedForecast,
      summary: {
        ...financialData.summary,
        forecastTotalRevenue,
        forecastTotalExpenses,
        forecastTotalProfit,
        forecastAvgProfit: Math.round(forecastTotalProfit / 3),
        growthVsPastPct: pastTotalProfit !== 0
          ? Math.round(((forecastTotalProfit - pastTotalProfit) / Math.abs(pastTotalProfit)) * 1000) / 10
          : (forecastTotalProfit > 0 ? 100 : 0),
      },
      ai: aiResult,
    });
  } catch (err) {
    console.error('[profit-ai-analysis] failed:', err.message);
    next(err);
  }
};

// @desc    Get Gemini Pro configuration status (never exposes raw API key)
// @route   GET /api/analytics/gemini-config
exports.getGeminiStatus = async (_req, res, next) => {
  try {
    const cfg = await getGeminiConfig();
    res.json({
      success: true,
      configured: cfg.configured,
      model: cfg.model,
      maskedKey: cfg.maskedKey,
      source: cfg.source,
    });
  } catch (err) { next(err); }
};

// @desc    Save & test Gemini Pro API key in SiteSetting (Admin only)
// @route   POST /api/analytics/gemini-config
exports.saveGeminiConfig = async (req, res, next) => {
  try {
    const { apiKey, model = 'gemini-2.5-pro', testOnly = false, clearKey = false } = req.body || {};

    if (clearKey) {
      let settings = await SiteSetting.findOne().select('+geminiApiKey');
      if (settings) {
        settings.geminiApiKey = '';
        await settings.save();
      }
      const fallbackCfg = await getGeminiConfig();
      return res.json({
        success: true,
        message: 'Stored Gemini API key cleared.',
        configured: fallbackCfg.configured,
        model: fallbackCfg.model || model,
        maskedKey: fallbackCfg.maskedKey,
        source: fallbackCfg.source,
      });
    }

    const trimmedKey = String(apiKey || '').trim();
    const currentCfg = await getGeminiConfig();
    const effectiveKey = trimmedKey || currentCfg.apiKey;

    if (!effectiveKey) {
      return res.status(400).json({ success: false, message: 'Please enter a valid Gemini API key.' });
    }

    const testResult = await testGeminiApiKey(effectiveKey, model);
    if (!testResult.ok) {
      return res.status(400).json({
        success: false,
        message: `Gemini API test failed: ${testResult.error}`,
        error: testResult.error,
      });
    }

    if (testOnly) {
      return res.json({
        success: true,
        message: `Connection successful using ${testResult.modelUsed}!`,
        modelUsed: testResult.modelUsed,
      });
    }

    let settings = await SiteSetting.findOne().select('+geminiApiKey');
    if (!settings) {
      settings = await SiteSetting.create({
        geminiApiKey: effectiveKey,
        geminiModel: testResult.modelUsed || model,
      });
    } else {
      if (trimmedKey) settings.geminiApiKey = trimmedKey;
      settings.geminiModel = testResult.modelUsed || model;
      await settings.save();
    }

    res.json({
      success: true,
      message: `Gemini Pro connected successfully (${testResult.modelUsed})!`,
      configured: true,
      model: testResult.modelUsed || model,
      maskedKey: maskKey(effectiveKey),
      source: 'settings',
    });
  } catch (err) {
    console.error('[gemini-config] failed:', err.message);
    next(err);
  }
};

// @desc    Run Gemini Pro AI predictions & action plan for Website / Social / Marketing / Suggestions
// @route   POST /api/analytics/ai-domain-analysis
exports.runDomainAiAnalysis = async (req, res, next) => {
  try {
    const { domainType = 'suggestions', contextData = {} } = req.body || {};
    const [aiResult, geminiCfg] = await Promise.all([
      analyzeDomainWithGemini({ domainType, contextData }),
      getGeminiConfig(),
    ]);

    res.json({
      success: true,
      domainType,
      geminiStatus: {
        configured: geminiCfg.configured,
        model: geminiCfg.model,
        maskedKey: geminiCfg.maskedKey,
        source: geminiCfg.source,
      },
      ai: aiResult,
    });
  } catch (err) {
    console.error('[ai-domain-analysis] failed:', err.message);
    next(err);
  }
};
