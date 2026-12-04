// SpiderBytes email parser: turns the plain text of one SpiderBytes email into posts.
// Same logic as the Apps Script version, so pasted and forwarded emails read the same way.

const MONTHS_ = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH_RX_ = '(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\\.?\\s+(\\d{1,2})(?!\\d)';
const STOP_ = new Set('a an the and or of to in on at for with by is are be this that it as from will you your our we all can if there'.split(' '));

/** Turns one SpiderBytes email body into a list of posts. */
export function parseSpiderBytes(text) {
  text = String(text || '').replace(/\r\n?/g, '\n').replace(/^>+ ?/gm, '');
  const footer = text.search(/For information about SpiderBytes/i);
  if (footer > -1) text = text.slice(0, footer);

  const marker = /^[ \t]*Message\s+(\d+)\s*\.{3,}\s*back to index[ \t]*$/gim;
  const marks = [];
  let m;
  while ((m = marker.exec(text))) marks.push({ id: m[1], start: m.index, end: marker.lastIndex });

  const events = [];
  marks.forEach((mk, i) => {
    const block = text.slice(mk.end, i + 1 < marks.length ? marks[i + 1].start : text.length);
    const ev = parseBlock_(mk.id, block);
    if (ev) events.push(ev);
  });
  return dedupe_(events);
}

function parseBlock_(id, block) {
  const lines = block.split('\n');
  const field = /^(From|To|Subject|Category|Location|EventDate|Cost|URL):[ \t]*(.*)$/i;
  const f = {};
  let i = 0;
  while (i < lines.length && !lines[i].trim()) i++;
  for (; i < lines.length; i++) {
    const fm = lines[i].match(field);
    if (fm) { f[fm[1].toLowerCase()] = fm[2].trim(); continue; }
    break;
  }
  const body = lines.slice(i).join('\n').trim();
  if (!f.subject) return null;

  const ev = {
    id: String(id),
    category: normalizeCategory_(f.category),
    title: f.subject.replace(/\s+/g, ' ').trim(),
    about: summarize_(body),
    when: '', whenKind: '', whenText: '',
    where: (f.location || '').trim(),
    link: safeLink_((f.url || (body.match(/https?:\/\/\S+/) || [''])[0]).replace(/[),.!]+$/, '')),
    _words: wordSet_(body)
  };

  const dt = parseEventDate_(f.eventdate);
  if (dt) {
    ev.when = dt;
    ev.whenKind = 'event';
  } else {
    const hay = f.subject + ' . ' + body;
    const due = hay.match(new RegExp('\\b(?:apply by|due(?: on| by)?|deadline(?: is)?|closes|until|by)\\s+' +
      '(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*\\.?,?\\s+)?' + MONTH_RX_, 'i'));
    const any = hay.match(new RegExp('\\b' + MONTH_RX_, 'i'));
    if (due) { ev.whenKind = 'deadline'; ev.whenText = 'Due ' + monthDay_(due[1], due[2]); }
    else if (any) { ev.whenKind = 'date'; ev.whenText = monthDay_(any[1], any[2]); }
  }
  return ev;
}

/** Only web links: a "javascript:" or other odd URL in a post is dropped. */
function safeLink_(url) {
  return /^https?:\/\//i.test(url) ? url : '';
}

/** "Thursday 24SEP2026 06:00 PM" -> "2026-09-24T18:00" */
function parseEventDate_(s) {
  const m = String(s || '').match(/(\d{1,2})([A-Za-z]{3})(\d{4})\s+(\d{1,2}):(\d{2})\s*([AP])M/i);
  if (!m) return '';
  const mon = MONTHS_.indexOf(m[2].toLowerCase()) + 1;
  if (!mon) return '';
  let h = Number(m[4]) % 12;
  if (m[6].toUpperCase() === 'P') h += 12;
  const p = n => String(n).padStart(2, '0');
  return m[3] + '-' + p(mon) + '-' + p(m[1]) + 'T' + p(h) + ':' + m[5];
}

function monthDay_(mon, day) {
  const name = mon.slice(0, 3);
  return name.charAt(0).toUpperCase() + name.slice(1).toLowerCase() + ' ' + Number(day);
}

function normalizeCategory_(c) {
  const s = String(c || '').toLowerCase();
  if (s.includes('campus')) return 'Campus Announcements';
  if (s.includes('academic')) return 'Academic Events';
  if (s.includes('cultural') || s.includes('social')) return 'Cultural/Social Events';
  if (s.includes('meeting')) return 'Upcoming Meetings';
  return c ? String(c).trim() : 'Other';
}

/** One or two opening sentences, links removed, about 140 to 300 characters. */
function summarize_(body) {
  const listItem = /^\s*([-•*▪●]|\d+[.)])\s+/;
  const timeOnly = /^[\d:\s\-–]+(?:[ap]\.?m\.?)?\s*$/i;
  const urlOnly = /^\s*(?:[\w ]+:\s*)?https?:\/\/\S+\s*$/i;
  const paragraphs = String(body).split(/\n\s*\n/).map(p => {
    const lines = p.split('\n').map(l => l.trim())
      .filter(l => l && !listItem.test(l) && !timeOnly.test(l) && !urlOnly.test(l));
    let text = lines.join(' ')
      .replace(/https?:\/\/\S+/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/\s+[-–—]\s*(?=[,.!?]|$)/g, '')
      .replace(/\s+([,.!?])/g, '$1')
      .trim()
      .replace(/:$/, '.');
    const short = lines.length > 0 && lines.every(l => l.length < 45);
    const schedule = short && (!/[.!?]$/.test(text) || /\|/.test(text) || /:$/.test(lines[lines.length - 1]));
    return { text, schedule };
  });

  let out = '';
  for (const p of paragraphs) {
    if (!p.text || p.schedule) continue;
    if (out && !/[.!?]$/.test(p.text)) continue;
    for (const s of p.text.split(/(?<=[.!?])\s+(?=["“A-Z])/)) {
      if (!out && /^(hello|hi|hey|greetings)\b/i.test(s) && s.length < 40) continue;
      if (out && out.length + s.length > 300) return finish_(out);
      out = out ? out + ' ' + s : s;
      if (out.length >= 140) return finish_(out);
    }
  }
  return finish_(out);
}

function finish_(s) {
  return s.length > 300 ? s.slice(0, 297).replace(/\s+\S*$/, '') + '…' : s;
}

function wordSet_(text) {
  return new Set((String(text).toLowerCase().match(/[a-z0-9']+/g) || []).filter(w => !STOP_.has(w)));
}

/** Drops reposts: same link, or same time and place, with 80% or more shared words. */
function dedupe_(events) {
  const kept = [];
  events.forEach(ev => {
    const dup = kept.some(k => {
      const sameSpot = (ev.link && ev.link === k.link) || (ev.when && ev.when === k.when && ev.where === k.where);
      if (!sameSpot) return false;
      let shared = 0;
      ev._words.forEach(w => { if (k._words.has(w)) shared++; });
      return shared / Math.max(1, Math.min(ev._words.size, k._words.size)) >= 0.8;
    });
    if (!dup) kept.push(ev);
  });
  return kept.map(ev => { const c = Object.assign({}, ev); delete c._words; return c; });
}
