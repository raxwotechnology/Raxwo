import html2canvas from 'html2canvas';
import { jsPDF } from 'jspdf';

/**
 * Client-side PDF generation.
 *
 * Every download first opens the PDF options dialog (paper size, orientation,
 * margins, content size, file name) with a live preview, then saves the file.
 * Pass `askOptions: false` to download straight away with the given options.
 */

// 794px is 210mm at 96 DPI (A4 width): documents are laid out at this width.
const RENDER_WIDTH_PX = 794;

export const PAPER_SIZES = [
  { value: 'a4', label: 'A4', size: '210 × 297 mm' },
  { value: 'a5', label: 'A5', size: '148 × 210 mm' },
  { value: 'letter', label: 'Letter', size: '8.5 × 11 in' },
  { value: 'legal', label: 'Legal', size: '8.5 × 14 in' },
];

export const MARGIN_PRESETS = [
  { value: 0, label: 'None' },
  { value: 6, label: 'Narrow' },
  { value: 12, label: 'Normal' },
  { value: 20, label: 'Wide' },
];

export const DEFAULT_PDF_OPTIONS = {
  format: 'a4',
  orientation: 'portrait',
  margin: 0,
  scale: 100,
  fitToOnePage: false,
};

export function pdfFilename(name, fallback = 'document') {
  const base = String(name || fallback).trim().replace(/[\\/:*?"<>|]+/g, '_') || fallback;
  return base.toLowerCase().endsWith('.pdf') ? base : `${base}.pdf`;
}

function waitForImages(root) {
  const imgs = root.querySelectorAll('img');
  return Promise.all(Array.from(imgs).map((img) => {
    if (img.complete) return Promise.resolve();
    return new Promise((resolve) => {
      img.onload = resolve;
      img.onerror = resolve;
    });
  }));
}

/** Renders an HTML string off-screen at A4 width and returns a canvas of it. */
export async function rasterizeHtml(htmlString) {
  const container = document.createElement('div');
  container.style.width = `${RENDER_WIDTH_PX}px`;
  container.style.position = 'absolute';
  container.style.left = '-9999px';
  container.style.top = '-9999px';
  container.style.background = '#ffffff';
  container.innerHTML = htmlString;
  document.body.appendChild(container);
  try {
    // Let the DOM settle, then wait for images
    await new Promise((r) => setTimeout(r, 100));
    await waitForImages(container);
    return await html2canvas(container, {
      scale: 2,
      useCORS: true,
      logging: false,
      backgroundColor: '#ffffff',
    });
  } finally {
    document.body.removeChild(container);
  }
}

function isBlankRow(ctx, y, width) {
  const row = ctx.getImageData(0, y, width, 1).data;
  for (let i = 0; i < row.length; i += 8) {
    if (row[i] < 245 || row[i + 1] < 245 || row[i + 2] < 245) return false;
  }
  return true;
}

/**
 * Picks where a page should end: the ideal cut, moved up to a blank (white) row
 * when there is one close by, so lines of text are not split across pages.
 */
function findPageBreak(ctx, width, start, idealEnd) {
  const minEnd = start + Math.floor((idealEnd - start) * 0.8);
  for (let y = idealEnd; y > minEnd; y -= 1) {
    if (isBlankRow(ctx, y, width)) return y;
  }
  return idealEnd;
}

// Page sizes in mm (portrait), matching jsPDF's formats
const PAGE_MM = { a4: [210, 297], a5: [148, 210], letter: [215.9, 279.4], legal: [215.9, 355.6] };

/**
 * Works out how a rendered canvas is cut into pages for the given options.
 * The PDF and the dialog's preview both use this plan, so they always match.
 * options: format, orientation, margin (mm), scale (% of the printable width,
 * 50–100), fitToOnePage.
 */
export function planCanvasPages(canvas, options = {}) {
  const opts = { ...DEFAULT_PDF_OPTIONS, ...options };
  const [shortSide, longSide] = PAGE_MM[opts.format] || PAGE_MM.a4;
  const landscape = opts.orientation === 'landscape';
  const pageW = landscape ? longSide : shortSide;
  const pageH = landscape ? shortSide : longSide;
  const margin = Math.max(0, Number(opts.margin) || 0);
  const printW = pageW - margin * 2;
  const printH = pageH - margin * 2;
  const W = canvas.width;
  const H = canvas.height;
  const plan = { opts, pageW, pageH, pages: [] };
  if (!W || !H) return plan;

  const scale = Math.min(100, Math.max(30, Number(opts.scale) || 100)) / 100;
  let mmPerPx = (printW * scale) / W;
  if (opts.fitToOnePage) mmPerPx = Math.min(mmPerPx, printH / H);
  const contentW = W * mmPerPx;
  const x = margin + (printW - contentW) / 2;
  const sliceMax = Math.floor(printH / mmPerPx);

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  let start = 0;
  while (start < H) {
    let end = Math.min(H, start + sliceMax);
    // Allow a few pixels of overflow on the last page rather than adding a blank page
    if (H - end > 0 && H - end <= 6) end = H;
    if (end < H && ctx) end = findPageBreak(ctx, W, start, end);
    plan.pages.push({ sy: start, sh: end - start, x, y: margin, w: contentW, h: (end - start) * mmPerPx });
    start = end;
    if (opts.fitToOnePage) break;
  }
  return plan;
}

/** Builds the PDF for a rendered canvas. */
export function layoutCanvasToPdf(canvas, options = {}) {
  const plan = planCanvasPages(canvas, options);
  const pdf = new jsPDF({ orientation: plan.opts.orientation, unit: 'mm', format: plan.opts.format });
  plan.pages.forEach((p, i) => {
    const slice = document.createElement('canvas');
    slice.width = canvas.width;
    slice.height = p.sh;
    const sctx = slice.getContext('2d');
    sctx.fillStyle = '#ffffff';
    sctx.fillRect(0, 0, slice.width, p.sh);
    sctx.drawImage(canvas, 0, p.sy, canvas.width, p.sh, 0, 0, canvas.width, p.sh);
    if (i > 0) pdf.addPage();
    pdf.addImage(slice.toDataURL('image/jpeg', 0.95), 'JPEG', p.x, p.y, p.w, p.h);
  });
  return pdf;
}

/** Small images of each page, for the dialog's preview. */
export function renderCanvasPagePreviews(canvas, options = {}, widthPx = 560) {
  const plan = planCanvasPages(canvas, options);
  const k = widthPx / plan.pageW;
  return plan.pages.map((p) => {
    const page = document.createElement('canvas');
    page.width = widthPx;
    page.height = Math.round(plan.pageH * k);
    const ctx = page.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, page.width, page.height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(canvas, 0, p.sy, canvas.width, p.sh, p.x * k, p.y * k, p.w * k, p.h * k);
    return { src: page.toDataURL('image/jpeg', 0.85), width: page.width, height: page.height };
  });
}

/**
 * Opens the PDF options dialog for a document already rendered to a canvas.
 * Resolves true when the file was downloaded, false when the user cancelled.
 */
export async function canvasToPdfDownload(canvas, filename, opts = {}) {
  const { askOptions = true, title, kind = 'document', ...layout } = opts;
  if (!askOptions) {
    layoutCanvasToPdf(canvas, layout).save(pdfFilename(filename));
    return true;
  }
  const { openPdfExportDialog } = await import('../components/ui/PdfExportDialog');
  return openPdfExportDialog({
    kind,
    title,
    filename,
    defaults: layout,
    build: (o) => layoutCanvasToPdf(canvas, o),
    renderPreview: (o) => renderCanvasPagePreviews(canvas, o),
  });
}

/**
 * Saves a file export returned by the API (axios response with responseType 'blob').
 * A PDF export that arrives as HTML is turned into a real PDF through the
 * options dialog; anything else is saved as it is.
 * Resolves true when saved, false when the user cancelled the PDF dialog.
 */
export async function saveExportResponse(res, filename, { title } = {}) {
  const contentType = String(res.headers?.['content-type'] || '');
  const isPdf = /\.pdf$/i.test(filename);
  if (isPdf && contentType.includes('text/html')) {
    const html = typeof res.data === 'string' ? res.data : await res.data.text();
    return htmlStringToPdfDownload(html, filename, { title });
  }
  const blob = res.data instanceof Blob ? res.data : new Blob([res.data], { type: contentType });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  return true;
}

/**
 * Renders an HTML string and downloads it as a PDF, after the user has chosen
 * the page options in the dialog. Older options (format, fitToOnePage) are
 * used as the dialog's starting values.
 * Resolves true when downloaded, false when cancelled.
 */
export async function htmlStringToPdfDownload(htmlString, filename, opts = {}) {
  // letterScale is accepted for older callers but has no effect
  const { letterScale, ...rest } = opts;
  const canvas = await rasterizeHtml(htmlString);
  return canvasToPdfDownload(canvas, filename, rest);
}
