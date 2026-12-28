import { groupByTeamLeader } from './teamGrouping'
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
  skyLight: [56, 189, 248],
  amber: [245, 158, 11],
  amberBadge: [251, 191, 36],
  amberBg: [254, 243, 199],
  amberText: [146, 64, 14],
  emerald: [16, 185, 129],
  emeraldBg: [209, 250, 229],
  emeraldText: [6, 95, 70],
  rose: [244, 63, 94],
  roseBg: [255, 228, 230],
  roseText: [159, 18, 57],
  blueBg: [219, 234, 254],
  blueText: [30, 64, 175],
  indigoBg: [224, 231, 255],
  indigoText: [55, 48, 163],
  white: [255, 255, 255],
}

function fmtDate(d) {
  if (!d) return '—'
  try {
    const dt = new Date(d)
    if (Number.isNaN(dt.getTime())) return '—'
    return dt.toLocaleDateString('en-LK', { day: '2-digit', month: 'short', year: 'numeric' })
  } catch {
    return '—'
  }
}

function fmtTime(d) {
  if (!d) return '—'
  try {
    const dt = new Date(d)
    if (Number.isNaN(dt.getTime())) return '—'
    return dt.toLocaleTimeString('en-LK', { hour: '2-digit', minute: '2-digit' })
  } catch {
    return '—'
  }
}

function titleCase(str) {
  if (!str) return '—'
  return String(str).replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
}

function getStatusColors(status) {
  const s = String(status || '').toLowerCase()
  if (['present', 'approved'].includes(s)) return { fill: C.emeraldBg, text: C.emeraldText }
  if (['absent', 'rejected'].includes(s)) return { fill: C.roseBg, text: C.roseText }
  if (['late', 'pending', 'leave'].includes(s)) return { fill: C.amberBg, text: C.amberText }
  if (['half_day', 'half day', 'present_short'].includes(s)) return { fill: C.blueBg, text: C.blueText }
  if (['short_leave', 'short leave'].includes(s)) return { fill: C.indigoBg, text: C.indigoText }
  return { fill: C.slate100, text: C.slate700 }
}

function ensureSpace(doc, y, neededHeight, margin = 14) {
  const ph = doc.internal.pageSize.getHeight()
  if (y + neededHeight > ph - 18) {
    doc.addPage()
    return 19
  }
  return y
}

async function drawExactLetterhead(doc, margin = 14, startY = 10) {
  return drawExactRaxwoLetterhead(doc, { margin, startY, logoSize: 17.5 })
}

function drawReportBanner(doc, title, subtitle, metaRight, y, margin = 14) {
  const pw = doc.internal.pageSize.getWidth()
  const contentW = pw - margin * 2
  const h = 16

  doc.setFillColor(...C.navy)
  doc.roundedRect(margin, y, contentW, h, 2, 2, 'F')
  doc.setFillColor(...C.amberBadge)
  doc.roundedRect(margin, y, 2.5, h, 0.8, 0.8, 'F')

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(11.5)
  doc.setTextColor(...C.white)
  doc.text(title, margin + 6, y + 6.8)

  doc.setFont('helvetica', 'normal')
  doc.setFontSize(7.8)
  doc.setTextColor(203, 213, 225)
  doc.text(subtitle, margin + 6, y + 12.2)

  if (metaRight) {
    doc.setFontSize(7.3)
    doc.setTextColor(148, 163, 184)
    doc.text(metaRight, pw - margin - 5, y + 12.2, { align: 'right' })
  }

  return y + h + 5
}

function drawKpiStrip(doc, cards, y, margin = 14) {
  const pw = doc.internal.pageSize.getWidth()
  const contentW = pw - margin * 2
  const gap = 3
  const cardW = (contentW - gap * (cards.length - 1)) / cards.length
  const h = 15

  cards.forEach((c, i) => {
    const x = margin + i * (cardW + gap)
    doc.setFillColor(...C.white)
    doc.setDrawColor(...C.slate200)
    doc.setLineWidth(0.25)
    doc.roundedRect(x, y, cardW, h, 1.4, 1.4, 'FD')
    doc.setFillColor(...(c.color || C.sky))
    doc.rect(x, y, cardW, 1.4, 'F')

    doc.setFont('helvetica', 'bold')
    doc.setFontSize(6.5)
    doc.setTextColor(...C.slate500)
    doc.text(c.label.toUpperCase(), x + cardW / 2, y + 5.5, { align: 'center' })

    doc.setFontSize(11.5)
    doc.setTextColor(...(c.valueColor || C.navy))
    doc.text(String(c.value), x + cardW / 2, y + 11.6, { align: 'center' })
  })

  return y + h + 5.5
}

