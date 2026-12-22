/**
 * Downloads for the Reports & Analytics Center: CSV, Excel (multi-sheet) and PDF
 * (letterhead, KPIs, trend chart, breakdown, data table). All built in the browser
 * from the report the page already shows, so files always match the screen.
 */
import { drawQuotationStylePdfHeader } from './exportPdfHeader'

// ── Formatting ──────────────────────────────────────────────────────────────
const pad = (n) => String(n).padStart(2, '0')

export function fmtDate(v) {
  if (!v) return ''
  const d = new Date(v)
  if (Number.isNaN(d.getTime())) return String(v)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function fmtMoney(v, decimals = 2) {
  return Number(v || 0).toLocaleString('en-LK', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
}

/** Display text for a cell, by column type. */
export function formatCell(value, type) {
  if (value === '' || value === null || value === undefined) return ''
  switch (type) {
    case 'money': return fmtMoney(value)
    case 'number': return Number(value).toLocaleString('en-LK', { maximumFractionDigits: 2 })
    case 'hours': return `${Number(value).toLocaleString('en-LK', { maximumFractionDigits: 2 })} h`
    case 'percent': return `${Number(value).toFixed(1)}%`
    case 'date': return fmtDate(value)
    case 'datetime': { const d = new Date(value); return Number.isNaN(d.getTime()) ? String(value) : `${fmtDate(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}` }
    case 'time': { const d = new Date(value); return Number.isNaN(d.getTime()) ? String(value) : `${pad(d.getHours())}:${pad(d.getMinutes())}` }
    case 'status': return String(value).replace(/_/g, ' ')
    default: return String(value)
  }
}

/** KPI value text ("LKR 1,200.00", "42", "12.5%", "8 h"). */
export function formatKpi(value, type) {
  if (type === 'money') return `LKR ${fmtMoney(value)}`
  if (type === 'percent') return `${Number(value || 0).toFixed(1)}%`
  if (type === 'hours') return `${Number(value || 0).toLocaleString('en-LK', { maximumFractionDigits: 1 })} h`
  return Number(value || 0).toLocaleString('en-LK', { maximumFractionDigits: 2 })
}

export function changeText(k) {
  if (k.changePct === null || k.changePct === undefined) return k.prev === null || k.prev === undefined ? '' : 'new'
  const sign = k.changePct > 0 ? '+' : ''
  return `${sign}${k.changePct.toFixed(1)}%`
}

const safeName = (s) => String(s || 'report').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_')
export const reportFileName = (report) => `${safeName(report.title)}_${report.period?.from || ''}_to_${report.period?.to || ''}`

function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

// ── CSV ─────────────────────────────────────────────────────────────────────
const csvCell = (v) => {
  const s = String(v ?? '')
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** Raw values (numbers stay plain numbers so Excel/Sheets can sum them). */
function csvValue(value, type) {
  if (value === '' || value === null || value === undefined) return ''
  if (['money', 'number', 'hours', 'percent'].includes(type)) return Number(value)
  if (type === 'date') return fmtDate(value)
  if (type === 'datetime' || type === 'time') return formatCell(value, type)
  return String(value)
}

export function downloadReportCsv(report, columns = report.columns, rows = report.rows) {
  const lines = [columns.map((c) => csvCell(c.label)).join(',')]
  for (const r of rows) lines.push(columns.map((c) => csvCell(csvValue(r[c.key], c.type))).join(','))
  // BOM so Excel opens UTF-8 (Sinhala/Tamil names, "—") correctly
  saveBlob(new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }), `${reportFileName(report)}.csv`)
}

// ── Excel ───────────────────────────────────────────────────────────────────
function sheetFromRows(XLSX, columns, rows) {
  const aoa = [columns.map((c) => c.label)]
  for (const r of rows) {
    aoa.push(columns.map((c) => {
      const v = r[c.key]
      if (v === '' || v === null || v === undefined) return ''
      if (['money', 'number', 'hours', 'percent'].includes(c.type)) return Number(v)
      if (c.type === 'date' || c.type === 'datetime') { const d = new Date(v); return Number.isNaN(d.getTime()) ? String(v) : d }
      return c.type === 'time' || c.type === 'status' ? formatCell(v, c.type) : String(v)
    }))
  }
  const ws = XLSX.utils.aoa_to_sheet(aoa, { cellDates: true })
  // Number / date formats and sensible column widths
  columns.forEach((c, ci) => {
    const fmt = c.type === 'money' ? '#,##0.00' : c.type === 'date' ? 'yyyy-mm-dd' : c.type === 'datetime' ? 'yyyy-mm-dd hh:mm' : null
    if (!fmt) return
    for (let ri = 1; ri < aoa.length; ri += 1) {
      const cell = ws[XLSX.utils.encode_cell({ r: ri, c: ci })]
      if (cell && cell.v !== '') cell.z = fmt
    }
  })
  ws['!cols'] = columns.map((c) => ({ wch: Math.min(48, Math.max(10, c.label.length + 2, ...rows.slice(0, 200).map((r) => String(formatCell(r[c.key], c.type)).length + 1))) }))
  ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: Math.max(0, aoa.length - 1), c: columns.length - 1 } }) }
  return ws
}

