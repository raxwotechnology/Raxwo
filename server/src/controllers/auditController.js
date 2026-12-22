const AuditLog = require('../models/AuditLog');
const { containsRegex, startOfDay, endOfDay } = require('../utils/safeQuery');

/** Date filter: YYYY-MM-DD values cover the whole day; full ISO timestamps (sent by the page in local time) are used as-is. */
function dateRange(startDate, endDate) {
  const from = startOfDay(startDate);
  const to = endOfDay(endDate);
  if (!from && !to) return null;
  const range = {};
  if (from) range.$gte = from;
  if (to) range.$lte = to;
  return range;
}

// @desc    Get audit logs
// @route   GET /api/audit
exports.getAuditLogs = async (req, res, next) => {
  try {
    const { module, action, user, severity, startDate, endDate, search } = req.query;
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 50));
    const query = {};
    if (module) query.module = module;
    if (action) query.action = action;
    if (user) query.user = user;
    if (severity) query.severity = severity;
    const range = dateRange(startDate, endDate);
    if (range) query.createdAt = range;
    // Search the whole log, not only the page on screen
    const regex = containsRegex(search);
    if (regex) query.$or = [{ description: regex }, { userName: regex }, { entityName: regex }, { module: regex }];

    const skip = (page - 1) * limit;
    const [logs, total] = await Promise.all([
      AuditLog.find(query)
        .populate('user', 'name email role')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit),
      AuditLog.countDocuments(query),
    ]);

    res.json({ success: true, logs, total, page, pages: Math.ceil(total / limit) });
  } catch (err) { next(err); }
};

// @desc    Get audit stats (module breakdown)
// @route   GET /api/audit/stats
exports.getAuditStats = async (req, res, next) => {
  try {
    const { startDate, endDate } = req.query;
    const match = {};
    const range = dateRange(startDate, endDate);
    if (range) match.createdAt = range;

    const [byModule, byAction, bySeverity, recentUsers] = await Promise.all([
      AuditLog.aggregate([{ $match: match }, { $group: { _id: '$module', count: { $sum: 1 } } }, { $sort: { count: -1 } }]),
      AuditLog.aggregate([{ $match: match }, { $group: { _id: '$action', count: { $sum: 1 } } }, { $sort: { count: -1 } }]),
      AuditLog.aggregate([{ $match: match }, { $group: { _id: '$severity', count: { $sum: 1 } } }]),
      AuditLog.aggregate([
        { $match: { ...match, user: { $exists: true, $ne: null } } },
        { $group: { _id: '$user', count: { $sum: 1 }, userName: { $first: '$userName' } } },
        { $sort: { count: -1 } }, { $limit: 10 }
      ]),
    ]);

    res.json({ success: true, byModule, byAction, bySeverity, recentUsers });
  } catch (err) { next(err); }
};

// @desc    Create audit log (internal utility)
exports.createAuditLog = async ({ user, action, module, entityId, entityName, description, changes, ipAddress, userAgent, severity = 'info' }) => {
  try {
    await AuditLog.create({
      user: user?._id || user,
      userName: user?.name || 'System',
      userRole: user?.role || 'system',
      action, module, entityId: entityId || '', entityName: entityName || '',
      description, changes, ipAddress: ipAddress || '', userAgent: userAgent || '', severity,
    });
  } catch (err) {
    // Never break the user's action, but do not hide that the audit entry was lost
    console.warn(`[audit] could not save ${module}/${action} log: ${err.message}`);
  }
};
