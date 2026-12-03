// SpiderBytes+ assistant: a chat helper that runs entirely in the browser.
// It has two parts:
//   1. createBrain() makes the "brain". brain.answer(question, ctx) reads a question,
//      works out what the student wants, and returns { text, posts, actions, suggestions }.
//      It remembers the conversation, so follow ups like "what about tomorrow?" or
//      "where is the second one?" work. It never touches the page, so it is easy to test.
//   2. initAssistant(api) builds the chat window and shows those answers.
// It only ever answers from the posts on the site. If something is not in the posts,
// it says so instead of guessing.
// To teach it something new, add words to TOPICS or SPELLING, or an entry to HELP.

import { CATS, catOf, esc, ymd, addDays, ICON } from './shared.js';

/* ---------- Words it understands ---------- */

// Topic groups: if a word from `ask` is in the question,
// a post must contain at least one word from `find`.
const TOPICS = [
  { name: 'food', ask: ['food', 'eat', 'eating', 'hungry', 'snack', 'snacks', 'pizza', 'dinner', 'lunch', 'breakfast', 'cookies', 'refreshments', 'meal', 'meals'],
    find: ['food*', 'pizza', 'dinner', 'lunch', 'breakfast', 'cookie*', 'snack*', 'refreshment*', 'served', 'quesadilla*', 'smoothie*', 'tailgate', 'milkshake*', 'dining'] },
  { name: 'free things', ask: ['free'], find: ['free'] },
  { name: 'jobs and internships', ask: ['job', 'jobs', 'internship', 'internships', 'intern', 'hiring', 'career', 'careers', 'recruiter', 'recruiting', 'work', 'employment', 'paid'],
    find: ['job*', 'internship*', 'hiring', 'career*', 'recruit*', 'full-time', 'fellows', 'tour guide*'] },
  { name: 'study abroad', ask: ['abroad', 'travel', 'international', 'overseas'], find: ['abroad', 'international', 'gilman', 'trip*'] },
  { name: 'scholarships and fellowships', ask: ['scholarship', 'scholarships', 'fellowship', 'fellowships', 'funding', 'grant', 'grants', 'money'],
    find: ['scholarship*', 'fellowship*', 'fellows', 'grant*', 'funding', 'award*'] },
  { name: 'volunteering', ask: ['volunteer', 'volunteering', 'service', 'serve'], find: ['volunteer*', 'cce', 'civic', 'bonner', 'rethink waste'] },
  { name: 'art and museums', ask: ['art', 'arts', 'museum', 'museums', 'exhibit', 'exhibits', 'exhibition', 'gallery', 'artsy'], find: ['art', 'arts', 'museum*', 'exhibit*', 'gallery', 'galleries', 'harnett'] },
  { name: 'music and film', ask: ['music', 'concert', 'concerts', 'band', 'film', 'films', 'movie', 'movies', 'screening', 'performance', 'perform'],
    find: ['music*', 'concert*', 'band', 'ensemble*', 'orchestra', 'film*', 'screening*', 'movie*', 'cappella'] },
  { name: 'sports', ask: ['sports', 'sport', 'football', 'basketball', 'pickleball', 'athletics', 'tailgate'], find: ['football', 'stadium', 'pickleball', 'basketball', 'tailgate', 'spiders take on'] },
  { name: 'talks and lectures', ask: ['talk', 'talks', 'lecture', 'lectures', 'seminar', 'seminars', 'speaker', 'speakers', 'panel', 'workshop', 'workshops'],
    find: ['talk*', 'lecture*', 'seminar*', 'speaker*', 'workshop*', 'discussion*'] },
  { name: 'wellness', ask: ['wellness', 'wellbeing', 'relax', 'relaxing', 'stress', 'stressed', 'caps', 'mental', 'calm', 'chill'],
    find: ['caps', 'well-being', 'wellbeing', 'relax*', 'herbalism', 'grounding', 'be well'] },
  { name: 'clubs and organizations', ask: ['club', 'clubs', 'organization', 'organizations', 'rso', 'rsos', 'join'], find: ['organization*', 'rso', 'club*', 'join'] },
  { name: 'safety', ask: ['safety', 'safe', 'emergency', 'police', 'security'], find: ['emergency', 'police', 'urpd', 'threat*', 'safety', 'hazing'] },
  { name: 'science', ask: ['science', 'biology', 'bio', 'chemistry', 'research', 'stem'], find: ['biol*', 'science*', 'research*', 'quorum'] },
  { name: 'politics and government', ask: ['politics', 'political', 'government', 'policy', 'law', 'legislature'], find: ['government*', 'council*', 'assembly', 'politic*', 'policy', 'legislat*'] }
];

const CATEGORY_WORDS = {
  'Campus Announcements': ['campus', 'announcement', 'announcements', 'news'],
  'Academic Events': ['academic', 'academics', 'class', 'classes', 'educational'],
  'Cultural/Social Events': ['social', 'cultural', 'culture', 'hangout', 'party', 'parties'],
  'Upcoming Meetings': ['meeting', 'meetings', 'training', 'trainings', 'tabling']
};

// Common shortcuts and misspellings. Anything else close to a known word is fixed automatically.
const SPELLING = {
  tmrw: 'tomorrow', tmr: 'tomorrow', tmrrw: 'tomorrow', tomoro: 'tomorrow', tomorow: 'tomorrow', tommorow: 'tomorrow', tommorrow: 'tomorrow', '2morrow': 'tomorrow',
  tonite: 'tonight', '2nite': 'tonight', '2night': 'tonight', tnight: 'tonight', '2day': 'today', tday: 'today', tdy: 'today',
  wknd: 'weekend', wkend: 'weekend', wk: 'week',
  mon: 'monday', tue: 'tuesday', tues: 'tuesday', wed: 'wednesday', weds: 'wednesday', thu: 'thursday', thur: 'thursday', thurs: 'thursday', fri: 'friday', sat: 'saturday',
  pls: 'please', plz: 'please', u: 'you', r: 'are', ur: 'your', abt: 'about', smth: 'something', sth: 'something',
  hw: 'homework', bday: 'birthday', rn: 'now', evnt: 'event', evnts: 'events', ppl: 'people', govt: 'government', gov: 'government'
};

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const NUMBER_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const ORDINALS = { first: 0, '1st': 0, second: 1, '2nd': 1, third: 2, '3rd': 2, fourth: 3, '4th': 3, fifth: 4, '5th': 4, sixth: 5, seventh: 6, eighth: 7, last: -1 };

