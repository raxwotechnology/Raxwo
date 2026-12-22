/** Helpers for building safe filters from user input. */

/** Escape text so it can be used inside a RegExp as a plain search string. */
function escapeRegex(text) {
  return String(text ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Case-insensitive "contains" RegExp for a search box value (null when empty). */
function containsRegex(text) {
  const t = String(text ?? '').trim();
  return t ? new RegExp(escapeRegex(t.slice(0, 100)), 'i') : null;
}

/**
 * End of the day for a YYYY-MM-DD "to" date, so the whole day is included.
 * Full ISO timestamps are used as they are.
 */
function endOfDay(value) {
  if (!value) return null;
  const s = String(value);
  const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T23:59:59.999`) : new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Start of the day for a YYYY-MM-DD "from" date. */
function startOfDay(value) {
  if (!value) return null;
  const s = String(value);
  const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T00:00:00`) : new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Only keep http(s) links (blocks javascript:, data: and other schemes). */
function safeHttpUrl(url) {
  const s = String(url ?? '').trim();
  if (!s) return '';
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`;
  try {
    const u = new URL(withScheme);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : '';
  } catch {
    return '';
  }
}

/** Escape text for safe use inside HTML email bodies. */
function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

module.exports = { escapeRegex, containsRegex, startOfDay, endOfDay, safeHttpUrl, escapeHtml };
