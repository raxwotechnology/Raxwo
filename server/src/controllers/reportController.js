const mongoose = require('mongoose');
const { REPORTS, BY_KEY, catalog, cleanFilters } = require('../services/reports');
const { runReport } = require('../services/reports/engine');
const { createAuditLog } = require('./auditController');

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function readPeriod(query) {
  const from = DATE_RE.test(String(query.from || '')) ? query.from : undefined;
  const to = DATE_RE.test(String(query.to || '')) ? query.to : undefined;
  const branch = query.branch && mongoose.isValidObjectId(query.branch) ? String(query.branch) : undefined;
  return { from, to, branch };
}

// GET /api/reports/catalog
exports.getCatalog = async (req, res, next) => {
  try {
    res.json({ success: true, reports: catalog() });
  } catch (err) { next(err); }
};

// GET /api/reports/run/:key
exports.runOne = async (req, res, next) => {
  try {
    const def = BY_KEY.get(req.params.key);
    if (!def) return res.status(404).json({ success: false, message: 'Report not found' });
    const period = readPeriod(req.query);
    const report = await runReport(def, { ...period, filters: cleanFilters(def, req.query) });
    res.json({ success: true, report });
  } catch (err) { next(err); }
};

// GET /api/reports/full — every report for one period (summary + data), for the full business report
exports.runAll = async (req, res, next) => {
  try {
    const period = readPeriod(req.query);
    const reports = [];
    for (const def of REPORTS) { // one at a time to keep database load low
      try {
        reports.push(await runReport(def, { ...period, filters: {}, rowsLimit: 5000 }));
      } catch (e) {
        reports.push({ key: def.key, group: def.group, title: def.title, error: e.message, kpis: [], rows: [], columns: [] });
      }
    }
    res.json({ success: true, period: reports[0]?.period, reports });
  } catch (err) { next(err); }
};

// POST /api/reports/log-export — record a download in the audit log
exports.logExport = async (req, res, next) => {
  try {
    const { report, format, from, to } = req.body || {};
    await createAuditLog({
      user: req.user, action: 'export', module: 'exports',
      entityName: String(report || 'report').slice(0, 120),
      description: `Downloaded ${String(report || 'report').slice(0, 120)} as ${String(format || '').toUpperCase().slice(0, 10)}${from && to ? ` (${String(from).slice(0, 10)} → ${String(to).slice(0, 10)})` : ''}`,
    });
    res.json({ success: true });
  } catch (err) { next(err); }
};