function summaryAoa(report, filterText, shownRows) {
  const aoa = [
    [report.title], [report.description || ''],
    ['Period', report.dated ? `${report.period.from} to ${report.period.to}` : `${report.dateLabel || 'Snapshot'} (${report.period.to})`],
  ]
  if (report.compareLabel) aoa.push(['Compared with', report.compareLabel.replace(/^vs /, '')])
  if (filterText) aoa.push(['Filters', filterText])
  if (shownRows !== undefined && shownRows !== report.rowCount) aoa.push(['Note', `Key figures cover all ${report.rowCount} records; the Data sheet has the ${shownRows} that match your search.`])
  aoa.push(['Generated', new Date().toLocaleString()], [])
  aoa.push(['Key figure', 'Value', 'Previous period', 'Change'])
  for (const k of report.kpis || []) aoa.push([k.label, k.value, k.prev ?? '', changeText(k)])
  if (report.notes?.length) { aoa.push([]); report.notes.forEach((n) => aoa.push([n])) }
  return aoa
}

function breakdownAoa(report) {
  const b = report.breakdown
  if (!b?.items?.length) return null
  return [[b.label, b.agg === 'avg' ? 'Average' : (b.type === 'number' ? 'Count / value' : 'Amount'), 'Records', 'Share %'], ...b.items.map((i) => [i.label, i.value, i.count, i.share])]
}

function trendAoa(report) {
  const t = report.trend
  if (!t?.points?.length) return null
  return [[t.bucket === 'day' ? 'Day' : 'Month', ...t.series.map((s) => s.label)], ...t.points.map((p) => [p.key, ...t.series.map((s) => p[s.key])])]
}

/** One report → workbook with Summary, Trend, Breakdown and Data sheets. */
export async function downloadReportExcel(report, { columns = report.columns, rows = report.rows, filterText = '' } = {}) {
  const XLSX = await import('xlsx')
  const wb = XLSX.utils.book_new()
  const summary = XLSX.utils.aoa_to_sheet(summaryAoa(report, filterText, rows.length))
  summary['!cols'] = [{ wch: 34 }, { wch: 22 }, { wch: 18 }, { wch: 10 }]
  XLSX.utils.book_append_sheet(wb, summary, 'Summary')
  const trend = trendAoa(report)
  if (trend) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(trend), 'Trend')
  const bd = breakdownAoa(report)
  if (bd) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(bd), 'Breakdown')
  XLSX.utils.book_append_sheet(wb, sheetFromRows(XLSX, columns, rows), 'Data')
  XLSX.writeFile(wb, `${reportFileName(report)}.xlsx`)
}