function drawTeamGroupHeader(doc, group, summaryText, y, margin = 14) {
  y = ensureSpace(doc, y, 24, margin)
  const pw = doc.internal.pageSize.getWidth()
  const contentW = pw - margin * 2
  const h = 10.5

  doc.setFillColor(...(group.isUnassigned ? C.slate100 : [239, 246, 255]))
  doc.setDrawColor(...(group.isUnassigned ? C.slate200 : [191, 219, 254]))
  doc.setLineWidth(0.3)
  doc.roundedRect(margin, y, contentW, h, 1.4, 1.4, 'FD')

  doc.setFillColor(...(group.isUnassigned ? C.slate400 : C.sky))
  doc.roundedRect(margin, y, 2.8, h, 0.8, 0.8, 'F')

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(9.5)
  doc.setTextColor(...C.navy)
  const label = group.isUnassigned ? group.leaderName : `Team Leader: ${group.leaderName}`
  doc.text(label, margin + 5.5, y + 6.7)

  doc.setFont('helvetica', 'bold')
  doc.setFontSize(7.5)
  doc.setTextColor(...C.slate600)
  doc.text(summaryText, pw - margin - 4, y + 6.6, { align: 'right' })

  return y + h + 2
}

function drawPagesChrome(doc, reportTitle, margin = 14) {
  const totalPages = doc.internal.getNumberOfPages()
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i)
    const pw = doc.internal.pageSize.getWidth()
    const ph = doc.internal.pageSize.getHeight()

    if (i > 1) {
      doc.setFont('helvetica', 'bold')
      doc.setFontSize(8)
      doc.setTextColor(...C.navy)
      doc.text(LETTERHEAD.name, margin, 9.5)
      doc.setFont('helvetica', 'normal')
      doc.setFontSize(7.5)
      doc.setTextColor(...C.slate500)
      doc.text(reportTitle, pw - margin, 9.5, { align: 'right' })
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
    doc.text(`${LETTERHEAD.name} · ${LETTERHEAD.tagline}  |  Confidential Official Report`, margin, ph - 6.5)
    doc.text(`Page ${i} of ${totalPages}`, pw - margin, ph - 6.5, { align: 'right' })
  }
}

/**
 * Exports Attendance records grouped cleanly under each Team Leader (with the
 * Team Leader's own attendance row pinned first and labeled) using the exact
 * Raxwo Pvt Ltd letterhead.
 */
