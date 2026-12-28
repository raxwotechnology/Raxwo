import { drawExactRaxwoLetterhead } from './raxwoLetterhead'

export function loadImgBase64(url) {
  return new Promise((resolve) => {
    if (!url) return resolve(null)
    const img = new Image()
    img.crossOrigin = 'Anonymous'
    
    const drawAndResolve = (imageElement) => {
      try {
        const canvas = document.createElement('canvas')
        canvas.width = imageElement.width
        canvas.height = imageElement.height
        canvas.getContext('2d').drawImage(imageElement, 0, 0)
        resolve(canvas.toDataURL('image/png'))
      } catch (e) {
        resolve(null)
      }
    }

    img.onload = () => drawAndResolve(img)
    img.onerror = () => {
      const fallbackImg = new Image()
      fallbackImg.onload = () => drawAndResolve(fallbackImg)
      fallbackImg.onerror = () => resolve(null)
      fallbackImg.src = url
    }
    img.src = url
  })
}

/** Quotation-style letterhead on jsPDF — exact official Raxwo Pvt Ltd letterhead. */
export async function drawQuotationStylePdfHeader(doc, _company, options = {}) {
  const margin = options.margin ?? 14
  const startY = options.startY ?? 10
  return drawExactRaxwoLetterhead(doc, { margin, startY, logoSize: 18 })
}

export function drawPdfReportMeta(doc, { title, filterSummary, recordCount, startY, margin = 14 }) {
  let y = startY
  const pageWidth = doc.internal.pageSize.getWidth()
  const rightX = pageWidth - margin

  // Modern title with accent bar
  doc.setFillColor(14, 165, 233) // sky-500
  doc.rect(margin, y - 4, 3, 14, 'F')

  doc.setFontSize(14)
  doc.setTextColor(15, 23, 42) // slate-900
  doc.setFont('helvetica', 'bold')
  doc.text(title, margin + 7, y + 6)
  y += 16
  doc.setFontSize(9)
  doc.setTextColor(100, 116, 139) // slate-500
  doc.setFont('helvetica', 'normal')
  if (filterSummary) {
    const filterLines = doc.splitTextToSize(`Filters: ${filterSummary}`, rightX - margin)
    doc.text(filterLines, margin, y)
    y += (filterLines.length * 5) + 2
  }
  doc.text(`Generated: ${new Date().toLocaleString()}  |  Records: ${recordCount ?? 0}`, margin, y)
  // Subtle divider
  y += 6
  doc.setDrawColor(226, 232, 240) // slate-200
  doc.setLineWidth(0.3)
  doc.line(margin, y, rightX, y)
  return y + 8
}
