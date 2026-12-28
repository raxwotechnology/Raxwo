import { motion } from 'framer-motion'
import { useQuery } from '@tanstack/react-query'
import api from '../../lib/api'
import GoogleReviews from '../../components/public/GoogleReviews'
import LetsTalkSection from '../../components/public/LetsTalkSection'
import SEO from '../../components/common/SEO'

export default function Contact() {
  const { data: siteData } = useQuery({
    queryKey: ['site-settings-public'],
    queryFn: () => api.get('/site-settings').then((r) => r.data),
  })
  const settings = siteData?.settings || {}

  return (
    <div>
      <SEO
        title="Contact Us & Get a Free Quote | Raxwo Technology"
        description="Ready to scale your business with custom software? Contact Raxwo Technology for software development, ERP consulting, and cloud services in Sri Lanka."
        keywords="Contact Raxwo, Software Development Quote, Hire Developers Sri Lanka, IT Consultation Colombo"
        schema={{
          '@context': 'https://schema.org',
          '@type': 'ContactPage',
          name: 'Contact Raxwo Technology',
          description: 'Get in touch with Raxwo Technology for enterprise software engineering, consultations, and digital solutions.',
          mainEntity: {
            '@type': 'LocalBusiness',
            name: 'Raxwo Technology',
            telephone: settings?.contactPhone || '+94 77 000 0000',
            email: settings?.contactEmail || 'contact@raxwo.net',
            address: {
              '@type': 'PostalAddress',
              streetAddress: settings?.contactAddress || 'Weliweriya',
              addressCountry: 'LK'
            }
          }
        }}
      />
      <section className="bg-gradient-hero section-padding pt-32 relative overflow-hidden">
        <div className="absolute inset-0">
          <div className="absolute top-10 right-20 w-64 h-64 bg-secondary/15 rounded-full blur-3xl" />
        </div>
        <div className="container-max relative text-center">
          <motion.div 
            initial={{ opacity: 0, y: 50, scale: 0.95, filter: 'blur(10px)' }} 
            animate={{ opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' }} 
            transition={{ type: 'spring', stiffness: 100, damping: 20 }}
            className="flex flex-col items-center"
          >
            <motion.span 
              initial={{ opacity: 0, scale: 0.8 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ delay: 0.3, type: 'spring' }}
              className="badge bg-white/10 text-white border border-white/20 mb-6 shadow-xl px-4 py-2"
            >
              Get In Touch
            </motion.span>
            <motion.h1 
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.4 }}
              className="text-3xl lg:text-5xl font-bold text-white font-heading mb-6 tracking-tight drop-shadow-2xl"
            >
              Contact <span className="text-[#20b2f5]">Us</span>
            </motion.h1>
            <motion.p 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 0.6 }}
              className="text-white/80 max-w-2xl mx-auto text-lg md:text-xl leading-relaxed font-normal"
            >
              Ready to start your project? Get a free consultation and quote from our expert software engineering team.
            </motion.p>
          </motion.div>
        </div>
      </section>

      <LetsTalkSection id="contact-form" />

      {/* Google Reviews Section */}
      <GoogleReviews />
    </div>
  )
}

