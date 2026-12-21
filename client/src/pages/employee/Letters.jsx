import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import api from '../../lib/api'
import { FiFileText, FiPrinter } from 'react-icons/fi'
import { absoluteMediaUrl } from '../../lib/media'
import { openLetterPrint } from '../../lib/letterDocument'
import { normalizeLetterSignatures } from '../../lib/letterSignatures'
import { buildCompanyFromSettings } from '../../lib/companyBranding'
import { useSiteBranding } from '../../hooks/useSiteBranding'

const typeColor = {
  offer: 'badge-blue',
  appointment: 'badge-green',
  confirmation: 'badge-purple',
  experience: 'badge-navy',
  salary: 'badge-yellow',
  service_agreement: 'badge-blue',
  internship: 'badge-purple',
  contract: 'badge-yellow',
  part_time: 'badge-navy',
  resignation: 'badge-red',
  custom: 'badge-gray',
}

function isHtml(s) {
  return typeof s === 'string' && /^\s*</.test(s)
}

export default function EmployeeLetters() {
  const { data, isLoading } = useQuery({
    queryKey: ['my-letters'],
    queryFn: () => api.get('/letters/my').then((r) => r.data),
  })
  const [printingId, setPrintingId] = useState(null)
  const { settings: siteSettings } = useSiteBranding()

  const letters = data?.letters || []
  // Same letterhead, signatures and seal as the admin's print, so both copies look identical
  const company = useMemo(() => {
    const co = buildCompanyFromSettings(siteSettings)
    return {
      ...co,
      logo: co.logoPath || co.logo ? absoluteMediaUrl(co.logoPath || co.logo) : '',
      footer: co.footer || co.address || '',
    }
  }, [siteSettings])

  const print = async (l) => {
    setPrintingId(l._id)
    try {
      let bodyHtml = l.content || ''
      let isFullHtml = Boolean(l.structuredData)
      if (l.type === 'custom' && l.structuredData) {
        // Letters made in the letter builder are rebuilt from their saved layout, like on the admin side
        const { generateLetterParts } = await import('../../components/admin/EnterpriseLetterBuilder')
        const sData = { ...l.structuredData, letterRef: l.letterRef || l.structuredData.letterRef }
        bodyHtml = generateLetterParts(sData, company, l.structuredData.sections || { header: true, from: false, to: true, info: true, body: true, signatures: true, footer: true }).full
        isFullHtml = true
      } else if (bodyHtml && typeof bodyHtml === 'string' && l.letterRef) {
        bodyHtml = bodyHtml.replace(/LTR-\d{4}-XXXX/g, l.letterRef).replace(/LTR-XXXX/g, l.letterRef)
      }
      await openLetterPrint({
        company,
        siteSettings,
        letterTitle: l.title,
        letterRef: l.letterRef,
        issuedDate: l.issuedDate,
        bodyHtml,
        signatures: normalizeLetterSignatures(l.signatures || {}, siteSettings),
        isFullHtml,
      })
    } catch {
      toast.error('Could not open the letter for printing')
    } finally {
      setPrintingId(null)
    }
  }

  return (
    <div className="erp-module space-y-6 animate-fade-in">
      <div className="page-header">
        <div>
          <h1 className="page-title">My letters</h1>
          <p className="page-subtitle">{letters.length} document{letters.length !== 1 ? 's' : ''} on file</p>
        </div>
      </div>

      {isLoading ? (
        <div className="text-center py-12">
          <div className="w-8 h-8 border-4 border-secondary/30 border-t-secondary rounded-full animate-spin mx-auto" />
        </div>
      ) : letters.length === 0 ? (
        <div className="card card-body text-center py-16 text-slate-400">
          <FiFileText size={40} className="mx-auto mb-2 opacity-30" />
          <p>No letters issued yet.</p>
          <p className="text-xs mt-1">Contact HR if you need an official letter.</p>
        </div>
      ) : (
        <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">
          {letters.map((l) => (
            <div key={l._id} className="finance-tx-card p-5 flex flex-col">
              <div className="flex items-start justify-between mb-3">
                <div className="w-10 h-10 rounded-xl bg-secondary/10 flex items-center justify-center">
                  <FiFileText className="text-secondary" size={18} />
                </div>
                <span className={`badge ${typeColor[l.type] || 'badge-gray'} capitalize`}>{String(l.type || 'letter').replace(/_/g, ' ')}</span>
              </div>
              <h3 className="font-bold text-primary font-heading text-sm leading-snug mb-1">{l.title}</h3>
              <p className="text-xs font-mono text-slate-400 mb-1">{l.letterRef || '—'}</p>
              <p className="text-xs text-slate-500 mb-4">
                Issued {l.issuedDate ? new Date(l.issuedDate).toLocaleDateString('en-LK', { day: 'numeric', month: 'long', year: 'numeric' }) : '—'}
              </p>
              {isHtml(l.content) ? (
                <div className="letter-pdf-prose text-xs text-slate-600 line-clamp-4 mb-4 border-t border-slate-100 pt-3" dangerouslySetInnerHTML={{ __html: l.content }} />
              ) : (
                <pre className="text-xs text-slate-600 line-clamp-4 whitespace-pre-wrap mb-4 border-t border-slate-100 pt-3">{l.content}</pre>
              )}
              <button type="button" onClick={() => print(l)} disabled={printingId === l._id} className="btn-outline btn-sm w-full justify-center gap-2 mt-auto">
                <FiPrinter size={14} /> {printingId === l._id ? 'Preparing…' : 'View / Print / Save as PDF'}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
