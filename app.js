import { LIVE, supabase, CATS, catOf, esc, ymd, addDays, todayIso, longDay, shortDay, clock, textDate, ICON } from './shared.js';
import { SAMPLE_POSTS } from './sample.js';
import { calEvent, googleUrl, icsFile, downloadIcs, slug } from './calendar.js';
import { initAssistant } from './assistant.js';

const ICON_SAVE = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4.5L5 21V4a1 1 0 0 1 1-1z"/></svg>';

const $ = id => document.getElementById(id);
const VIEWS = ['today', 'week', 'deadlines', 'all', 'saved'];

const state = { posts: [], ref: todayIso(), latest: '', cat: 'All', q: '', view: 'today', lastFocus: null, loaded: false, openId: null, archiveDone: true, limit: 0 };
const SHOW_STEP = 60;            // archive and search results render this many cards at a time
state.limit = SHOW_STEP;

/* ---------- Saved on this device ---------- */
// Browser storage can be missing or full, so every read and write is guarded.
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* keep going in memory */ } }
};
const KEY_FIRST = 'sbplus:first', KEY_SAVED = 'sbplus:saved', deckKey = () => 'sbplus:deck:' + state.latest;
const saved = new Set(store.get(KEY_SAVED, []));
const isSaved = id => saved.has(String(id));
function setSaved(id, on) {
  id = String(id);
  if (on) saved.add(id); else saved.delete(id);
  store.set(KEY_SAVED, [...saved]);
}

/* ---------- Loading ---------- */
// Recent issues load first so the page is quick. Every older issue then loads in the background,
// 1,000 posts per request (the most Supabase returns at once), so All posts and search reach back to the first issue.
const RECENT_DAYS = 21, PAGE = 1000;

async function load() {
  if (!LIVE) return useSample();
  let sb, since;
  try {
    sb = await supabase();
    since = addDays(todayIso(), -RECENT_DAYS);
    const rows = await fetchPages(sb, q => q.gte('issue_date', since));
    state.archiveDone = false;
    setPosts(rows, todayIso());
  } catch (err) {
    console.error(err);
    useSample('The live feed could not be reached, so these are sample posts.');
    return;
  }
  try {
    await fetchPages(sb, q => q.lt('issue_date', since), page => addPosts(page));
  } catch (err) {
    console.error(err);
  }
  state.archiveDone = true;
  render();
}

async function fetchPages(sb, where, onPage) {
  const all = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await where(sb.from('posts').select('*'))
      .order('issue_date', { ascending: false }).order('id', { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    const rows = data || [];
    all.push(...rows);
    if (onPage && rows.length) onPage(rows);
    if (rows.length < PAGE) return all;
  }
}

function useSample(msg) {
  $('note').hidden = false;
  $('note').textContent = msg || 'Preview mode: these are real posts from the September 21, 2026 issue, shown as if today were that day. Connect Supabase to show live posts.';
  state.archiveDone = true;
  setPosts(SAMPLE_POSTS, SAMPLE_POSTS[0].issue_date);
}

const SAFE_LINK = /^https?:\/\//i;
function prep(p) {
  return {
    ...p,
    link: SAFE_LINK.test(p.link || '') ? p.link : '',
    eventDate: p.when_kind === 'event' && p.when_at ? p.when_at.slice(0, 10) : '',
    eventTime: p.when_kind === 'event' && p.when_at && p.when_at.includes('T') ? p.when_at.slice(11, 16) : '',
    dueDate: p.when_kind === 'deadline' ? textDate(p.when_text, p.issue_date) : '',
    hay: [p.title, p.about, p.location, p.category].join(' ').toLowerCase()
  };
}

function setPosts(rows, ref) {
  const seen = new Set();
  state.posts = rows.filter(p => p && p.id && !seen.has(p.id) && seen.add(p.id)).map(prep);
  state.ref = ref;
  state.latest = state.posts.reduce((m, p) => (p.issue_date > m ? p.issue_date : m), '');
  state.loaded = true;
  render();
  if (state.latest && store.get(KEY_FIRST, null) === null) openOnboard();
}

function addPosts(rows) {
  const seen = new Set(state.posts.map(p => String(p.id)));
  const fresh = rows.filter(p => p && p.id && !seen.has(String(p.id)) && seen.add(String(p.id))).map(prep);
  if (!fresh.length) return;
  state.posts = state.posts.concat(fresh);
  render();
}

/* ---------- Organizing ---------- */
const inCat = p => state.cat === 'All' || p.category === state.cat;
const matches = p => {
  if (!state.q) return true;
  return state.q.toLowerCase().split(/\s+/).filter(Boolean).every(w => p.hay.includes(w));
};
const byTime = (a, b) => (a.when_at || '~').localeCompare(b.when_at || '~');
const daysFrom = d => Math.round((ymd(d) - ymd(state.ref)) / 864e5);

function buckets() {
  const ref = state.ref, end = addDays(ref, 6);
  const today = state.posts.filter(p => p.issue_date === state.latest);
  const week = state.posts.filter(p => p.eventDate && p.eventDate >= ref && p.eventDate <= end).sort(byTime);
  const deadlines = state.posts.filter(p => p.dueDate && p.dueDate >= ref).sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.title.localeCompare(b.title));
  const all = [...state.posts].sort((a, b) => b.issue_date.localeCompare(a.issue_date) || byTime(a, b));
  const savedList = all.filter(p => isSaved(p.id));
  return { today, week, deadlines, all, saved: savedList };
}