const STOP = new Set((('a about after again all also am an and another any anything are around as at be been before being but by can could did do does '
  + 'doing done during each else even event events ever every everything few for from get gets getting go going gonna got had has have having he her here hey '
  + 'hi how i if im in into is it its ive just know let lets like look looking lot lots make me might more most much my need next no not now of off on one ones '
  + 'only or other our out over please post posts really right see seem she should show so some something soon still stuff such tell than that thats the '
  + 'their them then there theres these they thing things this those through to too u up upcoming us very want wanna was way we were what whats when '
  + 'where which while who whos why will with would ya yall yeah yes yet you your youre happening coming list find everything kinda sorta maybe '
  + 'opportunity opportunities option options idea ideas good fun cool interesting nice today tonight tomorrow week weekend morning afternoon evening '
  + 'night noon due deadline deadlines apply application applications day days time times date dates info information details detail cost costs '
  + 'pm am oclock until til hour hours later earlier early late link sign signup register registration happen happens hosted host anyone people campus '
  + 'ive id youd going trying try tryna help helps going attend attending go many much count number total').split(' ')));

/* ---------- Small helpers ---------- */

const norm = s => String(s || '').toLowerCase().replace(/[’‘`]/g, "'").replace(/'/g, '');
const tokens = s => norm(s).replace(/[^a-z0-9#&+\-\/:\s]/g, ' ').replace(/[-\/:]/g, ' ').split(/\s+/).filter(Boolean);
const stem = w => (w.length > 4 && w.endsWith('ies') ? w.slice(0, -3) + 'y' : w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);
const textOf = p => norm([p.title, p.about, p.location, p.category].join(' '));
const titleOf = p => norm(p.title);
const reCache = new Map();
// Match from the start of a word: "art" finds "arts" and "artist" but not "start" or "department".
const has = (text, w) => {
  if (!reCache.has(w)) reCache.set(w, new RegExp('(^|[^a-z0-9])' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  return reCache.get(w).test(text);
};

// Topic words: "art" matches only the word art (or arts), "exhibit*" also matches exhibition.
const topicHit = (text, w) => w.endsWith('*') ? has(text, w.slice(0, -1)) : hasWord(text, w);
const wordCache = new Map();
const hasWord = (text, w) => {
  if (!wordCache.has(w)) wordCache.set(w, new RegExp('(^|[^a-z0-9])' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(s|es)?(?![a-z0-9])'));
  return wordCache.get(w).test(text);
};

// Damerau Levenshtein distance, for typo fixing.
function distance(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 9;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

const fmtTime = hhmm => { const [h, m] = hhmm.split(':').map(Number); return new Date(2000, 0, 1, h, m).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }); };
const fmtDay = (d, ref) => {
  const diff = Math.round((ymd(d) - ymd(ref)) / 864e5);
  if (diff === 0) return 'today';
  if (diff === 1) return 'tomorrow';
  return ymd(d).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
};
const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
const sortKey = p => (p.eventDate ? p.eventDate + 'T' + (p.eventTime || '23:59') : p.dueDate ? p.dueDate + 'T23:59' : '9999');
const byDate = list => [...list].sort((a, b) => sortKey(a).localeCompare(sortKey(b)));

function shortSummary(t) {
  const text = String(t || '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  const m = text.match(/^.{25,200}?[.!?](?=\s+[A-Z"“]|$)/);
  let out = m ? m[0] : text;
  if (out.length > 200) out = out.slice(0, 197).replace(/\s+\S*$/, '') + '…';
  return out;
}

/* ---------- How-to answers ---------- */

const HELP = [
  { test: /\b(how|where|can i|way to)\b.*\b(save|bookmark|keep track|favorite)\b|\bhow (does|do) saving\b/,
    text: 'Swipe a card to the right, tap Save on any card I show you, or tap Save inside a post. Everything you save lives in the Saved tab (the bookmark icon). Saved posts stay on this device only.',
    actions: [{ label: 'Open Saved', href: '#saved' }] },
  { test: /\b(calendar|google cal|gcal|apple cal|ical|ics|outlook|remind|reminder|reminders)\b/,
    text: 'Save the post first. Then in the Saved tab, or inside the post, tap Google to open Google Calendar, or Apple to download a calendar file that Apple Calendar and Outlook open. The file adds a reminder too. At the bottom of Saved you can add every saved post at once.',
    actions: [{ label: 'Open Saved', href: '#saved' }] },
  { test: /\b(swipe|swiping|undo|skipped|the cards|card stack)\b|\bhow (do|does) (the )?cards?\b/,
    text: 'In the swipe section, drag a card right to save it or left to skip it. The buttons under the cards do the same, the curved arrow undoes your last swipe, and tapping a card opens the full post.',
    actions: [{ label: 'Go to the cards', href: '#swipe' }] },
  { test: /\b(change|switch|pick|choose)\b.*\b(category|categories|first)\b|\bstart with\b/,
    text: 'Pick a category under "Start with" in the swipe section, and those posts come first. Everything else follows after.',
    actions: [{ label: 'Go to the cards', href: '#swipe' }] },
  { test: /\b(contact|feedback|bug|broken|not working|doesnt work|report|suggestion|who (made|built|runs|created|owns))\b/,
    text: 'Use the "Send a message" form at the bottom of the page. It goes to the person who runs SpiderBytes+, and if you add your email you can get a reply.',
    actions: [{ label: 'Send a message', href: '#contact' }] },
  { test: /\b(post|submit|add|list|advertise|promote)\b.*\b(my|our)\b.*\b(event|club|org|organization|announcement)\b/,
    text: 'Right now posts come from the official SpiderBytes email. Use the "Send a message" form and choose "A post I want listed" to ask for something to be added.',
    actions: [{ label: 'Send a message', href: '#contact' }] },
  { test: /\b(what is|whats|about|explain) (this site|this website|this app|spiderbytes\+?|spiderbytes plus|the site)\b|^what is this\b/,
    text: 'SpiderBytes+ takes the daily SpiderBytes email and sorts it: today\'s issue by category, events by day, and deadlines by due date. You can swipe, save, and add things to your calendar. It is unofficial and not run by the University.' },
  { test: /\b(how|where)\b.*\b(search|look up)\b/,
    text: 'Type in the "What are you looking for?" box near the top, or just ask me. I understand days, topics, categories, and post names.' },
  { test: /\b(is|are) (my|the) (data|info|information|saves?)\b.*\b(private|saved|stored|safe)\b|\bprivacy\b|\btrack(ing)? me\b/,
    text: 'Your saved posts and swipes are stored only in this browser, not on a server. The site does not ask for an account. If you send a message, only your email and message are stored, so you can get a reply.' },
  { test: /\bdark mode\b|\blight mode\b/,
    text: 'The site always uses the dark glass theme for now.' }
];

const SUGGESTIONS = ['What\'s on tonight?', 'Food this week', 'Deadlines coming up', 'Internships', 'How do I add to my calendar?'];
const OUT_OF_SCOPE = /\b(weather|forecast|president|homework|essay|grade|gpa|stock|bitcoin|recipe|joke|lyrics|translate|write me|code|password|wifi|parking ticket|dining hours|bus|shuttle schedule)\b/;

/* ---------- Understanding a question ---------- */

function vocabulary(posts) {
  const v = new Set([...DAYS, ...Object.values(SPELLING), 'tonight', 'tomorrow', 'today', 'weekend', 'week', 'morning', 'afternoon', 'evening',
    'deadline', 'deadlines', 'saved', 'calendar', 'events', 'happening', 'internship', 'scholarship', 'fellowship', 'volunteer',
    ...TOPICS.flatMap(t => t.ask), ...Object.values(CATEGORY_WORDS).flat()]);
  for (const p of posts) for (const w of tokens(p.title + ' ' + p.location)) if (w.length >= 4 && !/\d/.test(w)) v.add(w);
  return v;
}

// Fix shortcuts and typos: "thrusday" becomes "thursday", "internshp" becomes "internship".
function correct(ws, vocab) {
  const fixed = [];
  for (const w of ws) {
    if (SPELLING[w]) { fixed.push(SPELLING[w]); continue; }
    if (w.length < 4 || /\d/.test(w) || vocab.has(w) || STOP.has(w) || vocab.has(stem(w))) { fixed.push(w); continue; }
    let best = null, bestD = 9;
    for (const v of vocab) {
      if (v[0] !== w[0] && v[1] !== w[1]) continue;
      const d = distance(w, v);
      if (d < bestD || (d === bestD && best && Math.abs(v.length - w.length) < Math.abs(best.length - w.length))) { best = v; bestD = d; }
    }
    const limit = w.length <= 5 ? 1 : 2;
    fixed.push(best && bestD <= limit ? best : w);
  }
  return fixed;
}

function parseTime(text, ws, ref) {
  const t = { from: null, to: null, label: '', after: null, before: null };
  const set = (from, to, label) => Object.assign(t, { from, to, label });
  const dow = ymd(ref).getDay();
  const inDays = text.match(/\bin (\d+|one|two|three|four|five|six|seven) days?\b/);
  const md = text.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? (\d{1,2})(st|nd|rd|th)?\b/) || null;
  const slash = text.match(/\b(\d{1,2})\/(\d{1,2})\b/);
  const nth = text.match(/\b(?:the |on )(\d{1,2})(st|nd|rd|th)\b/);

  if (/\btonight\b|\bthis evening\b/.test(text)) { set(ref, ref, 'tonight'); t.after = '16:30'; }
  else if (/\bthis morning\b/.test(text)) { set(ref, ref, 'this morning'); t.before = '12:00'; }
  else if (/\bthis afternoon\b/.test(text)) { set(ref, ref, 'this afternoon'); t.after = '12:00'; t.before = '17:00'; }
  else if (/\btoday\b|\bright now\b|\brn\b/.test(text)) set(ref, ref, 'today');
  else if (/\bday after tomorrow\b/.test(text)) { const d = addDays(ref, 2); set(d, d, 'on ' + fmtDay(d, ref)); }
  else if (/\btomorrow\b/.test(text)) set(addDays(ref, 1), addDays(ref, 1), 'tomorrow');
  else if (inDays) { const n = NUMBER_WORDS[inDays[1]] || Number(inDays[1]); const d = addDays(ref, n); set(d, d, 'on ' + fmtDay(d, ref)); }
  else if (/\bweekend\b/.test(text)) {
    const sat = addDays(ref, dow === 0 ? -1 : (6 - dow) + (/\bnext weekend\b/.test(text) ? 7 : 0));
    set(dow === 0 && !/\bnext\b/.test(text) ? ref : sat, addDays(sat, 1), /\bnext weekend\b/.test(text) ? 'next weekend' : 'this weekend');
  }
  else if (/\bnext week\b/.test(text)) set(addDays(ref, 7 - dow), addDays(ref, 13 - dow), 'next week');
  else if (/\b(this|the) week\b|\bthis wk\b|\bweek\b/.test(text)) set(ref, addDays(ref, 6), 'this week');
  else if (/\bthis month\b/.test(text)) { const d = ymd(ref); const end = new Date(d.getFullYear(), d.getMonth() + 1, 0); set(ref, addDays(ref, Math.round((end - d) / 864e5)), 'this month'); }
  else if (md || slash || nth) {
    const d0 = ymd(ref);
    let month, day;
    if (md) { month = MONTHS.indexOf(md[1]); day = Number(md[2]); }
    else if (slash) { month = Number(slash[1]) - 1; day = Number(slash[2]); }
    else { month = d0.getMonth(); day = Number(nth[1]); if (day < d0.getDate()) month += 1; }
    let d = new Date(d0.getFullYear(), month, day);
    if (d < d0 && (d0 - d) / 864e5 > 60) d = new Date(d0.getFullYear() + 1, month, day);
    const iso = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    if (!isNaN(d)) set(iso, iso, 'on ' + fmtDay(iso, ref));
  } else {
    const day = DAYS.find(d => ws.includes(d));
    if (day) {
      let diff = (DAYS.indexOf(day) - dow + 7) % 7;
      if (/\bnext\b/.test(text) && diff < 7) diff += diff === 0 ? 7 : 0;
      const d = addDays(ref, diff);
      set(d, d, 'on ' + day[0].toUpperCase() + day.slice(1));
    }
  }
  // Parts of a day and clock times, which also work with a day: "friday afternoon", "after 5".
  if (!t.after && !t.before) {
    if (/\bmorning\b/.test(text)) { t.before = '12:00'; t.label += t.label ? ' morning' : 'in the morning'; }
    else if (/\bafternoon\b/.test(text)) { t.after = '12:00'; t.before = '17:00'; t.label += t.label ? ' afternoon' : 'in the afternoon'; }
    else if (/\b(evening|night)\b/.test(text) && !/\btonight\b/.test(text)) { t.after = '16:30'; t.label += t.label ? ' evening' : 'in the evening'; }
    else if (/\bat lunch\b|\blunchtime\b/.test(text)) { t.after = '11:00'; t.before = '14:00'; t.label += ' at lunchtime'; }
  }
  const clock = text.match(/\b(after|before|by|from) (\d{1,2})(?::(\d{2}))? ?(am|pm|a m|p m)?\b|\b(after|before) (noon|midnight)\b/);
  if (clock) {
    let hh, mm = 0;
    if (clock[6]) hh = clock[6] === 'noon' ? 12 : 0;
    else { hh = Number(clock[2]); mm = Number(clock[3] || 0); const ap = (clock[4] || '').replace(' ', ''); if (ap === 'pm' && hh < 12) hh += 12; if (ap === 'am' && hh === 12) hh = 0; if (!ap && hh >= 1 && hh <= 7) hh += 12; }
    const v = String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0');
    const word = clock[1] || clock[5];
    if (word === 'after' || word === 'from') { t.after = v; t.label = (t.label ? t.label + ' ' : '') + 'after ' + fmtTime(v); }
    else { t.before = v; t.label = (t.label ? t.label + ' ' : '') + 'before ' + fmtTime(v); }
    if (!t.from) set(ref, addDays(ref, 6), t.label + ' this week');
  }
  return t;
}

function understand(question, ctx) {
  const raw = norm(question).trim();
  const vocab = vocabulary(ctx.posts);
  const ws = correct(tokens(raw), vocab);
  const text = ws.join(' ');
  const time = parseTime(text + ' | ' + raw, ws, ctx.ref);
  const negate = new Set();
  ws.forEach((w, i) => { if (/^(not|no|except|without|exclude|excluding|skip|minus)$/.test(w)) for (let k = i + 1; k <= i + 2 && k < ws.length; k++) negate.add(k); });
  const catsIn = [], catsOut = [];
  for (const [k, list] of Object.entries(CATEGORY_WORDS)) {
    ws.forEach((w, i) => { if (list.includes(w)) (negate.has(i) ? catsOut : catsIn).push(k); });
  }
  const topicsIn = [], topicsOut = [];
  for (const t of TOPICS) ws.forEach((w, i) => { if (t.ask.includes(w) && !topicsIn.includes(t) && !topicsOut.includes(t)) (negate.has(i) ? topicsOut : topicsIn).push(t); });
  // "free food" means food: most food posts never say the word free.
  if (topicsIn.some(t => t.name === 'food')) { const i = topicsIn.findIndex(t => t.name === 'free things'); if (i >= 0) topicsIn.splice(i, 1); }
  const deadlines = /\b(due|deadlines?|apply|applications?|applying|sign ?ups?|register|registration|closes?|closing|expire)\b/.test(text);
  const timeWords = new Set([...DAYS, ...MONTHS, 'january', 'february', 'march', 'april', 'june', 'july', 'august', 'september', 'sept', 'october', 'november', 'december', 'morning', 'afternoon', 'evening', 'night', 'noon', 'midnight', 'lunch', 'lunchtime', 'month', 'next', 'last', 'after', 'before', ...Object.keys(NUMBER_WORDS)]);
  const used = new Set([...timeWords, ...Object.values(CATEGORY_WORDS).flat(), ...topicsIn.flatMap(t => t.ask), ...topicsOut.flatMap(t => t.ask)]);
  const keywords = [...new Set(ws.filter((w, i) => w.length >= 3 && !/^\d+(st|nd|rd|th)?$/.test(w) && !STOP.has(w) && !used.has(w) && !negate.has(i) && !/^(st|nd|rd|th|not|without|except)$/.test(w)).map(stem))];
  // Every meaningful word, used to recognise post names like "family weekend concert".
  const lookup = [...new Set(ws.filter(w => w.length >= 3 && !STOP.has(w) && !timeWords.has(w) && !Object.values(CATEGORY_WORDS).flat().includes(w) && !/^\d+$/.test(w) && !/^(not|without|except)$/.test(w)).map(stem))];
  return { raw, ws, text, time, catsIn: [...new Set(catsIn)], catsOut: [...new Set(catsOut)], topicsIn, topicsOut, deadlines, keywords, lookup };
}

/* ---------- Finding posts ---------- */

// Posts that still matter: upcoming events and deadlines, plus undated posts from the latest issue.
const livePosts = ({ posts, ref, latest }) =>
  posts.filter(p => (p.eventDate && p.eventDate >= ref) || (p.dueDate && p.dueDate >= ref) || (!p.eventDate && !p.dueDate && p.issue_date === latest));

function applyFilters(pool, f) {
  let out = pool;
  if (f.deadlines) out = out.filter(p => p.dueDate);
  if (f.time && f.time.from) {
    out = out.filter(p => {
      const d = p.eventDate || p.dueDate;
      if (!d || d < f.time.from || d > f.time.to) return false;
      if (p.eventDate && p.eventTime) {
        if (f.time.after && p.eventTime < f.time.after) return false;
        if (f.time.before && p.eventTime >= f.time.before) return false;
      } else if ((f.time.after || f.time.before) && !p.dueDate) return false;
      return true;
    });
  } else if (f.time && (f.time.after || f.time.before)) {
    out = out.filter(p => p.eventTime && (!f.time.after || p.eventTime >= f.time.after) && (!f.time.before || p.eventTime < f.time.before));
  }
  if (f.catsIn && f.catsIn.length) out = out.filter(p => f.catsIn.includes(p.category));
  if (f.catsOut && f.catsOut.length) out = out.filter(p => !f.catsOut.includes(p.category));
  for (const t of f.topicsIn || []) out = out.filter(p => t.find.some(w => topicHit(textOf(p), w)));
  for (const t of f.topicsOut || []) out = out.filter(p => !t.find.some(w => topicHit(textOf(p), w)));
  if (f.keywords && f.keywords.length) {
    const scored = out.map(p => ({ p, score: f.keywords.filter(k => has(textOf(p), k)).length + f.keywords.filter(k => has(titleOf(p), k)).length * .5 }));
    const best = Math.max(0, ...scored.map(x => x.score));
    // Keywords narrow the list. If none match, return nothing rather than everything.
    out = best > 0 ? scored.filter(x => x.score > 0 && x.score >= best - .5).sort((a, b) => b.score - a.score).map(x => x.p) : [];
    // "events at harnett": posts held there beat posts that only mention it.
    if (f.place) {
      const there = out.filter(p => f.keywords.some(k => has(norm(p.location), k)));
      if (there.length) out = there;
    }
  }
  return out;
}

// Which single post is the question about? Used for "when is chopped" and similar.
function matchTitles(q, posts) {
  const words = (q.lookup || q.keywords).filter(w => w.length >= 3);
  if (!words.length) return [];
  const titleWordCount = new Map();
  for (const p of posts) for (const w of new Set(tokens(p.title).map(stem))) titleWordCount.set(w, (titleWordCount.get(w) || 0) + 1);
  const scored = posts.map(p => {
    const tw = new Set(tokens(p.title).map(stem));
    let score = 0;
    for (const w of words) {
      if (tw.has(w)) { const n = titleWordCount.get(w); score += n === 1 ? 3 : n === 2 ? 1.5 : 1; }
      else if (w.length >= 4 && [...tw].some(t => t.startsWith(w) || (t.length >= 5 && w.startsWith(t)))) score += 1;
      else if (has(norm(p.location), w)) score += .5;
    }
    return { p, score };
  }).filter(x => x.score >= 1).sort((a, b) => b.score - a.score);
  if (!scored.length) return [];
  const top = scored[0].score;
  const list = scored.filter(x => x.score >= top - .5 && x.score >= Math.min(2, top)).map(x => x.p);
  list.strength = top;
  return list;
}

/* ---------- Describing posts ---------- */

function whenText(p, ref) {
  if (p.eventDate) return fmtDay(p.eventDate, ref) + (p.eventTime ? ' at ' + fmtTime(p.eventTime) : '');
  if (p.dueDate) return 'due ' + fmtDay(p.dueDate, ref);
  if (p.when_text) return p.when_text;
  return '';
}

function describe(p, ref, ask) {
  const when = whenText(p, ref);
  const where = p.location;
  const title = p.title.replace(/[!.]+$/, '');
  switch (ask) {
    case 'when':
      if (p.eventDate) return `${title} is ${when}${where ? ', in ' + where : ''}.`;
      if (p.dueDate) return `${title} is ${when}.`;
      return `The post for ${title} does not list a specific time${p.link ? ', so check the link for details' : ''}.`;
    case 'where':
      return where ? `${title} is in ${where}${p.eventDate ? ', ' + when : ''}.` : `The post for ${title} does not list a place${p.link ? '. The link may have it' : ''}.`;
    case 'signup':
      return p.link ? `You can sign up or apply through the link in the post${p.dueDate ? ', and it is ' + when : ''}.` : `The post for ${title} has no sign up link. Here is what it says: ${shortSummary(p.about)}`;
    case 'cost':
      return /\bfree\b/i.test(p.about) ? `The post says ${title} is free.` : `The post for ${title} does not mention a cost${p.link ? ', so check the link to be sure' : ''}.`;
    default: {
      const parts = [shortSummary(p.about)];
      const facts = [p.eventDate ? 'It is ' + when : p.dueDate ? 'It is ' + when : '', where ? 'in ' + where : ''].filter(Boolean).join(' ');
      if (facts) parts.push(facts.replace(/^in /, 'It is in ') + '.');
      return parts.filter(Boolean).join(' ');
    }
  }
}

function askType(raw) {
  if (/\b(when|whens|what time|what day|how late|how long|start|starts|end|ends)\b/.test(raw)) return 'when';
  if (/\b(where|wheres|location|located|which building|what building|what room|address)\b/.test(raw)) return 'where';
  if (/\b(sign up|signup|register|apply|rsvp|join|tickets?|link|url)\b/.test(raw)) return 'signup';
  if (/\b(free|cost|price|pay|how much)\b/.test(raw)) return 'cost';
  if (/\b(what is|whats|tell me|more about|details|about|describe|explain|info|information)\b/.test(raw)) return 'about';
  return null;
}

/* ---------- The brain ---------- */

export function createBrain() {
  const memory = { filters: null, results: [], shown: 0, focus: null };

  const remember = (filters, results, focus) => {
    if (filters) memory.filters = filters;
    memory.results = results || [];
    memory.shown = Math.min(5, memory.results.length);
    memory.focus = focus || (memory.results.length === 1 ? memory.results[0] : null);
  };

  const listAnswer = (text, list, filters) => {
    remember(filters, list);
    return { text, posts: list };
  };

  function answer(question, ctx) {
    const q0 = String(question || '').slice(0, 300);
    if (!q0.trim()) return { text: 'Ask me about events, deadlines, or how to use the site.', suggestions: SUGGESTIONS };
    const raw = norm(q0).trim();
    const { posts, ref, isSaved } = ctx;

    // Small talk.
    if (/^(hi|hey|hello|yo|sup|hiya|howdy|good (morning|afternoon|evening))\b[\s!.?]*$/.test(raw) || /^(hi|hey|hello)( there)?[\s!.?]*$/.test(raw))
      return { text: 'Hey! I can find events by day, topic, or name, tell you when and where something is, and explain how the site works.', suggestions: SUGGESTIONS };
    if (/^(thanks|thank you|thx|ty|tysm|cool|ok|okay|nice|great|awesome|perfect|got it)\b[\s!.]*$/.test(raw))
      return { text: 'Anytime. Ask me something else whenever you want.' };
    if (/^(bye|goodbye|see ya|see you|later|cya)\b/.test(raw)) return { text: 'See you around!' };
    if (/\b(who are you|what are you|are you (a bot|ai|human|real)|your name)\b/.test(raw))
      return { text: 'I am the SpiderBytes+ helper. I read the posts on this site and answer questions about them. I do not know anything outside SpiderBytes, and I never make up events.' };
    if (/^(help|\?|what can (you|u) do|how (do|does) (this|it) work|commands)[\s?!.]*$/.test(raw))
      return { text: 'Try asking things like "what\'s on tonight?", "any internships?", "when is Chopped?", "where is the Gilman session?", or "how do I add to my calendar?". I remember what we talked about, so you can follow up with "what about tomorrow?" or "tell me about the second one".', suggestions: SUGGESTIONS };

    // How-to questions about the site.
    for (const h of HELP) if (h.test.test(raw)) return { text: h.text, actions: h.actions };

    // Saved posts.
    if (/\b(my saved|what (did )?i saved?|what (have|did) i save|saved posts|show (me )?(my )?saved|my list|my shortlist|whats saved)\b/.test(raw)) {
      const list = byDate(posts.filter(p => isSaved(p.id)));
      if (!list.length) return { text: 'Nothing saved yet. Swipe right on a card or tap Save on any post.', actions: [{ label: 'Go to the cards', href: '#swipe' }] };
      return { ...listAnswer(`You have ${plural(list.length, 'saved post')}. The next one is ${list[0].title}${whenText(list[0], ref) ? ', ' + whenText(list[0], ref) : ''}.`, list), actions: [{ label: 'Open Saved', href: '#saved' }] };
    }

    // "More" continues the last list.
    if (/^(more|show more|any more|anything else|what else|next|others?|keep going)[\s?!.]*$/.test(raw)) {
      if (memory.results.length > memory.shown) {
        const next = memory.results.slice(memory.shown, memory.shown + 5);
        memory.shown += next.length;
        return { text: `Here are ${next.length} more:`, posts: next, keepMemory: true };
      }
      return { text: memory.results.length ? 'That was everything I found.' : 'Ask me about a day, a topic, or an event first.', suggestions: memory.results.length ? null : SUGGESTIONS };
    }

    // Things about the post we are talking about: "the second one", "when is it", "save it".
    const ordinal = raw.match(/\b(first|1st|second|2nd|third|3rd|fourth|4th|fifth|5th|sixth|seventh|eighth|last)\b(?: one)?|#(\d)|\bnumber (\d)\b/);
    const pronoun = /\b(it|that|this one|that one|the event|this event|that event|there)\b/.test(raw) && raw.split(/\s+/).length <= 9;
    let target = null;
    if (ordinal && memory.results.length) {
      const i = ordinal[2] || ordinal[3] ? Number(ordinal[2] || ordinal[3]) - 1 : ORDINALS[ordinal[1]];
      target = i === -1 ? memory.results[memory.results.length - 1] : memory.results[i];
      if (!target) return { text: `I only listed ${plural(memory.results.length, 'post')} last time.` };
    } else if (pronoun && memory.focus && !/\b(tonight|today|tomorrow|week|weekend|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/.test(raw)) {
      target = memory.focus;
    }
    if (target) {
      if (/\b(save|bookmark|keep|add it to (my )?saved)\b/.test(raw) && !/\bcalendar\b/.test(raw)) {
        if (ctx.setSaved) ctx.setSaved(target.id, true);
        memory.focus = target;
        return { text: `Saved ${target.title}. You'll find it in the Saved tab.`, posts: [target], saved: true, actions: [{ label: 'Open Saved', href: '#saved' }] };
      }
      memory.focus = target;
      return { text: describe(target, ref, askType(raw)), posts: [target], keepMemory: true, actions: target.link && askType(raw) === 'signup' ? [{ label: 'Open the link', href: target.link, external: true }] : null };
    }

    const q = understand(q0, ctx);
    const pool = livePosts(ctx);

    // A bare "how do I sign up?" or "when?" right after talking about one post is about that post.
    const kind0 = askType(q.raw);
    if (memory.focus && kind0 && !q.keywords.length && !q.time.label && !q.catsIn.length
        && !q.topicsIn.some(t => !(kind0 === 'cost' && t.name === 'free things')) && q.raw.split(/\s+/).length <= 8) {
      const t = memory.focus;
      return { text: describe(t, ref, kind0), posts: [t], keepMemory: true, actions: t.link && kind0 === 'signup' ? [{ label: 'Open the link', href: t.link, external: true }] : null };
    }

    // Questions about a specific post: "when is chopped", "where is the gilman info session".
    const kind = askType(q.raw);
    const hasFilters = q.time.label || q.deadlines || q.catsIn.length || q.topicsIn.length;
    const named = matchTitles(q, ctx.posts);
    if (named.length && (kind || !hasFilters || named.strength >= 4.5) && (named.length <= 3 || kind)) {
      if (named.length === 1) {
        remember(null, named, named[0]);
        return { text: describe(named[0], ref, kind), posts: named, actions: named[0].link && kind === 'signup' ? [{ label: 'Open the link', href: named[0].link, external: true }] : null };
      }
      remember(null, byDate(named));
      return { text: `A few posts match. Which one did you mean?`, posts: byDate(named) };
    }

    // Out of scope.
    if (OUT_OF_SCOPE.test(q.raw) && !hasFilters && !named.length)
      return { text: 'I only know what is in SpiderBytes and how this site works, so I cannot help with that one. Try asking about events, deadlines, or a topic.', suggestions: SUGGESTIONS.slice(0, 3) };

    // "I'm bored", "what should I do", "surprise me".
    if (/\b(bored|nothing to do|what should i (do|go to)|recommend|suggest|surprise me|something fun|anything fun|whats good|worth going)\b/.test(q.raw) && !q.topicsIn.length && !q.catsIn.length) {
      const base = applyFilters(pool, { time: q.time.label ? q.time : { from: ctx.ref, to: addDays(ctx.ref, 6) } }).filter(p => p.eventDate);
      const social = base.filter(p => p.category === 'Cultural/Social Events');
      const picks = byDate(social.length >= 2 ? social : base).slice(0, 3);
      if (!picks.length) return { text: 'Nothing is on the calendar for that time yet. Check back after the next SpiderBytes.' };
      return listAnswer(`Here are ${picks.length === 1 ? 'one idea' : picks.length + ' ideas'} ${q.time.label || 'this week'}. ${picks[0].title} is ${whenText(picks[0], ref)}${picks[0].location ? ' in ' + picks[0].location : ''}.`, picks, { time: q.time.label ? q.time : null });
    }

    // Follow ups: "what about tomorrow?", "only academic ones", "and friday?".
    let f = { time: q.time, deadlines: q.deadlines, catsIn: q.catsIn, catsOut: q.catsOut, topicsIn: q.topicsIn, topicsOut: q.topicsOut, keywords: q.keywords, place: /\b(at|in|near|inside|by)\b/.test(q.raw) };
    // A follow up needs follow up wording ("what about", "only", "and") or is just a day or category on its own.
    // A bare new topic like "internships" starts a fresh search.
    const followWords = /^(what about|how about|and|or|only|just|also|what if|ok what about|okay what about|same but|but)\b/.test(q.raw);
    const bareRefinement = q.raw.split(/\s+/).length <= 3 && !q.topicsIn.length && (q.time.label || q.catsIn.length || q.catsOut.length);
    const isFollowUp = memory.filters && (followWords || bareRefinement)
      && (q.time.label || q.catsIn.length || q.catsOut.length || q.topicsIn.length || q.topicsOut.length || q.deadlines) && !q.keywords.length;
    if (isFollowUp) {
      const m = memory.filters;
      f = {
        time: q.time.label ? q.time : m.time,
        deadlines: q.deadlines || m.deadlines,
        catsIn: q.catsIn.length ? q.catsIn : (q.catsOut.length ? (m.catsIn || []).filter(c => !q.catsOut.includes(c)) : m.catsIn),
        catsOut: [...new Set([...(m.catsOut || []), ...q.catsOut])].filter(c => !q.catsIn.includes(c)),
        topicsIn: /^(only|just|also)\b/.test(q.raw) ? [...(m.topicsIn || []), ...q.topicsIn] : (q.topicsIn.length ? q.topicsIn : m.topicsIn),
        topicsOut: [...(m.topicsOut || []), ...q.topicsOut],
        keywords: m.keywords
      };
    }

    const nothing = !f.time?.label && !f.deadlines && !(f.catsIn || []).length && !(f.catsOut || []).length && !(f.topicsIn || []).length && !(f.topicsOut || []).length && !(f.keywords || []).length;
    if (nothing) {
      if (/\b(what|whats|anything|any|events?|happening|going on)\b/.test(q.raw)) {
        const soon = byDate(pool.filter(p => p.eventDate)).slice(0, 5);
        if (soon.length) return listAnswer(`Here's what's coming up next. Ask about a day or a topic to narrow it down.`, soon, { time: null });
      }
      return { text: 'I did not quite catch that. I can look things up by day ("tomorrow night"), topic ("food", "internships"), category ("academic"), or event name ("when is Chopped?").', suggestions: SUGGESTIONS };
    }

    let found = byDate(applyFilters(pool, f));
    if (!found.length && (f.keywords || []).length && f.time && f.time.label) {
      const anyTime = byDate(applyFilters(pool, { ...f, time: null }));
      if (anyTime.length) { f = { ...f, time: null }; found = anyTime; }
    }
    // Keep the best keyword matches first when there are keywords.
    const result = f.keywords && f.keywords.length && !(f.time && f.time.label) ? applyFilters(pool, f) : found;

    const noun = f.deadlines ? 'deadline' : f.time && f.time.label && !(f.topicsIn || []).length && !(f.keywords || []).length ? 'event' : 'post';
    const cat = (f.catsIn || []).map(c => catOf(c).short.toLowerCase()).join(' or ');
    const what = (f.topicsIn || []).length ? 'for ' + f.topicsIn.map(t => t.name).join(' and ') : (f.keywords || []).length ? `about "${f.keywords.join(' ')}"` : '';
    const not = [...(f.catsOut || []).map(c => catOf(c).short.toLowerCase()), ...(f.topicsOut || []).map(t => t.name)];
    const label = [cat, plural(result.length, noun).replace(/^\d+ /, ''), what, f.time && f.time.label, not.length ? '(not ' + not.join(' or ') + ')' : ''].filter(Boolean).join(' ');

    if (!result.length) {
      if (f.time && f.time.label && !(f.topicsIn || []).length && !(f.keywords || []).length) {
        const after = byDate(pool.filter(p => p.eventDate && (p.eventDate > f.time.to || (p.eventDate === f.time.to && f.time.after && p.eventTime > f.time.after))
          && (!(f.catsIn || []).length || f.catsIn.includes(p.category)))).slice(0, 3);
        if (after.length) return listAnswer(`Nothing ${[cat, f.time.label].filter(Boolean).join(' ')}. Here's what's coming up after that:`, after, f);
      }
      const near = matchTitles({ keywords: f.keywords || [] }, ctx.posts);
      if (near.length) return listAnswer('I could not find that exactly. Did you mean one of these?', near.slice(0, 3), f);
      remember(f, []);
      return { text: `I couldn't find any ${label.replace(/^s /, '')}. Try another day or a broader word.`, suggestions: SUGGESTIONS.slice(0, 3) };
    }
    const first = result[0];
    const lead = first.eventDate || first.dueDate ? ` ${first === found[0] ? 'The soonest is' : 'The best match is'} ${first.title}, ${whenText(first, ref)}.` : '';
    return listAnswer(`Found ${result.length} ${label}.${result.length > 1 ? lead : ''}`.replace(/\s+\./g, '.'), result, f);
  }

  return { answer, memory };
}

