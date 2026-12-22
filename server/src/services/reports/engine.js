/**
 * Report engine: runs a report definition for a period and adds the analysis
 * (KPIs with previous-period change, trend, breakdown, top 10).
 * Everything here is read-only.
 */
const MAX_ROWS = 20000;

function parseDay(s, end = false) {
  if (!s) return null;
  const [y, m, d] = String(s).split('-').map(Number);
  if (!y || !m || !d) return null;
  return end ? new Date(y, m - 1, d, 23, 59, 59, 999) : new Date(y, m - 1, d, 0, 0, 0, 0);
}

function ymd(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Current period and the period of the same length right before it. */
function buildPeriod(from, to) {
  const now = new Date();
  const start = parseDay(from) || new Date(now.getFullYear(), now.getMonth(), 1);
  const end = parseDay(to, true) || new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
  const days = Math.max(1, Math.round((end - start) / 86400000));
  const prevEnd = new Date(start.getTime() - 1);
  const prevStart = new Date(prevEnd.getFullYear(), prevEnd.getMonth(), prevEnd.getDate() - days + 1, 0, 0, 0, 0);
  return {
    from: start, to: end, prevFrom: prevStart, prevTo: prevEnd, days,
    label: { from: ymd(start), to: ymd(end), prevFrom: ymd(prevStart), prevTo: ymd(prevEnd) },
  };
}

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const round2 = (v) => Math.round(num(v) * 100) / 100;

function pctChange(cur, prev) {
  if (prev === null || prev === undefined) return null;
  if (!prev) return cur ? null : 0;
  return round2(((cur - prev) / Math.abs(prev)) * 100);
}

function valueOf(row, value) {
  if (!value) return 1; // count
  return typeof value === 'function' ? num(value(row)) : num(row[value]);
}

function buildTrend(def, rows, period) {
  const t = def.trend;
  if (!t) return null;
  const byDay = period.days <= 62;
  const buckets = new Map();
  // Pre-fill every bucket in the period so the chart has no gaps
  const cursor = new Date(period.from);
  while (cursor <= period.to) {
    const key = byDay ? ymd(cursor) : `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}`;
    if (!buckets.has(key)) buckets.set(key, t.series.map(() => 0));
    if (byDay) cursor.setDate(cursor.getDate() + 1);
    else cursor.setMonth(cursor.getMonth() + 1, 1);
  }
  for (const r of rows) {
    const d = r[t.date] ? new Date(r[t.date]) : null;
    if (!d || Number.isNaN(d.getTime())) continue;
    const key = byDay ? ymd(d) : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    if (!buckets.has(key)) continue;
    const vals = buckets.get(key);
    t.series.forEach((s, i) => {
      if (s.where && !s.where(r)) return;
      vals[i] += valueOf(r, s.value);
    });
  }
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const points = [...buckets.entries()].map(([key, vals]) => {
    const [y, m, d] = key.split('-').map(Number);
    const point = { key, label: byDay ? `${d} ${MONTHS[m - 1]}` : `${MONTHS[m - 1]} ${String(y).slice(2)}` };
    vals.forEach((v, i) => { point[`s${i}`] = round2(v); });
    return point;
  });
  return {
    label: t.label || 'Trend',
    bucket: byDay ? 'day' : 'month',
    type: t.type || 'money',
    series: t.series.map((s, i) => ({ key: `s${i}`, label: s.label })),
    points,
  };
}

function buildBreakdown(def, rows) {
  const b = def.breakdown;
  if (!b) return null;
  const map = new Map();
  for (const r of rows) {
    if (b.where && !b.where(r)) continue;
    const label = String((typeof b.by === 'function' ? b.by(r) : r[b.by]) || 'Not set');
    const cur = map.get(label) || { label, value: 0, count: 0 };
    cur.value += valueOf(r, b.value);
    cur.count += 1;
    map.set(label, cur);
  }
  let items = [...map.values()].map((i) => ({ ...i, value: round2(b.agg === 'avg' ? i.value / (i.count || 1) : i.value) }));
  items.sort((a, c) => c.value - a.value);
  const total = items.reduce((s, i) => s + i.value, 0);
  items = items.map((i) => ({ ...i, share: total ? round2((i.value / total) * 100) : 0 }));
  return { label: b.label || 'Breakdown', type: b.value ? (b.type || 'money') : 'number', agg: b.agg || (b.value ? 'sum' : 'count'), items };
}

function buildTop(def, rows) {
  const t = def.top;
  if (!t) return null;
  const list = rows.filter((r) => (t.where ? t.where(r) : true))
    .sort((a, b) => valueOf(b, t.by) - valueOf(a, t.by))
    .slice(0, t.limit || 10);
  return { label: t.label || 'Top 10', columns: t.columns, rows: list };
}

function buildKpis(def, rows, prevRows, ctx) {
  return (def.kpis || []).map((k) => {
    const value = round2(k.calc(rows, ctx));
    const prev = prevRows ? round2(k.calc(prevRows, { ...ctx, isPrevious: true })) : null;
    return {
      key: k.key, label: k.label, type: k.type || 'money', better: k.better || 'up',
      hint: k.hint || '', value, prev, changePct: k.noCompare ? null : pctChange(value, prev),
    };
  });
}

/** Turn a stored value into a plain cell value for tables/exports. */
function cleanRow(row, columns) {
  const out = {};
  for (const c of columns) {
    let v = row[c.key];
    if (v instanceof Date) v = v.toISOString();
    else if (v && typeof v === 'object' && v._bsontype === 'ObjectId') v = String(v);
    else if (Array.isArray(v)) v = v.join(', ');
    out[c.key] = v === undefined || v === null ? '' : v;
  }
  return out;
}

async function runReport(def, { from, to, filters = {}, branch, rowsLimit = MAX_ROWS } = {}) {
  const period = buildPeriod(from, to);
  const ctx = { range: { $gte: period.from, $lte: period.to }, period, filters, branch, from: period.label.from, to: period.label.to };
  const rows = await def.rows(ctx);
  let prevRows = null;
  if (def.dated !== false && def.compare !== false) {
    const prevCtx = {
      ...ctx,
      range: { $gte: period.prevFrom, $lte: period.prevTo },
      from: period.label.prevFrom, to: period.label.prevTo, isPrevious: true,
    };
    prevRows = await def.rows(prevCtx);
  }
  const kpis = buildKpis(def, rows, prevRows, ctx);
  const trend = def.dated === false ? null : buildTrend(def, rows, period);
  const breakdown = buildBreakdown(def, rows);
  const top = buildTop(def, rows);
  const columns = def.columns;
  return {
    key: def.key, group: def.group, title: def.title, description: def.description,
    dated: def.dated !== false, dateLabel: def.dateLabel || '', notes: def.notes || [],
    period: period.label, compareLabel: prevRows ? `vs ${period.label.prevFrom} to ${period.label.prevTo}` : '',
    columns, rowCount: rows.length, truncated: rows.length > rowsLimit,
    rows: rows.slice(0, rowsLimit).map((r) => cleanRow(r, columns)),
    kpis, trend, breakdown,
    top: top ? { ...top, rows: top.rows.map((r) => cleanRow(r, columns)) } : null,
  };
}

module.exports = { runReport, buildPeriod, MAX_ROWS };