/* ---------- Small pieces ---------- */
function dayWord(d) {
  const diff = daysFrom(d);
  return diff === 0 ? 'Today' : diff === 1 ? 'Tomorrow' : shortDay(d);
}
function whenLabel(p) {
  if (p.eventDate) return dayWord(p.eventDate) + (p.eventTime ? ', ' + clock(p.eventTime) : '');
  if (p.dueDate) return 'Due ' + shortDay(p.dueDate);
  return p.when_text || '';
}
function timeLeft(d) {
  const n = daysFrom(d);
  return n <= 0 ? 'Due today' : n === 1 ? '1 day left' : n + ' days left';
}
const metaRow = (kind, text, cls = '') => text ? `<span class="m ${cls}">${ICON[kind]}<span>${esc(text)}</span></span>` : '';
const plural = (n, word) => n.toLocaleString('en-US') + ' ' + word + (n === 1 ? '' : 's');

function card(p, withIssue) {
  const c = catOf(p.category);
  const when = whenLabel(p);
  return `<button type="button" class="card" data-id="${esc(p.id)}" style="--c:${c.color}">
    ${isSaved(p.id) ? `<span class="saved-mark" aria-label="Saved">${ICON_SAVE}</span>` : ''}
    <span class="cat">${esc(c.short)}${withIssue ? `<small> · ${esc(shortDay(p.issue_date))} issue</small>` : ''}</span>
    <span class="t">${esc(p.title)}</span>
    ${p.about ? `<span class="a">${esc(p.about)}</span>` : ''}
    ${when || p.location ? `<span class="meta">${metaRow('when', when, p.dueDate ? 'due' : '')}${metaRow('where', p.location)}</span>` : ''}
  </button>`;
}

function byCategory(list) {
  const keys = [...CATS.map(c => c.key), ...list.map(p => p.category)].filter((k, i, a) => a.indexOf(k) === i);
  return keys.map(k => {
    const items = list.filter(p => p.category === k).sort(byTime);
    if (!items.length) return '';
    const c = catOf(k);
    return `<section class="group" style="--c:${c.color}">
      <div class="group-head"><h3>${esc(c.key)}</h3><span>${plural(items.length, 'post')}</span></div>
      <div class="grid">${items.map(card).join('')}</div></section>`;
  }).join('');
}

// The archive and search results: newest issues first, one section per month, a few dozen cards at a time.
function byMonth(list) {
  const sorted = [...list].sort((a, b) => b.issue_date.localeCompare(a.issue_date) || byTime(a, b));
  const shown = sorted.slice(0, state.limit);
  const total = {};
  sorted.forEach(p => { const m = p.issue_date.slice(0, 7); total[m] = (total[m] || 0) + 1; });
  const months = [...new Set(shown.map(p => p.issue_date.slice(0, 7)))];
  const left = sorted.length - shown.length;
  return months.map(m => {
    const label = ymd(m + '-01').toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    return `<section class="group" style="--c:var(--blue-hi)">
      <div class="group-head"><h3>${esc(label)}</h3><span>${plural(total[m], 'post')}</span></div>
      <div class="grid">${shown.filter(p => p.issue_date.slice(0, 7) === m).map(p => card(p, true)).join('')}</div></section>`;
  }).join('') + (left ? `<div class="more-row"><button type="button" class="button" data-more>Show ${Math.min(left, SHOW_STEP)} more <small>${left.toLocaleString()} left</small></button></div>` : '');
}

