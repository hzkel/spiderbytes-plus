// Shared helpers for the public page and the admin page.
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

export const LIVE = Boolean(SUPABASE_URL && SUPABASE_KEY);

let client = null;
export async function supabase() {
  if (!LIVE) return null;
  if (!client) {
    const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm');
    client = createClient(SUPABASE_URL.trim(), SUPABASE_KEY.trim());
  }
  return client;
}

export const CATS = [
  { key: 'Campus Announcements', short: 'Campus', color: 'var(--campus)', desc: 'Announcements, jobs, programs and campus news' },
  { key: 'Academic Events', short: 'Academic', color: 'var(--academic)', desc: 'Talks, info sessions, seminars and scholarships' },
  { key: 'Cultural/Social Events', short: 'Social', color: 'var(--social)', desc: 'Concerts, exhibits, games and hangouts' },
  { key: 'Upcoming Meetings', short: 'Meetings', color: 'var(--meetings)', desc: 'Trainings, info tables and recruiters' }
];
export const catOf = name => CATS.find(c => c.key === name) || { key: name || 'Other', short: name || 'Other', color: 'var(--muted)' };

export const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Dates are kept as plain YYYY-MM-DD strings in campus time, so nothing shifts across time zones.
export const ymd = s => { const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); };
export const iso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
export const addDays = (s, n) => { const d = ymd(s); d.setDate(d.getDate() + n); return iso(d); };
export const todayIso = () => iso(new Date());
export const longDay = s => ymd(s).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
export const shortDay = s => ymd(s).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
export const clock = hhmm => { const [h, m] = hhmm.split(':').map(Number); return new Date(2000, 0, 1, h, m).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }); };

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
// "Due Oct 2" or "Sep 23" -> YYYY-MM-DD, using the issue date to pick the year.
export function textDate(text, issueDate) {
  const m = String(text || '').match(/([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2})/);
  if (!m) return '';
  const mon = MONTHS.indexOf(m[1].toLowerCase());
  if (mon < 0) return '';
  const base = ymd(issueDate);
  let d = new Date(base.getFullYear(), mon, Number(m[2]));
  if (d - base < -60 * 864e5) d = new Date(base.getFullYear() + 1, mon, Number(m[2]));
  return iso(d);
}

export const ICON = {
  when: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>',
  where: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.4"/></svg>'
};
