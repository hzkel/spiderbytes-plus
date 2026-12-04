"""SpiderBytes email parser: turns the plain text of one SpiderBytes email into posts.

A line for line Python port of parser.js, so an emailed issue and a pasted issue come out the same.
tests/test_automation.py checks the two against each other.
"""
import re

MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
MONTH_RX = r'(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2})(?!\d)'
STOP = set('a an the and or of to in on at for with by is are be this that it as from will you your our we all can if there'.split())

MARKER = re.compile(r'^[ \t]*Message\s+(\d+)\s*\.{3,}\s*back to index[ \t]*$', re.I | re.M)
FIELD = re.compile(r'^(From|To|Subject|Category|Location|EventDate|Cost|URL):[ \t]*(.*)$', re.I)
DUE = re.compile(r'\b(?:apply by|due(?: on| by)?|deadline(?: is)?|closes|until|by)\s+'
                 r'(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*\.?,?\s+)?' + MONTH_RX, re.I)
ANY_DATE = re.compile(r'\b' + MONTH_RX, re.I)
SAFE_LINK = re.compile(r'^https?://', re.I)


def parse_spiderbytes(text):
    """Turns one SpiderBytes email body into a list of posts (dicts with the same keys parser.js uses)."""
    text = re.sub(r'\r\n?', '\n', str(text or ''))
    text = re.sub(r'^>+ ?', '', text, flags=re.M)
    footer = re.search(r'For information about SpiderBytes', text, re.I)
    if footer:
        text = text[:footer.start()]
    marks = [(m.group(1), m.start(), m.end()) for m in MARKER.finditer(text)]
    events = []
    for i, (mid, _, end) in enumerate(marks):
        block = text[end:marks[i + 1][1] if i + 1 < len(marks) else len(text)]
        ev = _parse_block(mid, block)
        if ev:
            events.append(ev)
    return _dedupe(events)


def count_markers(text):
    return len(MARKER.findall(re.sub(r'^>+ ?', '', re.sub(r'\r\n?', '\n', str(text or '')), flags=re.M)))


def _parse_block(mid, block):
    lines = block.split('\n')
    f = {}
    i = 0
    while i < len(lines) and not lines[i].strip():
        i += 1
    while i < len(lines):
        fm = FIELD.match(lines[i])
        if not fm:
            break
        f[fm.group(1).lower()] = fm.group(2).strip()
        i += 1
    body = '\n'.join(lines[i:]).strip()
    if not f.get('subject'):
        return None

    first_url = re.search(r'https?://\S+', body)
    link = re.sub(r'[),.!]+$', '', f.get('url') or (first_url.group(0) if first_url else ''))
    ev = {
        'id': str(mid),
        'category': _normalize_category(f.get('category')),
        'title': re.sub(r'\s+', ' ', f['subject']).strip(),
        'about': _summarize(body),
        'when': '', 'whenKind': '', 'whenText': '',
        'where': (f.get('location') or '').strip(),
        'link': link if SAFE_LINK.match(link) else '',
        '_words': _word_set(body),
    }
    dt = _parse_event_date(f.get('eventdate'))
    if dt:
        ev['when'] = dt
        ev['whenKind'] = 'event'
    else:
        hay = f['subject'] + ' . ' + body
        due = DUE.search(hay)
        anyd = ANY_DATE.search(hay)
        if due:
            ev['whenKind'] = 'deadline'
            ev['whenText'] = 'Due ' + _month_day(due.group(1), due.group(2))
        elif anyd:
            ev['whenKind'] = 'date'
            ev['whenText'] = _month_day(anyd.group(1), anyd.group(2))
    return ev


def _parse_event_date(s):
    """"Thursday 24SEP2026 06:00 PM" -> "2026-09-24T18:00"."""
    m = re.search(r'(\d{1,2})([A-Za-z]{3})(\d{4})\s+(\d{1,2}):(\d{2})\s*([AP])M', str(s or ''), re.I)
    if not m:
        return ''
    mon = m.group(2).lower()
    if mon not in MONTHS:
        return ''
    h = int(m.group(4)) % 12
    if m.group(6).upper() == 'P':
        h += 12
    return f'{m.group(3)}-{MONTHS.index(mon) + 1:02d}-{int(m.group(1)):02d}T{h:02d}:{m.group(5)}'


def _month_day(mon, day):
    name = mon[:3]
    return name[0].upper() + name[1:].lower() + ' ' + str(int(day))


def _normalize_category(c):
    s = str(c or '').lower()
    if 'campus' in s:
        return 'Campus Announcements'
    if 'academic' in s:
        return 'Academic Events'
    if 'cultural' in s or 'social' in s:
        return 'Cultural/Social Events'
    if 'meeting' in s:
        return 'Upcoming Meetings'
    return str(c).strip() if c else 'Other'


LIST_ITEM = re.compile(r'^\s*([-•*▪●]|\d+[.)])\s+')
TIME_ONLY = re.compile(r'^[\d:\s\-–]+(?:[ap]\.?m\.?)?\s*$', re.I)
URL_ONLY = re.compile(r'^\s*(?:[\w ]+:\s*)?https?://\S+\s*$', re.I)
SENTENCE = re.compile(r'(?<=[.!?])\s+(?=["“A-Z])')


def _summarize(body):
    """One or two opening sentences, links removed, about 140 to 300 characters."""
    paragraphs = []
    for p in re.split(r'\n\s*\n', str(body)):
        lines = [l.strip() for l in p.split('\n')]
        lines = [l for l in lines if l and not LIST_ITEM.match(l) and not TIME_ONLY.match(l) and not URL_ONLY.match(l)]
        text = ' '.join(lines)
        text = re.sub(r'https?://\S+', ' ', text)
        text = re.sub(r'\s+', ' ', text)
        text = re.sub(r'\s+[-–—]\s*(?=[,.!?]|$)', '', text)
        text = re.sub(r'\s+([,.!?])', r'\1', text)
        text = re.sub(r':$', '.', text.strip())
        short = len(lines) > 0 and all(len(l) < 45 for l in lines)
        schedule = short and (not re.search(r'[.!?]$', text) or '|' in text or bool(re.search(r':$', lines[-1])))
        paragraphs.append((text, schedule))

    out = ''
    for text, schedule in paragraphs:
        if not text or schedule:
            continue
        if out and not re.search(r'[.!?]$', text):
            continue
        for s in SENTENCE.split(text):
            if not out and re.match(r'(hello|hi|hey|greetings)\b', s, re.I) and len(s) < 40:
                continue
            if out and len(out) + len(s) > 300:
                return _finish(out)
            out = out + ' ' + s if out else s
            if len(out) >= 140:
                return _finish(out)
    return _finish(out)


def _finish(s):
    return re.sub(r'\s+\S*$', '', s[:297]) + '…' if len(s) > 300 else s


def _word_set(text):
    return {w for w in re.findall(r"[a-z0-9']+", str(text).lower()) if w not in STOP}


def _dedupe(events):
    """Drops reposts: same link, or same time and place, with 80% or more shared words."""
    kept = []
    for ev in events:
        dup = False
        for k in kept:
            same_spot = (ev['link'] and ev['link'] == k['link']) or (ev['when'] and ev['when'] == k['when'] and ev['where'] == k['where'])
            if not same_spot:
                continue
            shared = len(ev['_words'] & k['_words'])
            if shared / max(1, min(len(ev['_words']), len(k['_words']))) >= 0.8:
                dup = True
                break
        if not dup:
            kept.append(ev)
    return [{k: v for k, v in ev.items() if k != '_words'} for ev in kept]