function byDay(list) {
  const days = [...new Set(list.map(p => p.eventDate))];
  return days.map(d => {
    const diff = daysFrom(d);
    const big = ymd(d).toLocaleDateString('en-US', { weekday: 'short' });
    const small = ymd(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + (diff === 0 ? ' · Today' : diff === 1 ? ' · Tomorrow' : '');
    const items = list.filter(p => p.eventDate === d);
    return `<section class="day">
      <div class="day-label"><b>${esc(big)}</b><span>${esc(small)}</span></div>
      <div class="agenda">${items.map(p => {
        const c = catOf(p.category);
        return `<button type="button" class="slot" data-id="${esc(p.id)}" style="--c:${c.color}">
          <span class="time">${p.eventTime ? esc(clock(p.eventTime)) : 'All day'}</span>
          <span><span class="t">${esc(p.title)}</span>${p.location ? `<span class="where">${esc(p.location)}</span>` : ''}</span>
          <span class="tag">${esc(c.short)}</span></button>`;
      }).join('')}</div></section>`;
  }).join('');
}

function deadlineTable(list) {
  return `<div class="table-scroll"><table class="deadlines">
    <thead><tr><th>Due</th><th>Post</th><th>Category</th><th>Time left</th></tr></thead>
    <tbody>${list.map(p => {
      const c = catOf(p.category), n = daysFrom(p.dueDate);
      const about = p.about && p.about.length > 110 ? p.about.slice(0, 108).trim() + '…' : p.about;
      return `<tr data-id="${esc(p.id)}" tabindex="0" style="--c:${c.color}">
        <td class="due-date">${esc(shortDay(p.dueDate))}</td>
        <td class="post"><span class="t">${esc(p.title)}</span>${about ? `<span class="sub">${esc(about)}</span>` : ''}</td>
        <td class="catcol"><span class="tag">${esc(c.short)}</span></td>
        <td class="left ${n <= 3 ? 'soon' : ''}">${esc(timeLeft(p.dueDate))}</td></tr>`;
    }).join('')}</tbody></table></div>`;
}

/* ---------- Saved posts with calendar buttons ---------- */
const ICON_CAL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4M12 13v5M9.5 15.5h5"/></svg>';
function calButtons(p, withRemove) {
  const e = calEvent(p);
  const remove = withRemove ? `<button type="button" class="cal-btn quiet" data-unsave="${esc(p.id)}">Remove</button>` : '';
  if (!e) return `<span class="cal-none">No date to add</span>${remove}`;
  return `<span class="cal-label">${ICON_CAL}Add to</span>
    <a class="cal-btn" href="${esc(googleUrl(e))}" target="_blank" rel="noopener">Google</a>
    <button type="button" class="cal-btn" data-ics="${esc(p.id)}">Apple</button>${remove}`;
}
function savedView(list) {
  const keys = [...CATS.map(c => c.key), ...list.map(p => p.category)].filter((k, i, a) => a.indexOf(k) === i);
  const groups = keys.map(k => {
    const items = list.filter(p => p.category === k).sort(byTime);
    if (!items.length) return '';
    const c = catOf(k);
    return `<section class="group" style="--c:${c.color}">
      <div class="group-head"><h3>${esc(c.key)}</h3><span>${plural(items.length, 'post')}</span></div>
      <div class="grid">${items.map(p => `<div class="saved-wrap" style="--c:${c.color}">${card(p)}<div class="cal-row">${calButtons(p, true)}</div></div>`).join('')}</div></section>`;
  }).join('');
  const dated = list.filter(p => calEvent(p));
  const end = dated.length ? `<section class="cal-all">
      <div>
        <div class="eyebrow">Put it on your calendar</div>
        <h3>Add all ${plural(dated.length, 'saved post')} at once.</h3>
        <p>One file with every saved event and deadline, with reminders. Apple Calendar and Outlook open it with one tap. For Google Calendar, use each post's Google button, or import the same file at calendar.google.com under Settings, Import and export.</p>
      </div>
      <button type="button" class="button dark" data-ics-all>${ICON_CAL}Download for Apple Calendar</button>
    </section>` : '';
  return groups + end;
}

const empty = (title, text) => `<div class="empty"><h2>${esc(title)}</h2><p>${esc(text)}</p></div>`;

/* ---------- Highlight cards ---------- */
function awards(b) {
  const counts = CATS.map(c => ({ c, n: b.today.filter(p => p.category === c.key).length }))
    .filter(x => x.n).sort((x, y) => y.n - x.n).slice(0, 3);
  const next = b.week[0] || null;
  const due = b.deadlines[0] || null;
  const todayEvents = b.week.filter(p => p.eventDate === state.ref).length;
  const dueThisWeek = b.deadlines.filter(p => daysFrom(p.dueDate) <= 6).length;
  const issueName = state.latest ? ymd(state.latest).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' }) : 'No issue yet';

  return `
  <a class="award navy" href="#today">
    <div class="eyebrow">01 · Today's issue</div>
    <h2>${esc(issueName)}</h2>
    <p class="blurb">Everything from the latest SpiderBytes, grouped by category so you can skim it in a minute.</p>
    <div class="stats"><span><strong>${b.today.length}</strong>Posts</span>${counts.map(x => `<span><b>${x.n}</b>${esc(x.c.short)}</span>`).join('')}</div>
  </a>
  <a class="award" href="#week">
    <div class="eyebrow">02 · Next up</div>
    <h2>${next ? esc(next.title) : 'Nothing scheduled'}</h2>
    <p class="blurb">${next ? esc([whenLabel(next), next.location].filter(Boolean).join(' · ')) : 'Events from the next seven days show up here.'}</p>
    <div class="stats"><span><strong>${b.week.length}</strong>Events this week</span><span><b>${todayEvents}</b>Today</span></div>
  </a>
  <a class="award redtop" href="#deadlines">
    <div class="eyebrow">03 · Due soonest</div>
    <h2>${due ? esc(due.title) : 'No deadlines'}</h2>
    <p class="blurb">${due ? esc('Due ' + longDay(due.dueDate) + ' · ' + timeLeft(due.dueDate)) : 'Applications and sign ups with a due date show up here.'}</p>
    <div class="stats"><span><strong>${b.deadlines.length}</strong>Deadlines ahead</span><span><b>${dueThisWeek}</b>Due this week</span></div>
  </a>`;
}

/* ---------- Page ---------- */
const HEAD = {
  today: () => ["Today's issue", state.latest ? longDay(state.latest) : 'Latest issue', 'Every post from the latest email, grouped by category.'],
  week: () => ['Next 7 days', 'This week', 'Events by day and start time. Tap one for details.'],
  deadlines: () => ['Applications and sign ups', 'Deadlines', 'Sorted by what is due first.'],
  all: () => ['Archive', 'All posts', 'Every post since SpiderBytes+ started, newest first.'],
  saved: () => ['Your shortlist', 'Saved posts', 'Everything you swiped right on. Kept only on this device.']
};
const UNIT = { week: 'event', deadlines: 'deadline' };

function render() {
  if (!state.loaded) return;
  const b = buckets();

  $('issue').hidden = !state.latest;
  $('issue-date').textContent = state.latest ? shortDay(state.latest) : '';
  $('lead').textContent = state.latest
    ? `${plural(b.today.length, 'post')} in the latest issue, ${plural(b.week.length, 'event')} this week, ${plural(b.deadlines.length, 'deadline')} ahead.`
    : 'No posts yet. Check back after the next SpiderBytes.';
  $('awards').innerHTML = awards(b);

  const current = location.hash === '#swipe' ? 'swipe' : state.view;
  document.querySelectorAll('[data-view]').forEach(a => {
    if (a.dataset.view === current && !state.q) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  document.querySelectorAll('[data-saved-count]').forEach(el => { el.hidden = !b.saved.length; el.textContent = b.saved.length; });

  const shown = (state.q ? b.all : b[state.view]).filter(matches);
  const present = CATS.filter(c => shown.some(p => p.category === c.key));
  if (state.cat !== 'All' && !present.some(c => c.key === state.cat)) state.cat = 'All';
  $('chips').hidden = present.length < 2;
  $('chips').innerHTML = present.length < 2 ? '' :
    [`<button type="button" data-cat="All" aria-pressed="${state.cat === 'All'}">All <small>${shown.length}</small></button>`]
      .concat(present.map(c => `<button type="button" data-cat="${esc(c.key)}" style="--c:${c.color}" aria-pressed="${state.cat === c.key}"><i></i>${esc(c.short)} <small>${shown.filter(p => p.category === c.key).length}</small></button>`))
      .join('');

  const list = shown.filter(inCat);
  const [eyebrow, title, sub] = state.q ? ['Search', `Results for “${state.q}”`, 'Matching posts from every issue, newest first.'] : HEAD[state.view]();
  $('v-eyebrow').textContent = eyebrow;
  $('v-title').textContent = title;
  $('v-sub').textContent = sub + (!state.archiveDone && (state.q || state.view === 'all') ? ' Older issues are still loading.' : '');
  $('v-count').textContent = plural(list.length, (!state.q && UNIT[state.view]) || 'post');

  let html;
  if (state.q) html = list.length ? byMonth(list) : empty('No matching posts.', 'Try a shorter word, a building name, or an office.');
  else if (state.view === 'week') html = list.length ? byDay(list) : empty('No events this week.', 'New events show up here as soon as they are posted.');
  else if (state.view === 'deadlines') html = list.length ? deadlineTable(list) : empty('No deadlines ahead.', 'Applications and sign ups with a due date show up here.');
  else if (state.view === 'saved') html = list.length ? savedView(list) : empty('Nothing saved yet.', 'Swipe right on a post, or tap Save in its details, to keep it here.');
  else if (state.view === 'all') html = list.length ? byMonth(list) : empty('No posts yet.', 'Every post ever published shows up here.');
  else html = list.length ? byCategory(list) : empty('No posts in the latest issue.', 'Check back after the next SpiderBytes.');
  $('view').innerHTML = html;
  watchMore();
  renderDeck();
}

// Load the next batch on its own when the Show more button scrolls into view.
const moreObserver = 'IntersectionObserver' in window
  ? new IntersectionObserver(entries => { if (entries.some(e => e.isIntersecting)) showMore(); }, { rootMargin: '600px 0px' })
  : null;
function watchMore() {
  if (!moreObserver) return;
  moreObserver.disconnect();
  const btn = $('view').querySelector('[data-more]');
  if (btn) moreObserver.observe(btn);
}
function showMore() {
  state.limit += SHOW_STEP;
  render();
}

/* ---------- Detail dialog ---------- */
function openPost(id) {
  const p = state.posts.find(x => String(x.id) === id);
  if (!p) return;
  const c = catOf(p.category);
  state.lastFocus = document.activeElement;
  $('sheet').style.setProperty('--c', c.color);
  $('d-cat').textContent = c.key;
  $('d-title').textContent = p.title;
  $('d-meta').innerHTML = metaRow('when', whenLabel(p), p.dueDate ? 'due' : '') + metaRow('where', p.location);
  $('d-meta').hidden = !$('d-meta').innerHTML;
  $('d-about').textContent = p.about || '';
  $('d-link').hidden = !p.link;
  if (p.link) $('d-link').href = p.link;
  state.openId = String(p.id);
  syncSaveButton();
  $('scrim').hidden = false;
  document.body.style.overflow = 'hidden';
  $('d-close').focus();
}
function syncSaveButton() {
  const on = isSaved(state.openId);
  $('d-save').textContent = on ? 'Saved' : 'Save';
  $('d-save').setAttribute('aria-pressed', String(on));
  const p = state.posts.find(x => String(x.id) === state.openId);
  $('d-cal').hidden = !on || !p || !calEvent(p);
  $('d-cal').innerHTML = !$('d-cal').hidden ? calButtons(p, false) : '';
}
function saveIcs(posts) {
  const events = posts.map(calEvent).filter(Boolean);
  if (!events.length) return;
  const name = events.length === 1 ? slug(posts[0].title) + '.ics' : 'spiderbytes-saved.ics';
  downloadIcs(name, icsFile(events));
}
function calClick(ev) {
  const one = ev.target.closest('[data-ics]');
  if (one) { saveIcs(state.posts.filter(p => String(p.id) === one.dataset.ics)); return true; }
  if (ev.target.closest('[data-ics-all]')) { saveIcs(buckets().saved); return true; }
  const un = ev.target.closest('[data-unsave]');
  if (un) { setSaved(un.dataset.unsave, false); render(); return true; }
  return !!ev.target.closest('.cal-btn');
}
function closePost() {
  $('scrim').hidden = true;
  document.body.style.overflow = '';
  if (state.lastFocus) state.lastFocus.focus();
}

/* ---------- Events ---------- */
function route() {
  const h = location.hash.replace('#', '');
  if (h === 'swipe') { render(); return; }
  state.view = VIEWS.includes(h) ? h : 'today';
  if (VIEWS.includes(h)) { state.q = ''; $('q').value = ''; state.cat = 'All'; }
  state.limit = SHOW_STEP;
  render();
}
const goBoard = () => $('board').scrollIntoView({ behavior: 'smooth', block: 'start' });

window.addEventListener('hashchange', () => {
  route();
  if (location.hash === '#swipe') $('swipe').scrollIntoView({ behavior: 'smooth', block: 'start' });
  else if (location.hash) goBoard();
});
$('view').addEventListener('click', ev => { if (ev.target.closest('[data-more]')) { showMore(); return; } if (calClick(ev)) return; const el = ev.target.closest('[data-id]'); if (el) openPost(el.dataset.id); });
$('d-cal').addEventListener('click', calClick);
$('view').addEventListener('keydown', ev => {
  const el = ev.target.closest('tr[data-id]');
  if (el && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); openPost(el.dataset.id); }
});
$('chips').addEventListener('click', ev => { const b = ev.target.closest('[data-cat]'); if (b) { state.cat = b.dataset.cat; state.limit = SHOW_STEP; render(); } });
let timer;
$('q').addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => { state.q = $('q').value.trim(); state.limit = SHOW_STEP; render(); }, 150); });
$('search-form').addEventListener('submit', ev => { ev.preventDefault(); state.q = $('q').value.trim(); state.limit = SHOW_STEP; render(); goBoard(); });
$('d-close').addEventListener('click', closePost);
$('d-save').addEventListener('click', () => { setSaved(state.openId, !isSaved(state.openId)); syncSaveButton(); render(); renderDeck(); });
$('scrim').addEventListener('click', ev => { if (ev.target === $('scrim')) closePost(); });
document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && !$('scrim').hidden) closePost(); });

