import { LIVE, supabase, CATS, catOf, esc, todayIso, shortDay, clock } from './shared.js';
import { parseSpiderBytes } from './parser.js';

const $ = id => document.getElementById(id);
let sb = null;
let parsed = [];

const msg = (id, text, err) => { $(id).textContent = text || ''; $(id).classList.toggle('err', !!err); };

/* ---------- Sign in ---------- */
async function start() {
  $('p-date').value = todayIso();
  $('s-issue').value = todayIso();
  $('s-cat').innerHTML = CATS.map(c => `<option>${esc(c.key)}</option>`).join('');

  if (!LIVE) {
    $('setup').hidden = false;
    $('who').textContent = 'Test mode.';
    showTools(false);
    return;
  }
  sb = await supabase();
  const { data } = await sb.auth.getSession();
  if (data.session) await signedIn(data.session.user);
  else $('login').hidden = false;
}

$('login').addEventListener('submit', async ev => {
  ev.preventDefault();
  msg('login-msg', 'Signing in…');
  const { data, error } = await sb.auth.signInWithPassword({ email: $('email').value.trim(), password: $('password').value });
  if (error) return msg('login-msg', 'That email and password did not work.', true);
  msg('login-msg', '');
  await signedIn(data.user);
});

async function signedIn(user) {
  const { data } = await sb.from('admins').select('email').eq('email', user.email).maybeSingle();
  if (!data) {
    $('login').hidden = false;
    msg('login-msg', `${user.email} is signed in but is not on the admin list. Add it to the admins table in Supabase.`, true);
    await sb.auth.signOut();
    return;
  }
  $('login').hidden = true;
  $('who').textContent = 'Signed in as ' + user.email + '.';
  $('signout').hidden = false;
  showTools(true);
  loadRecent();
  loadMessages();
}

$('signout').addEventListener('click', async ev => {
  ev.preventDefault();
  await sb.auth.signOut();
  location.reload();
});

function showTools(canSave) {
  $('tools').hidden = false;
  document.querySelectorAll('[data-tab="single"],[data-tab="recent"],[data-tab="messages"]').forEach(b => { b.hidden = !canSave; });
}

