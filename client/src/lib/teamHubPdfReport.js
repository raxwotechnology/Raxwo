import { RAXWO_LETTERHEAD as LETTERHEAD, drawExactRaxwoLetterhead as drawSharedLetterhead } from './raxwoLetterhead'

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]

// Color palette
const COLORS = {
  navy: [15, 23, 42],        // slate-900
  navySoft: [30, 41, 59],    // slate-800
  slate700: [51, 65, 85],
  slate600: [71, 85, 105],
  slate500: [100, 116, 139],
  slate400: [148, 163, 184],
  slate200: [226, 232, 240],
  slate100: [241, 245, 249],
  slate50: [248, 250, 252],
  sky: [14, 165, 233],       // sky-500 (#0ea5e9)
  skyLight: [56, 189, 248],  // sky-400 (#38bdf8)
  amber: [245, 158, 11],     // amber-500
  amberBadge: [251, 191, 36],// amber-400
  amberBg: [254, 243, 199],  // amber-100
  amberText: [146, 64, 14],  // amber-800
  emerald: [16, 185, 129],
  emeraldBg: [209, 250, 229],
  emeraldText: [6, 95, 70],
  rose: [244, 63, 94],
  roseBg: [255, 228, 230],
  roseText: [159, 18, 57],
  indigo: [99, 102, 241],
  indigoBg: [224, 231, 255],
  indigoText: [55, 48, 163],
  purple: [147, 51, 234],
  blueBg: [219, 234, 254],
  blueText: [30, 64, 175],
  white: [255, 255, 255],
}

function fmtDate(d) {
  if (!d) return '—'
  try {
    const dt = new Date(d)
    if (Number.isNaN(dt.getTime())) return '—'
    return dt.toLocaleDateString('en-LK', { year: 'numeric', month: 'short', day: 'numeric' })
  } catch {
    return '—'
  }
}

function fmtDateLong(d) {
  if (!d) return '—'
  try {
    const dt = new Date(d)
    if (Number.isNaN(dt.getTime())) return '—'
    return dt.toLocaleDateString('en-LK', {
      weekday: 'short',
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    })
  } catch {
    return '—'
  }
}

function fmtTime(d) {
  if (!d) return '—'
  try {
    const dt = new Date(d)
    if (Number.isNaN(dt.getTime())) return '—'
    return dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  } catch {
    return '—'
  }
}