/** Full business report → Overview sheet (every KPI) + one data sheet per report. */
export async function downloadFullExcel(full) {
  const XLSX = await import('xlsx')
  const wb = XLSX.utils.book_new()
  const p = full.period || {}
  const aoa = [['Full business report'], ['Period', `${p.from} to ${p.to}`], ['Generated', new Date().toLocaleString()], [], ['Area', 'Report', 'Key figure', 'Value', 'Previous period', 'Change']]
  for (const r of full.reports) {
    if (r.error) { aoa.push([r.group, r.title, 'Could not be built', r.error]); continue }
    for (const k of r.kpis) aoa.push([r.group, r.title, k.label, k.value, k.prev ?? '', changeText(k)])
  }
  const ov = XLSX.utils.aoa_to_sheet(aoa)
  ov['!cols'] = [{ wch: 22 }, { wch: 30 }, { wch: 32 }, { wch: 18 }, { wch: 16 }, { wch: 9 }]
  XLSX.utils.book_append_sheet(wb, ov, 'Overview')
  const used = new Set(['Overview'])
  for (const r of full.reports) {
    if (r.error || !r.columns?.length) continue
    let name = r.title.replace(/[\\/?*[\]:]/g, '').slice(0, 31)
    while (used.has(name)) name = `${name.slice(0, 28)}_${used.size}`
    used.add(name)
    XLSX.utils.book_append_sheet(wb, sheetFromRows(XLSX, r.columns, r.rows), name)
  }
  XLSX.writeFile(wb, `Full_business_report_${p.from}_to_${p.to}.xlsx`)
}

/** Full business report as CSV: every KPI of every report in one sheet. */
export function downloadFullCsv(full) {
  const p = full.period || {}
  const lines = [['Area', 'Report', 'Key figure', 'Value', 'Previous period', 'Change %'].join(',')]
  for (const r of full.reports) for (const k of r.kpis || []) lines.push([r.group, r.title, k.label, k.value, k.prev ?? '', k.changePct ?? ''].map(csvCell).join(','))
  saveBlob(new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }), `Full_business_report_${p.from}_to_${p.to}.csv`)
}

// ── PDF ─────────────────────────────────────────────────────────────────────
const NAVY = [15, 23, 42]
const SLATE = [100, 116, 139]
const SERIES_COLORS = [[29, 78, 216], [220, 38, 38], [5, 150, 105], [217, 119, 6]]

function kpiColor(k) {
  if (k.changePct === null || k.changePct === undefined || k.changePct === 0) return SLATE
  const good = (k.changePct > 0) === (k.better !== 'down')
  return good ? [5, 150, 105] : [220, 38, 38]
}

/** KPI boxes in rows; returns the y below them. */
function drawKpis(doc, kpis, { x, y, width, fontScale = 1 }) {
  if (!kpis?.length) return y
  const perRow = width > 200 ? 4 : 3
  const gap = 3
  const w = (width - gap * (perRow - 1)) / perRow
  const h = 17
  kpis.forEach((k, i) => {
    const col = i % perRow
    const row = Math.floor(i / perRow)
    const bx = x + col * (w + gap)
    const by = y + row * (h + gap)
    doc.setDrawColor(226, 232, 240); doc.setFillColor(248, 250, 252)
    doc.roundedRect(bx, by, w, h, 1.5, 1.5, 'FD')
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7 * fontScale); doc.setTextColor(...SLATE)
    doc.text(doc.splitTextToSize(k.label.toUpperCase(), w - 4)[0], bx + 2.5, by + 5)
    doc.setFont('helvetica', 'bold'); doc.setFontSize(10.5 * fontScale); doc.setTextColor(...NAVY)
    doc.text(doc.splitTextToSize(formatKpi(k.value, k.type), w - 4)[0], bx + 2.5, by + 11)
    const ch = changeText(k)
    if (ch) {
      doc.setFont('helvetica', 'normal'); doc.setFontSize(6.5 * fontScale); doc.setTextColor(...kpiColor(k))
      doc.text(`${ch} vs previous period`, bx + 2.5, by + 15)
    }
  })
  return y + Math.ceil(kpis.length / perRow) * (h + gap) + 2
}

