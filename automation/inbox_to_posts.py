#!/usr/bin/env python3
"""SpiderBytes+ inbox bot.

Forward the SpiderBytes email to the bot's inbox. This script reads that inbox, checks who sent it,
splits the email into posts with the same rules as the admin page, and publishes them to the site
by signing in as a bot admin account. No secret Supabase key is ever needed.

  python3 automation/inbox_to_posts.py                    check the inbox once
  python3 automation/inbox_to_posts.py --watch 15         keep checking every 15 minutes
  python3 automation/inbox_to_posts.py --dry-run          read the inbox, publish and change nothing
  python3 automation/inbox_to_posts.py --file issue.eml   post from a saved email (.eml) or pasted text (.txt)

Settings come from environment variables, or from automation/.env (see .env.example).
Only Python 3.9+ is needed, no packages.
"""
import argparse, datetime, email, email.policy, imaplib, json, os, re, smtplib, ssl, sys, time
import urllib.error, urllib.request
from email.message import EmailMessage
from email.utils import parseaddr, parsedate_to_datetime
from html.parser import HTMLParser
from zoneinfo import ZoneInfo

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from spiderbytes_parser import parse_spiderbytes, count_markers, MARKER  # noqa: E402

CAMPUS_TZ = ZoneInfo('America/New_York')
MAX_POSTS = 200          # a real issue has 20 to 40; anything far bigger is not a SpiderBytes email
POSTED_FOLDER = 'SpiderBytes-Posted'     # plain names with no spaces, so they never need quoting
SKIPPED_FOLDER = 'SpiderBytes-Skipped'


def log(*a):
    print(datetime.datetime.now(CAMPUS_TZ).strftime('%H:%M:%S'), *a, flush=True)


# ---------------------------------------------------------------- settings

def load_env_file(path):
    """Reads KEY=value lines into os.environ without overriding values that are already set."""
    if not os.path.exists(path):
        return
    with open(path, encoding='utf-8') as fh:
        lines = fh.read().splitlines()
    for line in lines:
        line = line.strip()
        if not line or line.startswith('#') or '=' not in line:
            continue
        k, v = line.split('=', 1)
        os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


class Settings:
    def __init__(self, env=os.environ):
        g = lambda k, d='': env.get(k, d).strip()
        self.imap_host = g('IMAP_HOST', 'imap.gmail.com')
        self.imap_user = g('IMAP_USER')
        self.imap_password = g('IMAP_PASSWORD').replace(' ', '')   # Google shows app passwords in groups of four
        self.smtp_host = g('SMTP_HOST', 'smtp.gmail.com')
        self.smtp_port = int(g('SMTP_PORT', '465'))
        self.supabase_url = g('SUPABASE_URL').rstrip('/')
        self.supabase_key = g('SUPABASE_KEY')
        self.bot_email = g('BOT_EMAIL')
        self.bot_password = g('BOT_PASSWORD')
        self.allowed = [a.lower() for a in re.split(r'[,\s]+', g('ALLOWED_SENDERS')) if a]
        self.require_auth = g('REQUIRE_SENDER_AUTH', 'true').lower() not in ('0', 'false', 'no')
        self.send_receipts = g('SEND_RECEIPTS', 'true').lower() not in ('0', 'false', 'no')
        self.move_done = g('MOVE_DONE', 'true').lower() not in ('0', 'false', 'no')
        self.site_url = g('SITE_URL')

    def missing(self, need_inbox=True, need_publish=True):
        want = []
        if need_inbox:
            want += ['IMAP_USER', 'IMAP_PASSWORD', 'ALLOWED_SENDERS']
        if need_publish:
            want += ['SUPABASE_URL', 'SUPABASE_KEY', 'BOT_EMAIL', 'BOT_PASSWORD']
        vals = {'IMAP_USER': self.imap_user, 'IMAP_PASSWORD': self.imap_password, 'ALLOWED_SENDERS': self.allowed,
                'SUPABASE_URL': self.supabase_url, 'SUPABASE_KEY': self.supabase_key,
                'BOT_EMAIL': self.bot_email, 'BOT_PASSWORD': self.bot_password}
        out = [k for k in want if not vals[k]]
        if self.supabase_key.startswith('sb_secret_') or 'service_role' in self.supabase_key:
            out.append('SUPABASE_KEY (use the publishable key, never the secret one)')
        return out