export async function exportAttendanceGroupedPdf({
  records = [],
  employees = [],
  periodLabel = '',
  filterSummary = '',
}) {
  const { default: jsPDF } = await import('jspdf')
  const { default: autoTable } = await import('jspdf-autotable')

  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' })
  const margin = 14

  let y = await drawExactLetterhead(doc, margin, 10)
  y = drawReportBanner(
    doc,
    'ATTENDANCE REPORT — BY TEAM LEADER',
    `Period: ${periodLabel || 'All'}   ${filterSummary ? `|  ${filterSummary}` : ''}`,
    `Generated: ${new Date().toLocaleString('en-LK')}`,
    y,
    margin,
  )

  const countStatus = (list, s) => list.filter((r) => (r.isHalfDay ? 'half_day' : r.status) === s).length
  y = drawKpiStrip(
    doc,
    [
      { label: 'Total Records', value: records.length, color: C.navy, valueColor: C.navy },
      { label: 'Present', value: countStatus(records, 'present'), color: C.emerald, valueColor: C.emeraldText },
      { label: 'Late', value: countStatus(records, 'late'), color: C.amber, valueColor: C.amberText },
      { label: 'Half Day', value: countStatus(records, 'half_day'), color: C.sky, valueColor: C.blueText },
      { label: 'On Leave', value: countStatus(records, 'leave'), color: C.amberBadge, valueColor: C.amberText },
      { label: 'Absent', value: countStatus(records, 'absent'), color: C.rose, valueColor: C.roseText },
    ],
    y,
    margin,
  )

  const groups = groupByTeamLeader(records, employees)

  if (groups.length === 0) {
    doc.setFont('helvetica', 'italic')
    doc.setFontSize(9)
    doc.setTextColor(...C.slate500)
    doc.text('No attendance records found for the selected period.', margin, y + 6)
  } else {
    for (const g of groups) {
      const pCount = countStatus(g.items, 'present')
      const lCount = countStatus(g.items, 'late')
      const lvCount = countStatus(g.items, 'leave')
      const aCount = countStatus(g.items, 'absent')
      y = drawTeamGroupHeader(
        doc,
        g,
        `Present: ${pCount}  |  Late: ${lCount}  |  Leave: ${lvCount}  |  Absent: ${aCount}  |  Total: ${g.items.length}`,
        y,
        margin,
      )

      autoTable(doc, {
        startY: y,
        margin: { left: margin, right: margin },
        head: [['Employee', 'Emp No', 'Role', 'Date', 'Status', 'Clock In', 'Clock Out', 'Worked (h)', 'OT (h)', 'Notes']],
        body: g.items.map((r) => {
          const emp = r.__resolvedEmp || r.employee || {}
          const name = emp.userId?.name || (emp.firstName ? `${emp.firstName} ${emp.lastName || ''}`.trim() : 'Employee')
          const statusKey = r.isHalfDay ? 'half_day' : (r.status || 'absent')
          return [
            r.__isLeaderRow ? `${name} (Team Leader)` : name,
            emp.employeeNo || '—',
            r.__isLeaderRow ? 'Team Leader' : (emp.designation || titleCase(emp.userId?.role) || 'Member'),
            fmtDate(r.date),
            titleCase(statusKey).toUpperCase(),
            fmtTime(r.checkIn),
            fmtTime(r.checkOut),
            r.totalWorkedHours ? `${Number(r.totalWorkedHours).toFixed(2)}h` : '—',
            r.otHours ? `${Number(r.otHours).toFixed(2)}h` : '—',
            r.notes || '—',
          ]
        }),
        styles: {
          font: 'helvetica',
          fontSize: 7.8,
          cellPadding: 2.4,
          lineColor: C.slate200,
          lineWidth: 0.22,
          textColor: C.slate700,
          overflow: 'linebreak',
        },
        headStyles: {
          fillColor: C.navy,
          textColor: C.white,
          fontStyle: 'bold',
          fontSize: 7.5,
        },
        alternateRowStyles: { fillColor: C.slate50 },
        didParseCell: (data) => {
          if (data.section === 'body') {
            const rowItem = g.items[data.row.index]
            if (rowItem?.__isLeaderRow && data.column.index !== 4) {
              data.cell.styles.fillColor = [254, 249, 195] // subtle amber tint for Team Leader row
              data.cell.styles.fontStyle = 'bold'
            }
            if (data.column.index === 4) {
              const sc = getStatusColors(data.cell.raw)
              data.cell.styles.fillColor = sc.fill
              data.cell.styles.textColor = sc.text
              data.cell.styles.fontStyle = 'bold'
              data.cell.styles.halign = 'center'
            }
          }
        },
      })
      y = doc.lastAutoTable.finalY + 6
    }
  }

  drawPagesChrome(doc, `Attendance Report — ${periodLabel || 'All'}`, margin)
  const dateStamp = new Date().toISOString().split('T')[0]
  doc.save(`Attendance_Report_By_Team_${dateStamp}.pdf`)
}

/**
 * Exports Leave Requests grouped cleanly under each Team Leader, with Approved,
 * Pending, and Rejected requests clearly separated and color-coded, using the
 * exact Raxwo Pvt Ltd letterhead.
 */