/** Simple bar chart of the trend (one bar per series per bucket). */
function drawTrend(doc, trend, { x, y, width }) {
  if (!trend?.points?.length) return y
  const height = 42
  const pts = trend.points
  const max = Math.max(1, ...pts.flatMap((p) => trend.series.map((s) => Number(p[s.key] || 0))))
  doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.setTextColor(...NAVY)
  doc.text(trend.label, x, y + 3)
  // legend
  let lx = x + width
  for (let i = trend.series.length - 1; i >= 0; i -= 1) {
    const label = trend.series[i].label
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7)
    lx -= doc.getTextWidth(label) + 7
    doc.setFillColor(...SERIES_COLORS[i % SERIES_COLORS.length]); doc.rect(lx, y + 0.8, 2.5, 2.5, 'F')
    doc.setTextColor(...SLATE); doc.text(label, lx + 3.5, y + 3)
  }
  const top = y + 7
  const bottom = top + height
  doc.setDrawColor(226, 232, 240); doc.setLineWidth(0.2)
  for (let g = 0; g <= 4; g += 1) {
    const gy = bottom - (height * g) / 4
    doc.line(x + 16, gy, x + width, gy)
    doc.setFontSize(6); doc.setTextColor(...SLATE)
    const v = (max * g) / 4
    doc.text(v >= 1000000 ? `${(v / 1000000).toFixed(1)}M` : v >= 1000 ? `${(v / 1000).toFixed(0)}k` : String(Math.round(v)), x + 14, gy + 1, { align: 'right' })
  }
  const plotW = width - 18
  const slot = plotW / pts.length
  const barW = Math.max(0.6, (slot * 0.75) / trend.series.length)
  const labelEvery = Math.ceil(pts.length / 16)
  pts.forEach((p, i) => {
    trend.series.forEach((s, si) => {
      const v = Number(p[s.key] || 0)
      const bh = (v / max) * height
      if (bh > 0) {
        doc.setFillColor(...SERIES_COLORS[si % SERIES_COLORS.length])
        doc.rect(x + 18 + i * slot + slot * 0.125 + si * barW, bottom - bh, barW, bh, 'F')
      }
    })
    if (i % labelEvery === 0) {
      doc.setFontSize(5.8); doc.setTextColor(...SLATE)
      doc.text(p.label, x + 18 + i * slot + slot / 2, bottom + 3.5, { align: 'center' })
    }
  })
  return bottom + 8
}

function ensureSpace(doc, y, need, margin) {
  const ph = doc.internal.pageSize.getHeight()
  if (y + need > ph - margin - 10) { doc.addPage(); return margin + 4 }
  return y
}

function drawFooters(doc, company, margin) {
  const pageCount = doc.internal.getNumberOfPages()
  const pw = doc.internal.pageSize.getWidth()
  const ph = doc.internal.pageSize.getHeight()
  for (let p = 1; p <= pageCount; p += 1) {
    doc.setPage(p)
    doc.setDrawColor(226, 232, 240); doc.setLineWidth(0.3)
    doc.line(margin, ph - margin + 2, pw - margin, ph - margin + 2)
    doc.setFontSize(7.5); doc.setTextColor(148, 163, 184); doc.setFont('helvetica', 'normal')
    doc.text(`Page ${p} of ${pageCount}`, pw - margin, ph - margin + 7, { align: 'right' })
    doc.text(`${company?.name || ''}${company?.name ? ' · ' : ''}Generated ${new Date().toLocaleString()}`, margin, ph - margin + 7)
  }
}

