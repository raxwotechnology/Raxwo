import { drawQuotationStylePdfHeader, drawPdfReportMeta } from './exportPdfHeader'

/**
 * Builds a table report PDF (letterhead, title, filters, table, page footer).
 *
 * headers: column titles; rows: array of row arrays (same order as headers).
 * options (from the PDF options dialog): format, orientation, margin,
 * fontSize, showHeader, reportTitle, columns (indexes of columns to include).
 */
export async function buildTableReportPdf({ company, title, filterSummary, headers, rows, options = {} }) {
  const { default: jsPDF } = await import('jspdf')
  const { default: autoTable } = await import('jspdf-autotable')
  const {
    format = 'a4',
    orientation = 'landscape',
    margin = 14,
    fontSize = 9,
    showHeader = true,
    reportTitle,
    columns,
  } = options

  const keep = Array.isArray(columns) ? columns.filter((i) => i >= 0 && i < headers.length) : headers.map((_, i) => i)
  const head = keep.map((i) => headers[i])
  const body = rows.map((r) => keep.map((i) => r[i] ?? ''))

  const doc = new jsPDF({ orientation, unit: 'mm', format })
  const pageWidth = doc.internal.pageSize.getWidth()
  let startY = margin
  if (showHeader) startY = await drawQuotationStylePdfHeader(doc, company || {}, { pageWidth, margin })
  const contentY = drawPdfReportMeta(doc, {
    title: reportTitle || title || 'Report',
    filterSummary,
    recordCount: rows.length,
    startY: showHeader ? startY : margin + 4,
    margin,
  })

  autoTable(doc, {
    startY: contentY,
    margin: { left: margin, right: margin, top: margin, bottom: margin + 8 },
    head: [head],
    body: body.length ? body : [head.map((_, i) => (i === 0 ? 'No records' : ''))],
    styles: { fontSize, cellPadding: Math.max(1.5, fontSize * 0.4), lineColor: [226, 232, 240], lineWidth: 0.3, overflow: 'linebreak' },
    headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: Math.max(6, fontSize - 0.5) },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    bodyStyles: { textColor: [51, 65, 85] },
  })

  // Footer on every page, drawn once the page count is known
  const pageCount = doc.internal.getNumberOfPages()
  const pw = doc.internal.pageSize.getWidth()
  const ph = doc.internal.pageSize.getHeight()
  for (let p = 1; p <= pageCount; p += 1) {
    doc.setPage(p)
    doc.setDrawColor(226, 232, 240)
    doc.setLineWidth(0.3)
    doc.line(margin, ph - margin + 2, pw - margin, ph - margin + 2)
    doc.setFontSize(7.5)
    doc.setTextColor(148, 163, 184)
    doc.setFont('helvetica', 'normal')
    doc.text(`Page ${p} of ${pageCount}`, pw - margin, ph - margin + 7, { align: 'right' })
    doc.text(company?.name || '', margin, ph - margin + 7)
  }
  return doc
}

/** Opens the PDF options dialog for a table report. Resolves true when downloaded. */
export async function downloadTableReportPdf({ company, title, filterSummary, headers, rows, filename, defaults = {} }) {
  const { openPdfExportDialog } = await import('../components/ui/PdfExportDialog')
  return openPdfExportDialog({
    kind: 'report',
    title,
    filename: filename || `${String(title || 'Report').replace(/\s+/g, '_')}_${new Date().toISOString().split('T')[0]}`,
    columns: headers,
    defaults,
    build: (options) => buildTableReportPdf({ company, title, filterSummary, headers, rows, options }),
  })
}
