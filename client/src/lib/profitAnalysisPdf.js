import { RAXWO_LETTERHEAD as LETTERHEAD, drawExactRaxwoLetterhead } from './raxwoLetterhead'

const C = {
  navy: [15, 23, 42],
  navySoft: [30, 41, 59],
  slate700: [51, 65, 85],
  slate600: [71, 85, 105],
  slate500: [100, 116, 139],
  slate400: [148, 163, 184],
  slate200: [226, 232, 240],
  slate100: [241, 245, 249],
  slate50: [248, 250, 252],
  sky: [14, 165, 233],
  blueBg: [219, 234, 254],
  blueText: [30, 64, 175],
  emerald: [16, 185, 129],
  emeraldBg: [209, 250, 229],
  emeraldText: [6, 95, 70],
  amber: [245, 158, 11],
  amberBadge: [251, 191, 36],
  amberBg: [254, 243, 199],
  amberText: [146, 64, 14],
  rose: [244, 63, 94],
  roseBg: [255, 228, 230],
  roseText: [159, 18, 57],
  purple: [124, 58, 237],
  purpleBg: [237, 233, 254],
  purpleText: [91, 33, 182],
  white: [255, 255, 255],
}

function fmtMoney(val) {
  const n = Number(val || 0)
  const abs = Math.abs(Math.round(n)).toLocaleString('en-LK')
  return n < 0 ? `-LKR ${abs}` : `LKR ${abs}`
}

function fmtDate(d) {
  if (!d) return '—'
  try {
    const dt = new Date(`${d}T00:00:00`)
    if (Number.isNaN(dt.getTime())) return String(d)
    return dt.toLocaleDateString('en-LK', { day: '2-digit', month: 'short', year: 'numeric' })
  } catch {
    return String(d)
  }
}

function cleanAscii(str) {
  return String(str || '')
    .replace(/[^\x20-\x7E\n\r\t]/g, '')
    .trim()
}

function ensureSpace(doc, y, needed, margin = 14) {
  const ph = doc.internal.pageSize.getHeight()
  if (y + needed > ph - 18) {
    doc.addPage()
    return 19
  }
  return y
}

function drawSectionHeader(doc, num, title, subtitle, y, color = C.sky, margin = 14) {
  y = ensureSpace(doc, y, 22, margin)
  const pw = doc.internal.pageSize.getWidth()
  const contentW = pw - margin * 2
  const h = subtitle ? 12.5 : 9.5

  doc.setFillColor(...C.slate50)
  doc.setDrawColor(...C.slate200)
  doc.setLineWidth(0.25)
  doc.roundedRect(margin, y, contentW, h, 1.5, 1.5, 'FD')

  doc.setFillColor(...color)
  doc.roundedRect(margin, y, 2.6, h, 0.7, 0.7, 'F')

  doc.setFillColor(...color)
  doc.roundedRect(margin + 5, y + 2.2, 6.5, 5.2, 1, 1, 'F')
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(7.5)
  doc.setTextColor(...C.white)
  doc.text(String(num), margin + 8.25, y + 5.8, { align: 'center' })

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(10)
  doc.setTextColor(...C.navy)
  doc.text(title, margin + 14, y + 5.9)

  if (subtitle) {
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(7.4)
    doc.setTextColor(...C.slate500)
    doc.text(subtitle, margin + 14, y + 10.3)
  }

  return y + h + 3
}

