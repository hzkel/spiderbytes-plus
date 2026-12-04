"""Tests for the inbox bot. Run from the project folder:  python3 -m unittest discover automation/tests -v

Needs only Python 3.9+. The parity test also needs Node, to run parser.js side by side.
"""
import datetime, email, email.policy, http.server, io, json, os, random, re, shutil, subprocess, sys, threading, unittest
from contextlib import redirect_stdout
from email.message import EmailMessage
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from email.mime.message import MIMEMessage
from html import escape

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, os.path.dirname(HERE))
import inbox_to_posts as bot                      # noqa: E402
from spiderbytes_parser import parse_spiderbytes  # noqa: E402

with open(os.path.join(HERE, 'fixtures', 'sample_email.txt'), encoding='utf-8') as _f:
    SAMPLE = _f.read()
ISSUE = SAMPLE.split('Subject: SpiderBytes\n', 1)[1]          # the issue itself, without the forward header
ME = 'hzkel.mekonen@richmond.edu'
PASS_AUTH = 'mx.google.com; dkim=pass header.i=@richmond.edu header.s=google; spf=pass smtp.mailfrom=' + ME + '; dmarc=pass (p=QUARANTINE) header.from=richmond.edu'
FAIL_AUTH = 'mx.google.com; dkim=fail header.i=@richmond.edu; spf=softfail; dmarc=fail (p=QUARANTINE) header.from=richmond.edu'


def settings(**over):
    env = {'IMAP_USER': 'spiderbytesplus.bot@gmail.com', 'IMAP_PASSWORD': 'abcd efgh ijkl mnop', 'ALLOWED_SENDERS': ME,
           'SUPABASE_URL': 'http://127.0.0.1:0', 'SUPABASE_KEY': 'sb_publishable_test', 'BOT_EMAIL': 'bot@example.com',
           'BOT_PASSWORD': 'pw', 'SEND_RECEIPTS': 'false'}
    env.update(over)
    return bot.Settings(env)


def gmail_forward(body_text, sender=ME, auth=PASS_AUTH, html_too=True):
    fwd = ('---------- Forwarded message ---------\nFrom: SpiderBytes <spiderbytes@richmond.edu>\n'
           'Date: Mon, Sep 21, 2026 at 12:05 AM\nSubject: SpiderBytes\nTo: <' + ME + '>\n\n\n' + body_text)
    m = MIMEMultipart('alternative')
    m.attach(MIMEText(fwd, 'plain', 'utf-8'))
    if html_too:
        m.attach(MIMEText('<div dir="ltr">' + escape(fwd).replace('\n', '<br>') + '</div>', 'html', 'utf-8'))
    return finish(m, sender, auth, 'Fwd: SpiderBytes')


def finish(m, sender, auth, subject):
    if auth:
        m['Authentication-Results'] = auth
    m['From'] = sender
    m['To'] = 'spiderbytesplus.bot@gmail.com'
    m['Subject'] = subject
    m['Date'] = 'Mon, 21 Sep 2026 08:14:00 -0400'
    m['Message-ID'] = '<abc@mail.gmail.com>'
    return email.message_from_bytes(m.as_bytes(), policy=email.policy.default)


# ------------------------------------------------------------------ parser parity