# ---------------------------------------------------------------- reading the email

class _TextFromHtml(HTMLParser):
    BLOCK = {'p', 'div', 'br', 'tr', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'table', 'blockquote', 'pre', 'hr'}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.out, self.skip, self.pre = [], 0, 0

    def handle_starttag(self, tag, attrs):
        if tag in ('script', 'style', 'head'):
            self.skip += 1
        elif tag in self.BLOCK:
            self.out.append('\n')
        if tag == 'pre':
            self.pre += 1

    def handle_startendtag(self, tag, attrs):
        if tag in self.BLOCK:
            self.out.append('\n')

    def handle_endtag(self, tag):
        if tag == 'pre':
            self.pre = max(0, self.pre - 1)
        if tag in ('script', 'style', 'head'):
            self.skip = max(0, self.skip - 1)
        elif tag in self.BLOCK and tag != 'br':
            self.out.append('\n')

    def handle_data(self, data):
        if not self.skip:
            # Line breaks in HTML source are just spaces; only tags like <br> and <div> start new lines.
            self.out.append(data if self.pre else re.sub(r'[ \t\r\n\f]+', ' ', data))


def html_to_text(markup):
    p = _TextFromHtml()
    p.feed(markup)
    text = ''.join(p.out).replace('\xa0', ' ')
    text = '\n'.join(l.strip() for l in text.split('\n'))
    return re.sub(r'\n{3,}', '\n\n', text)


def _unflow(text, delsp):
    """Undoes format=flowed line wrapping (RFC 3676), which Apple Mail and Thunderbird use for plain text.
    A line ending in a space continues on the next line with the same quote depth."""
    out, cur, cur_depth = [], None, 0
    for line in text.split('\n'):
        depth = len(line) - len(line.lstrip('>'))
        body = line[depth:]
        if body.startswith(' '):
            body = body[1:]                          # space stuffing
        flowed = body.endswith(' ') and body.rstrip() != '--'
        if cur is not None and depth == cur_depth:
            cur += body
        else:
            if cur is not None:
                out.append(('>' * cur_depth + ' ' if cur_depth else '') + cur)
            cur, cur_depth = body, depth
        if flowed:
            if delsp:
                cur = cur[:-1]
        else:
            out.append(('>' * cur_depth + ' ' if cur_depth else '') + cur)
            cur = None
    if cur is not None:
        out.append(('>' * cur_depth + ' ' if cur_depth else '') + cur)
    return '\n'.join(out)


def _decode(part):
    try:
        text = part.get_content()
    except (LookupError, KeyError, AssertionError):
        raw = part.get_payload(decode=True) or b''
        text = raw.decode(part.get_content_charset() or 'utf-8', errors='replace')
    if not isinstance(text, str):
        return ''
    text = text.replace('\r\n', '\n').replace('\r', '\n')
    if part.get_content_type() == 'text/plain' and (part.get_param('format') or '').lower() == 'flowed':
        text = _unflow(text, (part.get_param('delsp') or '').lower() == 'yes')
    if part.get_content_type() == 'text/html':
        text = html_to_text(text)
    return text


def email_text(msg):
    """The text of the part that holds the SpiderBytes issue: the most "back to index" lines, plain text before HTML."""
    best, best_score = '', (-1, -1)
    for part in msg.walk():
        if part.get_content_type() not in ('text/plain', 'text/html'):
            continue
        if part.get_content_disposition() == 'attachment' and not (part.get_filename() or '').lower().endswith(('.txt', '.htm', '.html')):
            continue
        text = _decode(part)
        score = (count_markers(text), 1 if part.get_content_type() == 'text/plain' else 0)
        if score > best_score:
            best, best_score = text, score
    return best


MONTH_NAMES = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']


def _date_in(s):
    m = re.search(r'\b([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})\b', s)
    if m and m.group(1)[:3].lower() in MONTH_NAMES:
        try:
            return datetime.date(int(m.group(3)), MONTH_NAMES.index(m.group(1)[:3].lower()) + 1, int(m.group(2)))
        except ValueError:
            pass
    m = re.search(r'\b(\d{1,2})/(\d{1,2})/(\d{4})\b', s)
    if m:
        try:
            return datetime.date(int(m.group(3)), int(m.group(1)), int(m.group(2)))
        except ValueError:
            pass
    return None