function drawKpiRow(doc, cards, y, margin = 14) {
  y = ensureSpace(doc, y, 20, margin)
  const pw = doc.internal.pageSize.getWidth()
  const contentW = pw - margin * 2
  const gap = 2.6
  const cardW = (contentW - gap * (cards.length - 1)) / cards.length
  const h = 16.5

  cards.forEach((c, i) => {
    const x = margin + i * (cardW + gap)
    doc.setFillColor(...C.white)
    doc.setDrawColor(...C.slate200)
    doc.setLineWidth(0.25)
    doc.roundedRect(x, y, cardW, h, 1.4, 1.4, 'FD')
    doc.setFillColor(...(c.color || C.sky))
    doc.rect(x, y, cardW, 1.4, 'F')

    doc.setFont('helvetica', 'bold')
    doc.setFontSize(6)
    doc.setTextColor(...C.slate500)
    doc.text(c.label.toUpperCase(), x + cardW / 2, y + 5.3, { align: 'center' })

    doc.setFont('helvetica', 'bold')
    doc.setFontSize(9.2)
    doc.setTextColor(...(c.valueColor || C.navy))
    const valText = doc.splitTextToSize(String(c.value), cardW - 2.5)[0]
    doc.text(valText, x + cardW / 2, y + 10.8, { align: 'center' })

    if (c.sub) {
      doc.setFont('helvetica', 'normal')
      doc.setFontSize(6)
      doc.setTextColor(...C.slate400)
      const subText = doc.splitTextToSize(String(c.sub), cardW - 2.5)[0]
      doc.text(subText, x + cardW / 2, y + 14.5, { align: 'center' })
    }
  })

  return y + h + 5.5
}

function drawTextCard(doc, heading, bodyText, y, { fill = C.slate50, border = C.slate200, titleColor = C.navy, margin = 14 } = {}) {
  const pw = doc.internal.pageSize.getWidth()
  const contentW = pw - margin * 2
  const text = cleanAscii(bodyText || '—')
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(8.2)
  const lines = doc.splitTextToSize(text, contentW - 8)
  const boxH = 8 + lines.length * 4.1 + 3
  y = ensureSpace(doc, y, boxH + 2, margin)

  doc.setFillColor(...fill)
  doc.setDrawColor(...border)
  doc.setLineWidth(0.25)
  doc.roundedRect(margin, y, contentW, boxH, 1.5, 1.5, 'FD')

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(8.2)
  doc.setTextColor(...titleColor)
  doc.text(heading, margin + 4, y + 5.4)

  doc.setFont('helvetica', 'normal')
  doc.setFontSize(8)
  doc.setTextColor(...C.slate700)
  doc.text(lines, margin + 4, y + 10)

  return y + boxH + 3.5
}

function drawBulletBox(doc, heading, items, y, { accent = C.sky, margin = 14 } = {}) {
  const list = (items || []).map(cleanAscii).filter(Boolean)
  if (!list.length) return y
  const pw = doc.internal.pageSize.getWidth()
  const contentW = pw - margin * 2

  doc.setFont('helvetica', 'normal')
  doc.setFontSize(8)
  const wrapped = list.map((item) => doc.splitTextToSize(`- ${item}`, contentW - 10))
  const totalLines = wrapped.reduce((s, arr) => s + arr.length, 0)
  const boxH = 8.5 + totalLines * 4.1 + list.length * 0.8 + 2

  y = ensureSpace(doc, y, boxH + 2, margin)
  doc.setFillColor(...C.white)
  doc.setDrawColor(...C.slate200)
  doc.setLineWidth(0.25)
  doc.roundedRect(margin, y, contentW, boxH, 1.5, 1.5, 'FD')

  doc.setFillColor(...accent)
  doc.roundedRect(margin, y, 2.2, boxH, 0.7, 0.7, 'F')

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(8.2)
  doc.setTextColor(...accent)
  doc.text(heading.toUpperCase(), margin + 5, y + 5.5)

  let ty = y + 10.2
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(7.9)
  doc.setTextColor(...C.slate700)
  for (const lines of wrapped) {
    doc.text(lines, margin + 5, ty)
    ty += lines.length * 4.1 + 0.8
  }

  return y + boxH + 3.5
}

/**
 * Generates an executive A4 Profit Analysis & Gemini Pro AI Forecast PDF report
 * with the exact official Raxwo Pvt Ltd letterhead.
 */