@unittest.skipUnless(shutil.which('node'), 'Node is needed to run parser.js')
class ParserParity(unittest.TestCase):
    def js(self, texts):
        out = subprocess.run(['node', os.path.join(HERE, 'js_parse.mjs')], input=json.dumps(texts), text=True,
                             capture_output=True, cwd=ROOT, check=True)
        return json.loads(out.stdout)

    def test_sample_issue_matches_parser_js(self):
        py = parse_spiderbytes(SAMPLE)
        self.assertGreater(len(py), 20)
        self.assertEqual(py, self.js([SAMPLE])[0])

    def test_edge_cases_match(self):
        edge = '\n'.join([
            'Message 1........................back to index', 'From: A <a@richmond.edu>', 'Subject: Hello there   friends',
            'Category: Cultural/Social', 'URL: javascript:alert(1)', '', 'Hello! Come by.', '', 'Apply by Oct. 2 at noon. Due soon!',
            'Message 2........................back to index', 'Subject: Same Thing', 'URL: https://x.richmond.edu/a).', '', 'Words words words here.',
            'Message 3........................back to index', 'Subject: Same Thing again', 'URL: https://x.richmond.edu/a', '', 'Words words words here.',
            'Message 4........................back to index', 'Subject: Times', 'EventDate: Friday 25SEP2026 12:00 AM', '', '- a\n- b\n4-5 p.m.\n',
            'Message 5........................back to index', 'Category: none', '', 'no subject so skipped',
            'Message 6........................back to index', 'Subject: Café — “quotes” ü', 'Category: Weird Thing', '', 'Due Sept 30. ' + 'Long sentence here. ' * 30,
            'For information about SpiderBytes see', 'Message 7........................back to index', 'Subject: after footer'])
        quoted = '\r\n'.join('> ' + l for l in edge.split('\n'))
        self.assertEqual([parse_spiderbytes(t) for t in (edge, quoted)], self.js([edge, quoted]))

    def test_two_hundred_random_variants_match(self):
        rng = random.Random(42)
        blocks = re.split(r'(?=^Message \d+\.{3,})', ISSUE, flags=re.M)
        texts = []
        for _ in range(200):
            picked = rng.sample(blocks, rng.randint(1, len(blocks)))
            out = []
            for b in picked:
                lines = b.split('\n')
                if rng.random() < .4:
                    lines = lines[:rng.randint(1, len(lines))]
                if rng.random() < .2:
                    rng.shuffle(lines[3:])
                out.append('\n'.join(lines))
            texts.append(('\r\n' if rng.random() < .3 else '\n').join(out))
        self.assertEqual([parse_spiderbytes(t) for t in texts], self.js(texts))


# ------------------------------------------------------------------ reading emails

class ReadingEmails(unittest.TestCase):
    expected = parse_spiderbytes(SAMPLE)

    def ids_titles(self, posts):
        return [(p['id'], p['title'], p['link'], p['when']) for p in posts]

    def test_gmail_forward_plain_and_html(self):
        msg = gmail_forward(ISSUE)
        text = bot.email_text(msg)
        self.assertEqual(self.ids_titles(parse_spiderbytes(text)), self.ids_titles(self.expected))
        self.assertEqual(bot.issue_date(text, msg), datetime.date(2026, 9, 21))

    def test_html_only_forward(self):
        msg = gmail_forward(ISSUE, html_too=False)
        msg = finish(MIMEText('<html><head><style>p{}</style></head><body><div>' + escape(ISSUE).replace('\n', '<br>\n') + '</div></body></html>', 'html', 'utf-8'), ME, PASS_AUTH, 'Fwd: SpiderBytes')
        got = parse_spiderbytes(bot.email_text(msg))
        self.assertEqual(self.ids_titles(got), self.ids_titles(self.expected))
        self.assertEqual(bot.issue_date(bot.email_text(msg), msg), datetime.date(2026, 9, 21), 'falls back to when it arrived')

    def test_outlook_quoted_flowed_forward(self):
        head = 'From: SpiderBytes <spiderbytes@richmond.edu>\nSent: Monday, September 21, 2026 12:05 AM\nTo: Me\nSubject: SpiderBytes\n\n'
        quoted = '\n'.join('> ' + l if l else '>' for l in (head + ISSUE).split('\n'))
        # wrap long lines the way format=flowed does: a trailing space marks a soft break
        wrapped = []
        for line in quoted.split('\n'):
            while len(line) > 70 and ' ' in line[40:70]:
                cut = line.rindex(' ', 40, 70) + 1
                wrapped.append(line[:cut]); line = '> ' + line[cut:] if line.startswith('>') else line[cut:]
            wrapped.append(line)
        part = MIMEText('Here is today\'s.\n\n' + '\n'.join(wrapped), 'plain', 'utf-8')
        part.set_param('format', 'flowed')
        msg = finish(part, ME, PASS_AUTH, 'FW: SpiderBytes')
        text = bot.email_text(msg)
        self.assertEqual(len(parse_spiderbytes(text)), len(self.expected))
        self.assertEqual(bot.issue_date(text, msg), datetime.date(2026, 9, 21))

    def test_forward_as_attachment(self):
        inner = EmailMessage()
        inner['From'] = 'SpiderBytes <spiderbytes@richmond.edu>'
        inner['Subject'] = 'SpiderBytes'
        inner.set_content(ISSUE)
        outer = MIMEMultipart()
        outer.attach(MIMEText('See attached', 'plain'))
        outer.attach(MIMEMessage(inner))
        msg = finish(outer, ME, PASS_AUTH, 'Fwd: SpiderBytes')
        self.assertEqual(len(parse_spiderbytes(bot.email_text(msg))), len(self.expected))

    def test_unicode_survives(self):
        msg = gmail_forward(ISSUE.replace('Tour Guide Application Now Open!', 'Tour Guide Application — Now Open ✨'))
        titles = [p['title'] for p in parse_spiderbytes(bot.email_text(msg))]
        self.assertIn('Tour Guide Application — Now Open ✨', titles)


