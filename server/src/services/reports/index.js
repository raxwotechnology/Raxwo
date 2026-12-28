/** All reports of the Reports & Analytics Center, in display order. */
const finance = require('./finance');
const hr = require('./hr');
const operations = require('./operations');

const REPORTS = [...finance, ...hr, ...operations];
const BY_KEY = new Map(REPORTS.map((r) => [r.key, r]));
const GROUP_ORDER = ['Finance', 'HR & Payroll', 'Sales & Clients', 'Projects & Operations', 'System'];

/** Report metadata for the page (no functions). */
function catalog() {
  return REPORTS.map((r) => ({
    key: r.key, group: r.group, title: r.title, description: r.description,
    dated: r.dated !== false, dateLabel: r.dateLabel || '',
    filters: (r.filters || []).map((f) => (f === 'branch'
      ? { key: 'branch', label: 'Branch', type: 'branch' }
      : { key: f.key, label: f.label, type: 'select', options: f.options })),
  })).sort((a, b) => GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group));
}

/** Keep only filter values the report allows (never pass raw query input to the database). */
function cleanFilters(def, query) {
  const out = {};
  for (const f of def.filters || []) {
    if (f === 'branch') continue;
    const v = query[f.key];
    if (typeof v === 'string' && f.options.includes(v)) out[f.key] = v;
  }
  return out;
}

module.exports = { REPORTS, BY_KEY, GROUP_ORDER, catalog, cleanFilters };