function drawTitleBlock(doc, { title, subtitle, lines = [], x, y, width }) {
  doc.setFont('helvetica', 'bold'); doc.setFontSize(15); doc.setTextColor(...NAVY)
  doc.text(title, x, y + 5)
  let cy = y + 10
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(...SLATE)
  if (subtitle) { const s = doc.splitTextToSize(subtitle, width); doc.text(s, x, cy); cy += s.length * 3.8 }
  for (const l of lines.filter(Boolean)) { const s = doc.splitTextToSize(l, width); doc.text(s, x, cy); cy += s.length * 3.8 }
  return cy + 2
}

async function newDoc({ format, orientation, margin, showHeader, company }) {
  const { default: jsPDF } = await import('jspdf')
  const doc = new jsPDF({ orientation, unit: 'mm', format })
  const pageWidth = doc.internal.pageSize.getWidth()
  let y = margin
  if (showHeader) y = await drawQuotationStylePdfHeader(doc, company || {}, { pageWidth, margin })
  return { doc, y, width: pageWidth - margin * 2 }
}

function breakdownTable(autoTable, doc, b, { y, margin, fontSize }) {
  if (!b?.items?.length) return y
  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin, bottom: margin + 8 },
    head: [[b.label, b.agg === 'avg' ? 'Average' : 'Value', 'Records', 'Share']],
    body: b.items.slice(0, 15).map((i) => [i.label, b.type === 'money' ? fmtMoney(i.value) : formatCell(i.value, b.type === 'hours' ? 'hours' : 'number'), i.count, `${i.share.toFixed(1)}%`]),
    styles: { fontSize: Math.max(6, fontSize - 0.5), cellPadding: 1.4, lineColor: [226, 232, 240], lineWidth: 0.2 },
    headStyles: { fillColor: [241, 245, 249], textColor: NAVY, fontStyle: 'bold' },
    columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' } },
  })
  return doc.lastAutoTable.finalY + 6
}

/** One report → PDF (options come from the PDF options dialog). */
export async function buildReportPdf(report, { company, filterText = '', columns = report.columns, rows = report.rows, options = {} }) {
  const { default: autoTable } = await import('jspdf-autotable')
  const { format = 'a4', orientation = 'landscape', margin = 14, fontSize = 8, showHeader = true, reportTitle, columns: keepIdx } = options
  const { doc, y: startY, width } = await newDoc({ format, orientation, margin, showHeader, company })
  let y = drawTitleBlock(doc, {
    title: reportTitle || report.title, subtitle: report.description, x: margin, y: startY, width,
    lines: [
      report.dated ? `Period: ${report.period.from} to ${report.period.to}${report.compareLabel ? `  (compared ${report.compareLabel})` : ''}` : `${report.dateLabel || 'Snapshot'} · as of ${report.period.to}`,
      filterText ? `Filters: ${filterText}` : '',
      rows.length !== report.rowCount
        ? `${rows.length.toLocaleString()} of ${report.rowCount.toLocaleString()} records shown (key figures cover all ${report.rowCount.toLocaleString()})`
        : `${rows.length.toLocaleString()} record${rows.length === 1 ? '' : 's'}`,
    ],
  })
  y = drawKpis(doc, report.kpis, { x: margin, y, width })
  if (report.trend?.points?.length) { y = ensureSpace(doc, y, 58, margin); y = drawTrend(doc, report.trend, { x: margin, y, width }) }
  if (report.breakdown?.items?.length) { y = ensureSpace(doc, y, 30, margin); y = breakdownTable(autoTable, doc, report.breakdown, { y, margin, fontSize }) }

  const keep = Array.isArray(keepIdx) ? keepIdx.filter((i) => i >= 0 && i < columns.length) : columns.map((_, i) => i)
  const cols = keep.map((i) => columns[i])
  y = ensureSpace(doc, y, 24, margin)
  doc.setFont('helvetica', 'bold'); doc.setFontSize(9.5); doc.setTextColor(...NAVY)
  doc.text('Records', margin, y + 3)
  autoTable(doc, {
    startY: y + 5,
    margin: { left: margin, right: margin, top: margin, bottom: margin + 8 },
    head: [cols.map((c) => c.label)],
    body: rows.length ? rows.map((r) => cols.map((c) => formatCell(r[c.key], c.type))) : [cols.map((_, i) => (i === 0 ? 'No records in this period' : ''))],
    styles: { fontSize, cellPadding: Math.max(1.3, fontSize * 0.35), lineColor: [226, 232, 240], lineWidth: 0.2, overflow: 'linebreak' },
    headStyles: { fillColor: NAVY, textColor: [255, 255, 255], fontStyle: 'bold', fontSize: Math.max(6, fontSize - 0.5) },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    bodyStyles: { textColor: [51, 65, 85] },
    columnStyles: Object.fromEntries(cols.map((c, i) => [i, ['money', 'number', 'hours', 'percent'].includes(c.type) ? { halign: 'right' } : {}])),
  })
  drawFooters(doc, company, margin)
  return doc
}