class Senders(unittest.TestCase):
    def test_allowed_and_confirmed(self):
        self.assertTrue(bot.check_sender(gmail_forward(ISSUE), settings())[0])

    def test_domain_entry(self):
        msg = gmail_forward(ISSUE, sender='Someone <someone@richmond.edu>')
        self.assertFalse(bot.check_sender(msg, settings())[0])
        self.assertTrue(bot.check_sender(msg, settings(ALLOWED_SENDERS='@richmond.edu'))[0])

    def test_stranger_rejected(self):
        ok, _, why = bot.check_sender(gmail_forward(ISSUE, sender='x@gmail.com'), settings())
        self.assertFalse(ok)
        self.assertIn('ALLOWED_SENDERS', why)

    def test_spoofed_sender_rejected(self):
        self.assertFalse(bot.check_sender(gmail_forward(ISSUE, auth=FAIL_AUTH), settings())[0])
        self.assertFalse(bot.check_sender(gmail_forward(ISSUE, auth=None), settings())[0])

    def test_fake_pass_header_lower_down_does_not_count(self):
        msg = gmail_forward(ISSUE, auth=FAIL_AUTH)
        msg['Authentication-Results'] = PASS_AUTH          # added below the real one, as a forger would
        self.assertFalse(bot.check_sender(msg, settings())[0])

    def test_lookalike_domain_rejected(self):
        auth = 'mx.google.com; dkim=pass header.i=@richmond.edu.evil.com; dmarc=fail'
        self.assertFalse(bot.check_sender(gmail_forward(ISSUE, auth=auth), settings())[0])

    def test_auth_check_can_be_turned_off(self):
        self.assertTrue(bot.check_sender(gmail_forward(ISSUE, auth=None), settings(REQUIRE_SENDER_AUTH='false'))[0])

    def test_secret_key_refused(self):
        self.assertTrue(any('publishable' in m for m in settings(SUPABASE_KEY='sb_secret_abc').missing()))


# ------------------------------------------------------------------ publishing against a stand-in Supabase

class FakeSupabase(http.server.BaseHTTPRequestHandler):
    users = {'bot@example.com': 'pw', 'notadmin@example.com': 'pw'}
    admins = {'bot@example.com'}
    posts, requests, fail_posts = {}, [], False

    def log_message(self, *a):
        pass

    def reply(self, code, body=None):
        raw = b'' if body is None else json.dumps(body).encode()
        self.send_response(code)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def who(self):
        tok = self.headers.get('Authorization', '').replace('Bearer ', '')
        return tok[len('tok-'):] if tok.startswith('tok-') else None

    def do_GET(self):
        FakeSupabase.requests.append(('GET', self.path, dict(self.headers)))
        if self.headers.get('apikey') != 'sb_publishable_test':
            return self.reply(401, {'message': 'Invalid API key'})
        if self.path.startswith('/rest/v1/admins'):
            e = re.search(r'email=eq\.([^&]+)', self.path).group(1).replace('%40', '@')
            return self.reply(200, [{'email': e}] if e == self.who() and e in self.admins else [])
        self.reply(404, {'message': 'nope'})

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get('Content-Length', 0))) or b'null')
        FakeSupabase.requests.append(('POST', self.path, dict(self.headers), body))
        if self.headers.get('apikey') != 'sb_publishable_test':
            return self.reply(401, {'message': 'Invalid API key'})
        if self.path == '/auth/v1/token?grant_type=password':
            if self.users.get(body.get('email')) == body.get('password'):
                return self.reply(200, {'access_token': 'tok-' + body['email']})
            return self.reply(400, {'error_code': 'invalid_credentials', 'msg': 'Invalid login credentials'})
        if self.path == '/rest/v1/posts?on_conflict=id':
            if self.fail_posts:
                return self.reply(503, {'message': 'Service unavailable'})
            if self.who() not in self.admins:
                return self.reply(403, {'code': '42501', 'message': 'new row violates row-level security policy for table "posts"'})
            if 'merge-duplicates' not in self.headers.get('Prefer', ''):
                return self.reply(409, {'message': 'duplicate key'})
            for row in body:
                FakeSupabase.posts[row['id']] = row
            return self.reply(201)
        self.reply(404, {'message': 'nope'})


