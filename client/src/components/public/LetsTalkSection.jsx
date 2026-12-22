import { useQuery } from '@tanstack/react-query'
import { FiMapPin, FiPhone, FiMail, FiGlobe } from 'react-icons/fi'
import api from '../../lib/api'
import ContactForm, { AccentTitle } from './ContactForm'

// Same details as the "Let's Talk" section on raxwo.lk; Site Settings values are used first when filled in.
const DEFAULTS = {
  company: 'Raxwo Pvt Ltd',
  phones: ['0743573333', '0783573333'],
  emails: ['contact@raxwo.net', 'raxwotechnology@gmail.com'],
  websites: ['raxwo.net', 'manage.raxwo.net'],
}

const splitList = (value) => String(value || '').split(/[\n,/]+/).map((s) => s.trim()).filter(Boolean)
// "https://www.raxwo.net/" and "raxwo.net" are the same site, so compare without scheme, www. and slashes
const hostOf = (url) => String(url || '').trim().replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/+$/, '').toLowerCase()

function InfoCard({ icon: Icon, label, children }) {
  return (
    <div className="flex items-center gap-[16px] rounded-[16px] border border-[#deddee] bg-white p-[16px] shadow-sm">
      <span className="grid h-[44px] w-[44px] shrink-0 place-items-center rounded-[12px] bg-[#edf7ff] text-[#006da8]">
        <Icon size={20} />
      </span>
      <div className="min-w-0">
        <p className="text-[12px] leading-[16px] font-medium uppercase tracking-[0.3px] text-[#595959]">{label}</p>
        {children}
      </div>
    </div>
  )
}

const linkCls = 'block break-words text-[14px] leading-[20px] font-semibold text-[#1b1435] hover:underline'

export default function LetsTalkSection({ id = 'lets-talk', className = '' }) {
  const { data: siteData } = useQuery({
    queryKey: ['site-settings-public'],
    queryFn: () => api.get('/site-settings').then((r) => r.data),
    staleTime: 5 * 60 * 1000,
  })
  const s = siteData?.settings || {}

  const company = s.siteName || DEFAULTS.company
  const phones = splitList(s.contactPhone).length ? splitList(s.contactPhone) : DEFAULTS.phones
  const emails = splitList(s.contactEmail).length ? splitList(s.contactEmail) : DEFAULTS.emails
  const websites = [...new Set([hostOf(s.websiteUrl), ...DEFAULTS.websites].filter(Boolean))].slice(0, 2)

  return (
    <section id={id} className={`bg-[#f5f7f9] px-[20px] py-[48px] text-[16px] leading-[24px] tracking-normal text-[#1b1435] sm:px-[40px] lg:px-[48px] ${className}`}>
      <div className="mx-auto grid max-w-[1320px] items-start gap-[32px] lg:grid-cols-[minmax(0,1fr)_minmax(0,2.1fr)] lg:items-stretch lg:gap-[40px]">
        <div>
          <AccentTitle as="h2" text="Let's Talk" />
          <p className="mt-[12px] mb-[24px] text-[14px] font-medium leading-[25.2px] tracking-normal text-[#595959]">
            Fill out the form and our team will respond within one business day.
          </p>

          <div className="space-y-[20px]">
            <InfoCard icon={FiMapPin} label="Company">
              <p className="text-[14px] leading-[20px] font-semibold">{company}</p>
            </InfoCard>
            <InfoCard icon={FiPhone} label="Phone">
              {phones.map((p) => (
                <a key={p} href={`tel:${p.replace(/[^\d+]/g, '')}`} className={linkCls}>{p}</a>
              ))}
            </InfoCard>
            <InfoCard icon={FiMail} label="Email">
              {emails.map((e) => (
                <a key={e} href={`mailto:${e}`} className={linkCls}>{e}</a>
              ))}
            </InfoCard>
            <InfoCard icon={FiGlobe} label="Global Website">
              {websites.map((w) => (
                <a key={w} href={`https://${w}`} target="_blank" rel="noopener noreferrer" className={linkCls}>{w}</a>
              ))}
            </InfoCard>
          </div>
        </div>

        <ContactForm />
      </div>
    </section>
  )
}
