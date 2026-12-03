// Add posts to Google Calendar (link) or Apple Calendar (.ics file, also works with Outlook).
// Times in SpiderBytes are campus time, so every event is pinned to America/New_York.

const TZ = 'America/New_York';
const pad = n => String(n).padStart(2, '0');

// Turn a post into { title, allDay, start, end, about, location, link } with dates as wall clock parts.
export function calEvent(p) {
  let date = '', time = '', title = p.title;
  if (p.eventDate) { date = p.eventDate; time = p.eventTime; }
  else if (p.dueDate) { date = p.dueDate; title = 'Due: ' + p.title; }
  if (!date) return null;
  const [y, m, d] = date.split('-').map(Number);
  let start, end;
  if (time) {
    const [h, mi] = time.split(':').map(Number);
    start = new Date(Date.UTC(y, m - 1, d, h, mi));
    end = new Date(start.getTime() + 60 * 60 * 1000); // SpiderBytes rarely lists an end, so assume an hour
  } else {
    start = new Date(Date.UTC(y, m - 1, d));
    end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  }
  return { id: String(p.id), title, allDay: !time, start, end, deadline: !p.eventDate, about: p.about || '', location: p.location || '', link: p.link || '' };
}

// The Date objects hold wall clock time in their UTC fields.
const dayStamp = t => t.getUTCFullYear() + pad(t.getUTCMonth() + 1) + pad(t.getUTCDate());
const timeStamp = t => dayStamp(t) + 'T' + pad(t.getUTCHours()) + pad(t.getUTCMinutes()) + '00';

function details(e) {
  return [e.about, e.link ? 'Link: ' + e.link : '', 'Saved from SpiderBytes+'].filter(Boolean).join('\n\n');
}

export function googleUrl(e) {
  const dates = e.allDay ? dayStamp(e.start) + '/' + dayStamp(e.end) : timeStamp(e.start) + '/' + timeStamp(e.end);
  const q = new URLSearchParams({ action: 'TEMPLATE', text: e.title, dates, details: details(e), location: e.location, ctz: TZ });
  return 'https://calendar.google.com/calendar/render?' + q.toString();
}

const icsText = s => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

// Lines longer than 75 bytes must be folded; folding by 60 characters stays safe for accented text.
function fold(line) {
  const out = [];
  for (let i = 0; i < line.length; i += 60) out.push((i ? ' ' : '') + line.slice(i, i + 60));
  return out.join('\r\n');
}

const VTIMEZONE = [
  'BEGIN:VTIMEZONE', 'TZID:' + TZ,
  'BEGIN:DAYLIGHT', 'TZOFFSETFROM:-0500', 'TZOFFSETTO:-0400', 'TZNAME:EDT', 'DTSTART:19700308T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU', 'END:DAYLIGHT',
  'BEGIN:STANDARD', 'TZOFFSETFROM:-0400', 'TZOFFSETTO:-0500', 'TZNAME:EST', 'DTSTART:19701101T020000', 'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU', 'END:STANDARD',
  'END:VTIMEZONE'
];

export function icsFile(events) {
  const now = new Date();
  const stamp = now.getUTCFullYear() + pad(now.getUTCMonth() + 1) + pad(now.getUTCDate()) + 'T' + pad(now.getUTCHours()) + pad(now.getUTCMinutes()) + pad(now.getUTCSeconds()) + 'Z';
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//SpiderBytes+//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', ...VTIMEZONE];
  for (const e of events) {
    lines.push('BEGIN:VEVENT', 'UID:' + e.id + '@spiderbytes-plus', 'DTSTAMP:' + stamp);
    if (e.allDay) lines.push('DTSTART;VALUE=DATE:' + dayStamp(e.start), 'DTEND;VALUE=DATE:' + dayStamp(e.end));
    else lines.push('DTSTART;TZID=' + TZ + ':' + timeStamp(e.start), 'DTEND;TZID=' + TZ + ':' + timeStamp(e.end));
    lines.push('SUMMARY:' + icsText(e.title));
    if (e.location) lines.push('LOCATION:' + icsText(e.location));
    lines.push('DESCRIPTION:' + icsText(details(e)));
    if (e.link) lines.push('URL:' + e.link);
    // A reminder: 30 minutes before an event, or the morning before a deadline.
    lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + icsText(e.title), 'TRIGGER:' + (e.allDay ? '-PT15H' : '-PT30M'), 'END:VALARM');
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

export function downloadIcs(filename, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/calendar;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'event';
