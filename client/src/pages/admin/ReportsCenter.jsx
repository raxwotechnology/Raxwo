import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useQuery } from '@tanstack/react-query'
import { ResponsiveContainer, AreaChart, Area, CartesianGrid, XAxis, YAxis, Tooltip, Legend } from 'recharts'
import toast from 'react-hot-toast'
import {
  FiBarChart2, FiDownload, FiFileText, FiGrid, FiSearch, FiTrendingUp, FiTrendingDown, FiMinus,
  FiColumns, FiChevronUp, FiChevronDown, FiLayers, FiRefreshCw, FiInfo, FiX,
} from 'react-icons/fi'
import api from '../../lib/api'
import { useSiteBranding } from '../../hooks/useSiteBranding'
import { buildCompanyFromSettings } from '../../lib/companyBranding'
import {
  formatCell, formatKpi, changeText, reportFileName,
  downloadReportCsv, downloadReportExcel, buildReportPdf,
  downloadFullExcel, downloadFullCsv, buildFullPdf,
} from '../../lib/reportExport'

// ── Period presets ──────────────────────────────────────────────────────────
const pad = (n) => String(n).padStart(2, '0')
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

function presetRange(key) {
  const now = new Date()
  const y = now.getFullYear()
  const m = now.getMonth()
  const q = Math.floor(m / 3)
  switch (key) {
    case 'last_month': return [new Date(y, m - 1, 1), new Date(y, m, 0)]
    case 'last_30': return [new Date(y, m, now.getDate() - 29), now]
    case 'this_quarter': return [new Date(y, q * 3, 1), now]
    case 'last_quarter': return [new Date(y, q * 3 - 3, 1), new Date(y, q * 3, 0)]
    case 'this_year': return [new Date(y, 0, 1), now]
    case 'last_year': return [new Date(y - 1, 0, 1), new Date(y - 1, 11, 31)]
    case 'this_month':
    default: return [new Date(y, m, 1), now]
  }
}

const PRESETS = [
  { key: 'this_month', label: 'This month' },
  { key: 'last_month', label: 'Last month' },
  { key: 'last_30', label: 'Last 30 days' },
  { key: 'this_quarter', label: 'This quarter' },
  { key: 'last_quarter', label: 'Last quarter' },
  { key: 'this_year', label: 'This year' },
  { key: 'last_year', label: 'Last year' },
]

const GROUP_ICON = { Finance: FiBarChart2, 'HR & Payroll': FiLayers, 'Sales & Clients': FiTrendingUp, 'Projects & Operations': FiGrid, System: FiFileText }
const SERIES_COLORS = ['#1d4ed8', '#dc2626', '#059669', '#d97706']
const PAGE_SIZE = 50

const STATUS_STYLE = {
  paid: 'badge-green', active: 'badge-green', cleared: 'badge-green', approved: 'badge-green', admin_approved: 'badge-green', completed: 'badge-green', paid_completed: 'badge-green', hired: 'badge-green', present: 'badge-green', converted: 'badge-green', accepted: 'badge-green', confirmed: 'badge-green', deposited: 'badge-green',
  partial: 'badge-yellow', pending: 'badge-yellow', reviewing: 'badge-yellow', interview: 'badge-yellow', late: 'badge-yellow', hold: 'badge-yellow', on_hold: 'badge-yellow', sent: 'badge-yellow', draft: 'badge-gray', planning: 'badge-gray', warning: 'badge-yellow',
  unpaid: 'badge-red', overdue: 'badge-red', bounced: 'badge-red', rejected: 'badge-red', cancelled: 'badge-red', absent: 'badge-red', terminated: 'badge-red', critical: 'badge-red', expired: 'badge-red', revoked: 'badge-red',
}

function Cell({ value, type }) {
  if (type === 'status' && value) {
    return <span className={`badge ${STATUS_STYLE[value] || 'badge-gray'} capitalize whitespace-nowrap`}>{formatCell(value, type)}</span>
  }
  const text = formatCell(value, type)
  return <span title={text.length > 40 ? text : undefined}>{text || <span className="text-slate-300">—</span>}</span>
}

