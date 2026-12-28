import { RAXWO_LOGO_DATA_URI } from './raxwoLogoBase64'

export const RAXWO_LETTERHEAD = {
  name: 'Raxwo Pvt Ltd',
  tagline: 'Next Level Tech',
  logoDataUri: RAXWO_LOGO_DATA_URI,
  contacts: [
    { label: 'Address', value: '145/31 Walawwatta Weliweriya' },
    { label: 'Tel', value: '0743573333' },
    { label: 'Email', value: 'contact@raxwo.net' },
    { label: 'Web', value: 'www.raxwo.net' },
  ],
}

/**
 * Draws the exact official Raxwo Pvt Ltd letterhead on a jsPDF document:
 * - Sharp-cornered black square white-R logo (embedded base64, zero CORS/network failure)
 * - Bold "Raxwo Pvt Ltd" + sky-blue "Next Level Tech" beside the logo
 * - Right-aligned 2-column contact block (sky-blue labels, slate values, no colons)
 * - Single crisp sky-blue horizontal divider rule across the full content width
 */
export function drawExactRaxwoLetterhead(doc, { margin = 14, startY = 10, logoSize = 18 } = {}) {
  const pw = doc.internal.pageSize.getWidth()
  const rightX = pw - margin

  // Sharp-cornered exact logo from embedded PNG
  doc.addImage(RAXWO_LETTERHEAD.logoDataUri, 'PNG', margin, startY + 0.5, logoSize, logoSize, 'raxwo-logo', 'FAST')

  // Company name & tagline beside logo
  const textX = margin + logoSize + 5.5
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(17)
  doc.setTextColor(15, 23, 42) // #0f172a
  doc.text(RAXWO_LETTERHEAD.name, textX, startY + 8.2)

  doc.setFont('helvetica', 'normal')
  doc.setFontSize(10.2)
  doc.setTextColor(56, 189, 248) // #38bdf8
  doc.text(RAXWO_LETTERHEAD.tagline, textX, startY + 14.5)

  // Right-side 2-column contact block (no colons, perfectly aligned)
  doc.setFontSize(8.8)
  doc.setFont('helvetica', 'normal')
  let maxValW = 0
  for (const c of RAXWO_LETTERHEAD.contacts) {
    const w = doc.getTextWidth(c.value)
    if (w > maxValW) maxValW = w
  }
  const valueColX = rightX - maxValW
  const labelRightX = valueColX - 3.2

  let cy = startY + 3.8
  const rowStep = 4.4
  for (const c of RAXWO_LETTERHEAD.contacts) {
    doc.setFont('helvetica', 'bold')
    doc.setTextColor(56, 189, 248) // #38bdf8
    doc.text(c.label, labelRightX, cy, { align: 'right' })

    doc.setFont('helvetica', 'normal')
    doc.setTextColor(71, 85, 105) // #475569
    doc.text(c.value, valueColX, cy)
    cy += rowStep
  }

  // Single crisp sky-blue divider rule
  const lineY = Math.max(startY + logoSize + 4, cy + 1.2)
  doc.setDrawColor(14, 165, 233) // #0ea5e9
  doc.setLineWidth(0.55)
  doc.line(margin, lineY, rightX, lineY)

  return lineY + 6
}