/* ---------- Tabs ---------- */
$('tabs').addEventListener('click', ev => {
  const b = ev.target.closest('[data-tab]');
  if (!b) return;
  document.querySelectorAll('[data-tab]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
  ['paste', 'single', 'recent', 'messages'].forEach(t => { $('tab-' + t).hidden = t !== b.dataset.tab; });
  if (b.dataset.tab === 'recent') loadRecent();
  if (b.dataset.tab === 'messages') loadMessages();
});

/* ---------- Paste an email ---------- */
const whenText = p => p.whenKind === 'event' && p.when
  ? shortDay(p.when.slice(0, 10)) + (p.when.includes('T') ? ', ' + clock(p.when.slice(11, 16)) : '')
  : p.whenText || '';

$('p-text').addEventListener('input', () => {
  const txt = $('p-text').value;
  parsed = txt.trim() ? parseSpiderBytes(txt) : [];
  if (!txt.trim()) { $('p-preview').innerHTML = ''; msg('p-msg', ''); }
  else if (!parsed.length) { $('p-preview').innerHTML = ''; msg('p-msg', 'No posts found. Make sure the paste includes the "Message … back to index" lines.', true); }
  else {
    msg('p-msg', '');
    $('p-preview').innerHTML = `<p class="hint"><strong>${parsed.length} posts found.</strong> Untick any you want to leave out.</p>
      <div class="preview-wrap"><table><thead><tr><th></th><th>Post</th><th>Category</th><th>When</th><th>Where</th></tr></thead><tbody>` +
      parsed.map((p, i) => `<tr><td><input type="checkbox" data-i="${i}" checked aria-label="Include ${esc(p.title)}"></td>
        <td>${esc(p.title)}</td><td><span class="tag" style="--c:${catOf(p.category).color}">${esc(catOf(p.category).short)}</span></td>
        <td>${esc(whenText(p))}</td><td>${esc(p.where)}</td></tr>`).join('') + '</tbody></table></div>';
  }
  updatePasteButton();
});
$('p-preview').addEventListener('change', updatePasteButton);

function chosen() {
  const off = new Set([...document.querySelectorAll('#p-preview input:not(:checked)')].map(x => Number(x.dataset.i)));
  return parsed.filter((_, i) => !off.has(i));
}
function updatePasteButton() {
  const n = chosen().length;
  $('p-save').disabled = !n || !LIVE;
  $('p-save').textContent = n ? `Publish ${n} post${n === 1 ? '' : 's'}` : 'Publish posts';
}

$('tab-paste').addEventListener('submit', async ev => {
  ev.preventDefault();
  const date = $('p-date').value;
  const rows = chosen().map(p => ({
    id: String(p.id), issue_date: date, category: p.category, title: p.title, about: p.about,
    when_at: p.when, when_kind: p.whenKind, when_text: p.whenText, location: p.where, link: p.link
  }));
  if (!rows.length || !date) return;
  $('p-save').disabled = true;
  msg('p-msg', 'Publishing…');
  const { error } = await sb.from('posts').upsert(rows, { onConflict: 'id' });
  if (error) { $('p-save').disabled = false; return msg('p-msg', 'Could not publish: ' + error.message, true); }
  msg('p-msg', `Published ${rows.length} posts. They are live on the site now.`);
  $('p-text').value = '';
  $('p-preview').innerHTML = '';
  parsed = [];
  updatePasteButton();
});

/* ---------- Add one post ---------- */
$('s-kind').addEventListener('change', () => {
  $('s-event').hidden = $('s-kind').value !== 'event';
  $('s-due-wrap').hidden = $('s-kind').value !== 'deadline';
});

$('tab-single').addEventListener('submit', async ev => {
  ev.preventDefault();
  const kind = $('s-kind').value;
  const row = {
    id: 'm-' + Date.now(), issue_date: $('s-issue').value || todayIso(),
    category: $('s-cat').value, title: $('s-title').value.trim(), about: $('s-about').value.trim(),
    when_at: '', when_kind: kind, when_text: '', location: $('s-loc').value.trim(), link: $('s-link').value.trim()
  };
  if (kind === 'event') {
    if (!$('s-date').value) return msg('s-msg', 'Add the event date.', true);
    row.when_at = $('s-date').value + ($('s-time').value ? 'T' + $('s-time').value : '');
  }
  if (kind === 'deadline') {
    if (!$('s-due').value) return msg('s-msg', 'Add the due date.', true);
    row.when_text = 'Due ' + new Date($('s-due').value + 'T12:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }
  msg('s-msg', 'Publishing…');
  const { error } = await sb.from('posts').insert(row);
  if (error) return msg('s-msg', 'Could not publish: ' + error.message, true);
  msg('s-msg', 'Published. It is live on the site now.');
  ['s-title', 's-about', 's-date', 's-time', 's-due', 's-loc', 's-link'].forEach(id => { $(id).value = ''; });
});

/* ---------- Recent posts ---------- */
async function loadRecent() {
  if (!sb) return;
  const { data, error } = await sb.from('posts').select('id,title,category,issue_date').order('created_at', { ascending: false }).limit(60);
  if (error) { $('recent').innerHTML = `<p class="msg err">${esc(error.message)}</p>`; return; }
  $('recent').innerHTML = data.length ? data.map(p => `<div class="item">
      <div><span class="tag" style="--c:${catOf(p.category).color}">${esc(catOf(p.category).short)}</span><div class="it">${esc(p.title)}</div><div class="hint">Issue of ${esc(shortDay(p.issue_date))}</div></div>
      <button class="button" type="button" data-del="${esc(p.id)}">Delete</button></div>`).join('')
    : '<p class="hint">No posts yet.</p>';
}

$('recent').addEventListener('click', async ev => {
  const b = ev.target.closest('[data-del]');
  if (!b) return;
  if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Tap again to delete'; return; }
  b.disabled = true;
  const { error } = await sb.from('posts').delete().eq('id', b.dataset.del);
  if (error) { b.disabled = false; b.textContent = 'Delete failed'; return; }
  b.closest('.item').remove();
});

/* ---------- Messages from the contact form ---------- */
let showAll = false;
async function loadMessages() {
  if (!sb) return;
  const { data, error } = await sb.from('messages').select('*').order('created_at', { ascending: false }).limit(200);
  if (error) { $('messages').innerHTML = `<p class="msg err">${esc(error.message)}</p>`; return; }
  const open = data.filter(m => !m.handled).length;
  $('msg-badge').hidden = !open;
  $('msg-badge').textContent = open;
  const list = showAll ? data : data.filter(m => !m.handled);
  $('messages').innerHTML = list.length ? list.map(m => {
    const when = new Date(m.created_at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    const reply = 'mailto:' + m.email + '?subject=' + encodeURIComponent('Re: your SpiderBytes+ message') +
      '&body=' + encodeURIComponent('\n\n> ' + m.body.replace(/\n/g, '\n> '));
    return `<article class="message ${m.handled ? 'done' : ''}">
      <div class="message-top"><span class="tag">${esc(m.topic)}</span><span class="hint">${esc(when)}</span></div>
      <p class="message-body">${esc(m.body)}</p>
      <div class="message-actions">
        <a class="cal-btn" href="${esc(reply)}">Reply to ${esc(m.email)}</a>
        <button type="button" class="cal-btn" data-done="${esc(m.id)}" data-val="${m.handled ? '0' : '1'}">${m.handled ? 'Mark not done' : 'Mark done'}</button>
        <button type="button" class="cal-btn quiet" data-msgdel="${esc(m.id)}">Delete</button>
      </div></article>`;
  }).join('') : `<p class="hint">${showAll ? 'No messages yet.' : 'Nothing to answer. Nice.'}</p>`;
}
$('msg-filter').addEventListener('click', ev => {
  const b = ev.target.closest('[data-show]');
  if (!b) return;
  showAll = b.dataset.show === 'all';
  document.querySelectorAll('#msg-filter [data-show]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
  loadMessages();
});
$('messages').addEventListener('click', async ev => {
  const d = ev.target.closest('[data-done]');
  if (d) {
    d.disabled = true;
    const { error } = await sb.from('messages').update({ handled: d.dataset.val === '1' }).eq('id', Number(d.dataset.done));
    if (error) { d.disabled = false; d.textContent = 'Failed, try again'; return; }
    return loadMessages();
  }
  const x = ev.target.closest('[data-msgdel]');
  if (!x) return;
  if (x.dataset.armed !== '1') { x.dataset.armed = '1'; x.textContent = 'Tap again to delete'; return; }
  x.disabled = true;
  const { error } = await sb.from('messages').delete().eq('id', Number(x.dataset.msgdel));
  if (error) { x.disabled = false; x.textContent = 'Delete failed'; return; }
  loadMessages();
});

start();