function KpiCard({ k, compareLabel }) {
  const ch = changeText(k)
  const up = k.changePct > 0
  const good = k.changePct === 0 || k.changePct == null ? null : up === (k.better !== 'down')
  const Icon = k.changePct > 0 ? FiTrendingUp : k.changePct < 0 ? FiTrendingDown : FiMinus
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <p className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
        {k.label}
        {k.hint ? <span title={k.hint}><FiInfo size={11} className="text-slate-400" /></span> : null}
      </p>
      <p className="mt-1.5 text-xl font-bold text-primary tabular-nums break-words">{formatKpi(k.value, k.type)}</p>
      {ch ? (
        <p
          className={`mt-1 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${good === null ? 'bg-slate-100 text-slate-500' : good ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-600'}`}
          title={`Previous period: ${formatKpi(k.prev, k.type)} ${compareLabel ? `(${compareLabel.replace(/^vs /, '')})` : ''}`}
        >
          <Icon size={11} /> {ch}
        </p>
      ) : null}
    </div>
  )
}

/** Small dropdown rendered in a portal so tables/cards never clip it. */
function Dropdown({ anchorRef, open, onClose, children, width = 240 }) {
  const [pos, setPos] = useState(null)
  useEffect(() => {
    if (!open) return undefined
    const place = () => {
      const r = anchorRef.current?.getBoundingClientRect()
      if (!r) return
      const left = Math.min(Math.max(8, r.right - width), window.innerWidth - width - 8)
      setPos({ top: r.bottom + 6, left })
    }
    place()
    const onDown = (e) => { if (!e.target.closest?.('[data-report-dropdown]') && !anchorRef.current?.contains(e.target)) onClose() }
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, anchorRef, onClose, width])
  if (!open || !pos) return null
  return createPortal(
    <div data-report-dropdown className="fixed z-[9999] rounded-xl border border-slate-200 bg-white p-1.5 text-left shadow-xl" style={{ top: pos.top, left: pos.left, width }}>
      {children}
    </div>,
    document.body,
  )
}

function DownloadMenu({ label, busy, onPick, primary = true, title }) {
  const ref = useRef(null)
  const [open, setOpen] = useState(false)
  const pick = (fmt) => { setOpen(false); onPick(fmt) }
  const items = [
    { fmt: 'pdf', label: 'PDF', hint: 'Letterhead, charts and table — page size you choose' },
    { fmt: 'excel', label: 'Excel (.xlsx)', hint: 'Summary, trend, breakdown and data sheets' },
    { fmt: 'csv', label: 'CSV', hint: 'Plain data for any spreadsheet or system' },
  ]
  return (
    <>
      <button ref={ref} type="button" title={title} className={`${primary ? 'btn-primary' : 'btn-outline'} btn-sm`} disabled={busy} onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open}>
        {busy ? <FiRefreshCw size={13} className="animate-spin" /> : <FiDownload size={13} />} {label}
      </button>
      <Dropdown anchorRef={ref} open={open} onClose={() => setOpen(false)} width={270}>
        <div role="menu">
          {items.map((i) => (
            <button key={i.fmt} type="button" role="menuitem" className="flex w-full flex-col items-start rounded-lg px-3 py-2 text-left hover:bg-slate-50" onClick={() => pick(i.fmt)}>
              <span className="text-sm font-semibold text-slate-800">{i.label}</span>
              <span className="text-[11px] text-slate-500">{i.hint}</span>
            </button>
          ))}
        </div>
      </Dropdown>
    </>
  )
}