export async function exportLeavesGroupedPdf({
  leaves = [],
  employees = [],
  filterSummary = '',
}) {
  const { default: jsPDF } = await import('jspdf')
  const { default: autoTable } = await import('jspdf-autotable')

  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' })
  const margin = 14

  let y = await drawExactLetterhead(doc, margin, 10)
  y = drawReportBanner(
    doc,
    'LEAVE MANAGEMENT REPORT — BY TEAM LEADER',
    filterSummary ? `Filters: ${filterSummary}` : 'All Leave Requests (Approved / Pending / Rejected)',
    `Generated: ${new Date().toLocaleString('en-LK')}`,
    y,
    margin,
  )

  const approvedAll = leaves.filter((l) => l.status === 'approved')
  const pendingAll = leaves.filter((l) => l.status === 'pending')
  const rejectedAll = leaves.filter((l) => l.status === 'rejected')
  const totalDays = leaves.reduce((s, l) => s + Number(l.days || 0), 0)

  y = drawKpiStrip(
    doc,
    [
      { label: 'Total Requests', value: leaves.length, color: C.navy, valueColor: C.navy },
      { label: 'Approved', value: approvedAll.length, color: C.emerald, valueColor: C.emeraldText },
      { label: 'Pending', value: pendingAll.length, color: C.amber, valueColor: C.amberText },
      { label: 'Rejected', value: rejectedAll.length, color: C.rose, valueColor: C.roseText },
      { label: 'Total Days', value: Number(totalDays.toFixed(1)), color: C.sky, valueColor: C.navy },
    ],
    y,
    margin,
  )

  const groups = groupByTeamLeader(leaves, employees)
  const STATUS_ORDER = [
    { key: 'approved', label: 'Approved Leaves', color: C.emeraldText, fill: C.emeraldBg },
    { key: 'pending', label: 'Pending Leaves', color: C.amberText, fill: C.amberBg },
    { key: 'rejected', label: 'Rejected Leaves', color: C.roseText, fill: C.roseBg },
  ]

  if (groups.length === 0) {
    doc.setFont('helvetica', 'italic')
    doc.setFontSize(9)
    doc.setTextColor(...C.slate500)
    doc.text('No leave requests found for the selected filters.', margin, y + 6)
  } else {
    for (const g of groups) {
      const gAppr = g.items.filter((l) => l.status === 'approved')
      const gPend = g.items.filter((l) => l.status === 'pending')
      const gRej = g.items.filter((l) => l.status === 'rejected')

      y = drawTeamGroupHeader(
        doc,
        g,
        `Approved: ${gAppr.length}  |  Pending: ${gPend.length}  |  Rejected: ${gRej.length}  |  Total: ${g.items.length}`,
        y,
        margin,
      )

      // Sub-tables clearly separated by status (only rendered if non-empty)
      for (const st of STATUS_ORDER) {
        const subset = g.items.filter((l) => l.status === st.key)
        if (subset.length === 0) continue

        y = ensureSpace(doc, y, 20, margin)
        doc.setFillColor(...st.fill)
        doc.roundedRect(margin, y, doc.internal.pageSize.getWidth() - margin * 2, 6.2, 1, 1, 'F')
        doc.setFont('helvetica', 'bold')
        doc.setFontSize(7.6)
        doc.setTextColor(...st.color)
        doc.text(`${st.label.toUpperCase()} (${subset.length})`, margin + 3.5, y + 4.3)
        y += 7

        autoTable(doc, {
          startY: y,
          margin: { left: margin, right: margin },
          head: [['Employee', 'Emp No', 'Role', 'Leave Type', 'Dates', 'Days', 'Policy Balance', 'Status', 'Reason', 'Remarks / Rejection', 'Processed By']],
          body: subset.map((l) => {
            const emp = l.__resolvedEmp || l.employee || {}
            const name = emp.userId?.name || 'Employee'
            const pb = l.policyBalance
            const balanceText = !pb
              ? '—'
              : pb.isUnlimited
              ? 'Unlimited'
              : pb.isExhausted
              ? `EXHAUSTED (${pb.used}/${pb.quota} · 0 left)`
              : `${pb.used}/${pb.quota} used · ${pb.remaining} left`
            const notes = [
              l.remarks ? `Remark: ${l.remarks}` : '',
              l.rejectedReason ? `Rejected: ${l.rejectedReason}` : '',
            ].filter(Boolean).join('\n') || '—'
            return [
              l.__isLeaderRow ? `${name} (Team Leader)` : name,
              emp.employeeNo || '—',
              l.__isLeaderRow ? 'Team Leader' : (emp.designation || titleCase(emp.userId?.role) || 'Member'),
              titleCase(l.leaveType),
              l.startDate !== l.endDate ? `${fmtDate(l.startDate)} – ${fmtDate(l.endDate)}` : fmtDate(l.startDate),
              l.days === 0.5 ? '0.5 (Half)' : `${l.days ?? 0}`,
              balanceText,
              String(l.status || '').toUpperCase(),
              l.reason || '—',
              notes,
              l.approvedBy?.name || (l.status === 'pending' ? 'Awaiting Approval' : '—'),
            ]
          }),
          styles: {
            font: 'helvetica',
            fontSize: 7.5,
            cellPadding: 2.3,
            lineColor: C.slate200,
            lineWidth: 0.22,
            textColor: C.slate700,
            overflow: 'linebreak',
          },
          headStyles: {
            fillColor: C.navy,
            textColor: C.white,
            fontStyle: 'bold',
            fontSize: 7.2,
          },
          alternateRowStyles: { fillColor: C.slate50 },
          didParseCell: (data) => {
            if (data.section === 'body') {
              const rowItem = subset[data.row.index]
              if (rowItem?.__isLeaderRow && data.column.index !== 7) {
                data.cell.styles.fillColor = [254, 249, 195]
                data.cell.styles.fontStyle = 'bold'
              }
              if (data.column.index === 7) {
                const sc = getStatusColors(data.cell.raw)
                data.cell.styles.fillColor = sc.fill
                data.cell.styles.textColor = sc.text
                data.cell.styles.fontStyle = 'bold'
                data.cell.styles.halign = 'center'
              }
              if (data.column.index === 6 && String(data.cell.raw || '').startsWith('EXHAUSTED')) {
                data.cell.styles.fillColor = C.roseBg
                data.cell.styles.textColor = C.roseText
                data.cell.styles.fontStyle = 'bold'
              }
            }
          },
        })
        y = doc.lastAutoTable.finalY + 3.5
      }

      y += 4
    }
  }

  drawPagesChrome(doc, 'Leave Management Report (By Team Leader)', margin)
  const dateStamp = new Date().toISOString().split('T')[0]
  doc.save(`Leave_Report_By_Team_${dateStamp}.pdf`)
}
