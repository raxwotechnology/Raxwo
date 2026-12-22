import { useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import toast from 'react-hot-toast'
import { FiX, FiDownload, FiExternalLink, FiRotateCcw, FiFileText, FiLoader } from 'react-icons/fi'
import { PAPER_SIZES, MARGIN_PRESETS, DEFAULT_PDF_OPTIONS, pdfFilename } from '../../lib/pdfGenerator'

/**
 * PDF options dialog: adjust paper size, orientation, margins and content
 * before downloading, with a live preview of the real PDF.
 *
 * kind:
 *   'document' — rendered documents (quotations, invoices, letters, payslips…):
 *                content size + fit on one page
 *   'report'   — table reports: text size, columns, letterhead, report title
 */

const STORAGE_PREFIX = 'raxwo-pdf-options:'
const REMEMBERED_KEYS = {
  document: ['format', 'orientation', 'margin', 'scale'],
  report: ['format', 'orientation', 'margin', 'fontSize', 'showHeader'],
}
const BASE_OPTIONS = {
  document: { ...DEFAULT_PDF_OPTIONS },
  report: { format: 'a4', orientation: 'landscape', margin: 14, fontSize: 9, showHeader: true },
}
const REPORT_MARGINS = [
  { value: 8, label: 'Narrow' },
  { value: 14, label: 'Normal' },
  { value: 20, label: 'Wide' },
]

function readRemembered(kind) {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_PREFIX + kind) || '{}')
    const keys = REMEMBERED_KEYS[kind] || []
    return Object.fromEntries(Object.entries(saved).filter(([k]) => keys.includes(k)))
  } catch { return {} }
}

function remember(kind, opts) {
  try {
    const keys = REMEMBERED_KEYS[kind] || []
    localStorage.setItem(STORAGE_PREFIX + kind, JSON.stringify(Object.fromEntries(keys.map((k) => [k, opts[k]]))))
  } catch { /* storage full or blocked: nothing to do */ }
}

function Segmented({ value, options, onChange, cols = 4 }) {
  return (
    <div className={`grid gap-1.5 ${cols === 2 ? 'grid-cols-2' : cols === 3 ? 'grid-cols-3' : 'grid-cols-4'}`}>
      {options.map((o) => {
        const active = o.value === value
        return (
          <button
            key={String(o.value)}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(o.value)}
            className={`rounded-lg border px-2 py-1.5 text-xs font-semibold transition-colors ${active
              ? 'border-sky-500 bg-sky-50 text-sky-700'
              : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50'}`}
          >
            {o.label}
            {o.sub && <span className={`block text-[10px] font-normal ${active ? 'text-sky-600' : 'text-slate-400'}`}>{o.sub}</span>}
          </button>
        )
      })}
    </div>
  )
}

function Section({ label, hint, children }) {
  return (
    <div>
      <div className="flex items-baseline justify-between mb-1.5">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{label}</p>
        {hint && <span className="text-xs font-semibold text-slate-700 tabular-nums">{hint}</span>}
      </div>
      {children}
    </div>
  )
}

function Toggle({ checked, onChange, label, description }) {
  return (
    <label className="flex items-start gap-3 cursor-pointer select-none">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => onChange(!checked)}
        className={`mt-0.5 relative inline-flex h-5 w-9 shrink-0 rounded-full transition-colors ${checked ? 'bg-sky-500' : 'bg-slate-300'}`}
      >
        <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-4' : 'translate-x-0.5'}`} />
      </button>
      <span className="min-w-0">
        <span className="block text-sm font-medium text-slate-700">{label}</span>
        {description && <span className="block text-xs text-slate-400">{description}</span>}
      </span>
    </label>
  )
}

// Whether the browser can show a PDF inside the page (false on phones and some settings)
const CAN_SHOW_PDF = typeof navigator !== 'undefined' && navigator.pdfViewerEnabled === true