def issue_date(text, msg=None, today=None):
    """The day of the issue: the original Date or Sent line in the forwarded header, else when the forward arrived."""
    text = re.sub(r'^>+ ?', '', text.replace('\r\n', '\n'), flags=re.M)
    first = MARKER.search(text)
    head = text[:first.start()] if first else text[:3000]
    for line in head.split('\n'):
        if re.match(r'^\W*(Date|Sent)\W*:', line.strip(), re.I):
            d = _date_in(line)
            if d:
                return d
    m = re.search(r'SpiderBytes[^\n]{0,20}?(?:for|of)\s+([^\n]+)', head, re.I)
    if m and _date_in(m.group(1)):
        return _date_in(m.group(1))
    if msg is not None and msg.get('Date'):
        try:
            return parsedate_to_datetime(msg['Date']).astimezone(CAMPUS_TZ).date()
        except (TypeError, ValueError):
            pass
    return today or datetime.datetime.now(CAMPUS_TZ).date()


def check_sender(msg, s):
    """Returns (ok, address, reason). Only allowed senders, and by default only mail that passed the mail server's checks."""
    addr = parseaddr(msg.get('From', ''))[1].lower()
    if not addr:
        return False, addr, 'no sender address'
    domain = addr.rsplit('@', 1)[-1]
    if not any(a == addr or (a.startswith('@') and domain == a[1:]) for a in s.allowed):
        return False, addr, 'sender is not on ALLOWED_SENDERS'
    if s.require_auth:
        results = msg.get_all('Authentication-Results') or []
        top = str(results[0]).lower() if results else ''   # the receiving server adds its own result on top
        dmarc = re.search(r'\bdmarc=(\w+)', top)
        dkim_ok = re.search(r'\bdkim=pass\b[^;]*header\.(?:i|d)=[\w.+-]*@?(?:[\w-]+\.)*' + re.escape(domain) + r'(?![\w.-])', top)
        if not ((dmarc and dmarc.group(1) == 'pass') or dkim_ok):
            return False, addr, 'the mail server could not confirm the sender (no DMARC or DKIM pass)'
    return True, addr, ''


def rows_for(posts, day):
    return [{'id': p['id'], 'issue_date': day.isoformat(), 'category': p['category'], 'title': p['title'],
             'about': p['about'], 'when_at': p['when'], 'when_kind': p['whenKind'], 'when_text': p['whenText'],
             'location': p['where'], 'link': p['link']} for p in posts]


# ---------------------------------------------------------------- publishing

class PublishError(Exception):
    pass


class Supabase:
    """Signs in as the bot admin and writes posts through the same rules (schema.sql) the admin page uses."""

    def __init__(self, url, key):
        self.url, self.key, self.token = url, key, None

    def _call(self, method, path, body=None, headers=None):
        req = urllib.request.Request(self.url + path, method=method,
                                     data=None if body is None else json.dumps(body).encode())
        req.add_header('apikey', self.key)
        req.add_header('Content-Type', 'application/json')
        if self.token:
            req.add_header('Authorization', 'Bearer ' + self.token)
        for k, v in (headers or {}).items():
            req.add_header(k, v)
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                raw = r.read()
                return json.loads(raw) if raw else None
        except urllib.error.HTTPError as e:
            detail = e.read().decode('utf-8', 'replace')
            try:
                j = json.loads(detail)
                detail = j.get('message') or j.get('msg') or j.get('error_description') or detail
            except ValueError:
                pass
            raise PublishError(f'{method} {path.split("?")[0]} failed ({e.code}): {detail}') from None
        except urllib.error.URLError as e:
            raise PublishError(f'could not reach Supabase: {e.reason}') from None

    def sign_in(self, email_addr, password):
        data = self._call('POST', '/auth/v1/token?grant_type=password', {'email': email_addr, 'password': password})
        self.token = data['access_token']
        rows = self._call('GET', '/rest/v1/admins?select=email&email=eq.' + urllib.request.quote(email_addr))
        if not rows:
            raise PublishError(f'{email_addr} signed in but is not on the admins list. Add it in Supabase (see the README).')

    def upsert_posts(self, rows):
        for i in range(0, len(rows), 500):
            self._call('POST', '/rest/v1/posts?on_conflict=id', rows[i:i + 500],
                       {'Prefer': 'resolution=merge-duplicates,return=minimal'})