// Simple one off answer, handy for tests.
export const answer = (question, ctx) => createBrain().answer(question, ctx);

/* ---------- The chat window ---------- */

export function initAssistant(api) {
  const root = document.createElement('div');
  root.className = 'assistant';
  root.innerHTML = `
    <button class="ask-fab" id="ask-open" type="button" aria-expanded="false" aria-controls="ask-panel">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.9A8 8 0 1 1 21 12z"/><path d="M8.5 11h.01M12 11h.01M15.5 11h.01"/></svg>
      <span>Ask</span>
    </button>
    <section class="ask-panel" id="ask-panel" role="dialog" aria-label="SpiderBytes+ assistant" hidden>
      <header class="ask-head">
        <div><strong>Ask SpiderBytes+</strong><small>Finds events and explains the site</small></div>
        <button class="x" type="button" id="ask-close" aria-label="Close assistant"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
      </header>
      <div class="ask-log" id="ask-log" aria-live="polite"></div>
      <form class="ask-form" id="ask-form">
        <input id="ask-input" type="text" autocomplete="off" maxlength="200" placeholder="Try: when is Chopped?" aria-label="Your question">
        <button type="submit" aria-label="Send"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg></button>
      </form>
    </section>`;
  document.body.appendChild(root);

  const $ = id => root.querySelector('#' + id);
  const log = $('ask-log');
  let greeted = false;
  const brain = createBrain();

  const bubble = (who, html) => {
    const el = document.createElement('div');
    el.className = 'ask-msg ' + who;
    el.innerHTML = html;
    log.appendChild(el);
    log.scrollTop = log.scrollHeight;
    return el;
  };

  const MAX = 5;
  function postCard(p) {
    const c = catOf(p.category);
    const when = api.whenLabel(p);
    const saved = api.isSaved(p.id);
    return `<div class="ask-post" style="--c:${c.color}">
      <button type="button" class="ask-post-main" data-open="${esc(p.id)}">
        <span class="ask-cat">${esc(c.short)}</span>
        <span class="ask-title">${esc(p.title)}</span>
        <span class="ask-meta">${when ? ICON.when + '<span>' + esc(when) + '</span>' : ''}${p.location ? ICON.where + '<span>' + esc(p.location) + '</span>' : ''}</span>
      </button>
      <button type="button" class="ask-save" data-save="${esc(p.id)}" aria-pressed="${saved}">${saved ? 'Saved' : 'Save'}</button>
    </div>`;
  }

  function reply(question) {
    const res = brain.answer(question, { posts: api.posts(), ref: api.ref(), latest: api.latest(), isSaved: api.isSaved, setSaved: api.setSaved });
    if (res.saved) api.changed();
    let html = `<p>${esc(res.text)}</p>`;
    if (res.posts && res.posts.length) {
      html += `<div class="ask-posts">${res.posts.slice(0, MAX).map(postCard).join('')}</div>`;
      if (res.posts.length > MAX) html += `<button type="button" class="ask-more" data-more="${esc(question)}">Show ${res.posts.length - MAX} more</button>`;
    }
    if (res.actions) html += `<div class="ask-actions">${res.actions.map(a => `<a class="ask-chip" href="${esc(a.href)}"${a.external ? ' target="_blank" rel="noopener"' : ''}>${esc(a.label)}</a>`).join('')}</div>`;
    if (res.suggestions) html += `<div class="ask-actions">${res.suggestions.map(s => `<button type="button" class="ask-chip" data-ask="${esc(s)}">${esc(s)}</button>`).join('')}</div>`;
    const el = bubble('bot', html);
    el._posts = res.posts || [];
  }

  function ask(text) {
    text = String(text || '').trim();
    if (!text) return;
    bubble('me', `<p>${esc(text)}</p>`);
    reply(text);
  }

  function open() {
    $('ask-panel').hidden = false;
    $('ask-open').setAttribute('aria-expanded', 'true');
    root.classList.add('open');
    if (!greeted) {
      greeted = true;
      bubble('bot', `<p>Hi! Ask me what's happening, when or where something is, or how the site works. I remember the conversation, so you can follow up.</p>
        <div class="ask-actions">${SUGGESTIONS.map(s => `<button type="button" class="ask-chip" data-ask="${esc(s)}">${esc(s)}</button>`).join('')}</div>`);
    }
    $('ask-input').focus();
  }
  function close() {
    $('ask-panel').hidden = true;
    $('ask-open').setAttribute('aria-expanded', 'false');
    root.classList.remove('open');
    $('ask-open').focus();
  }

  $('ask-open').addEventListener('click', () => ($('ask-panel').hidden ? open() : close()));
  $('ask-close').addEventListener('click', close);
  $('ask-form').addEventListener('submit', ev => {
    ev.preventDefault();
    const v = $('ask-input').value;
    $('ask-input').value = '';
    ask(v);
  });
  root.addEventListener('keydown', ev => { if (ev.key === 'Escape' && !$('ask-panel').hidden && !api.dialogOpen()) close(); });
  log.addEventListener('click', ev => {
    const chip = ev.target.closest('[data-ask]');
    if (chip) return ask(chip.dataset.ask);
    const link = ev.target.closest('a.ask-chip');
    if (link && !link.target && window.matchMedia('(max-width: 760px)').matches) close();
    const o = ev.target.closest('[data-open]');
    if (o) return api.openPost(o.dataset.open);
    const s = ev.target.closest('[data-save]');
    if (s) {
      const on = !api.isSaved(s.dataset.save);
      api.setSaved(s.dataset.save, on);
      s.textContent = on ? 'Saved' : 'Save';
      s.setAttribute('aria-pressed', String(on));
      return api.changed();
    }
    const m = ev.target.closest('[data-more]');
    if (m) {
      const msg = m.closest('.ask-msg');
      const list = msg._posts || [];
      msg.querySelector('.ask-posts').insertAdjacentHTML('beforeend', list.slice(MAX).map(postCard).join(''));
      m.remove();
    }
  });

  return { open, close, ask };
}