function fmtMoney(val) {
  const n = Number(val)
  if (!Number.isFinite(n)) return '—'
  return `LKR ${n.toLocaleString('en-LK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function titleCase(str) {
  if (!str) return '—'
  return String(str)
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
}

function formatWorkSetup(emp) {
  if (!emp) return '—'
  if (emp.employmentType !== 'intern') {
    return emp.employmentType ? titleCase(emp.employmentType) : 'Permanent Staff'
  }
  const loc = emp.internship?.workLocation
  if (loc === 'remote') return 'Remote Intern'
  if (loc === 'hybrid') return 'Hybrid Intern'
  return 'On-Site (Branch Intern)'
}

function getStatusColors(status) {
  const s = String(status || '').toLowerCase()
  if (['present', 'approved', 'achieved', 'active', 'completed'].includes(s)) {
    return { fill: COLORS.emeraldBg, text: COLORS.emeraldText }
  }
  if (['late', 'pending', 'partial', 'in_progress', 'in progress', 'on_leave'].includes(s)) {
    return { fill: COLORS.amberBg, text: COLORS.amberText }
  }
  if (['absent', 'rejected', 'missed', 'terminated', 'suspended'].includes(s)) {
    return { fill: COLORS.roseBg, text: COLORS.roseText }
  }
  if (['half_day', 'half day'].includes(s)) {
    return { fill: COLORS.blueBg, text: COLORS.blueText }
  }
  if (['short_leave', 'short leave', 'leave'].includes(s)) {
    return { fill: COLORS.indigoBg, text: COLORS.indigoText }
  }
  return { fill: COLORS.slate100, text: COLORS.slate700 }
}

function ensureSpace(doc, y, neededHeight, margin = 14) {
  const pageHeight = doc.internal.pageSize.getHeight()
  if (y + neededHeight > pageHeight - 19) {
    doc.addPage()
    return 20
  }
  return y
}

/**
 * Draws the exact official Raxwo Pvt Ltd letterhead matching the approved image:
 * - Black square white-R logo (/favicon.png) on the left
 * - Bold "Raxwo Pvt Ltd" + sky-blue "Next Level Tech" beside the logo
 * - Right-aligned 2-column contact block (no colons, sky-blue labels, slate values)
 * - Single crisp sky-blue horizontal divider rule across full width
 */
async function drawExactRaxwoLetterhead(doc, margin = 14, startY = 11) {
  return drawSharedLetterhead(doc, { margin, startY, logoSize: 18.5 })
}

function drawSectionHeading(doc, number, title, subtitle, y, accentColor = COLORS.sky, margin = 14) {
  y = ensureSpace(doc, y, 22, margin)
  const pageWidth = doc.internal.pageSize.getWidth()
  const contentWidth = pageWidth - margin * 2
  const boxH = subtitle ? 13.5 : 10

  // Subtle tinted header card
  doc.setFillColor(...COLORS.slate50)
  doc.setDrawColor(...COLORS.slate200)
  doc.setLineWidth(0.25)
  doc.roundedRect(margin, y, contentWidth, boxH, 1.8, 1.8, 'FD')

  // Left color bar
  doc.setFillColor(...accentColor)
  doc.roundedRect(margin, y, 2.8, boxH, 0.8, 0.8, 'F')

  // Number pill badge
  const badgeW = 7.5
  const badgeH = 5.8
  doc.setFillColor(...accentColor)
  doc.roundedRect(margin + 5.2, y + (subtitle ? 2.1 : 2.1), badgeW, badgeH, 1.2, 1.2, 'F')
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(7.8)
  doc.setTextColor(...COLORS.white)
  doc.text(String(number), margin + 5.2 + badgeW / 2, y + 6.1, { align: 'center' })

  // Section title
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(10.5)
  doc.setTextColor(...COLORS.navy)
  doc.text(title, margin + 15.2, y + 6.3)

  if (subtitle) {
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(7.8)
    doc.setTextColor(...COLORS.slate500)
    doc.text(subtitle, margin + 15.2, y + 11.1)
  }

  return y + boxH + 3.5
}

function drawSubHeading(doc, title, y, margin = 14) {
  y = ensureSpace(doc, y, 16, margin)
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(8.5)
  doc.setTextColor(...COLORS.navySoft)
  doc.text(title.toUpperCase(), margin + 1, y + 3)
  doc.setDrawColor(...COLORS.slate200)
  doc.setLineWidth(0.3)
  doc.line(margin, y + 4.4, doc.internal.pageSize.getWidth() - margin, y + 4.4)
  return y + 6.5
}

function drawEmptyNotice(doc, text, y, margin = 14) {
  y = ensureSpace(doc, y, 12, margin)
  const pageWidth = doc.internal.pageSize.getWidth()
  doc.setDrawColor(...COLORS.slate200)
  doc.setFillColor(...COLORS.slate50)
  doc.setLineWidth(0.25)
  doc.roundedRect(margin, y, pageWidth - margin * 2, 9, 1.5, 1.5, 'FD')
  doc.setFont('helvetica', 'italic')
  doc.setFontSize(8)
  doc.setTextColor(...COLORS.slate500)
  doc.text(text, margin + 4, y + 5.7)
  return y + 13
}

function drawKpiRow(doc, cards, y, margin = 14) {
  y = ensureSpace(doc, y, 22, margin)
  const pageWidth = doc.internal.pageSize.getWidth()
  const contentWidth = pageWidth - margin * 2
  const gap = 2.6
  const cardW = (contentWidth - gap * (cards.length - 1)) / cards.length
  const cardH = 17.5

  cards.forEach((card, i) => {
    const x = margin + i * (cardW + gap)
    doc.setFillColor(...COLORS.white)
    doc.setDrawColor(...COLORS.slate200)
    doc.setLineWidth(0.25)
    doc.roundedRect(x, y, cardW, cardH, 1.5, 1.5, 'FD')

    // Top accent strip
    doc.setFillColor(...(card.color || COLORS.sky))
    doc.rect(x, y, cardW, 1.5, 'F')

    // Label
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(6.2)
    doc.setTextColor(...COLORS.slate500)
    doc.text(card.label.toUpperCase(), x + cardW / 2, y + 5.8, { align: 'center' })

    // Value
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(11.5)
    doc.setTextColor(...(card.valueColor || COLORS.navy))
    doc.text(String(card.value), x + cardW / 2, y + 11.4, { align: 'center' })

    // Subtext
    if (card.sub) {
      doc.setFont('helvetica', 'normal')
      doc.setFontSize(6.2)
      doc.setTextColor(...COLORS.slate400)
      const subText = doc.splitTextToSize(card.sub, cardW - 2.5)[0]
      doc.text(subText, x + cardW / 2, y + 15.2, { align: 'center' })
    }
  })

  return y + cardH + 6
}

function drawKeyValueGrid(doc, autoTable, rows, y, margin = 14) {
  const pageWidth = doc.internal.pageSize.getWidth()
  const contentWidth = pageWidth - margin * 2
  const labelW = 31
  const valW = contentWidth / 2 - labelW

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    body: rows,
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 7.9,
      cellPadding: { top: 2.3, right: 2.8, bottom: 2.3, left: 2.8 },
      lineColor: COLORS.slate200,
      lineWidth: 0.22,
      textColor: COLORS.slate700,
      overflow: 'linebreak',
      valign: 'middle',
    },
    columnStyles: {
      0: { fontStyle: 'bold', fillColor: COLORS.slate50, textColor: COLORS.slate600, cellWidth: labelW },
      1: { cellWidth: valW, textColor: COLORS.navy },
      2: { fontStyle: 'bold', fillColor: COLORS.slate50, textColor: COLORS.slate600, cellWidth: labelW },
      3: { cellWidth: valW, textColor: COLORS.navy },
    },
  })

  return doc.lastAutoTable.finalY + 5
}

/**
 * Generates a comprehensive, official Team Leaders & Member Hub PDF report with
 * the exact Raxwo Pvt Ltd letterhead and every employee detail cleanly separated.
 */
export async function generateTeamHubPdfReport({
  selectedEmployee = null,
  selectedLeaderName = 'All Teams',
  teamEmployees = [],
  leavesList = [],
  leaveBalances = {},
  attendanceRecords = [],
  workLogsList = [],
  targetsList = [],
  attMonth,
  attYear,
  attFilterMode = 'month',
  attStartDate = '',
  attEndDate = '',
  attendancePeriodLabel = '',
  attRangeDayCount = 0,
}) {
  const { default: jsPDF } = await import('jspdf')
  const { default: autoTable } = await import('jspdf-autotable')

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
  const margin = 14
  const pageWidth = doc.internal.pageSize.getWidth()
  const contentWidth = pageWidth - margin * 2

  const monthLabel = MONTH_NAMES[(Number(attMonth) || 1) - 1] || ''
  const periodLabel = attendancePeriodLabel
    || (attFilterMode === 'range' && attStartDate && attEndDate
      ? `${fmtDate(attStartDate)} – ${fmtDate(attEndDate)}`
      : `${monthLabel} ${attYear}`)
  const periodWithDays = attFilterMode === 'range' && attRangeDayCount > 0
    ? `${periodLabel} (${attRangeDayCount} day${attRangeDayCount !== 1 ? 's' : ''})`
    : periodLabel

  // ── 1. Exact Official Raxwo Letterhead ────────────────────────────────────
  let y = await drawExactRaxwoLetterhead(doc, margin, 11)

  // ── 2. Report Banner / Subject Metadata ───────────────────────────────────
  const isSingle = Boolean(selectedEmployee)
  const empName = selectedEmployee?.userId?.name || 'Employee'
  const empNo = selectedEmployee?.employeeNo ? `#${selectedEmployee.employeeNo}` : ''
  const bannerH = isSingle ? 25 : 22

  doc.setFillColor(...COLORS.navy)
  doc.roundedRect(margin, y, contentWidth, bannerH, 2.2, 2.2, 'F')

  // Left amber accent strip inside banner
  doc.setFillColor(...COLORS.amberBadge)
  doc.roundedRect(margin, y, 2.6, bannerH, 1, 1, 'F')

  // Initials badge on left (single employee)
  const textStartX = isSingle ? margin + 21 : margin + 6.5
  if (isSingle) {
    const initials = empName
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((s) => s.charAt(0).toUpperCase())
      .join('') || 'EM'
    doc.setFillColor(16, 150, 120)
    doc.roundedRect(margin + 5.5, y + 5, 13, 13, 2.5, 2.5, 'F')
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(11)
    doc.setTextColor(...COLORS.white)
    doc.text(initials, margin + 12, y + 13.1, { align: 'center' })
  }

  // Title line
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(11.5)
  doc.setTextColor(...COLORS.white)
  const bannerTitle = isSingle ? 'COMPLETE EMPLOYEE PROFILE & ACTIVITY REPORT' : 'TEAM LEADERS & MEMBER HUB — FULL REPORT'
  doc.text(bannerTitle, textStartX, y + 7.2)

  // Amber Employment Type Badge (matches UI amber badge)
  if (isSingle) {
    const badgeText = selectedEmployee.employmentType === 'intern'
      ? (selectedEmployee.internship?.workLocation === 'remote'
        ? 'REMOTE INTERN'
        : selectedEmployee.internship?.workLocation === 'hybrid'
        ? 'HYBRID INTERN'
        : 'BRANCH INTERN')
      : 'PERMANENT STAFF'
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(6.5)
    const bw = doc.getTextWidth(badgeText) + 5.5
    const bx = pageWidth - margin - 4.5 - bw
    doc.setFillColor(...COLORS.amberBadge)
    doc.roundedRect(bx, y + 3.2, bw, 5, 2.5, 2.5, 'F')
    doc.setTextColor(...COLORS.navy)
    doc.text(badgeText, bx + bw / 2, y + 6.7, { align: 'center' })
  }

  doc.setFont('helvetica', 'normal')
  doc.setFontSize(8.2)
  doc.setTextColor(226, 232, 240)
  if (isSingle) {
    const line1 = `${empName}${empNo ? `  ${empNo}` : ''}  |  ${selectedEmployee.designation || 'Member'}  ·  ${selectedEmployee.department || 'General'}  |  Leader: ${selectedEmployee.manager?.name || 'Unassigned'}`
    doc.text(doc.splitTextToSize(line1, contentWidth - 26)[0], textStartX, y + 13.4)
    doc.setFontSize(7.4)
    doc.setTextColor(148, 163, 184)
    doc.text(`Attendance Period: ${periodWithDays}   |   Generated: ${new Date().toLocaleString('en-LK')}`, textStartX, y + 19.2)
  } else {
    const internCount = teamEmployees.filter((e) => e.employmentType === 'intern').length
    const permCount = teamEmployees.filter((e) => e.employmentType !== 'intern').length
    doc.text(
      `Team Scope: ${selectedLeaderName}  (${teamEmployees.length} Members: ${internCount} Interns, ${permCount} Permanent Staff)`,
      textStartX,
      y + 12.8,
    )
    doc.setFontSize(7.4)
    doc.setTextColor(148, 163, 184)
    doc.text(`Attendance Period: ${periodWithDays}   |   Generated: ${new Date().toLocaleString('en-LK')}`, textStartX, y + 18)
  }

  y += bannerH + 6

  // Shared table defaults
  const tableDefaults = {
    margin: { left: margin, right: margin },
    styles: {
      font: 'helvetica',
      fontSize: 7.6,
      cellPadding: { top: 2.3, right: 2.4, bottom: 2.3, left: 2.4 },
      lineColor: COLORS.slate200,
      lineWidth: 0.22,
      textColor: COLORS.slate700,
      overflow: 'linebreak',
      valign: 'middle',
    },
    headStyles: {
      fillColor: COLORS.navy,
      textColor: COLORS.white,
      fontStyle: 'bold',
      fontSize: 7.2,
      cellPadding: { top: 2.6, right: 2.4, bottom: 2.6, left: 2.4 },
    },
    alternateRowStyles: { fillColor: COLORS.slate50 },
  }

  // Colorize status helper by column index
  const statusDidParseCell = (statusColIdx) => (data) => {
    if (data.section === 'body' && data.column.index === statusColIdx) {
      const sc = getStatusColors(data.cell.raw)
      data.cell.styles.fillColor = sc.fill
      data.cell.styles.textColor = sc.text
      data.cell.styles.fontStyle = 'bold'
      data.cell.styles.halign = 'center'
    }
  }

  // Computed metrics
  const presentCount = attendanceRecords.filter((a) => a.status === 'present').length
  const lateCount = attendanceRecords.filter((a) => a.status === 'late').length
  const absentCount = attendanceRecords.filter((a) => a.status === 'absent').length
  const halfDayCount = attendanceRecords.filter((a) => a.status === 'half_day').length
  const shortLeaveCount = attendanceRecords.filter((a) => a.status === 'short_leave').length
  const onLeaveCount = attendanceRecords.filter((a) => a.status === 'leave').length
  const totalWorkedHours = attendanceRecords.reduce((acc, a) => acc + Number(a.totalWorkedHours || 0), 0)
  const totalOtHours = attendanceRecords.reduce((acc, a) => acc + Number(a.otHours || 0), 0)

  const pendingLeavesCount = leavesList.filter((l) => l.status === 'pending').length
  const approvedLeavesCount = leavesList.filter((l) => l.status === 'approved').length
  const achievedTargets = targetsList.filter((t) => {
    const pct = t.targetValue ? Math.round(((t.achievedValue || 0) / t.targetValue) * 100) : 0
    return t.status === 'achieved' || pct >= 100
  }).length
  const totalWorkHours = workLogsList.reduce((acc, l) => acc + Number(l.totalHours || 0), 0)
  const approvedLogsCount = workLogsList.filter((l) => (l.approvalStatus || l.status) === 'approved').length

  // ══════════════════════════════════════════════════════════════════════════
  // SECTION 1: OVERVIEW & ACTIVITY SUMMARY (KPI CARDS)
  // ══════════════════════════════════════════════════════════════════════════
  y = drawSectionHeading(
    doc,
    1,
    'Overview & Activity Summary',
    isSingle ? `Key metrics snapshot for ${empName}` : `Key team metrics snapshot for ${selectedLeaderName}`,
    y,
    COLORS.sky,
    margin,
  )

  const internCount = teamEmployees.filter((e) => e.employmentType === 'intern').length
  const staffCount = teamEmployees.filter((e) => e.employmentType !== 'intern').length

  y = drawKpiRow(
    doc,
    [
      {
        label: isSingle ? 'Employee ID' : 'Team Members',
        value: isSingle ? (selectedEmployee.employeeNo || '—') : String(teamEmployees.length),
        sub: isSingle ? titleCase(selectedEmployee.status || 'active') : `${internCount} Intern · ${staffCount} Staff`,
        color: COLORS.sky,
        valueColor: COLORS.navy,
      },
      {
        label: 'Present',
        value: presentCount,
        sub: `${periodLabel}`,
        color: COLORS.emerald,
        valueColor: COLORS.emeraldText,
      },
      {
        label: 'Late',
        value: lateCount,
        sub: `${halfDayCount} Half · ${shortLeaveCount} Short`,
        color: COLORS.amber,
        valueColor: COLORS.amberText,
      },
      {
        label: 'Absent',
        value: absentCount,
        sub: `${onLeaveCount} On Leave`,
        color: COLORS.rose,
        valueColor: COLORS.roseText,
      },
      {
        label: 'Leaves',
        value: leavesList.length,
        sub: `${pendingLeavesCount} Pend · ${approvedLeavesCount} Appr`,
        color: COLORS.indigo,
        valueColor: COLORS.indigoText,
      },
      {
        label: 'Work Logs',
        value: workLogsList.length,
        sub: `${totalWorkHours.toFixed(1)} hrs logged`,
        color: COLORS.sky,
        valueColor: COLORS.navy,
      },
      {
        label: 'Targets',
        value: `${achievedTargets}/${targetsList.length}`,
        sub: 'Achieved / Total',
        color: COLORS.purple,
        valueColor: COLORS.purple,
      },
    ],
    y,
    margin,
  )

  // ══════════════════════════════════════════════════════════════════════════
  // SECTION 2: COMPLETE PROFILE & DETAILS (or TEAM MEMBERS DIRECTORY)
  // ══════════════════════════════════════════════════════════════════════════
  if (isSingle) {
    y = drawSectionHeading(
      doc,
      2,
      'Complete Profile & Details',
      'Personal info, employment records, emergency contact, compensation & documents',
      y,
      COLORS.navySoft,
      margin,
    )

    const phonePrimary = selectedEmployee.primaryPhone || selectedEmployee.userId?.phone || selectedEmployee.phone || '—'
    const phoneSecondary = selectedEmployee.secondaryPhone || selectedEmployee.mobile || '—'
    const nicVal = selectedEmployee.idNumber || selectedEmployee.nic || '—'
    const idLabel = selectedEmployee.idType ? `${titleCase(selectedEmployee.idType)} #` : 'NIC / ID #'
    const curAddr = selectedEmployee.currentAddress || selectedEmployee.address || '—'
    const permAddr = selectedEmployee.permanentAddress || (selectedEmployee.sameAsPermanent ? curAddr : '—')

    // 2A. Personal Information
    y = drawSubHeading(doc, '2A. Personal Information', y, margin)
    y = drawKeyValueGrid(
      doc,
      autoTable,
      [
        ['Full Name', selectedEmployee.userId?.name || '—', 'Email Address', selectedEmployee.userId?.email || '—'],
        ['Primary Phone', phonePrimary, 'Secondary Phone', phoneSecondary],
        [idLabel, nicVal, 'Date of Birth', fmtDate(selectedEmployee.dob)],
        ['Gender', titleCase(selectedEmployee.gender), 'Portfolio URL', selectedEmployee.portfolioUrl || '—'],
        ['Current Address', curAddr, 'Permanent Address', permAddr],
      ],
      y,
      margin,
    )

    // 2B. Employment & Team Details
    y = drawSubHeading(doc, '2B. Employment & Team Details', y, margin)
    const empRows = [
      ['Employee ID', selectedEmployee.employeeNo || '—', 'Current Status', titleCase(selectedEmployee.status || 'active')],
      ['Department', selectedEmployee.department || '—', 'Designation', selectedEmployee.designation || '—'],
      ['Employment Type', formatWorkSetup(selectedEmployee), 'Role / Portal', titleCase(selectedEmployee.userId?.role || 'staff')],
      ['Joined Date', fmtDate(selectedEmployee.joinedDate), 'Probation End', fmtDate(selectedEmployee.probationEnd)],
      ['Reporting Leader', selectedEmployee.manager?.name || 'Unassigned', 'Leader Email', selectedEmployee.manager?.email || '—'],
      ['Skills', Array.isArray(selectedEmployee.skills) && selectedEmployee.skills.length ? selectedEmployee.skills.join(', ') : '—', 'Leaves Taken', String(selectedEmployee.leavesTaken ?? leavesList.filter((l) => l.status === 'approved').reduce((s, l) => s + Number(l.days || 0), 0))],
    ]
    if (selectedEmployee.resignationDate || selectedEmployee.resignationReason) {
      empRows.push([
        'Resignation Date',
        fmtDate(selectedEmployee.resignationDate),
        'Resignation Reason',
        selectedEmployee.resignationReason || '—',
      ])
    }
    y = drawKeyValueGrid(doc, autoTable, empRows, y, margin)

    // 2C. Internship Details (if intern)
    if (selectedEmployee.employmentType === 'intern' || selectedEmployee.status === 'internship') {
      y = drawSubHeading(doc, '2C. Internship Details', y, margin)
      y = drawKeyValueGrid(
        doc,
        autoTable,
        [
          ['University / School', selectedEmployee.internship?.university || '—', 'Supervisor', selectedEmployee.internship?.supervisorName || '—'],
          ['Work Setup', formatWorkSetup(selectedEmployee), 'Branch Location', selectedEmployee.internship?.branchLocation || '—'],
          ['Start Date', fmtDate(selectedEmployee.internship?.startDate), 'End Date', fmtDate(selectedEmployee.internship?.endDate)],
          [
            'Duration',
            selectedEmployee.internship?.durationWeeks ? `${selectedEmployee.internship.durationWeeks} Weeks` : '—',
            'Days Remaining',
            selectedEmployee.internshipDaysRemaining != null ? `${selectedEmployee.internshipDaysRemaining} days` : '—',
          ],
        ],
        y,
        margin,
      )
    }

    // 2D. Contract Details (if contract or has contract dates)
    if (
      selectedEmployee.employmentType === 'contract'
      || selectedEmployee.contract?.contractType
      || selectedEmployee.contract?.startDate
      || selectedEmployee.contract?.endDate
    ) {
      y = drawSubHeading(doc, 'Contract Details', y, margin)
      y = drawKeyValueGrid(
        doc,
        autoTable,
        [
          ['Contract Type', selectedEmployee.contract?.contractType || '—', 'Renewal Date', fmtDate(selectedEmployee.contract?.renewalDate)],
          ['Start Date', fmtDate(selectedEmployee.contract?.startDate), 'End Date', fmtDate(selectedEmployee.contract?.endDate)],
          [
            'Notice Period',
            selectedEmployee.contract?.noticePeriodDays != null ? `${selectedEmployee.contract.noticePeriodDays} days` : '—',
            'Probation Period',
            selectedEmployee.contract?.probationPeriodDays != null ? `${selectedEmployee.contract.probationPeriodDays} days` : '—',
          ],
          ['Notes', selectedEmployee.contract?.notes || '—', 'Status', titleCase(selectedEmployee.status)],
        ],
        y,
        margin,
      )
    }

    // 2E. Emergency Contact
    y = drawSubHeading(doc, 'Emergency Contact', y, margin)
    y = drawKeyValueGrid(
      doc,
      autoTable,
      [[
        'Contact Name',
        selectedEmployee.emergencyContact?.name || '—',
        'Phone Number',
        selectedEmployee.emergencyContact?.phone || '—',
      ], [
        'Relationship',
        selectedEmployee.emergencyContact?.relationship || '—',
        'Employee Phone',
        phonePrimary,
      ]],
      y,
      margin,
    )

    // 2F. Compensation, Bank & Statutory (EPF/ETF) — shown whenever any field is present
    const hasCompensation = Boolean(
      selectedEmployee.basicSalary
      || selectedEmployee.allowances
      || selectedEmployee.advanceBalance
      || selectedEmployee.loanBalance
      || selectedEmployee.epfEtfEnrolled
      || selectedEmployee.epfNumber
      || selectedEmployee.etfNumber
      || selectedEmployee.bank
      || selectedEmployee.accountNumber,
    )
    if (hasCompensation) {
      y = drawSubHeading(doc, 'Compensation, Bank & Statutory (EPF / ETF)', y, margin)
      const gross = Number(selectedEmployee.basicSalary || 0) + Number(selectedEmployee.allowances || 0)
      y = drawKeyValueGrid(
        doc,
        autoTable,
        [
          ['Basic Salary', selectedEmployee.basicSalary ? fmtMoney(selectedEmployee.basicSalary) : '—', 'Allowances', selectedEmployee.allowances ? fmtMoney(selectedEmployee.allowances) : '—'],
          ['Gross Monthly', gross > 0 ? fmtMoney(gross) : '—', 'EPF / ETF Enrolled', selectedEmployee.epfEtfEnrolled ? 'Yes' : 'No'],
          ['EPF Number', selectedEmployee.epfNumber || '—', 'ETF Number', selectedEmployee.etfNumber || '—'],
          ['Advance Balance', fmtMoney(selectedEmployee.advanceBalance || 0), 'Loan Balance', fmtMoney(selectedEmployee.loanBalance || 0)],
          ['Bank Name', selectedEmployee.bank || '—', 'Bank Branch', selectedEmployee.bankBranch || '—'],
          ['Account Holder', selectedEmployee.accountHolder || '—', 'Account Type / #', `${titleCase(selectedEmployee.accountType || 'savings')}  |  ${selectedEmployee.accountNumber || '—'}`],
        ],
        y,
        margin,
      )
    }

    // 2G. Documents on File
    const docItems = []
    if (selectedEmployee.cvUrl) docItems.push(['CV / Resume', 'CV', 'Uploaded', '—'])
    if (selectedEmployee.agreementUrl) docItems.push(['Employment / Intern Agreement', 'Agreement', 'Uploaded', '—'])
    if (selectedEmployee.nicPhotoUrl) docItems.push(['NIC / ID Front Copy', 'NIC Front', 'Uploaded', '—'])
    if (selectedEmployee.nicPhotoBackUrl) docItems.push(['NIC / ID Back Copy', 'NIC Back', 'Uploaded', '—'])
    if (Array.isArray(selectedEmployee.documents)) {
      selectedEmployee.documents.forEach((d) => {
        docItems.push([d.name || 'Document', titleCase(d.type || 'other'), 'Uploaded', fmtDate(d.uploadedAt)])
      })
    }
    if (docItems.length > 0) {
      y = drawSubHeading(doc, 'Documents on File', y, margin)
      autoTable(doc, {
        ...tableDefaults,
        startY: y,
        head: [['Document Name', 'Type', 'Status', 'Uploaded Date']],
        body: docItems,
      })
      y = doc.lastAutoTable.finalY + 6
    }
  } else {
    y = drawSectionHeading(
      doc,
      2,
      'Team Members Directory',
      `Active members under ${selectedLeaderName} (${teamEmployees.length} total)`,
      y,
      COLORS.navySoft,
      margin,
    )
    if (teamEmployees.length === 0) {
      y = drawEmptyNotice(doc, 'No team members assigned to this selection.', y, margin)
    } else {
      autoTable(doc, {
        ...tableDefaults,
        startY: y,
        head: [['Emp #', 'Name', 'Designation', 'Department', 'Type / Setup', 'Email', 'Phone']],
        body: teamEmployees.map((e) => [
          e.employeeNo || '—',
          e.userId?.name || '—',
          e.designation || '—',
          e.department || '—',
          formatWorkSetup(e),
          e.userId?.email || '—',
          e.primaryPhone || e.userId?.phone || e.phone || '—',
        ]),
      })
      y = doc.lastAutoTable.finalY + 6
    }
  }

  // ══════════════════════════════════════════════════════════════════════════
  // SECTION 3: TARGETS & GOALS
  // ══════════════════════════════════════════════════════════════════════════
  y = drawSectionHeading(
    doc,
    3,
    'Targets & Goals',
    `${targetsList.length} target${targetsList.length !== 1 ? 's' : ''} recorded  |  Achieved: ${achievedTargets}`,
    y,
    COLORS.purple,
    margin,
  )

  if (targetsList.length === 0) {
    y = drawEmptyNotice(doc, 'No targets or goals set for this period.', y, margin)
  } else {
    autoTable(doc, {
      ...tableDefaults,
      startY: y,
      head: [['Title & Description', 'Timeframe', 'Target', 'Achieved', 'Progress', 'Status', 'Scope']],
      body: targetsList.map((t) => {
        const pct = t.targetValue ? Math.min(100, Math.round(((t.achievedValue || 0) / t.targetValue) * 100)) : 0
        const tf = `${(t.type || '').toUpperCase()} ${t.month ? `M${t.month}` : t.quarter ? `Q${t.quarter}` : ''} ${t.year || ''}`.trim()
        const scope = t.employee ? (t.employee.userId?.name || 'Member') : (t.manager ? `${t.manager.name}'s Team` : 'Organization')
        const statusLabel = (t.status === 'achieved' || pct >= 100) ? 'ACHIEVED' : String(t.status || 'active').toUpperCase()
        const titleBlock = t.description ? `${t.title || '—'}\n${t.description}` : (t.title || '—')
        return [
          titleBlock,
          tf,
          `${t.targetValue ?? 0} ${t.unit || ''}`.trim(),
          `${t.achievedValue ?? 0} ${t.unit || ''}`.trim(),
          `${pct}%`,
          statusLabel,
          scope,
        ]
      }),
      didParseCell: statusDidParseCell(5),
    })
    y = doc.lastAutoTable.finalY + 6
  }

  // ══════════════════════════════════════════════════════════════════════════
  // SECTION 4: LEAVES & LEAVE BALANCES
  // ══════════════════════════════════════════════════════════════════════════
  y = drawSectionHeading(
    doc,
    4,
    'Leaves & Leave Balances',
    `${leavesList.length} request${leavesList.length !== 1 ? 's' : ''}  |  Pending: ${pendingLeavesCount}  |  Approved: ${approvedLeavesCount}`,
    y,
    COLORS.indigo,
    margin,
  )

  if (isSingle && leaveBalances && Object.keys(leaveBalances).length > 0) {
    y = drawSubHeading(doc, 'Leave Quota Summary', y, margin)
    autoTable(doc, {
      ...tableDefaults,
      startY: y,
      head: [['Leave Type', 'Annual Quota', 'Used', 'Remaining']],
      body: Object.entries(leaveBalances).map(([type, b]) => [
        titleCase(type),
        String(b.quota ?? 0),
        String(b.used ?? 0),
        String(b.remaining ?? 0),
      ]),
      columnStyles: {
        1: { halign: 'center' },
        2: { halign: 'center' },
        3: { halign: 'center', fontStyle: 'bold' },
      },
    })
    y = doc.lastAutoTable.finalY + 4
  }

  y = drawSubHeading(doc, 'Leave Requests History', y, margin)
  if (leavesList.length === 0) {
    y = drawEmptyNotice(doc, 'No leave requests recorded.', y, margin)
  } else {
    autoTable(doc, {
      ...tableDefaults,
      startY: y,
      head: [
        isSingle
          ? ['Leave Type', 'Start Date', 'End Date', 'Duration', 'Reason / Remarks', 'Status', 'Processed By']
          : ['Employee', 'Leave Type', 'Dates', 'Duration', 'Reason / Remarks', 'Status'],
      ],
      body: leavesList.map((l) => {
        const typeStr = titleCase(l.leaveType || '—')
        const dur = `${l.days ?? 0} Day${l.days !== 1 ? 's' : ''}`
        const reasonText = [
          l.reason || '',
          l.rejectedReason ? `Rejection: ${l.rejectedReason}` : '',
          l.remarks ? `Note: ${l.remarks}` : '',
        ].filter(Boolean).join('\n') || '—'
        const statusStr = String(l.status || '—').toUpperCase()
        if (isSingle) {
          return [
            typeStr,
            fmtDate(l.startDate),
            fmtDate(l.endDate),
            dur,
            reasonText,
            statusStr,
            l.approvedBy?.name || (l.status === 'pending' ? 'Pending' : 'Processed'),
          ]
        }
        return [
          l.employee?.userId?.name || '—',
          typeStr,
          `${fmtDate(l.startDate)} – ${fmtDate(l.endDate)}`,
          dur,
          reasonText,
          statusStr,
        ]
      }),
      didParseCell: statusDidParseCell(5),
    })
    y = doc.lastAutoTable.finalY + 6
  }

  // ══════════════════════════════════════════════════════════════════════════
  // SECTION 5: ATTENDANCE LOG
  // ══════════════════════════════════════════════════════════════════════════
  y = drawSectionHeading(
    doc,
    5,
    `Attendance (${periodWithDays})`,
    `Present: ${presentCount}  |  Late: ${lateCount}  |  Half Day: ${halfDayCount}  |  Short Leave: ${shortLeaveCount}  |  Absent: ${absentCount}  |  Worked: ${totalWorkedHours.toFixed(1)}h  |  OT: ${totalOtHours.toFixed(1)}h`,
    y,
    COLORS.emerald,
    margin,
  )

  if (attendanceRecords.length === 0) {
    y = drawEmptyNotice(doc, `No attendance records found for ${periodWithDays}.`, y, margin)
  } else {
    autoTable(doc, {
      ...tableDefaults,
      startY: y,
      head: [
        isSingle
          ? ['Date', 'Status', 'Check In', 'Check Out', 'Worked Hrs', 'OT Hrs', 'Notes']
          : ['Employee', 'Date', 'Status', 'Check In', 'Check Out', 'Worked Hrs', 'OT Hrs'],
      ],
      body: attendanceRecords.map((att) => {
        const statusStr = String(att.status || '—').replace(/_/g, ' ').toUpperCase()
        const common = [
          fmtDateLong(att.date),
          statusStr,
          fmtTime(att.checkIn),
          fmtTime(att.checkOut),
          att.totalWorkedHours ? `${Number(att.totalWorkedHours).toFixed(2)} hrs` : '—',
          att.otHours ? `${Number(att.otHours).toFixed(2)} hrs` : '0',
        ]
        if (isSingle) {
          return [...common, att.notes || '—']
        }
        return [att.employee?.userId?.name || '—', ...common]
      }),
      didParseCell: statusDidParseCell(isSingle ? 1 : 2),
      columnStyles: isSingle
        ? {
            0: { cellWidth: 34 },
            1: { cellWidth: 23 },
            2: { cellWidth: 20, halign: 'center' },
            3: { cellWidth: 20, halign: 'center' },
            4: { cellWidth: 21, halign: 'center' },
            5: { cellWidth: 18, halign: 'center' },
            6: { cellWidth: 46 },
          }
        : {
            0: { cellWidth: 36 },
            1: { cellWidth: 35 },
            2: { cellWidth: 23 },
            3: { cellWidth: 22, halign: 'center' },
            4: { cellWidth: 22, halign: 'center' },
            5: { cellWidth: 23, halign: 'center' },
            6: { cellWidth: 21, halign: 'center' },
          },
    })
    y = doc.lastAutoTable.finalY + 6
  }

  // ══════════════════════════════════════════════════════════════════════════
  // SECTION 6: DAILY WORK LOGS
  // ══════════════════════════════════════════════════════════════════════════
  y = drawSectionHeading(
    doc,
    6,
    'Daily Work Logs',
    `${workLogsList.length} log${workLogsList.length !== 1 ? 's' : ''}  |  Approved: ${approvedLogsCount}  |  Total Logged: ${totalWorkHours.toFixed(1)} hours`,
    y,
    COLORS.amber,
    margin,
  )

  if (workLogsList.length === 0) {
    y = drawEmptyNotice(doc, 'No daily work logs recorded.', y, margin)
  } else {
    autoTable(doc, {
      ...tableDefaults,
      startY: y,
      head: [
        isSingle
          ? ['Date', 'Hours', 'Status', 'Tasks Completed', 'Blockers / Comments']
          : ['Employee', 'Date', 'Hours', 'Status', 'Tasks Completed', 'Blockers / Comments'],
      ],
      body: workLogsList.map((log) => {
        const tasksText = (log.tasks && log.tasks.length > 0)
          ? log.tasks.map((t, idx) => {
              const proj = t.project?.title ? ` [${t.project.title}]` : ''
              const note = t.notes ? ` — ${t.notes}` : ''
              return `${idx + 1}. ${t.taskName} (${t.hours}h)${proj}${note}`
            }).join('\n')
          : '—'
        const extras = [
          log.blockers ? `Blocker: ${log.blockers}` : '',
          log.comments?.length
            ? `Comments (${log.comments.length}): ${log.comments.map((c) => `${c.name || 'Leader'}: ${c.comment}`).join('; ')}`
            : '',
        ].filter(Boolean).join('\n') || '—'

        const statusStr = String(log.approvalStatus || log.status || 'pending').toUpperCase()
        const common = [
          fmtDateLong(log.date),
          `${log.totalHours ?? 0} hrs`,
          statusStr,
          tasksText,
          extras,
        ]
        return isSingle ? common : [log.employee?.userId?.name || 'Member', ...common]
      }),
      didParseCell: statusDidParseCell(isSingle ? 2 : 3),
      columnStyles: isSingle
        ? {
            0: { cellWidth: 28 },
            1: { cellWidth: 16, halign: 'center' },
            2: { cellWidth: 20 },
            3: { cellWidth: 78 },
            4: { cellWidth: 40 },
          }
        : {
            0: { cellWidth: 28 },
            1: { cellWidth: 25 },
            2: { cellWidth: 14, halign: 'center' },
            3: { cellWidth: 18 },
            4: { cellWidth: 65 },
            5: { cellWidth: 32 },
          },
    })
    y = doc.lastAutoTable.finalY + 6
  }

  // ══════════════════════════════════════════════════════════════════════════
  // SECTION 7: EMPLOYEE HISTORY LOG (single employee, only if entries exist)
  // ══════════════════════════════════════════════════════════════════════════
  if (isSingle && Array.isArray(selectedEmployee.historyLog) && selectedEmployee.historyLog.length > 0) {
    y = drawSectionHeading(
      doc,
      7,
      'Employee History Log',
      `${selectedEmployee.historyLog.length} recorded event${selectedEmployee.historyLog.length !== 1 ? 's' : ''}`,
      y,
      COLORS.navySoft,
      margin,
    )
    autoTable(doc, {
      ...tableDefaults,
      startY: y,
      head: [['Date', 'Action', 'Details / Note']],
      body: selectedEmployee.historyLog
        .slice()
        .sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0))
        .map((h) => [fmtDate(h.date), h.action || '—', h.note || '—']),
      columnStyles: {
        0: { cellWidth: 28 },
        1: { cellWidth: 44, fontStyle: 'bold' },
        2: { cellWidth: 110 },
      },
    })
  }

  // ── Continuation Headers (pages 2+) & Footers (all pages) ─────────────────
  const totalPages = doc.internal.getNumberOfPages()
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i)
    const pw = doc.internal.pageSize.getWidth()
    const ph = doc.internal.pageSize.getHeight()

    if (i > 1) {
      doc.setFont('helvetica', 'bold')
      doc.setFontSize(8)
      doc.setTextColor(...COLORS.navy)
      doc.text(LETTERHEAD.name, margin, 10.5)

      doc.setFont('helvetica', 'normal')
      doc.setFontSize(7.5)
      doc.setTextColor(...COLORS.slate500)
      doc.text(
        isSingle ? `${empName} ${empNo} — Full Employee Report` : `${selectedLeaderName} — Team Hub Report`,
        pw - margin,
        10.5,
        { align: 'right' },
      )

      doc.setDrawColor(...COLORS.sky)
      doc.setLineWidth(0.35)
      doc.line(margin, 12.6, pw - margin, 12.6)
    }

    doc.setDrawColor(...COLORS.slate200)
    doc.setLineWidth(0.3)
    doc.line(margin, ph - 12, pw - margin, ph - 12)

    doc.setFont('helvetica', 'normal')
    doc.setFontSize(7.5)
    doc.setTextColor(...COLORS.slate400)
    doc.text(`${LETTERHEAD.name} · ${LETTERHEAD.tagline}  |  Confidential Official Report`, margin, ph - 7)
    doc.text(`Page ${i} of ${totalPages}`, pw - margin, ph - 7, { align: 'right' })
  }

  const safeSlug = (isSingle ? empName : selectedLeaderName)
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'TeamHub'
  const dateStamp = new Date().toISOString().split('T')[0]
  doc.save(`${safeSlug}_Full_Report_${dateStamp}.pdf`)
}
