export function resolveNotificationLink(link, role, id) {
  if (!link) {
    if (role === 'client') return id ? `/notifications/${id}` : '/notifications'
    return `/${role}/notifications/${id || ''}`
  }

  // If role is client, map admin routes to client portal routes
  if (role === 'client') {
    if (link.includes('/projects')) return '/my-projects'
    if (link.includes('/subscriptions')) return '/my-subscriptions'
    if (link.includes('/invoices') || link.includes('/payments') || link.includes('/financial')) return '/payments'
    if (link.includes('/messages')) return '/messages'
    if (link.includes('/notifications')) return id ? `/notifications/${id}` : '/notifications'
    if (link.includes('/booking') || link.includes('/meetings')) return '/meetings'
    if (link.startsWith('/admin') || link.includes('/signature-requests') || link.includes('/letters')) return '/my-dashboard'
    return link
  }

  // Links written for another portal (/admin, /manager, /developer, /employee …) open the same page
  // in this user's own portal, e.g. a designer opening "/developer/work-logs" goes to "/designer/work-logs".
  const portal = link.match(/^\/(admin|manager|developer|designer|marketing|employee)(?=\/|$)/)
  if (portal && portal[1] !== role) {
    const subPath = link.slice(portal[0].length)
    if (!subPath || subPath === '/') return `/${role}`
    return `/${role}${subPath}`
  }

  // Bare staff page links ("/messages", "/signature-requests", "/letters", "/work-logs")
  if (/^\/(messages|signature-requests|letters|work-logs|meetings)(\/|$|\?)/.test(link)) {
    return `/${role}${link}`
  }

  if (link === '/notifications') {
    if (role === 'developer' || role === 'designer' || role === 'marketing') return `/${role}/notifications`
    return `/${role}/notifications/${id || ''}`
  }

  return link
}
