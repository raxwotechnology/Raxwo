/**
 * Server copy of client/src/lib/notificationLink.js: turns a notification link into the page
 * the recipient can actually open in their own portal (used for the button in notification emails).
 */
function resolveNotificationLink(link, role, id) {
  if (!link) {
    if (role === 'client') return id ? `/notifications/${id}` : '/notifications';
    return `/${role}/notifications/${id || ''}`;
  }

  if (role === 'client') {
    if (link.includes('/projects')) return '/my-projects';
    if (link.includes('/subscriptions')) return '/my-subscriptions';
    if (link.includes('/invoices') || link.includes('/payments') || link.includes('/financial')) return '/payments';
    if (link.includes('/messages')) return '/messages';
    if (link.includes('/notifications')) return id ? `/notifications/${id}` : '/notifications';
    if (link.includes('/booking') || link.includes('/meetings')) return '/meetings';
    if (link.startsWith('/admin') || link.includes('/signature-requests') || link.includes('/letters')) return '/my-dashboard';
    return link;
  }

  const portal = link.match(/^\/(admin|manager|developer|designer|marketing|employee)(?=\/|$)/);
  if (portal && portal[1] !== role) {
    const subPath = link.slice(portal[0].length);
    if (!subPath || subPath === '/') return `/${role}`;
    return `/${role}${subPath}`;
  }

  if (/^\/(messages|signature-requests|letters|work-logs|meetings)(\/|$|\?)/.test(link)) {
    return `/${role}${link}`;
  }

  if (link === '/notifications') {
    if (role === 'developer' || role === 'designer' || role === 'marketing') return `/${role}/notifications`;
    return `/${role}/notifications/${id || ''}`;
  }

  return link;
}

module.exports = { resolveNotificationLink };