class Publishing(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), FakeSupabase)
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()
        cls.url = f'http://127.0.0.1:{cls.srv.server_port}'

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()
        cls.srv.server_close()

    def setUp(self):
        FakeSupabase.posts.clear(); FakeSupabase.requests.clear(); FakeSupabase.fail_posts = False

    def db(self, user='bot@example.com', pw='pw'):
        d = bot.Supabase(self.url, 'sb_publishable_test')
        d.sign_in(user, pw)
        return d

    def test_publish_rows_like_the_admin_page(self):
        with redirect_stdout(io.StringIO()):
            outcome, _ = bot.process(gmail_forward(ISSUE), settings(), self.db())
        self.assertEqual(outcome, 'posted')
        expected = parse_spiderbytes(SAMPLE)
        self.assertEqual(len(FakeSupabase.posts), len(expected))
        row = FakeSupabase.posts[expected[0]['id']]
        self.assertEqual(set(row), {'id', 'issue_date', 'category', 'title', 'about', 'when_at', 'when_kind', 'when_text', 'location', 'link'})
        self.assertEqual(row['issue_date'], '2026-09-21')
        self.assertEqual(row['title'], expected[0]['title'])
        post = [r for r in FakeSupabase.requests if r[0] == 'POST' and 'posts' in r[1]][0]
        sent = {k.lower(): v for k, v in post[2].items()}
        self.assertEqual(sent['authorization'], 'Bearer tok-bot@example.com')
        self.assertEqual(sent['apikey'], 'sb_publishable_test')

    def test_forwarding_twice_does_not_duplicate(self):
        with redirect_stdout(io.StringIO()):
            bot.process(gmail_forward(ISSUE), settings(), self.db())
            n = len(FakeSupabase.posts)
            bot.process(gmail_forward(ISSUE), settings(), self.db())
        self.assertEqual(len(FakeSupabase.posts), n)

    def test_wrong_password(self):
        with self.assertRaises(bot.PublishError) as e:
            self.db(pw='nope')
        self.assertIn('Invalid login credentials', str(e.exception))

    def test_bot_not_on_admin_list(self):
        with self.assertRaises(bot.PublishError) as e:
            self.db(user='notadmin@example.com')
        self.assertIn('admins list', str(e.exception))

    def test_outage_means_retry(self):
        FakeSupabase.fail_posts = True
        with redirect_stdout(io.StringIO()):
            outcome, note = bot.process(gmail_forward(ISSUE), settings(), self.db())
        self.assertEqual(outcome, 'retry')
        self.assertIn('503', note)

    def test_not_a_spiderbytes_email(self):
        m = MIMEText('Hey, want to get lunch?', 'plain')
        with redirect_stdout(io.StringIO()):
            outcome, _ = bot.process(finish(m, ME, PASS_AUTH, 'lunch'), settings(), self.db())
        self.assertEqual(outcome, 'skipped')
        self.assertEqual(FakeSupabase.posts, {})

    def test_cli_file_and_dry_run(self):
        path = os.path.join(HERE, 'fixtures', 'sample_email.txt')
        env = {'SUPABASE_URL': self.url, 'SUPABASE_KEY': 'sb_publishable_test', 'BOT_EMAIL': 'bot@example.com', 'BOT_PASSWORD': 'pw'}
        old = {k: os.environ.get(k) for k in env}
        os.environ.update(env)
        try:
            out = io.StringIO()
            with redirect_stdout(out):
                self.assertEqual(bot.main(['--file', path, '--dry-run']), 0)
            self.assertIn('New RSO Application Info', out.getvalue())
            self.assertEqual(FakeSupabase.posts, {})
            with redirect_stdout(io.StringIO()):
                self.assertEqual(bot.main(['--file', path, '--date', '2026-09-22']), 0)
            self.assertTrue(FakeSupabase.posts)
            self.assertEqual({r['issue_date'] for r in FakeSupabase.posts.values()}, {'2026-09-22'})
        finally:
            for k, v in old.items():
                if v is None: os.environ.pop(k, None)
                else: os.environ[k] = v


# ------------------------------------------------------------------ the inbox, with a stand-in IMAP server