/** Full business report → PDF: cover with the key figures of every area, then one section per report. */
export async function buildFullPdf(full, { company, options = {} }) {
  const { default: autoTable } = await import('jspdf-autotable')
  const { format = 'a4', orientation = 'portrait', margin = 14, fontSize = 8, showHeader = true, reportTitle } = options
  const { doc, y: startY, width } = await newDoc({ format, orientation, margin, showHeader, company })
  const p = full.period || {}
  let y = drawTitleBlock(doc, { title: reportTitle || 'Full business report', subtitle: `All areas of the business for ${p.from} to ${p.to}.`, x: margin, y: startY, width, lines: ['Each section shows the key figures (with change against the previous period of the same length), the main breakdown and the top records.'] })
  let lastGroup = ''
  for (const r of full.reports) {
    if (r.error) continue
    if (r.group !== lastGroup) {
      y = ensureSpace(doc, y, 40, margin)
      doc.setFillColor(...NAVY); doc.rect(margin, y, width, 7, 'F')
      doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(255, 255, 255)
      doc.text(r.group.toUpperCase(), margin + 2.5, y + 4.9)
      y += 11
      lastGroup = r.group
    }
    y = ensureSpace(doc, y, 36, margin)
    doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.setTextColor(...NAVY)
    doc.text(r.title, margin, y + 3)
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(...SLATE)
    doc.text(`${r.dated ? `${r.period.from} to ${r.period.to}` : `${r.dateLabel} · as of ${r.period.to}`} · ${r.rowCount} records`, margin, y + 7)
    y = drawKpis(doc, r.kpis, { x: margin, y: y + 9, width, fontScale: 0.95 })
    if (r.breakdown?.items?.length) { y = ensureSpace(doc, y, 26, margin); y = breakdownTable(autoTable, doc, { ...r.breakdown, items: r.breakdown.items.slice(0, 8) }, { y, margin, fontSize }) }
    if (r.top?.rows?.length) {
      const cols = r.top.columns.map((k) => r.columns.find((c) => c.key === k)).filter(Boolean)
      y = ensureSpace(doc, y, 24, margin)
      autoTable(doc, {
        startY: y,
        margin: { left: margin, right: margin, bottom: margin + 8 },
        head: [[{ content: r.top.label, colSpan: cols.length, styles: { halign: 'left', fillColor: [241, 245, 249], textColor: NAVY } }], cols.map((c) => c.label)],
        body: r.top.rows.slice(0, 5).map((row) => cols.map((c) => formatCell(row[c.key], c.type))),
        styles: { fontSize: Math.max(6, fontSize - 0.5), cellPadding: 1.3, lineColor: [226, 232, 240], lineWidth: 0.2 },
        headStyles: { fillColor: [241, 245, 249], textColor: NAVY, fontStyle: 'bold' },
        columnStyles: Object.fromEntries(cols.map((c, i) => [i, ['money', 'number', 'hours'].includes(c.type) ? { halign: 'right' } : {}])),
      })
      y = doc.lastAutoTable.finalY + 8
    } else {
      y += 4
    }
  }
  drawFooters(doc, company, margin)
  return doc
}