export default function ReportsCenter() {
  const [preset, setPreset] = useState('this_month')
  const initial = presetRange('this_month')
  const [from, setFrom] = useState(ymd(initial[0]))
  const [to, setTo] = useState(ymd(initial[1]))
  const [branch, setBranch] = useState('')
  const [reportKey, setReportKey] = useState('profit_loss')
  const [filters, setFilters] = useState({})
  const [catalogSearch, setCatalogSearch] = useState('')
  const [tableSearch, setTableSearch] = useState('')
  const [sort, setSort] = useState({ key: '', dir: 'desc' })
  const [page, setPage] = useState(0)
  const [hiddenCols, setHiddenCols] = useState([])
  const [busy, setBusy] = useState('')
  const colBtnRef = useRef(null)
  const [colMenu, setColMenu] = useState(false)

  const { settings } = useSiteBranding()
  const company = buildCompanyFromSettings(settings)

  const applyPreset = (key) => {
    setPreset(key)
    const [a, b] = presetRange(key)
    setFrom(ymd(a)); setTo(ymd(b))
  }

  const { data: catalogData, isLoading: catalogLoading } = useQuery({
    queryKey: ['reports-catalog'],
    queryFn: () => api.get('/reports/catalog').then((r) => r.data.reports),
    staleTime: 10 * 60 * 1000,
  })
  const catalog = useMemo(() => catalogData || [], [catalogData])
  const { data: branchData } = useQuery({ queryKey: ['branches-list'], queryFn: () => api.get('/branches').then((r) => r.data) })
  const branches = branchData?.branches || []
  const meta = catalog.find((c) => c.key === reportKey)

  // Reset per-report state when the report changes
  useEffect(() => { setFilters({}); setTableSearch(''); setSort({ key: '', dir: 'desc' }); setPage(0); setHiddenCols([]) }, [reportKey])
  useEffect(() => { setPage(0) }, [from, to, branch, filters, tableSearch])

  const validRange = from && to && from <= to
  const qs = useMemo(() => {
    const p = new URLSearchParams({ from, to })
    if (branch && meta?.filters?.some((f) => f.type === 'branch')) p.set('branch', branch)
    Object.entries(filters).forEach(([k, v]) => { if (v) p.set(k, v) })
    return p.toString()
  }, [from, to, branch, filters, meta])

  const { data: report, isFetching, isError, error, refetch } = useQuery({
    queryKey: ['report', reportKey, qs],
    queryFn: () => api.get(`/reports/run/${reportKey}?${qs}`).then((r) => r.data.report),
    enabled: Boolean(validRange && meta),
    placeholderData: (prev) => (prev?.key === reportKey ? prev : undefined),
  })

  const groups = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase()
    const map = new Map()
    for (const c of catalog) {
      if (q && !`${c.title} ${c.description} ${c.group}`.toLowerCase().includes(q)) continue
      if (!map.has(c.group)) map.set(c.group, [])
      map.get(c.group).push(c)
    }
    return [...map.entries()]
  }, [catalog, catalogSearch])

  const visibleColumns = useMemo(() => (report?.columns || []).filter((c) => !hiddenCols.includes(c.key)), [report, hiddenCols])

  const tableRows = useMemo(() => {
    let rows = report?.rows || []
    const q = tableSearch.trim().toLowerCase()
    if (q) rows = rows.filter((r) => report.columns.some((c) => String(formatCell(r[c.key], c.type)).toLowerCase().includes(q)))
    if (sort.key) {
      const col = report.columns.find((c) => c.key === sort.key)
      const numeric = ['money', 'number', 'hours', 'percent'].includes(col?.type)
      const dated = ['date', 'datetime', 'time'].includes(col?.type)
      rows = [...rows].sort((a, b) => {
        const av = a[sort.key]; const bv = b[sort.key]
        let r
        if (numeric) r = Number(av || 0) - Number(bv || 0)
        else if (dated) r = new Date(av || 0) - new Date(bv || 0)
        else r = String(av ?? '').localeCompare(String(bv ?? ''))
        return sort.dir === 'asc' ? r : -r
      })
    }
    return rows
  }, [report, tableSearch, sort])

  const pageRows = tableRows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
  const pageCount = Math.max(1, Math.ceil(tableRows.length / PAGE_SIZE))

  const filterText = useMemo(() => {
    const parts = []
    if (branch && meta?.filters?.some((f) => f.type === 'branch')) parts.push(`Branch: ${branches.find((b) => b._id === branch)?.name || branch}`)
    for (const f of meta?.filters || []) if (f.type === 'select' && filters[f.key]) parts.push(`${f.label}: ${filters[f.key].replace(/_/g, ' ')}`)
    if (tableSearch.trim()) parts.push(`Search: "${tableSearch.trim()}"`)
    return parts.join(' · ')
  }, [branch, branches, meta, filters, tableSearch])

  const logExport = (name, format) => {
    api.post('/reports/log-export', { report: name, format, from, to }).catch(() => {})
  }

  const downloadReport = async (format) => {
    if (!report) return
    if (!visibleColumns.length) { toast.error('Choose at least one column'); return }
    setBusy('report')
    try {
      if (format === 'csv') downloadReportCsv(report, visibleColumns, tableRows)
      else if (format === 'excel') await downloadReportExcel(report, { columns: visibleColumns, rows: tableRows, filterText })
      else {
        const { openPdfExportDialog } = await import('../../components/ui/PdfExportDialog')
        const done = await openPdfExportDialog({
          kind: 'report',
          title: report.title,
          filename: reportFileName(report),
          columns: visibleColumns.map((c) => c.label),
          defaults: { orientation: visibleColumns.length > 6 ? 'landscape' : 'portrait', fontSize: 8 },
          build: (options) => buildReportPdf(report, { company, filterText, columns: visibleColumns, rows: tableRows, options }),
        })
        if (!done) return
      }
      logExport(report.title, format)
      toast.success(`${report.title} downloaded`)
    } catch (e) {
      toast.error(e?.message || 'Download failed')
    } finally {
      setBusy('')
    }
  }

  const downloadFull = async (format) => {
    if (!validRange) { toast.error('Choose a valid period first'); return }
    setBusy('full')
    const tid = toast.loading('Building the full business report…')
    try {
      const p = new URLSearchParams({ from, to })
      const { data } = await api.get(`/reports/full?${p.toString()}`)
      toast.dismiss(tid)
      if (format === 'csv') downloadFullCsv(data)
      else if (format === 'excel') await downloadFullExcel(data)
      else {
        const { openPdfExportDialog } = await import('../../components/ui/PdfExportDialog')
        const done = await openPdfExportDialog({
          kind: 'report',
          title: 'Full business report',
          filename: `Full_business_report_${from}_to_${to}`,
          defaults: { orientation: 'portrait', fontSize: 8 },
          build: (options) => buildFullPdf(data, { company, options }),
        })
        if (!done) return
      }
      logExport('Full business report', format)
      toast.success('Full business report downloaded')
    } catch (e) {
      toast.dismiss(tid)
      toast.error(e?.response?.data?.message || e?.message || 'Could not build the full report')
    } finally {
      setBusy('')
    }
  }

  const toggleSort = (key) => setSort((s) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'desc' }))
  const topColumns = report?.top ? report.top.columns.map((k) => report.columns.find((c) => c.key === k)).filter(Boolean) : []

  return (
    <div className="space-y-5 animate-fade-in">
      {/* Header */}
      <div className="page-header">
        <div>
          <h1 className="page-title">Export Center</h1>
          <p className="page-subtitle">Reports and analytics for every part of the business — download any report as PDF, Excel or CSV.</p>
        </div>
        <DownloadMenu label="Full business report" busy={busy === 'full'} onPick={downloadFull} title="Every report for the selected period in one file" />
      </div>

      {/* Period bar */}
      <div className="card card-body !p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Quick period">
            {PRESETS.map((p) => (
              <button key={p.key} type="button" onClick={() => applyPreset(p.key)}
                className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${preset === p.key ? 'border-primary bg-primary text-white' : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'}`}>
                {p.label}
              </button>
            ))}
          </div>
          <div className="ml-auto flex flex-wrap items-end gap-2">
            <label className="text-xs font-semibold text-slate-500">From
              <input type="date" className="form-input mt-1 !py-1.5 text-sm" value={from} max={to || undefined} onChange={(e) => { setFrom(e.target.value); setPreset('custom') }} />
            </label>
            <label className="text-xs font-semibold text-slate-500">To
              <input type="date" className="form-input mt-1 !py-1.5 text-sm" value={to} min={from || undefined} onChange={(e) => { setTo(e.target.value); setPreset('custom') }} />
            </label>
            {branches.length > 0 && (
              <label className="text-xs font-semibold text-slate-500">Branch
                <select className="form-select mt-1 !py-1.5 text-sm" value={branch} onChange={(e) => setBranch(e.target.value)}>
                  <option value="">All branches</option>
                  {branches.map((b) => <option key={b._id} value={b._id}>{b.name}</option>)}
                </select>
              </label>
            )}
          </div>
        </div>
        {!validRange && <p className="mt-2 text-xs font-medium text-red-600">"From" must be on or before "To".</p>}
      </div>

      <div className="grid gap-5 lg:grid-cols-[270px_minmax(0,1fr)]">
        {/* Report list */}
        <aside className="card card-body !p-3 lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto">
          <div className="relative mb-2">
            <FiSearch size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input className="form-input !py-2 !pl-8 text-sm" placeholder="Find a report…" value={catalogSearch} onChange={(e) => setCatalogSearch(e.target.value)} aria-label="Find a report" />
          </div>
          {catalogLoading && <p className="px-2 py-4 text-sm text-slate-400">Loading reports…</p>}
          <nav aria-label="Reports" className="space-y-3">
            {groups.map(([group, items]) => {
              const Icon = GROUP_ICON[group] || FiFileText
              return (
                <div key={group}>
                  <p className="flex items-center gap-1.5 px-2 pb-1 text-[11px] font-bold uppercase tracking-wider text-slate-400"><Icon size={12} /> {group}</p>
                  {items.map((c) => (
                    <button key={c.key} type="button" onClick={() => setReportKey(c.key)} aria-current={c.key === reportKey ? 'page' : undefined}
                      className={`block w-full rounded-lg px-2.5 py-1.5 text-left text-sm transition-colors ${c.key === reportKey ? 'bg-primary/10 font-semibold text-primary' : 'text-slate-600 hover:bg-slate-50'}`}>
                      {c.title}
                    </button>
                  ))}
                </div>
              )
            })}
            {!catalogLoading && groups.length === 0 && <p className="px-2 py-4 text-sm text-slate-400">No report matches "{catalogSearch}".</p>}
          </nav>
        </aside>

        {/* Report */}
        <section className="min-w-0 space-y-5" aria-live="polite">
          <div className="card card-body !p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">{meta?.group}</p>
                <h2 className="text-lg font-bold text-primary font-heading">{meta?.title || 'Report'}</h2>
                <p className="text-sm text-slate-500">{meta?.description}</p>
                <p className="mt-1 text-xs text-slate-400">
                  {meta?.dated === false
                    ? `${meta?.dateLabel || 'Current snapshot'}${meta?.dateLabel?.includes('"To"') ? ` (${to})` : ''}`
                    : `${meta?.dateLabel ? `${meta.dateLabel}: ` : ''}${from} → ${to}${report?.compareLabel ? ` · compared ${report.compareLabel}` : ''}`}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button type="button" className="btn-outline btn-sm" onClick={() => refetch()} disabled={isFetching} title="Reload with the latest data">
                  <FiRefreshCw size={13} className={isFetching ? 'animate-spin' : ''} /> Refresh
                </button>
                <DownloadMenu label="Download" busy={busy === 'report'} onPick={downloadReport} title="Download this report" />
              </div>
            </div>
            {meta?.filters?.some((f) => f.type === 'select') && (
              <div className="mt-3 flex flex-wrap items-end gap-2 border-t border-slate-100 pt-3">
                {meta.filters.filter((f) => f.type === 'select').map((f) => (
                  <label key={f.key} className="text-xs font-semibold text-slate-500">{f.label}
                    <select className="form-select mt-1 !py-1.5 text-sm capitalize" value={filters[f.key] || ''} onChange={(e) => setFilters((p) => ({ ...p, [f.key]: e.target.value }))}>
                      <option value="">All</option>
                      {f.options.map((o) => <option key={o} value={o}>{o.replace(/_/g, ' ')}</option>)}
                    </select>
                  </label>
                ))}
                {Object.values(filters).some(Boolean) && (
                  <button type="button" className="mb-1 inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-red-500" onClick={() => setFilters({})}><FiX size={12} /> Clear filters</button>
                )}
              </div>
            )}
          </div>

          {isError && (
            <div className="card card-body border-red-200 bg-red-50 text-sm text-red-700">
              Could not load this report: {error?.response?.data?.message || error?.message}. <button type="button" className="font-semibold underline" onClick={() => refetch()}>Try again</button>
            </div>
          )}

          {!report && !isError && (
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {[0, 1, 2, 3].map((i) => <div key={i} className="h-24 animate-pulse rounded-2xl bg-slate-100" />)}
            </div>
          )}

          {report && (
            <div className={`space-y-5 transition-opacity ${isFetching ? 'opacity-60' : ''}`}>
              {/* KPIs */}
              <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
                {report.kpis.map((k) => <KpiCard key={k.key} k={k} compareLabel={report.compareLabel} />)}
              </div>
              {report.notes?.length > 0 && <p className="flex items-center gap-1.5 text-xs text-slate-500"><FiInfo size={12} /> {report.notes.join(' ')}</p>}

              {/* Charts */}
              {(report.trend || report.breakdown) && (
                <div className={`grid gap-5 ${report.trend && report.breakdown ? 'xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]' : ''}`}>
                  {report.trend && (
                    <div className="card card-body !p-4">
                      <h3 className="mb-3 font-bold text-primary font-heading">{report.trend.label}</h3>
                      <ResponsiveContainer width="100%" height={260}>
                        <AreaChart data={report.trend.points} margin={{ top: 5, right: 8, left: 0, bottom: 0 }}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                          <XAxis dataKey="label" tick={{ fontSize: 11 }} interval="preserveStartEnd" minTickGap={14} />
                          <YAxis tick={{ fontSize: 11 }} width={60} tickFormatter={(v) => (v >= 1000000 ? `${(v / 1000000).toFixed(1)}M` : v >= 1000 ? `${Math.round(v / 1000)}k` : v)} />
                          <Tooltip formatter={(v, name) => [report.trend.type === 'money' ? `LKR ${Number(v).toLocaleString('en-LK', { minimumFractionDigits: 2 })}` : formatCell(v, report.trend.type === 'hours' ? 'hours' : 'number'), name]} />
                          {report.trend.series.length > 1 && <Legend wrapperStyle={{ fontSize: 12 }} />}
                          {report.trend.series.map((s, i) => (
                            <Area key={s.key} type="monotone" dataKey={s.key} name={s.label} stroke={SERIES_COLORS[i % SERIES_COLORS.length]} fill={SERIES_COLORS[i % SERIES_COLORS.length]} fillOpacity={0.12} strokeWidth={2} />
                          ))}
                        </AreaChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                  {report.breakdown && (
                    <div className="card card-body !p-4">
                      <h3 className="mb-3 font-bold text-primary font-heading">{report.breakdown.label}</h3>
                      {report.breakdown.items.length === 0 ? <p className="py-8 text-center text-sm text-slate-400">Nothing to break down in this period.</p> : (
                        <ul className="max-h-[260px] space-y-2.5 overflow-y-auto pr-1">
                          {report.breakdown.items.map((i) => (
                            <li key={i.label}>
                              <div className="flex items-baseline justify-between gap-3 text-sm">
                                <span className="truncate text-slate-700" title={i.label}>{i.label}</span>
                                <span className="shrink-0 font-semibold tabular-nums text-slate-800">
                                  {report.breakdown.type === 'money' ? `LKR ${formatCell(i.value, 'money')}` : formatCell(i.value, report.breakdown.type === 'hours' ? 'hours' : 'number')}
                                  <span className="ml-1.5 text-xs font-normal text-slate-400">{report.breakdown.agg === 'avg' ? `${i.count} rec.` : `${i.share.toFixed(0)}%`}</span>
                                </span>
                              </div>
                              <div className="mt-1 h-1.5 rounded-full bg-slate-100"><div className="h-1.5 rounded-full bg-secondary" style={{ width: `${Math.max(2, report.breakdown.agg === 'avg' ? (i.value / (report.breakdown.items[0]?.value || 1)) * 100 : i.share)}%` }} /></div>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Top 10 */}
              {report.top?.rows?.length > 0 && (
                <div className="card card-body !p-4">
                  <h3 className="mb-3 font-bold text-primary font-heading">{report.top.label}</h3>
                  <div className="table-container">
                    <table className="table">
                      <thead><tr><th className="w-8">#</th>{topColumns.map((c) => <th key={c.key} className={['money', 'number', 'hours'].includes(c.type) ? 'text-right' : ''}>{c.label}</th>)}</tr></thead>
                      <tbody>
                        {report.top.rows.map((r, i) => (
                          <tr key={i}><td className="text-slate-400">{i + 1}</td>{topColumns.map((c) => <td key={c.key} className={['money', 'number', 'hours'].includes(c.type) ? 'text-right tabular-nums' : ''}><Cell value={r[c.key]} type={c.type} /></td>)}</tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Data table */}
              <div className="card card-body !p-4">
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  <h3 className="font-bold text-primary font-heading">Records <span className="text-sm font-normal text-slate-400">({tableRows.length.toLocaleString()}{tableRows.length !== report.rowCount ? ` of ${report.rowCount.toLocaleString()}` : ''})</span></h3>
                  <div className="ml-auto flex flex-wrap items-center gap-2">
                    <div className="relative">
                      <FiSearch size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                      <input className="form-input !py-1.5 !pl-7 text-sm" placeholder="Search records…" value={tableSearch} onChange={(e) => setTableSearch(e.target.value)} aria-label="Search records" />
                    </div>
                    <button ref={colBtnRef} type="button" className="btn-outline btn-sm" onClick={() => setColMenu((o) => !o)} aria-haspopup="menu" aria-expanded={colMenu}>
                      <FiColumns size={13} /> Columns ({visibleColumns.length}/{report.columns.length})
                    </button>
                    <Dropdown anchorRef={colBtnRef} open={colMenu} onClose={() => setColMenu(false)} width={250}>
                      <div className="flex items-center justify-between px-2 py-1 text-xs">
                        <button type="button" className="font-semibold text-sky-600 hover:underline" onClick={() => setHiddenCols([])}>Show all</button>
                        <button type="button" className="font-semibold text-slate-500 hover:underline" onClick={() => setHiddenCols(report.columns.map((c) => c.key))}>Hide all</button>
                      </div>
                      <div className="max-h-72 overflow-y-auto">
                        {report.columns.map((c) => (
                          <label key={c.key} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-slate-50">
                            <input type="checkbox" className="accent-sky-500" checked={!hiddenCols.includes(c.key)} onChange={() => setHiddenCols((h) => (h.includes(c.key) ? h.filter((x) => x !== c.key) : [...h, c.key]))} />
                            {c.label}
                          </label>
                        ))}
                      </div>
                    </Dropdown>
                  </div>
                </div>
                {report.truncated && <p className="mb-2 text-xs text-amber-700">Showing the first {report.rows.length.toLocaleString()} records. Choose a shorter period to see everything.</p>}
                <p className="mb-2 text-[11px] text-slate-400">Downloads include the columns and search shown here.</p>
                <div className="table-container">
                  <table className="table">
                    <thead>
                      <tr>
                        {visibleColumns.map((c) => (
                          <th key={c.key} className={`whitespace-nowrap ${['money', 'number', 'hours', 'percent'].includes(c.type) ? 'text-right' : ''}`}>
                            <button type="button" className="inline-flex items-center gap-1 font-semibold" onClick={() => toggleSort(c.key)} aria-label={`Sort by ${c.label}`}>
                              {c.label}
                              {sort.key === c.key ? (sort.dir === 'asc' ? <FiChevronUp size={12} /> : <FiChevronDown size={12} />) : null}
                            </button>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {pageRows.map((r, i) => (
                        <tr key={i}>
                          {visibleColumns.map((c) => (
                            <td key={c.key} className={`max-w-[260px] truncate text-sm ${['money', 'number', 'hours', 'percent'].includes(c.type) ? 'text-right tabular-nums' : ''}`}><Cell value={r[c.key]} type={c.type} /></td>
                          ))}
                        </tr>
                      ))}
                      {pageRows.length === 0 && (
                        <tr><td colSpan={Math.max(1, visibleColumns.length)} className="py-10 text-center text-sm text-slate-400">{tableSearch ? 'No records match your search.' : 'No records for this period and filters.'}</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
                {pageCount > 1 && (
                  <div className="mt-3 flex items-center justify-between text-sm text-slate-500">
                    <span>Page {page + 1} of {pageCount}</span>
                    <div className="flex gap-2">
                      <button type="button" className="btn-outline btn-sm" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>Previous</button>
                      <button type="button" className="btn-outline btn-sm" disabled={page >= pageCount - 1} onClick={() => setPage((p) => p + 1)}>Next</button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