/* ---------- First visit picker ---------- */
function openOnboard() {
  const today = state.posts.filter(p => p.issue_date === state.latest);
  $('ob-grid').innerHTML = CATS.map(c => {
    const n = today.filter(p => p.category === c.key).length;
    return `<button type="button" class="ob-tile" data-first="${esc(c.key)}" style="--c:${c.color}" ${n ? '' : 'disabled'}>
      <b>${esc(c.short)}</b><span>${esc(c.desc)}</span><small>${n ? plural(n, 'post') + ' today' : 'Nothing today'}</small></button>`;
  }).join('');
  state.lastFocus = document.activeElement;
  $('onboard').hidden = false;
  document.body.style.overflow = 'hidden';
  const first = $('onboard').querySelector('.ob-tile:not([disabled])') || $('onboard').querySelector('.ob-all');
  first.focus();
}
function closeOnboard() {
  $('onboard').hidden = true;
  document.body.style.overflow = '';
}
$('onboard').addEventListener('click', ev => {
  const t = ev.target.closest('[data-first]');
  if (!t) return;
  store.set(KEY_FIRST, t.dataset.first);
  closeOnboard();
  history.replaceState(null, '', '#swipe');
  render();
  $('swipe').scrollIntoView({ behavior: 'smooth', block: 'start' });
  $('deck').focus({ preventScroll: true });
});
$('ob-skip').addEventListener('click', () => { store.set(KEY_FIRST, 'All'); closeOnboard(); renderDeck(); goBoard(); });
document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && !$('onboard').hidden) { store.set(KEY_FIRST, 'All'); closeOnboard(); renderDeck(); } });

