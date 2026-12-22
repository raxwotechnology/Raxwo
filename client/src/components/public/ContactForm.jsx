import { useState } from 'react'
import { useForm } from 'react-hook-form'
import toast from 'react-hot-toast'
import { FiSend } from 'react-icons/fi'
import api from '../../lib/api'

const SUBJECTS = [
  'Gym Management ERP Software',
  'Mobile Shop ERP System',
  'Salon & Spa Management ERP',
  'Restaurant & Hotel POS ERP',
  'Hardware & Distribution ERP',
  'Custom Software Development',
  'Web & Mobile App Development',
  'E-Commerce & Online Store Solution',
  'UI/UX & Creative Studio Services',
  'Digital Marketing & Social Media Management',
  'Other Inquiry',
]

const labelCls = 'block text-[12px] leading-[16px] font-semibold uppercase tracking-[0.3px] text-[#1b1435]'
const fieldCls =
  'mt-[6px] w-full rounded-[12px] border border-[#deddee] bg-[#f5f5ff] px-[16px] py-[10px] text-[14px] leading-[20px] font-medium normal-case tracking-normal text-[#1b1435] placeholder:text-[#94a3b8] focus:outline-none focus:ring-2 focus:ring-[#006da8] transition-shadow'

/** "Send Us a Message" → "Send Us a " + accent "Message" (last word in the brand blue, like raxwo.lk). */
export function AccentTitle({ as: Tag = 'h3', text, className = '' }) {
  const words = String(text || '').trim().split(' ')
  const last = words.pop()
  return (
    <Tag className={`text-[28px] sm:text-[32px] font-bold leading-[1.3] tracking-normal text-[#1b1435] ${className}`}>
      {words.length ? `${words.join(' ')} ` : ''}
      <span className="text-[#38b6ff]">{last}</span>
    </Tag>
  )
}

export default function ContactForm({
  title = 'Send Us a Message',
  subtitle = 'Fill out the form and our engineering team will respond within 24 hours.',
  className = '',
}) {
  const [loading, setLoading] = useState(false)
  const { register, handleSubmit, reset, formState: { errors } } = useForm()

  const onSubmit = async (data) => {
    setLoading(true)
    try {
      await api.post('/contact', {
        name: data.name,
        email: data.email,
        phone: data.phone,
        subject: data.subject || 'General Inquiry / Let\'s Talk',
        message: data.message,
      })
      toast.success('Thank you! Your message has been sent successfully. We will get back to you shortly.')
      reset()
    } catch (error) {
      toast.error(error?.response?.data?.message || 'Failed to send message. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className={`min-w-0 rounded-[24px] border border-[#deddee] bg-white p-[24px] text-[#1b1435] tracking-normal shadow-xl sm:p-[32px] lg:flex lg:flex-col ${className}`}>
      {title && <AccentTitle text={title} />}
      {subtitle && <p className="mt-[12px] mb-[24px] text-[14px] font-medium leading-[25.2px] tracking-normal text-[#595959]">{subtitle}</p>}

      <form onSubmit={handleSubmit(onSubmit)} className="grid gap-[16px] sm:grid-cols-2 lg:flex-1 lg:content-between" noValidate>
        <label className={labelCls}>
          Full Name *
          <input
            {...register('name', { required: 'Name is required' })}
            placeholder="e.g. John Silva"
            autoComplete="name"
            className={fieldCls}
          />
          {errors.name && <span className="mt-[4px] block text-[12px] font-medium normal-case tracking-normal text-red-500">{errors.name.message}</span>}
        </label>

        <label className={labelCls}>
          Email Address *
          <input
            {...register('email', {
              required: 'Email is required',
              pattern: { value: /\S+@\S+\.\S+/, message: 'Invalid email address' },
            })}
            type="email"
            placeholder="you@company.com"
            autoComplete="email"
            className={fieldCls}
          />
          {errors.email && <span className="mt-[4px] block text-[12px] font-medium normal-case tracking-normal text-red-500">{errors.email.message}</span>}
        </label>

        <label className={labelCls}>
          Phone Number
          <input
            {...register('phone')}
            type="tel"
            placeholder="+94 77 123 4567"
            autoComplete="tel"
            className={fieldCls}
          />
        </label>

        <label className={`min-w-0 ${labelCls}`}>
          Subject / Interest
          <select {...register('subject')} className={`${fieldCls} cursor-pointer`}>
            {SUBJECTS.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>

        <label className={`${labelCls} sm:col-span-2`}>
          Project Requirements / Message *
          <textarea
            {...register('message', { required: 'Message is required' })}
            rows={4}
            placeholder="Tell us about your project requirements, goals, or timeline..."
            className={fieldCls}
          />
          {errors.message && <span className="mt-[4px] block text-[12px] font-medium normal-case tracking-normal text-red-500">{errors.message.message}</span>}
        </label>

        <button
          type="submit"
          disabled={loading}
          className="mt-[4px] flex w-full items-center justify-center gap-[8px] rounded-[12px] bg-[#0c0227] px-[16px] py-[12px] text-[16px] leading-[24px] font-bold tracking-normal text-white shadow-lg transition-opacity hover:bg-[#0c0227] hover:opacity-95 disabled:opacity-60 sm:col-span-2"
        >
          {loading ? (
            <span className="h-5 w-5 animate-spin rounded-full border-2 border-white border-t-transparent" />
          ) : (
            <>
              Send Message <FiSend size={17} />
            </>
          )}
        </button>
      </form>
    </div>
  )
}