export async function exportProfitAnalysisPdf({
  analysisData,
  aiResult = null,
  branchName = 'All Branches',
}) {
  const { default: jsPDF } = await import('jspdf')
  const { default: autoTable } = await import('jspdf-autotable')

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
  const margin = 14
  const pw = doc.internal.pageSize.getWidth()
  const contentW = pw - margin * 2

  const past = analysisData?.pastThreeMonths || []
  const current = analysisData?.currentMonth || {}
  const forecast = analysisData?.nextThreeMonthsForecast || []
  const summary = analysisData?.summary || {}
  const range = analysisData?.selectedRange || {}
  const rangeSum = range.summary || {}
  const rangeMonthly = range.monthlyBreakdown || []
  const pipeline = analysisData?.pipeline || {}
  const ai = aiResult?.analysis || null
  const isGemini = aiResult?.provider === 'gemini'
  const engineLabel = aiResult
    ? (isGemini ? `Gemini Pro (${aiResult.modelUsed})` : 'Statistical Forecast Engine')
    : 'Statistical Baseline'

  // ── 1. Exact Official Raxwo Letterhead ────────────────────────────────────
  let y = drawExactRaxwoLetterhead(doc, { margin, startY: 10, logoSize: 18 })

  // ── 2. Report Banner ──────────────────────────────────────────────────────
  const bannerH = 22
  doc.setFillColor(...C.navy)
  doc.roundedRect(margin, y, contentW, bannerH, 2, 2, 'F')
  doc.setFillColor(...C.amberBadge)
  doc.roundedRect(margin, y, 2.5, bannerH, 0.8, 0.8, 'F')

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(12)
  doc.setTextColor(...C.white)
  doc.text('PROFIT ANALYSIS & 3-MONTH AI FORECAST REPORT', margin + 6, y + 7.2)

  doc.setFont('helvetica', 'normal')
  doc.setFontSize(8)
  doc.setTextColor(226, 232, 240)
  doc.text(
    `Selected Date Range: ${fmtDate(range.startDate)} to ${fmtDate(range.endDate)}   |   Branch: ${branchName}`,
    margin + 6,
    y + 13,
  )

  doc.setFontSize(7.2)
  doc.setTextColor(148, 163, 184)
  doc.text(
    `AI Engine: ${engineLabel}   |   Reference Month: ${analysisData?.referenceMonth || '—'}   |   Generated: ${new Date().toLocaleString('en-LK')}`,
    margin + 6,
    y + 18.2,
  )
  y += bannerH + 5.5

  // ── 3. Selected Date Range KPI Strip ──────────────────────────────────────
  y = drawKpiRow(
    doc,
    [
      { label: 'Range Revenue', value: fmtMoney(rangeSum.revenue), sub: `${rangeSum.invoiceCount || 0} Inv Payments`, color: C.sky, valueColor: C.navy },
      { label: 'Range Expenses', value: fmtMoney(rangeSum.expenses), sub: `Incl. Payroll`, color: C.rose, valueColor: C.roseText },
      { label: 'Range Net Profit', value: fmtMoney(rangeSum.profit), sub: `Margin: ${rangeSum.marginPct ?? 0}%`, color: rangeSum.profit >= 0 ? C.emerald : C.rose, valueColor: rangeSum.profit >= 0 ? C.emeraldText : C.roseText },
      { label: 'Past 3M Profit', value: fmtMoney(summary.pastTotalProfit), sub: `Avg: ${fmtMoney(summary.pastAvgProfit)}/mo`, color: C.amber, valueColor: C.navy },
      { label: 'Next 3M Forecast', value: fmtMoney(summary.forecastTotalProfit), sub: `Avg: ${fmtMoney(summary.forecastAvgProfit)}/mo`, color: C.purple, valueColor: C.purpleText },
    ],
    y,
    margin,
  )

  // ── 4. Section 1: Past 3 Months vs Current vs Next 3 Months Forecast ──────
  y = drawSectionHeader(
    doc,
    1,
    'Past 3 Months vs Next 3 Months Profit Comparison',
    `Actual performance (past 3 months + current month) and AI-projected profit (next 3 months)`,
    y,
    C.sky,
    margin,
  )

  const timelineRows = [
    ...past.map((m) => [
      m.label,
      'ACTUAL',
      fmtMoney(m.revenue),
      fmtMoney(m.expenses),
      fmtMoney(m.profit),
      `${m.marginPct ?? 0}%`,
    ]),
    [
      current.label || 'Current Month',
      'CURRENT',
      fmtMoney(current.revenue),
      fmtMoney(current.expenses),
      fmtMoney(current.profit),
      `${current.marginPct ?? 0}%`,
    ],
    ...forecast.map((m) => [
      m.label,
      `FORECAST (${String(m.confidence || 'med').toUpperCase()})`,
      fmtMoney(m.projectedRevenue),
      fmtMoney(m.projectedExpense),
      fmtMoney(m.projectedProfit),
      `${m.marginPct ?? 0}%`,
    ]),
  ]

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    head: [['Month', 'Type', 'Revenue', 'Expenses', 'Net Profit', 'Margin']],
    body: timelineRows,
    styles: {
      font: 'helvetica',
      fontSize: 7.8,
      cellPadding: 2.5,
      lineColor: C.slate200,
      lineWidth: 0.22,
      textColor: C.slate700,
    },
    headStyles: {
      fillColor: C.navy,
      textColor: C.white,
      fontStyle: 'bold',
      fontSize: 7.4,
    },
    columnStyles: {
      0: { fontStyle: 'bold', cellWidth: 32 },
      1: { halign: 'center', cellWidth: 34 },
      2: { halign: 'right' },
      3: { halign: 'right' },
      4: { halign: 'right', fontStyle: 'bold' },
      5: { halign: 'center', cellWidth: 20 },
    },
    didParseCell: (data) => {
      if (data.section === 'body') {
        const typeVal = String(timelineRows[data.row.index]?.[1] || '')
        if (data.column.index === 1) {
          if (typeVal === 'ACTUAL') {
            data.cell.styles.fillColor = C.emeraldBg
            data.cell.styles.textColor = C.emeraldText
          } else if (typeVal === 'CURRENT') {
            data.cell.styles.fillColor = C.blueBg
            data.cell.styles.textColor = C.blueText
          } else {
            data.cell.styles.fillColor = C.purpleBg
            data.cell.styles.textColor = C.purpleText
          }
          data.cell.styles.fontStyle = 'bold'
        }
        if (data.column.index === 4) {
          const isNeg = String(data.cell.raw || '').startsWith('-')
          data.cell.styles.textColor = isNeg ? C.roseText : C.emeraldText
        }
      }
    },
  })
  y = doc.lastAutoTable.finalY + 6

  // ── 5. Section 2: Selected Date Range Breakdown ───────────────────────────
  y = drawSectionHeader(
    doc,
    2,
    `Selected Date Range Breakdown (${fmtDate(range.startDate)} - ${fmtDate(range.endDate)})`,
    `Exact financial sources and open pipeline inside the selected period`,
    y,
    C.emerald,
    margin,
  )

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    head: [['Category / Source', 'Count', 'Amount (LKR)', 'Notes']],
    body: [
      ['Invoice Payments Received', String(rangeSum.invoiceCount || 0), fmtMoney(rangeSum.invoiceRevenue), 'Realized client invoice payments'],
      ['Finance Entries (Income)', String(rangeSum.incomeEntryCount || 0), fmtMoney(rangeSum.financeIncome), 'Subscriptions & other recorded income'],
      ['Finance Entries (Expenses)', String(rangeSum.expenseEntryCount || 0), fmtMoney(rangeSum.financeExpense), 'Operating & general expenses'],
      ['Payroll Cost (Approved/Paid)', String(rangeSum.payrollCount || 0), fmtMoney(rangeSum.payrollExpense), 'Net salaries committed/paid'],
      ['Open Unpaid/Partial Invoices', String(pipeline.unpaidInvoicesCount || 0), fmtMoney(pipeline.unpaidInvoicesTotal), 'Pending receivable pipeline'],
      ['Active Subscriptions', String(pipeline.activeSubscriptionsCount || 0), fmtMoney(pipeline.activeSubscriptionsTotal), 'Recurring revenue base'],
    ],
    styles: { font: 'helvetica', fontSize: 7.7, cellPadding: 2.3, lineColor: C.slate200, lineWidth: 0.22 },
    headStyles: { fillColor: C.navySoft, textColor: C.white, fontStyle: 'bold', fontSize: 7.3 },
    columnStyles: {
      0: { fontStyle: 'bold', cellWidth: 56 },
      1: { halign: 'center', cellWidth: 18 },
      2: { halign: 'right', fontStyle: 'bold', cellWidth: 38 },
      3: { textColor: C.slate500 },
    },
    alternateRowStyles: { fillColor: C.slate50 },
  })
  y = doc.lastAutoTable.finalY + 5

  // Monthly breakdown inside selected date range (capped nicely if very long)
  if (rangeMonthly.length > 0) {
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      head: [['Month', 'Invoice Rev', 'Other Income', 'Expenses', 'Payroll', 'Net Profit', 'Margin']],
      body: rangeMonthly.map((m) => [
        m.label,
        fmtMoney(m.invoiceRevenue),
        fmtMoney(m.financeIncome),
        fmtMoney(m.financeExpense),
        fmtMoney(m.payrollExpense),
        fmtMoney(m.profit),
        `${m.marginPct ?? 0}%`,
      ]),
      styles: { font: 'helvetica', fontSize: 7.2, cellPadding: 2, lineColor: C.slate200, lineWidth: 0.2 },
      headStyles: { fillColor: C.sky, textColor: C.white, fontStyle: 'bold', fontSize: 7 },
      columnStyles: {
        0: { fontStyle: 'bold', cellWidth: 22 },
        1: { halign: 'right' },
        2: { halign: 'right' },
        3: { halign: 'right' },
        4: { halign: 'right' },
        5: { halign: 'right', fontStyle: 'bold' },
        6: { halign: 'center', cellWidth: 16 },
      },
      alternateRowStyles: { fillColor: C.slate50 },
    })
    y = doc.lastAutoTable.finalY + 6
  }

  // ── 6. Section 3: Gemini Pro AI Analysis & Recommendations ────────────────
  y = drawSectionHeader(
    doc,
    3,
    isGemini ? `Gemini Pro AI Profit Analysis (${aiResult.modelUsed})` : 'Profit Analysis & Strategic Outlook',
    isGemini
      ? `Generated by Google Gemini API on ${new Date(aiResult.generatedAt).toLocaleString('en-LK')}`
      : 'Generated using statistical moving-average trend analysis (connect Gemini Pro API for AI insights)',
    y,
    C.purple,
    margin,
  )

  if (ai) {
    // Health score bar
    y = ensureSpace(doc, y, 16, margin)
    const score = Math.max(0, Math.min(100, Number(ai.profitHealthScore ?? 50)))
    const scoreColor = score >= 70 ? C.emerald : score >= 45 ? C.amber : C.rose
    doc.setFillColor(...C.slate50)
    doc.setDrawColor(...C.slate200)
    doc.roundedRect(margin, y, contentW, 11, 1.5, 1.5, 'FD')
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(8)
    doc.setTextColor(...C.navy)
    doc.text(`Profit Health Score: ${score} / 100`, margin + 4, y + 6.8)
    doc.setTextColor(...C.slate600)
    doc.text(`Trend: ${String(ai.trend || 'stable').toUpperCase()}`, margin + 62, y + 6.8)

    const barX = margin + 106
    const barW = contentW - 110
    doc.setFillColor(...C.slate200)
    doc.roundedRect(barX, y + 3.8, barW, 3.6, 1.8, 1.8, 'F')
    doc.setFillColor(...scoreColor)
    doc.roundedRect(barX, y + 3.8, Math.max(4, (barW * score) / 100), 3.6, 1.8, 1.8, 'F')
    y += 14.5

    y = drawTextCard(doc, 'Executive Summary', ai.executiveSummary, y, {
      fill: C.purpleBg,
      border: [221, 214, 254],
      titleColor: C.purpleText,
      margin,
    })

    y = drawTextCard(doc, 'Past 3 Months Profit Insight', ai.pastThreeMonthsInsight, y, {
      fill: C.slate50,
      border: C.slate200,
      titleColor: C.navy,
      margin,
    })

    y = drawTextCard(doc, 'Current Month Status', ai.currentMonthInsight, y, {
      fill: C.blueBg,
      border: [191, 219, 254],
      titleColor: C.blueText,
      margin,
    })

    // Next 3 Months Forecast Rationale table
    if (Array.isArray(ai.nextThreeMonthsForecast) && ai.nextThreeMonthsForecast.length > 0) {
      y = ensureSpace(doc, y, 22, margin)
      autoTable(doc, {
        startY: y,
        margin: { left: margin, right: margin },
        head: [['Forecast Month', 'Projected Profit', 'Confidence', 'AI Rationale']],
        body: ai.nextThreeMonthsForecast.map((f) => [
          f.month,
          fmtMoney(f.projectedProfit),
          String(f.confidence || 'medium').toUpperCase(),
          cleanAscii(f.rationale || '—'),
        ]),
        styles: { font: 'helvetica', fontSize: 7.5, cellPadding: 2.2, lineColor: C.slate200, lineWidth: 0.2 },
        headStyles: { fillColor: C.purple, textColor: C.white, fontStyle: 'bold', fontSize: 7.2 },
        columnStyles: {
          0: { fontStyle: 'bold', cellWidth: 26 },
          1: { halign: 'right', fontStyle: 'bold', cellWidth: 30 },
          2: { halign: 'center', cellWidth: 22 },
          3: { cellWidth: 104 },
        },
        alternateRowStyles: { fillColor: C.slate50 },
      })
      y = doc.lastAutoTable.finalY + 4
    }

    y = drawBulletBox(doc, 'Key Profit Drivers', ai.keyDrivers, y, { accent: C.emeraldText, margin })
    y = drawBulletBox(doc, 'Risks & Watch Areas', ai.risks, y, { accent: C.roseText, margin })
    y = drawBulletBox(doc, 'Recommended Actions', ai.recommendations, y, { accent: C.blueText, margin })
  } else {
    y = drawTextCard(
      doc,
      'AI Analysis Not Run Yet',
      'Click "Run AI Analysis" on the Analytics page after connecting your Gemini Pro API key to include full AI narrative insights and strategic recommendations in this report.',
      y,
      { margin },
    )
  }

  // ── Page Chrome (Continuation Headers & Footers) ──────────────────────────
  const totalPages = doc.internal.getNumberOfPages()
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i)
    const ph = doc.internal.pageSize.getHeight()

    if (i > 1) {
      doc.setFont('helvetica', 'bold')
      doc.setFontSize(8)
      doc.setTextColor(...C.navy)
      doc.text(LETTERHEAD.name, margin, 9.5)
      doc.setFont('helvetica', 'normal')
      doc.setFontSize(7.4)
      doc.setTextColor(...C.slate500)
      doc.text(`Profit Analysis & AI Forecast Report (${fmtDate(range.startDate)} - ${fmtDate(range.endDate)})`, pw - margin, 9.5, { align: 'right' })
      doc.setDrawColor(...C.sky)
      doc.setLineWidth(0.35)
      doc.line(margin, 11.5, pw - margin, 11.5)
    }

    doc.setDrawColor(...C.slate200)
    doc.setLineWidth(0.28)
    doc.line(margin, ph - 11, pw - margin, ph - 11)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(7.2)
    doc.setTextColor(...C.slate400)
    doc.text(`${LETTERHEAD.name} · ${LETTERHEAD.tagline}  |  Confidential Financial Report`, margin, ph - 6.5)
    doc.text(`Page ${i} of ${totalPages}`, pw - margin, ph - 6.5, { align: 'right' })
  }

  const fname = `Raxwo_Profit_Analysis_${range.startDate || 'start'}_to_${range.endDate || 'end'}.pdf`
  doc.save(fname)
}