# ---------------------------------------------------------------- receipts

def send_receipt(s, to, subject, body, in_reply_to=None):
    if not s.send_receipts or not to:
        return
    m = EmailMessage()
    m['From'] = s.imap_user
    m['To'] = to
    m['Subject'] = subject
    if in_reply_to:
        m['In-Reply-To'] = in_reply_to
        m['References'] = in_reply_to
    m.set_content(body)
    try:
        with smtplib.SMTP_SSL(s.smtp_host, s.smtp_port, context=ssl.create_default_context(), timeout=30) as smtp:
            smtp.login(s.imap_user, s.imap_password)
            smtp.send_message(m)
    except (smtplib.SMTPException, OSError) as e:
        log('Could not send the receipt email:', e)


def receipt_text(posts, day, s):
    lines = [f'SpiderBytes+ published {len(posts)} post{"s" if len(posts) != 1 else ""} for {day:%A, %B} {day.day}.', '']
    for p in posts:
        lines.append(f'• {p["title"]}')
    lines += ['', 'Posts with the same message number were updated rather than added twice.']
    if s.site_url:
        lines += ['', 'See them live: ' + s.site_url]
    lines += ['', 'To take one down, delete it in the admin page under Recent posts.']
    return '\n'.join(lines)


# ---------------------------------------------------------------- one email

def process(msg, s, db, dry_run=False, trusted=False, today=None, force_day=None):
    """Handles one email. Returns ('posted' | 'skipped' | 'retry', note)."""
    subject = str(msg.get('Subject', '(no subject)'))
    if not trusted:
        ok, addr, why = check_sender(msg, s)
        if not ok:
            log(f'Skipped "{subject}" from {addr or "unknown"}: {why}.')
            return 'skipped', why
    else:
        addr = parseaddr(msg.get('From', ''))[1]

    text = email_text(msg)
    posts = parse_spiderbytes(text)
    if not posts:
        log(f'Skipped "{subject}": no SpiderBytes posts found in it.')
        if not dry_run and not trusted:
            send_receipt(s, addr, 'SpiderBytes+: nothing posted',
                         'That email did not look like a SpiderBytes issue, so nothing was posted.\n\n'
                         'Forward the original SpiderBytes email itself (not a screenshot or a link), with its '
                         '"Message ... back to index" lines.', msg.get('Message-ID'))
        return 'skipped', 'no posts found'
    if len(posts) > MAX_POSTS:
        log(f'Skipped "{subject}": {len(posts)} posts is far more than any real issue.')
        return 'skipped', 'too many posts'

    day = force_day or issue_date(text, msg, today)
    rows = rows_for(posts, day)
    log(f'Found {len(rows)} posts for the {day:%a %b} {day.day} issue in "{subject}".')
    if dry_run:
        for r in rows:
            when = r['when_at'].replace('T', ' ') or r['when_text']
            log(f'  {r["id"]}  {r["category"][:8]:8}  {r["title"][:60]}' + (f'  [{when}]' if when else ''))
        return 'posted', 'dry run'
    try:
        db.upsert_posts(rows)
    except PublishError as e:
        log('Could not publish, will try again next run:', e)
        return 'retry', str(e)
    log(f'Published {len(rows)} posts.')
    if not trusted:
        send_receipt(s, addr, f'SpiderBytes+: {len(rows)} posts are live', receipt_text(posts, day, s), msg.get('Message-ID'))
    return 'posted', f'{len(rows)} posts'


# ---------------------------------------------------------------- the inbox