class FakeIMAP:
    def __init__(self, host, mail):
        self.mail = mail          # uid -> {'raw', 'flags', 'folder'}
        self.readonly = None
        self.calls = []

    def login(self, u, p): self.calls.append(('login', u, p)); return 'OK', [b'ok']
    def select(self, box, readonly=False): self.readonly = readonly; return 'OK', [b'1']
    def capability(self): return 'OK', [b'IMAP4rev1 MOVE UIDPLUS']
    def create(self, name): self.calls.append(('create', name)); return 'NO', [b'exists']
    def expunge(self): return 'OK', []
    def logout(self): return 'BYE', []

    def uid(self, cmd, *args):
        self.calls.append(('uid', cmd) + args)
        if cmd == 'SEARCH':
            return 'OK', [b' '.join(u for u, m in self.mail.items() if m['folder'] == 'INBOX' and '\\Seen' not in m['flags'])]
        if cmd == 'FETCH':
            return 'OK', [(b'1 (UID ' + args[0] + b' BODY[] {n}', self.mail[args[0]]['raw']), b')']
        assert not self.readonly, 'changed the mailbox during a dry run'
        if cmd == 'STORE':
            self.mail[args[0]]['flags'].add('\\Seen'); return 'OK', []
        if cmd == 'MOVE':
            self.mail[args[0]]['folder'] = args[1]; return 'OK', []
        raise AssertionError(cmd)


class Inbox(Publishing):
    def mailbox(self):
        return {
            b'1': {'raw': gmail_forward(ISSUE).as_bytes(), 'flags': set(), 'folder': 'INBOX'},
            b'2': {'raw': gmail_forward(ISSUE, sender='prankster@gmail.com').as_bytes(), 'flags': set(), 'folder': 'INBOX'},
            b'3': {'raw': gmail_forward(ISSUE, auth=FAIL_AUTH).as_bytes(), 'flags': set(), 'folder': 'INBOX'},
            b'4': {'raw': b'Subject: old\r\nFrom: ' + ME.encode() + b'\r\n\r\nhi', 'flags': {'\\Seen'}, 'folder': 'INBOX'},
        }

    def run_inbox(self, mail, **kw):
        fake = {}
        def factory(host):
            fake['imap'] = FakeIMAP(host, mail); return fake['imap']
        with redirect_stdout(io.StringIO()):
            counts = bot.check_inbox(settings(), kw.pop('db', None) or self.db(), imap_factory=factory, **kw)
        return counts, fake['imap']

    def test_posts_good_mail_and_files_everything(self):
        mail = self.mailbox()
        counts, imap = self.run_inbox(mail)
        self.assertEqual(counts, {'posted': 1, 'skipped': 2, 'retry': 0})
        self.assertEqual(mail[b'1']['folder'], 'SpiderBytes-Posted')
        self.assertEqual(mail[b'2']['folder'], 'SpiderBytes-Skipped')
        self.assertEqual(mail[b'3']['folder'], 'SpiderBytes-Skipped')
        self.assertEqual(mail[b'4']['folder'], 'INBOX', 'already read mail is left alone')
        self.assertIn(('login', 'spiderbytesplus.bot@gmail.com', 'abcdefghijklmnop'), imap.calls, 'spaces in the app password are removed')
        self.assertTrue(all('PEEK' in c[3] for c in imap.calls if c[:2] == ('uid', 'FETCH')))
        self.assertTrue(FakeSupabase.posts)

    def test_dry_run_changes_nothing(self):
        mail = self.mailbox()
        before = json.dumps({k.decode(): [sorted(v['flags']), v['folder']] for k, v in mail.items()})
        counts, imap = self.run_inbox(mail, dry_run=True)
        self.assertTrue(imap.readonly)
        self.assertEqual(before, json.dumps({k.decode(): [sorted(v['flags']), v['folder']] for k, v in mail.items()}))
        self.assertEqual(FakeSupabase.posts, {})

    def test_outage_leaves_mail_for_next_run(self):
        mail = self.mailbox()
        FakeSupabase.fail_posts = True
        counts, _ = self.run_inbox(mail)
        self.assertEqual(counts['retry'], 1)
        self.assertEqual(mail[b'1']['folder'], 'INBOX')
        self.assertNotIn('\\Seen', mail[b'1']['flags'])
        FakeSupabase.fail_posts = False
        counts, _ = self.run_inbox(mail)
        self.assertEqual(counts['posted'], 1)
        self.assertEqual(mail[b'1']['folder'], 'SpiderBytes-Posted')


if __name__ == '__main__':
    unittest.main()