function PdfExportDialog({ kind = 'document', title, filename, defaults = {}, columns = [], build, renderPreview, onDone }) {
  const initial = useMemo(() => {
    const base = { ...BASE_OPTIONS[kind], ...readRemembered(kind), ...defaults }
    if (kind === 'report') {
      base.columns = base.columns || columns.map((_, i) => i)
      base.reportTitle = base.reportTitle ?? title ?? 'Report'
    }
    return base
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const [opts, setOpts] = useState(initial)
  const [name, setName] = useState(String(filename || title || 'document').replace(/\.pdf$/i, ''))
  // images: drawn page previews (documents); url: the real PDF (reports)
  const [preview, setPreview] = useState({ images: null, url: null, pages: 0, loading: true, error: null })
  const [downloading, setDownloading] = useState(false)
  const lastDoc = useRef({ key: null, doc: null })
  const urlRef = useRef(null)
  const reqId = useRef(0)
  const downloadBtn = useRef(null)

  const set = (patch) => setOpts((o) => ({ ...o, ...patch }))
  const optsKey = JSON.stringify(opts)

  // Rebuild the preview shortly after the options stop changing
  useEffect(() => {
    const id = ++reqId.current
    setPreview((p) => ({ ...p, loading: true, error: null }))
    const t = setTimeout(async () => {
      try {
        if (renderPreview) {
          const images = await renderPreview(opts)
          if (id !== reqId.current) return
          setPreview({ images, url: null, pages: images.length, loading: false, error: null })
          return
        }
        const doc = await build(opts)
        if (id !== reqId.current) return
        lastDoc.current = { key: optsKey, doc }
        const url = URL.createObjectURL(doc.output('blob'))
        if (urlRef.current) URL.revokeObjectURL(urlRef.current)
        urlRef.current = url
        setPreview({ images: null, url, pages: doc.getNumberOfPages(), loading: false, error: null })
      } catch (e) {
        console.error('[pdf] preview failed:', e)
        if (id === reqId.current) setPreview((p) => ({ ...p, loading: false, error: 'Could not build the preview' }))
      }
    }, 300)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [optsKey])

  useEffect(() => () => { if (urlRef.current) URL.revokeObjectURL(urlRef.current) }, [])

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !downloading) onDone(false) }
    document.addEventListener('keydown', onKey)
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    downloadBtn.current?.focus()
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = prevOverflow
    }
  }, [downloading, onDone])

  const download = async () => {
    if (kind === 'report' && columns.length > 0 && !opts.columns?.length) { toast.error('Select at least one column'); return }
    setDownloading(true)
    try {
      const doc = lastDoc.current.key === optsKey && lastDoc.current.doc ? lastDoc.current.doc : await build(opts)
      doc.save(pdfFilename(name, 'document'))
      remember(kind, opts)
      onDone(true)
    } catch (e) {
      console.error('[pdf] download failed:', e)
      toast.error('Could not create the PDF')
      setDownloading(false)
    }
  }

  const reset = () => setOpts({
    ...BASE_OPTIONS[kind],
    ...defaults,
    ...(kind === 'report' ? { columns: columns.map((_, i) => i), reportTitle: title || 'Report' } : {}),
  })

  const paperLabel = PAPER_SIZES.find((p) => p.value === opts.format)?.label || opts.format
  const toggleColumn = (i) => {
    const cur = opts.columns || []
    set({ columns: cur.includes(i) ? cur.filter((c) => c !== i) : [...cur, i].sort((a, b) => a - b) })
  }

  return (
    <div className="fixed inset-0 z-[100000] flex items-center justify-center bg-slate-900/60 p-2 sm:p-4" role="dialog" aria-modal="true" aria-label="Download PDF">
      <div className="flex h-full max-h-[94vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-red-50 text-red-600"><FiFileText size={17} /></div>
            <div className="min-w-0">
              <h3 className="text-base font-bold text-slate-900">Download PDF</h3>
              <p className="truncate text-xs text-slate-500">{title || 'Adjust the page, check the preview, then download'}</p>
            </div>
          </div>
          <button type="button" onClick={() => onDone(false)} disabled={downloading} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" aria-label="Close">
            <FiX size={18} />
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col-reverse lg:flex-row">
          {/* Preview */}
          <div className="relative min-h-[260px] flex-1 bg-slate-100">
            {preview.images && (
              <div className="absolute inset-0 overflow-y-auto p-4 sm:p-6" aria-label="PDF preview">
                <div className="mx-auto flex max-w-[560px] flex-col items-center gap-5">
                  {preview.images.map((img, i) => (
                    <figure key={i} className="w-full">
                      <img
                        src={img.src}
                        alt={`Page ${i + 1} of ${preview.images.length}`}
                        style={{ aspectRatio: `${img.width} / ${img.height}` }}
                        className="w-full bg-white shadow-md ring-1 ring-slate-200"
                      />
                      <figcaption className="mt-1.5 text-center text-[11px] text-slate-400">Page {i + 1} of {preview.images.length}</figcaption>
                    </figure>
                  ))}
                </div>
              </div>
            )}
            {preview.url && CAN_SHOW_PDF && (
              <iframe
                key={preview.url}
                title="PDF preview"
                src={`${preview.url}#toolbar=0&navpanes=0&view=FitH`}
                className="h-full w-full border-0"
              />
            )}
            {preview.url && !CAN_SHOW_PDF && (
              <div className="absolute inset-0 flex items-center justify-center p-6" aria-label="PDF preview">
                <div className="max-w-xs rounded-2xl bg-white p-6 text-center shadow-sm ring-1 ring-slate-200">
                  <FiFileText size={28} className="mx-auto mb-3 text-red-500" />
                  <p className="text-sm font-semibold text-slate-800">{preview.pages} page{preview.pages === 1 ? '' : 's'} ready</p>
                  <p className="mt-1 text-xs text-slate-500">This browser can't show the PDF here. Open it in a new tab to check it before downloading.</p>
                  <a href={preview.url} target="_blank" rel="noreferrer" className="btn-outline btn-sm mt-4 inline-flex items-center gap-1.5">
                    <FiExternalLink size={13} /> Open preview
                  </a>
                </div>
              </div>
            )}
            {preview.loading && (
              <div className="absolute inset-0 flex items-center justify-center bg-slate-100/70">
                <span className="flex items-center gap-2 rounded-full bg-white px-4 py-2 text-sm font-medium text-slate-600 shadow">
                  <FiLoader className="animate-spin" size={15} /> Updating preview…
                </span>
              </div>
            )}
            {preview.error && !preview.loading && (
              <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-red-600">{preview.error}</div>
            )}
          </div>

          {/* Settings */}
          <div className="max-h-[48vh] w-full shrink-0 space-y-5 overflow-y-auto border-b border-slate-200 p-5 lg:max-h-none lg:w-80 lg:border-b-0 lg:border-l">
            <Section label="File name">
              <div className="flex items-center rounded-lg border border-slate-200 focus-within:border-sky-500 focus-within:ring-2 focus-within:ring-sky-100">
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="min-w-0 flex-1 rounded-lg border-0 bg-transparent px-3 py-2 text-sm text-slate-800 outline-none"
                  aria-label="File name"
                />
                <span className="pr-3 text-xs text-slate-400">.pdf</span>
              </div>
            </Section>

            {kind === 'report' && (
              <Section label="Report title">
                <input
                  value={opts.reportTitle || ''}
                  onChange={(e) => set({ reportTitle: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-800 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-100"
                  aria-label="Report title"
                />
              </Section>
            )}

            <Section label="Paper size">
              <Segmented
                cols={2}
                value={opts.format}
                onChange={(format) => set({ format })}
                options={PAPER_SIZES.map((p) => ({ value: p.value, label: p.label, sub: p.size }))}
              />
            </Section>

            <Section label="Orientation">
              <Segmented
                cols={2}
                value={opts.orientation}
                onChange={(orientation) => set({ orientation })}
                options={[{ value: 'portrait', label: 'Portrait' }, { value: 'landscape', label: 'Landscape' }]}
              />
            </Section>

            <Section label="Margins">
              <Segmented
                cols={kind === 'report' ? 3 : 4}
                value={opts.margin}
                onChange={(margin) => set({ margin })}
                options={kind === 'report' ? REPORT_MARGINS : MARGIN_PRESETS}
              />
            </Section>

            {kind === 'document' && (
              <>
                <Section label="Content size" hint={`${opts.scale}%`}>
                  <input
                    type="range" min="50" max="100" step="5"
                    value={opts.scale}
                    disabled={opts.fitToOnePage}
                    onChange={(e) => set({ scale: Number(e.target.value) })}
                    className="w-full accent-sky-500 disabled:opacity-40"
                    aria-label="Content size"
                  />
                </Section>
                <Toggle
                  checked={!!opts.fitToOnePage}
                  onChange={(fitToOnePage) => set({ fitToOnePage })}
                  label="Fit on one page"
                  description="Shrink everything to fit a single page"
                />
              </>
            )}

            {kind === 'report' && (
              <>
                <Section label="Text size" hint={`${opts.fontSize} pt`}>
                  <input
                    type="range" min="6" max="12" step="0.5"
                    value={opts.fontSize}
                    onChange={(e) => set({ fontSize: Number(e.target.value) })}
                    className="w-full accent-sky-500"
                    aria-label="Text size"
                  />
                </Section>
                <Toggle
                  checked={!!opts.showHeader}
                  onChange={(showHeader) => set({ showHeader })}
                  label="Company letterhead"
                  description="Logo, name and contact details at the top"
                />
                {columns.length > 0 && (
                  <Section label="Columns" hint={`${opts.columns?.length || 0} of ${columns.length}`}>
                    <div className="mb-1.5 flex gap-3 text-xs">
                      <button type="button" className="font-medium text-sky-600 hover:underline" onClick={() => set({ columns: columns.map((_, i) => i) })}>Select all</button>
                      <button type="button" className="font-medium text-slate-500 hover:underline" onClick={() => set({ columns: [] })}>Clear</button>
                    </div>
                    <div className="space-y-1 rounded-lg border border-slate-200 p-2">
                      {columns.map((c, i) => (
                        <label key={`${c}-${i}`} className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-sm text-slate-700 hover:bg-slate-50">
                          <input type="checkbox" className="accent-sky-500" checked={opts.columns?.includes(i) || false} onChange={() => toggleColumn(i)} />
                          <span className="truncate">{c || `Column ${i + 1}`}</span>
                        </label>
                      ))}
                    </div>
                  </Section>
                )}
              </>
            )}

            <button type="button" onClick={reset} className="flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-700">
              <FiRotateCcw size={12} /> Reset to defaults
            </button>
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50/60 px-5 py-3">
          <div className="flex items-center gap-3 text-xs text-slate-500">
            <span>
              {preview.pages ? `${preview.pages} page${preview.pages === 1 ? '' : 's'}` : '—'} · {paperLabel} {opts.orientation}
            </span>
            {preview.url && (
              <a href={preview.url} target="_blank" rel="noreferrer" className="flex items-center gap-1 font-medium text-sky-600 hover:underline">
                <FiExternalLink size={12} /> Open preview
              </a>
            )}
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={() => onDone(false)} disabled={downloading} className="btn-ghost btn-sm">Cancel</button>
            <button
              ref={downloadBtn}
              type="button"
              onClick={download}
              disabled={downloading || (kind === 'report' && columns.length > 0 && !opts.columns?.length)}
              className="flex items-center gap-1.5 rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-red-700 disabled:opacity-50"
            >
              {downloading ? <FiLoader className="animate-spin" size={14} /> : <FiDownload size={14} />}
              Download PDF
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

/**
 * Opens the dialog. `build(options)` must return (or resolve to) a jsPDF document.
 * Resolves true when the PDF was downloaded, false when cancelled.
 */
export function openPdfExportDialog(config) {
  // Any "Generating PDF…" toast would sit on top of the dialog
  toast.dismiss()
  return new Promise((resolve) => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    const onDone = (result) => {
      setTimeout(() => {
        root.unmount()
        host.remove()
      }, 0)
      resolve(result)
    }
    root.render(<PdfExportDialog {...config} onDone={onDone} />)
  })
}

export default PdfExportDialog