def check_inbox(s, db, dry_run=False, imap_factory=imaplib.IMAP4_SSL):
    imap = imap_factory(s.imap_host)
    try:
        imap.login(s.imap_user, s.imap_password)
        imap.select('INBOX', readonly=dry_run)
        typ, data = imap.uid('SEARCH', None, 'UNSEEN')
        uids = data[0].split() if typ == 'OK' and data and data[0] else []
        if not uids:
            log('No new email.')
            return {'posted': 0, 'skipped': 0, 'retry': 0}
        if not dry_run and s.move_done:
            for f in (POSTED_FOLDER, SKIPPED_FOLDER):
                imap.create(f)                       # answers NO, harmlessly, if it already exists
        typ, cap = imap.capability()
        can_move = typ == 'OK' and b'MOVE' in b' '.join(cap).upper().split()
        counts = {'posted': 0, 'skipped': 0, 'retry': 0}
        for uid in uids:
            typ, parts = imap.uid('FETCH', uid, '(BODY.PEEK[])')    # PEEK: reading does not mark it read
            raw = next((p[1] for p in parts or [] if isinstance(p, tuple)), None)
            if typ != 'OK' or raw is None:
                continue
            msg = email.message_from_bytes(raw, policy=email.policy.default)
            outcome, _ = process(msg, s, db, dry_run=dry_run)
            counts[outcome] += 1
            if dry_run or outcome == 'retry':
                continue
            imap.uid('STORE', uid, '+FLAGS', '(\\Seen)')
            if s.move_done:
                folder = POSTED_FOLDER if outcome == 'posted' else SKIPPED_FOLDER
                if can_move:
                    imap.uid('MOVE', uid, folder)
                else:
                    imap.uid('COPY', uid, folder)
                    imap.uid('STORE', uid, '+FLAGS', '(\\Deleted)')
        if not dry_run and s.move_done and not can_move:
            imap.expunge()
        return counts
    finally:
        try:
            imap.logout()
        except Exception:
            pass


# ---------------------------------------------------------------- main

def main(argv=None):
    here = os.path.dirname(os.path.abspath(__file__))
    load_env_file(os.path.join(here, '.env'))
    ap = argparse.ArgumentParser(description='Publish forwarded SpiderBytes emails to SpiderBytes+.')
    ap.add_argument('--watch', type=float, metavar='MINUTES', help='keep running and check every MINUTES')
    ap.add_argument('--dry-run', action='store_true', help='show what would be posted; publish and change nothing')
    ap.add_argument('--file', help='post from a saved .eml file or a .txt file of pasted email text, instead of the inbox')
    ap.add_argument('--date', help='issue date as YYYY-MM-DD (only with --file); normally read from the email')
    a = ap.parse_args(argv)
    s = Settings()

    missing = s.missing(need_inbox=not a.file, need_publish=not a.dry_run)
    if missing:
        print('Missing settings: ' + ', '.join(missing) + '\nSee automation/.env.example and the README.', file=sys.stderr)
        return 2

    db = None
    if not a.dry_run:
        db = Supabase(s.supabase_url, s.supabase_key)
        try:
            db.sign_in(s.bot_email, s.bot_password)
        except PublishError as e:
            print('Could not sign in to Supabase as the bot: ' + str(e), file=sys.stderr)
            return 1

    if a.file:
        with open(a.file, 'rb') as fh:
            raw = fh.read()
        if a.file.lower().endswith('.eml'):
            msg = email.message_from_bytes(raw, policy=email.policy.default)
        else:
            msg = EmailMessage()
            msg['Subject'] = os.path.basename(a.file)
            msg.set_content(raw.decode('utf-8', 'replace'))
        day = datetime.date.fromisoformat(a.date) if a.date else None
        outcome, _ = process(msg, s, db, dry_run=a.dry_run, trusted=True, force_day=day)
        return 0 if outcome == 'posted' else 1

    while True:
        try:
            counts = check_inbox(s, db, dry_run=a.dry_run)
            if any(counts.values()):
                log(f"Done: {counts['posted']} posted, {counts['skipped']} skipped, {counts['retry']} to retry.")
        except (imaplib.IMAP4.error, OSError) as e:
            log('Could not read the inbox:', e)
            if not a.watch:
                return 1
        if not a.watch:
            return 0
        time.sleep(a.watch * 60)
        if db:
            try:
                db.sign_in(s.bot_email, s.bot_password)    # a fresh session each round, so it never expires mid watch
            except PublishError as e:
                log('Could not sign in to Supabase, will try again next round:', e)


if __name__ == '__main__':
    sys.exit(main())