/* ---------- Swipe deck ---------- */
const REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
let busy = false, undoFrom = null;

const getDecisions = () => store.get(deckKey(), []);          // [{ id, d: 'save' | 'skip' }], in swipe order
const setDecisions = list => store.set(deckKey(), list);

function deckOrder() {
  const first = store.get(KEY_FIRST, 'All');
  const today = state.posts.filter(p => p.issue_date === state.latest);
  const rank = k => (k === first ? -1 : CATS.findIndex(c => c.key === k) + (CATS.some(c => c.key === k) ? 0 : 99));
  return [...today].sort((a, b) => rank(a.category) - rank(b.category) || byTime(a, b));
}

function shortSummary(t) {
  const text = String(t || '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  // Sentence ends are a period, ! or ? followed by a capital letter, but not after short abbreviations like "Sept." or "Dr."
  const ABBR = /\b(Sept?|Oct|Nov|Dec|Jan|Feb|Mar|Apr|Aug|Dr|Mr|Mrs|Ms|Prof|St|Ave|Rm|No|vs|etc|Jr|Sr)\.$/i;
  const parts = text.split(/(?<=[.!?])\s+(?=["“A-Z])/);
  const sentences = [];
  for (const part of parts) {
    if (sentences.length && ABBR.test(sentences[sentences.length - 1])) sentences[sentences.length - 1] += ' ' + part;
    else sentences.push(part);
  }
  let out = '';
  for (const s of sentences) {
    if (!out) out = s;
    else if (out.length < 50 || (out.length < 70 && (out + ' ' + s).length <= 180)) out += ' ' + s;
    else break;
  }
  if (out.length > 180) out = out.slice(0, 177).replace(/\s+\S*$/, '') + '…';
  return out;
}

function fact(kind, text, cls = '') {
  return text ? `<span class="fact ${cls}">${kind === 'save' ? ICON_SAVE : ICON[kind]}<span>${esc(text)}</span></span>` : '';
}

function makeCard(p, pos, total) {
  const c = catOf(p.category);
  const el = document.createElement('article');
  el.className = 'swipe-card';
  el.dataset.id = p.id;
  el.style.setProperty('--c', c.color);
  el.innerHTML = `
    <span class="stamp save">SAVE</span><span class="stamp skip">SKIP</span>
    <div class="sc-top"><span class="sc-cat">${esc(c.short)}</span><span class="sc-count">${pos} of ${total}</span></div>
    <h3 class="sc-title">${esc(p.title)}</h3>
    <p class="sc-sum">${esc(shortSummary(p.about))}</p>
    <div class="sc-facts">${fact('when', whenLabel(p), p.dueDate ? 'due' : '')}${fact('where', p.location)}</div>
    <div class="sc-hint">Tap for details</div>`;
  return el;
}

function renderDeck() {
  if (!state.loaded) return;
  const order = deckOrder();
  $('swipe').hidden = !order.length;
  if (!order.length) return;

  const first = store.get(KEY_FIRST, 'All');
  const present = CATS.filter(c => order.some(p => p.category === c.key));
  $('first-pills').innerHTML = [`<button type="button" data-first="All" aria-pressed="${first === 'All'}">Everything</button>`]
    .concat(present.map(c => `<button type="button" data-first="${esc(c.key)}" style="--c:${c.color}" aria-pressed="${first === c.key}"><i></i>${esc(c.short)}</button>`)).join('');

  const decisions = getDecisions();
  const done = new Set(decisions.map(d => String(d.id)));
  const rest = order.filter(p => !done.has(String(p.id)));
  const savedHere = order.filter(p => isSaved(p.id)).length;
  const seen = order.length - rest.length;

  $('deck-progress').textContent = rest.length ? `Card ${seen + 1} of ${order.length}` : `All ${order.length} cards seen`;
  $('deck-saved').textContent = savedHere + ' saved';
  $('deck-bar').style.width = (seen / order.length * 100) + '%';
  $('deck-undo').disabled = !decisions.length;
  ['deck-skip', 'deck-save', 'deck-info'].forEach(id => { $(id).disabled = !rest.length; });

  const deck = $('deck');
  const top3 = rest.slice(0, 3);
  const keep = new Set(top3.map(p => String(p.id)));
  deck.querySelectorAll('.swipe-card').forEach(el => { if (!keep.has(el.dataset.id)) el.remove(); });
  const doneEl = deck.querySelector('.deck-done');
  if (doneEl) doneEl.remove();

  if (!rest.length) {
    deck.insertAdjacentHTML('beforeend', `<div class="deck-done">
      <div class="eyebrow">You're caught up</div>
      <h3>That's the whole issue.</h3>
      <p>You saved ${plural(savedHere, 'post')} from ${esc(longDay(state.latest))}.</p>
      <a class="button dark" href="#saved">See saved posts</a>
      <a class="button" href="#today">Browse the full board</a></div>`);
    return;
  }

  top3.forEach((p, i) => {
    let el = deck.querySelector(`.swipe-card[data-id="${CSS.escape(String(p.id))}"]`);
    if (!el) {
      el = makeCard(p, order.indexOf(p) + 1, order.length);
      el.style.setProperty('--i', 3);
      if (i === 0 && undoFrom && !REDUCED) {
        el.style.transition = 'none';
        el.style.transform = `translateX(${undoFrom === 'save' ? 140 : -140}%) rotate(${undoFrom === 'save' ? 22 : -22}deg)`;
      }
      deck.insertBefore(el, deck.firstChild);
      void el.offsetWidth;
      el.style.transition = '';
      el.style.transform = '';
    }
    el.style.setProperty('--i', i);
    el.style.zIndex = String(10 - i);
    el.classList.toggle('top', i === 0);
    el.setAttribute('aria-hidden', i === 0 ? 'false' : 'true');
    if (i === 0 && !el.dataset.bound) bindDrag(el);
  });
  undoFrom = null;
}

function decide(id, d) {
  const list = getDecisions().filter(x => String(x.id) !== String(id));
  list.push({ id: String(id), d });
  setDecisions(list);
  if (d === 'save') setSaved(id, true);
  render();
}

function fly(el, d) {
  if (busy || !el) return;
  busy = true;
  const done = () => { busy = false; decide(el.dataset.id, d); };
  if (REDUCED) return done();
  el.style.transition = 'transform .34s cubic-bezier(.3,.6,.4,1), opacity .34s ease';
  el.style.transform = `translate(${d === 'save' ? 150 : -150}%, 30px) rotate(${d === 'save' ? 24 : -24}deg)`;
  el.style.opacity = '0';
  el.querySelector('.stamp.' + d).style.opacity = '1';
  setTimeout(done, 300);
}

function bindDrag(el) {
  el.dataset.bound = '1';
  let sx = 0, sy = 0, dx = 0, dy = 0, down = false, moved = false;
  const stamps = () => [el.querySelector('.stamp.save'), el.querySelector('.stamp.skip')];
  el.addEventListener('pointerdown', e => {
    if (busy || (e.pointerType === 'mouse' && e.button !== 0)) return;
    down = true; moved = false; dx = dy = 0; sx = e.clientX; sy = e.clientY;
    el.setPointerCapture(e.pointerId);
    el.style.transition = 'none';
  });
  el.addEventListener('pointermove', e => {
    if (!down) return;
    dx = e.clientX - sx; dy = e.clientY - sy;
    if (Math.abs(dx) > 6) moved = true;
    el.style.transform = `translate(${dx}px, ${dy * .2}px) rotate(${dx / 18}deg)`;
    const [sv, sk] = stamps();
    sv.style.opacity = Math.max(0, Math.min(1, dx / 110));
    sk.style.opacity = Math.max(0, Math.min(1, -dx / 110));
  });
  const end = cancel => {
    if (!down) return;
    down = false;
    el.style.transition = '';
    if (!cancel && dx > 110) return fly(el, 'save');
    if (!cancel && dx < -110) return fly(el, 'skip');
    el.style.transform = '';
    stamps().forEach(s => { s.style.opacity = ''; });
    if (!cancel && !moved) openPost(el.dataset.id);
  };
  el.addEventListener('pointerup', () => end(false));
  el.addEventListener('pointercancel', () => end(true));
}

const topCard = () => $('deck').querySelector('.swipe-card.top');
$('deck-skip').addEventListener('click', () => fly(topCard(), 'skip'));
$('deck-save').addEventListener('click', () => fly(topCard(), 'save'));
$('deck-info').addEventListener('click', () => { const t = topCard(); if (t) openPost(t.dataset.id); });
$('deck-undo').addEventListener('click', () => {
  const list = getDecisions();
  const last = list.pop();
  if (!last) return;
  setDecisions(list);
  if (last.d === 'save') setSaved(last.id, false);
  undoFrom = last.d;
  render();
});
$('deck-restart').addEventListener('click', () => { setDecisions([]); render(); });
$('deck').addEventListener('keydown', ev => {
  if (ev.key === 'ArrowRight') { ev.preventDefault(); fly(topCard(), 'save'); }
  else if (ev.key === 'ArrowLeft') { ev.preventDefault(); fly(topCard(), 'skip'); }
  else if (ev.key === 'Enter' || ev.key === 'ArrowUp') { const t = topCard(); if (t) { ev.preventDefault(); openPost(t.dataset.id); } }
});
$('first-pills').addEventListener('click', ev => {
  const b = ev.target.closest('[data-first]');
  if (!b) return;
  store.set(KEY_FIRST, b.dataset.first);
  $('deck').querySelectorAll('.swipe-card').forEach(el => el.remove());
  renderDeck();
});

/* ---------- Contact form ---------- */
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const cmsg = (text, err) => { $('c-msg').textContent = text; $('c-msg').classList.toggle('err', !!err); };
$('c-body').addEventListener('input', () => { $('c-count').textContent = $('c-body').value.length.toLocaleString() + ' / 2,000'; });
$('contact-form').addEventListener('submit', async ev => {
  ev.preventDefault();
  const email = $('c-email').value.trim(), body = $('c-body').value.trim(), topic = $('c-topic').value;
  if (!EMAIL_RE.test(email)) { cmsg('Add an email address so you can get a reply.', true); $('c-email').focus(); return; }
  if (body.length < 3) { cmsg('Write a short message first.', true); $('c-body').focus(); return; }
  if ($('c-site').value) { cmsg('Thanks, your message was sent.'); return; } // filled by a bot, quietly dropped
  if (!LIVE) { cmsg('Preview mode: messages send once the site is connected to Supabase. Nothing was sent.', true); return; }
  $('c-send').disabled = true;
  cmsg('Sending…');
  try {
    const sb = await supabase();
    const { error } = await sb.from('messages').insert({ email, topic, body });
    if (error) throw error;
    $('c-body').value = '';
    $('c-count').textContent = '0 / 2,000';
    cmsg('Sent. Thanks! You will get a reply at ' + email + '.');
  } catch (err) {
    console.error(err);
    cmsg('That did not send. Your message is still here, so try again in a minute.', true);
  } finally {
    $('c-send').disabled = false;
  }
});

/* ---------- Assistant ---------- */
// The helper answers about what is current: the last 60 days, plus anything still coming up from older issues.
const current = () => {
  const since = addDays(state.ref, -60);
  return state.posts.filter(p => p.issue_date >= since || p.eventDate >= state.ref || p.dueDate >= state.ref);
};
initAssistant({
  posts: current,
  ref: () => state.ref,
  latest: () => state.latest,
  isSaved,
  setSaved,
  openPost,
  whenLabel,
  changed: () => render(),
  dialogOpen: () => !$('scrim').hidden
});

route();
load();
