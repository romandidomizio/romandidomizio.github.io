"""Check scoped claims in the public portfolio and representative local exports.

Run python3 _tools/claim_checks.py and python3 _tools/claim_checks.test.py.
Requires Python 3.12, Poppler's pdftotext and Node 24. No network or writes.
Also review new facts, artwork and video frames against their sources. Updating
a text digest alone cannot verify a claim.
"""
import ast
from collections import Counter, defaultdict
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import subprocess
import sys
import unicodedata


ROOT = Path(__file__).resolve().parents[1]
NAME = 'Roman Di Domizio'
TITLE = 'Cyber Systems Security Engineering Associate'
EMPLOYER = 'Lockheed Martin Space'
COLLEGE = 'University of Colorado Boulder'
EMAIL = 'didomizio214@gmail.com'
RESUME = 'Roman-Di-Domizio-Resume.pdf'
# Role ID, public title, employer, start, end, primary evidence entry.
ROLES = [
    ('assurance', TITLE, EMPLOYER, 'August 2026', 'present', 'current'),
    ('internship', 'Cyber Security Engineer Intern', EMPLOYER, 'May 2026', 'August 2026', 'intern'),
    ('weownnet', 'AI Platform Engineer', 'WeOwnNet', 'July 2025', 'June 2026', 'platform'),
    ('walkxr', 'AI Project Management Intern', 'The Verse', 'March 2025', 'July 2025', 'verse-team'),
    ('hackcu', 'Tech Director', 'HackCU', 'August 2024', 'March 2025', 'hackcu'),
    ('valet', 'Valet', 'Lone Star Valet', 'July 2021', 'July 2022', 'valet'),
    ('detailing', 'Detail Specialist', 'Carmel Car Wash', 'August 2018', 'July 2021', 'detailing'),
]


def clean(text):
    text = unicodedata.normalize('NFKC', text).translate(str.maketrans('‐–−’', "---'"))
    return ' '.join(text.split())


def words(text):
    """Compare the résumé copy across PDF line wrapping, bullets and CSS uppercase."""
    return re.findall(r'[\w]+|[+$%]', clean(text).casefold())


def strings(obj):
    if isinstance(obj, str):
        yield obj
    elif isinstance(obj, dict):
        for item in obj.values():
            yield from strings(item)
    elif isinstance(obj, list):
        for item in obj:
            yield from strings(item)


class Page(HTMLParser):
    """Separate page copy, metadata and stable anchor scopes. Ignore executable JS."""
    VOID = set('area base br col embed hr img input link meta param source track wbr'.split())

    def __init__(self, source):
        super().__init__()
        self.stack = []
        self.parts = defaultdict(list)
        self.headings = defaultdict(list)
        self.meta = []
        self.structured = []
        self.links = []
        self.comparisons = []
        self.feed(source)
        self.close()

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == 'a' and a.get('href'):
            self.links.append(a['href'])
        if tag == 'meta' and a.get('content') and ('property' in a or 'name' in a):
            self.meta.append(a['content'])
        for key in ['alt', 'aria-label', 'title']:
            if a.get(key):
                self.meta.append(a[key])
        if tag == 'nav' and 'role-timeline' in a.get('class', '').split():
            self.stack.append(('timeline', None))
            return
        if tag == 'a' and any(t == 'timeline' for t, _ in self.stack):
            a['id'] = 'timeline' + a.get('href', '')
        if tag == 'figure' and 'data-comparison' in a:
            a.setdefault('id', f'figure/{len(self.comparisons)}')
            self.comparisons.append(dict(a, axes=[], bars=[]))
        if tag in ('svg', 'rect') and self.comparisons:
            chart = self.comparisons[-1]
            if ('figure', chart['id']) in self.stack:
                if tag == 'svg':
                    chart['axes'].append(a.get('viewbox', '').split())
                else:
                    chart['bars'].append(a.get('width'))
        if tag not in self.VOID:
            if tag == 'script' and a.get('type') == 'application/ld+json':
                tag = 'structured'
            self.stack.append((tag, a.get('id')))

    def handle_data(self, text):
        if not self.stack or not text.strip():
            return
        tags = {tag for tag, _ in self.stack}
        if 'structured' in tags:
            self.structured.append(json.loads(text))
        elif 'title' in tags and 'head' in tags:
            self.meta.append(text)
        elif not {'style', 'script'} & tags:
            self.parts[''].append(text)
            for _, key in self.stack:
                if key:
                    self.parts[key].append(text)
                    if tags & {'h1', 'h2', 'h3'}:
                        self.headings[key].append(text)

    def handle_endtag(self, tag):
        if tag not in self.VOID and self.stack:
            self.stack.pop()

    def text(self, anchor=''):
        return clean(' '.join(self.parts.get(anchor, [])))


APPROX = r'(?:about|approx\w*|≈|~)\s*'
HOURS = r'\s*h(?:ours?|rs?)?\b'
MINUTES = r'\s*min(?:utes?)?\b'
VERIFY = (r'\b366\b.{0,52}rules', r'\binclud\w+ human review|human review included',
          APPROX + '30' + HOURS + r'.{0,45}\b3' + HOURS)
SCAN = (r'compar\w*.{0,30}scans?|scan comparison', APPROX + '50' + MINUTES + r'.{0,45}\b3' + MINUTES)
REPORT = (r'report', APPROX + '(?:two|2)' + HOURS, r'before peer review')
SIX = r'\b(?:six|6)[ -]person team|team of (?:six|6)\b'
SUGAR_TEAM = SIX + r'|\b(?:six|6)[ -]person capstone team'
THREE = r'\b(?:three|3)[ -]person (?:Scrum )?team|team of (?:three|3)\b'
DESIGNS = (r'(?:three|3) AI tools', r'\b(?:two|2)\b.{0,35}(?:fund|prototype)')
COUNTS = (r'4,?000\+.{0,35}checks and .{0,58}findings',)
ESTIMATE = (r'vLLM', r'estimat\w*|project\w*|model(?:ed|led)', r'62%.{0,22}short',
            r'95%.{0,22}long')
WALK = (r'storyboard', APPROX + r'90%')
RETRIEVAL_CREDIT = r'with help from an AI engineering intern\b'
ATTENDANCE = (r'attendance (?:rose|grew|increased)(?: by)? 58% (?:that|this) cycle',)
DEGREE = (r'B\.S\. in Computer Science', COLLEGE, 'May 2025')
EVENT = r'\b(?:one|single|1) (?:labeled |marked |rover )?(?:event|interval)\b'
SEVEN = r'\b(?:seven|7)\b'
WINDOWS = (r'\b243 (?:test )?windows', SEVEN + '.{0,90}' + EVENT + '|' + EVENT + '.{0,90}' + SEVEN,
           r'one false alert|1 false alert')
EXTENDED = (r'28 of 36|28/36', r'\b27 ', r'406 unmatched', r'72,406', r'689', r'2,411',
            r'14,594', r'22,612', r'seeded random|random baseline', r'normaliz\w+|test extrema')
DEVELOPMENT = r'in progress|research and design|design stage|(?:is|am|m) designing'
COST = r'\b(?:62|95)\s*%'
PROPOSAL = r'\b(?:estimat\w*|model(?:ed|led)|project(?:ed|ions?)|potential|could|proposed|would)\b'
DELIVERY = r'\b(?:deployed|delivered|launched|shipped|in production|to production|operated|went live|powers)\b'
PLANNED = r'\b(?:LangGraph|vLLM|Rangebook|local AI system|application tracker|security research workspace)\b'


NARRATION = ('Lockheed Martin Space', 'satellite ground software', 'Python tools', 'checks he performs himself',
             '366 rules', 'about 30 hours to three, including human review', 'AI agents', 'source records',
             'helped run', 'WeOwnNet', 'Kubernetes', 'The Verse', *WALK, 'HackCU', 'surplus food',
             'rover data', 'CU Boulder', r'CompTIA Security\+', 'Open Science training')
FILM = (*NARRATION, TITLE, *COUNTS, *DESIGNS, 'three projects', SIX, *VERIFY, *SCAN, *REPORT, 'WalkXR', RETRIEVAL_CREDIT,
        'five months', *ATTENDANCE, 'fictional', 'Sugar', '6,100 NASA readings', EVENT, 'three seasons',
        *DEGREE, 'July 2029', 'May 2026', 'synthetic narrator')


def risks(value):
    """Look for overclaims even if a correct statement survives elsewhere."""
    text = clean(value)
    for line in re.split(r'(?<=[.!?])\s+', text):
        def has(pattern):
            return re.search(pattern, line, re.I)

        if has(COST) and has(r'\bcosts?|\bsav\w+|\bvLLM\b'):
            measured = has(r'\b(?:achieved|realized|delivered|saved|slashed|reduced|cut)\b.{0,42}' + COST)
            qualified = has(r'\b(?:could|would|did not)\s+(?:reduce|cut|save)')
            if not qualified and (measured or not has(PROPOSAL)):
                yield 'Keep server savings as proposed estimates.'
        if has(PLANNED) and has(DELIVERY) and not has(r'\b(?:never|not|unverified|would)\b'):
            yield 'Distinguish designs, proposals and ongoing projects from production work.'
        if has(r'\b(?:production|deployed|operated).{0,40}\bAWS\b') and not has(r'\bstud\w+|\bnot\b'):
            yield 'Separate AWS study from production infrastructure.'
        if has(r'\b(?:my|our|I|Roman|redesign|launch)\b.{0,65}\b(?:increased|boosted|grew|raised|'
               r'caused|drove|lifted) (?:a |the )?(?:58% )?attendance'):
            yield 'Report attendance for the event cycle without causal attribution.'
        if has(r'\b(?:reported|completed|delivered|conducted|processed)\s+(?:at least )?1,?000 reviews per quarter'):
            yield 'A quarterly review target is not a measured achievement.'
        if has(r'\b(?:full|entire) assessment(?:s? (?:in|took|takes)) (?:about )?(?:2|two) hours'):
            yield 'The reporting duration excludes peer review and the wider assessment.'
        events = has(SEVEN + r' (?:independent |separate |distinct |different |new )*'
                     r'(?:incidents?|events?|failures?|anomalies)\b')
        if events and not re.search(r'\b(?:not|never|cannot|no)\b.{0,25}$', line[:events.start()], re.I):
            yield 'Seven overlapping windows describe one event.'
        if has(r'\b36 (?:independent |distinct |separate |physical )+(?:incidents|failures|faults)\b'):
            yield 'Published intervals can share an incident.'
        if has(r'\b(?:earned|holds?|completed|has|have|possess\w*)\b.{0,28}'
               r'\b(?:a master|an? M\.S\.|a doctorate|security clearance)'):
            yield 'Do not infer a graduate credential or clearance.'
        if has(r'\bNASA (?:certification|certified)\b|Open Science 101 certification'):
            yield 'Open Science 101 is training.'
        if has(r'\b4,?000\+\s+(?:vulnerabilities|rules|defects|findings)\b'):
            yield 'The aggregate covers both checks and findings.'


# Use individual anchors instead of comparing entire page snapshots. A correct
# number under another employer does not count as evidence for this section.
PAGE_RULES = {
    'index': (NAME, TITLE, EMPLOYER, 'Boulder, Colorado', SIX, 'one of my three projects',
              *VERIFY, *COUNTS, *DESIGNS, *SCAN, *REPORT, *WALK, *ATTENDANCE),
    'index#skills': ('Python', r'stud\w+.{0,65}AWS'),
    'index#contact': (re.escape(EMAIL),),
    'experience#assurance': (SIX, 'three projects', '2026 review results', 'source', *COUNTS, *DESIGNS, *VERIFY, *SCAN, *REPORT,
                             r'200 engineering hours', r'200-hour budget', r'target.{0,32}1,000 reviews',
                             'per quarter', 'at least five demos', 'three or more teams'),
    'experience#internship': (THREE, 'three weeks', r'top 10 (?:out )?of 50\+', '10-week',
                              r'one of four.{0,32}500\+ interns'),
    'experience#weownnet': ('helped', 'DigitalOcean Kubernetes', 'Docker', 'Helm', 'PostgreSQL', 'pgvector', *ESTIMATE),
    'experience#walkxr': (*WALK, RETRIEVAL_CREDIT, 'six to seven', 'retrieval', r'design\w*.{0,60}LangGraph', 'sprints'),
    'experience#hackcu': (THREE, 'five months', 'React', *ATTENDANCE),
    'about': (TITLE, SIX, 'three AI tools', r'(?:two|both) received prototype funding',
              'three seasons', 'ACHA Division I', 'more than 20 hours', 'applying'),
    'education#degree': (*DEGREE, r'GPA 3\.36\b'),
    'education': ('applying', 'aerospace engineering', 'space systems engineering'),
    'certifications#security-plus': (r'CompTIA Security\+', r'Issued July 2026', r'Expires July 2029'),
    'certifications#open-science': ('NASA Open Science 101', 'training', 'May 2026'),
    'projects#curiosity': ('November to December 2025', '6,100', *WINDOWS),
    'projects#mancala': ('100-game', r'minimax won 97', r'pruned version won 99', 'five moves', 'ties as losses'),
    'projects#property': ('204,792', '20%', 'validation', r'about \$255,500 to \$247,400', 'five-fold'),
    'projects#sugar': (SUGAR_TEAM, 'React Native', 'September 2024', 'May 2025'),
    'projects#in-progress': ('coding assistants', 'review', 'early ideas'),
    'verification#case': ('independent', 'assess satellite ground software', 'automate checks', 'invented',
                          'No employer software'),
    'report#case': ('before peer review', 'AI agents', 'designed this example separately', 'fictional records'),
    'inference#case': ('helped', 'DigitalOcean Kubernetes', 'proposed vLLM'),
    'memory#case': ('The Verse', 'WeOwnNet', 'designed', 'retrieval'),
    'simulation#case': ('The Verse', 'separate', 'storyboard'),
    'sugar': (SUGAR_TEAM, 'React Native', 'tested with users', r'we built|our team|the team'),
    'pruning': ('independent Mancala experiment', 'constructed positions', '3,382', '914',
                '2,468 visits', '283 visits', 'five moves', 'separate runs', 'simpler score'),
    'curiosity': (*WINDOWS, '131 of 6,100', '23 features', '1,211', '726', '242', '31 votes',
                  r'precision at 31 votes 87\.5%', r'average precision 1\.0\b', '5,425', '35 readings',
                  r'235 [·/] 0', 'full series', *EXTENDED),
    'portfolio#sheet-assurance': ('software assurance', 'I review satellite ground software', 'cybersecurity',
                                  'Python and AI tools', 'automate', *COUNTS, 'combined', SIX, 'our app',
                                  'one of my three projects', *VERIFY, *SCAN, *REPORT, 'separate test',
                                  'separate pipeline', 'AI agents', 'independent demo', 'fictional'),
    'portfolio#sheet-rover': (*WINDOWS, '31 of 200 votes', 'at least 35', '4,635', '116 of 200', '117',
                              'recorded data', 'test extremes'),
    'portfolio#sheet-platform': ('helped', 'DigitalOcean Kubernetes', *ESTIMATE, 'projections', 'independent demo',
                                 'fictional traffic', r'26 go to the hosted service', r'200 finish for about \$0\.13'),
    'portfolio#sheet-walkxr': (*WALK, RETRIEVAL_CREDIT, 'retrieval', 'designed', 'LangGraph', '2025 handoff', 'independent demo',
                               'fictional', 'six to seven', 'weekly sprints'),
    'portfolio#sheet-sugar': (SUGAR_TEAM, 'React Native', 'tested with users', 'fictional listings'),
    'portfolio#sheet-hackcu': (THREE, 'five months', *ATTENDANCE, 'React', 'event-wide outcome'),
    'telemetry': ('portfolio', EVENT, '4,590', '4,720', '5,425', '35 of 50', '31 votes'),
}

FACT_RULES = {
    'current': (TITLE, EMPLOYER, 'Boulder, Colorado'),
    'leadership': (SIX, 'one of his three projects'),
    'verification': (*VERIFY, 'team'),
    'scan': (*SCAN, 'separate'),
    'assessment': (*COUNTS, 'combined'),
    'prototypes': DESIGNS,
    'reports': REPORT,
    'feedback': ('at least five demos', 'three or more teams'),
    'intern': (THREE, 'three weeks', r'top 10 of 50\+'),
    'platform': ('helped', 'production', 'DigitalOcean Kubernetes'),
    'projection': ESTIMATE,
    'verse-simulation': WALK,
    'verse-team': ('first AI', 'six to seven', 'sprints'),
    'verse-design': (RETRIEVAL_CREDIT, 'retrieval', 'designed', 'LangGraph'),
    'hackcu': (THREE, 'five months', *ATTENDANCE),
    'degree': (*DEGREE, r'3\.36\b'),
    'ai-course': ('CU Boulder', 'neural networks', 'undergraduate course', 'coursework only'),
    'plans': ('applying', r'B\.S\.'),
    'aws': (r'stud\w+.{0,65}AWS', 'DigitalOcean'),
    'security-plus': (r'CompTIA Security\+', 'July 2026', 'July 2029'),
    'open-science': ('training', 'May 2026'),
    'curiosity': ('P-10', 'power channel', '6,100', '23 features', 'four classifiers', 'stratified', EVENT),
    'forest': ('31 votes', 'seven test windows', EVENT, 'one false alert', r'87\.5%', r'1\.0\b'),
    'overlap': ('5,425', '35 of 50'),
    'disagreement': ('4,635', '116 of 200 trees voted to alert', '117', EVENT),
    'evaluation': ('28 of 36', '27 MSL', '406 unmatched', '72,406', 'incident'),
    'holdout': ('six held-out', 'all nine', 'baseline', '689', '2,411', '14,594', '22,612', 'normalization'),
    'sugar': (SUGAR_TEAM, 'the team built', 'API'),
    'hockey': ('three seasons', 'ACHA Division I'),
    'contact': (re.escape(EMAIL),),
    'mancala': ('five moves', 'win counts alone'),
    'property': ('20%', 'validation', 'five-fold'),
    'verification-demo': ('fictional', 'independent'),
    'report-demo': ('fictional', 'approval', 'site'),
    'inference-demo': ('illustrative', 'estimates'),
    'memory-demo': ('fictional', 'word overlap', 'stored embeddings', 'deterministic'),
    'story-demo': ('story', 'repair'),
    'missions': ('independent', 'portfolio'),
}
for key in ['local-ai', 'rangebook', 'research', 'tracker']:
    PAGE_RULES['projects#' + key] = ('private', DEVELOPMENT, 'on request')
    FACT_RULES[key] = (DEVELOPMENT,)


def period(start, end):
    # Accept both "May to August 2026" and "May 2026 - August 2026".
    def date(s, optional=False):
        if s == 'present':
            return s
        month, year = s.split()
        name = re.escape(month[:3])
        if month[3:]:
            name += '(?:' + re.escape(month[3:]) + ')?'
        return name + (f'(?: {year})?' if optional else f' {year}')

    return date(start, start[-4:] == end[-4:]) + r'\s*(?:-|to)\s*' + date(end) + r'\b'


def social_cards():
    """Read the generated preview source without running the browser renderer."""
    tree = ast.parse((ROOT / '_tools/render_share.py').read_text())
    cards = next(node.value for node in tree.body if isinstance(node, ast.Assign)
                 and any(isinstance(t, ast.Name) and t.id == 'cards' for t in node.targets))
    for key, value in zip(cards.keys, cards.values):
        terms = [t.value for t in value.elts if isinstance(t, ast.Constant) and isinstance(t.value, str)]
        yield key.value, Page('<div>' + ' '.join(terms) + '</div>').text()


class Audit:
    def __init__(self):
        self.errors = []

    def expect(self, source, ok, message):
        if not ok:
            self.errors.append(f'{source}: {message}')

    def check(self, source, text, *patterns):
        text = clean(text)
        issues = set(risks(text))
        self.expect(source, not issues, ' '.join(sorted(issues)))
        for pattern in patterns:
            # A published 4,000+ must not match the tail of 14,000+.
            prefix = r'(?<!\d)' if pattern[0].isdigit() else ''
            suffix = r'(?!\d)' if pattern[-1].isdigit() else ''
            self.expect(source, re.search(prefix + '(?:' + pattern + ')' + suffix, text, re.I),
                        f'Expected /{pattern}/')

    def pages(self, pages):
        for name, page in pages.items():
            self.check(name, page.text())
            for line in set(page.meta) | set(strings(page.structured)):
                self.check(name + ' metadata', line)
            if name == 'film':
                self.check('film transcript', page.text('transcript'), *FILM)
                videos = [node.get('mainEntity', {}) for doc in page.structured for node in doc.get('@graph', [])
                          if node.get('mainEntity', {}).get('@type') == 'VideoObject']
                video = videos[0] if len(videos) == 1 else {}
                self.check('film narration', video.get('transcript', ''), *NARRATION)
                self.expect(name, video.get('uploadDate') == '2026-12-30T05:55:07Z',
                            'Check film publication time against the original Pages deployment')
                self.expect(name, video.get('duration') in {'PT1M', 'PT60S'} and
                            video.get('author', {}).get('@id') == 'https://romandidomizio.com/#roman' and
                            video.get('caption', {}).get('contentUrl', '').endswith('/videos/engineering-overview.vtt') and
                            video.get('caption', {}).get('encodingFormat') == 'text/vtt' and
                            video.get('caption', {}).get('@type') == 'MediaObject' and
                            video.get('contentUrl', '').endswith('/videos/engineering-overview.mp4'), 'Check VideoObject JSON-LD')
            author = [node for doc in page.structured for node in doc.get('@graph', [])
                      if node.get('@id') == 'https://romandidomizio.com/#roman']
            if author or name in ('index', 'about'):
                full = name in ('index', 'about')
                person = author[0] if len(author) == 1 else {}
                self.expect(name, person.get('@type') == 'Person' and person.get('name') == NAME and
                            (not full or (person.get('jobTitle') == TITLE and
                             person.get('worksFor', {}).get('name') == EMPLOYER and
                             person.get('alumniOf', {}).get('name') == COLLEGE)), 'Check Person JSON-LD')
        self.charts(pages['experience'])
        for source, patterns in PAGE_RULES.items():
            slug, _, anchor = source.partition('#')
            self.check(source, pages[slug].text(anchor), *patterns)
        for key, title, company, start, end, _ in ROLES:
            anchor = 'sheet-' + ('platform' if key == 'weownnet' else key)
            if 'portfolio#' + anchor in PAGE_RULES:
                self.check('portfolio#' + anchor, pages['portfolio'].text(anchor),
                           title, company, period(start, end))

    def portfolio(self, page, rendered):
        # Poppler's layout mode may interleave the three columns. Compare
        # every extracted token per sheet, including counts and currencies.
        def words(value):
            return Counter(re.findall(r'[$]?\d[\d,.]*\d[%+]?|\w+%?', clean(value)))

        sheets = [text for text in rendered.split('\f') if text.strip()]
        self.expect('portfolio PDF', len(sheets) == 3, 'Expected three printed cases')
        for key, sheet in zip(('assurance', 'platform', 'walkxr'), sheets):
            self.expect('portfolio PDF/' + key, words(sheet) == words(page.text('sheet-' + key)),
                        'PDF text differs from public HTML')
            self.check('portfolio PDF/' + key, sheet, NAME, re.escape(EMAIL), 'Dec 2026')

    def charts(self, page):
        expected = {'verification': ('30', '3', VERIFY), 'scan': ('50', '3', SCAN)}
        found = sorted(row['data-comparison'] for row in page.comparisons)
        self.expect('experience', found == sorted(expected), 'Expect one chart per comparison')
        for row in page.comparisons:
            label = row['data-comparison']
            if label in expected:
                before, after, patterns = expected[label]
                source = f'experience chart/{label}'
                self.expect(source, row.get('data-before') == before and row.get('data-after') == after,
                            'Plotted values disagree with the benchmark')
                self.expect(source, row['bars'] == [before, after] and
                            row['axes'] == [['0', '0', before, '1']] * 2,
                            'SVG bars must share a zero-based scale within each comparison')
                self.check(source, page.text(row['id']), *patterns)

    def roles(self, experience, resume, facts):
        for key, title, company, start, end, fact in ROLES:
            dates = period(start, end)
            self.check('experience#' + key, experience.text(key), title, company, dates)
            self.expect('experience#' + key, title in map(clean, experience.headings[key]),
                        'Check role title in heading')
            timeline = experience.text('timeline#' + key)
            self.check('timeline#' + key, timeline, company)
            if key not in ('valet', 'detailing'):
                self.check('timeline#' + key, timeline, dates)
                self.check(RESUME, resume, re.escape(company) + r' \| ' + title + r'.{0,19}' + dates)
            scope = 'Since August 2026' if end == 'present' else dates
            link = f'/experience.html#{key}'
            self.expect(fact, facts.get(fact, {}).get('url') == link, 'Wrong role attribution')
            for entry in facts.values():
                if entry['url'] == link:
                    self.check(entry['id'] + ' scope', entry['scope'], company, scope)

    def facts(self, facts):
        for key, row in facts.items():
            self.check('evidence/' + key, row['text'], *FACT_RULES.get(key, ()))
            self.check('evidence/' + key, row['scope'] + ' ' + row['attribution'])
        self.expect('evidence', not FACT_RULES.keys() - facts.keys(),
                    'Missing entries ' + str(sorted(FACT_RULES.keys() - facts.keys())))

    def resume_links(self, source, exported):
        # Link text can be correct even if the PDF sends the reader elsewhere.
        home = 'https://romandidomizio.com/'
        expected = {
            'mailto:' + EMAIL, home, 'https://github.com/romandidomizio',
            'https://www.linkedin.com/in/roman-di-domizio',
            *(home + page + '.html' for page in ['sugar', 'curiosity', 'telemetry']),
            *(home + 'experience.html#' + key for key, *_ in ROLES if key not in ('valet', 'detailing'))
        }
        self.expect(RESUME, set(source) == expected, 'Unexpected or missing résumé destination')
        self.expect(RESUME, set(exported) == expected, 'Check PDF annotation destinations')

    def resume(self, source, pdf):
        self.expect(RESUME, len([s for s in pdf.split('\f') if s.strip()]) == 1, 'Expected one page')
        self.expect(RESUME, words(pdf) == words(source), 'Text differs from _tools/resume.html')
        self.check(RESUME, pdf, NAME, re.escape(EMAIL), 'Boulder, CO', *VERIFY, *SCAN, *REPORT,
                   *DESIGNS, *COUNTS, *DEGREE, *WALK, RETRIEVAL_CREDIT, *ATTENDANCE, r'CompTIA Security\+',
                   'July 2029', r'NASA Open Science 101 .May 2026', 'DigitalOcean Kubernetes')

    def cards(self):
        cards = dict(social_cards())
        jpgs = {p.stem for p in (ROOT / 'img/share').glob('*.jpg')}
        self.expect('img/share', set(cards) == jpgs,
                    f'Rendered images and preview definitions differ for {sorted(set(cards) ^ jpgs)}')
        for slug, line in cards.items():
            self.check('share/' + slug, line)
        self.check('share/experience', cards['experience'], *VERIFY)
        self.check('share/curiosity', cards['curiosity'], '6,100')
        self.check('share/index', cards['index'], 'Boulder, Colorado')
        self.check('share/report', cards['report'], 'independent', 'one source', 'two claims')
        self.check('share/verification', cards['verification'], 'independent', 'fictional')

    def media(self):
        for path in sorted((ROOT / 'videos').glob('*.vtt')):
            self.check(path.name, path.read_text())
        for rel in ['film.html', 'videos/engineering-overview.mp4', 'videos/engineering-overview-mobile.webm',
                    'videos/engineering-overview.vtt', 'downloads/engineering-overview.txt']:
            path = ROOT / rel
            self.expect(rel, path.is_file(), 'Missing film or accessible equivalent')
            if path.is_file() and path.suffix in ('.vtt', '.txt'):
                copy = path.read_text()
                if rel.endswith('.vtt'):
                    cues = copy.strip().split('\n\n')
                    self.expect(rel, cues[0] == 'WEBVTT' and len(cues) == 19 and
                                '00:00:58.645' in cues[-1], 'Check final narration cue and coverage')
                    spoken = ' '.join(' '.join(cue.splitlines()[1:]) for cue in cues[1:])
                    self.check(rel, spoken, *NARRATION)
                else:
                    self.check(rel, copy, *FILM)

    def research(self, results):
        """Check the quantities attributed to each recorded protocol, including the baseline."""
        by_id = {row['id']: row for row in results['experiments']}
        for split, method, channels, counts in [
            ('published', 'workflow', 27, (72406, 36, 28, 406, 9072)),
            ('supervised', 'workflow', 6, (22612, 9, 9, 689, 14594)),
            ('supervised', 'dummy', 6, (22612, 9, 9, 2411, 0)),
        ]:
            run = by_id[split]
            totals = run['overall'][method]
            fields = ['eligible', 'events', 'detected', 'falseEpisodes', 'pending']
            actual = tuple(sum(ch['metrics'][method][k] for ch in run['channels']) for k in fields)
            self.expect(f'{split}/{method}', len(run['channels']) == channels and
                        actual == counts == tuple(totals[k] for k in fields),
                        'Check eligible endpoints, intervals, matches, unmatched episodes and referrals')

    def exports(self, artifacts):
        study = artifacts['study']
        self.check('study', study['origin'] + ' ' + study['scope'], EVENT, 'portfolio', 'recorded')
        original = study['results']['solo']
        self.expect('study', len(study['windows']) == 243 and study['voteCutoff'] == 31 and
                    study['treeCount'] == 200 and study['labeledIntervalInclusive'] == [4590, 4720] and
                    [original[k] for k in ('hits', 'falseAlerts', 'misses')] == [7, 1, 0],
                    'Mismatch between original test export and the case study')
        for cutoff, route in [(116, 'review'), (117, 'clear')]:
            item = artifacts[str(cutoff)]
            e = item['evidence']
            self.check('rover summary', item['limitation'], EVENT)
            self.expect('rover summary', e['start'] == 4635 and e['cutoff'] == cutoff and
                        e['forestVotes'] == 116 and e['route'] == route and e['labeledSamples'] == 50,
                        f'Check sample 4,635 at cutoff {cutoff}')
        disagreements = [(row['start'], row['detector']['votes']) for row in study['windows']
                         if row['route'] == 'review']
        self.expect('study', disagreements == [(3550, 34), (4625, 123), (4630, 122), (4635, 116)],
                    'Default review queue differs from the walkthrough')
        registry = json.loads((ROOT / 'data/labs.json').read_text())
        expected = {'curiosity', 'verification', 'report', 'inference', 'memory', 'simulation',
                    'rover', 'audit', 'capacity'}
        entries = {entry['id']: entry for entry in registry['labs'] + registry['missions']}
        self.expect('traces', expected == artifacts['traces'].keys() and expected <= entries.keys(),
                    'Missing lab or mission trace, or its registry entry')
        for label, entry in entries.items():
            origin = 'recorded' if label in ('rover', 'curiosity') else 'fictional'
            if label == 'pruning':
                origin = 'constructed positions'
            elif label not in expected and label != 'sugar':
                origin = r'illustrative|hypothetical|fictional|recorded'
            self.check(label + ' registry', entry['origin'], origin)
            self.check(label + ' registry', entry['execution'], r'local|simulation|browser')
        for label, row in artifacts['traces'].items():
            origin = 'recorded' if label in ('rover', 'curiosity') else 'fictional'
            self.check(label + ' trace', row['origin'], origin)
            self.check(label + ' trace', row['execution'], r'local|simulation|browser')
            self.expect(label, row['events'], 'Empty trace')
        for label, source in [('assessment', artifacts['assessment']), ('report', artifacts['report']['assessment'])]:
            self.check(label, source['provenance']['origin'], 'independent', 'fictional')
            self.check(label, source['provenance'].get('execution', ''), 'local', 'supplied')
        self.check('memory', artifacts['memory'].get('origin', ''), 'independent', 'fictional')
        self.check('memory', artifacts['memory'].get('mode', ''), 'local', 'no language model')
        self.check('simulation', artifacts['simulation']['origin'], 'independent', 'fictional')
        for label, obj in artifacts.items():
            # No career outcomes should be attributed to a run of a fictional example.
            for item in set(strings(obj)):
                self.check('export/' + label, item)
                self.expect('export/' + label, not re.search(
                    r'Lockheed|WeOwnNet|The Verse|HackCU|\b(?:62|95|90|58)%', item, re.I),
                    'Separate career results from the demonstration')


# Exercise the public serializers and trace exporters directly. Node reads
# only the repository and has no reason to contact any service.
def samples():
    source = """
import { readFileSync } from 'node:fs';
import { reviewSession } from './js/rover-review.js';
import { originalTrace } from './js/rover-trace.js';
import { summarize, incident } from './js/rover-packet.js';
import { exportAssessment, createAssessment, assessmentTrace } from './js/verification-engine.js';
import { exportReport, createReport, reportTrace } from './js/report-engine.js';
import { runMemory, memoryTrace } from './js/memory-engine.js';
import { simulateInference, inferenceTrace } from './js/inference-engine.js';
import { runSimulation, exportSimulation, simulationTrace } from './js/simulation-engine.js';
import { createMission, missionTrace } from './js/mission-engine.js';
import { plan } from './js/scenarios.js';
import { tracePacket } from './js/run-inspector.js';

const read = path => JSON.parse(readFileSync('.' + path));
const data = read('/data/curiosity.json');
const session = reviewSession(data, '?start=3550');
const current = session.snapshot();
const review = createAssessment(), draft = createReport(), story = runSimulation();
const traces = {}, memory = runMemory(read('/data/memory/library.json'));
for (const [run, events] of [
    originalTrace(current, current.row.reviewer.examples), assessmentTrace(review),
    reportTrace(draft), memoryTrace(memory),
    inferenceTrace(simulateInference()), simulationTrace(story)
]) traces[run.lab] = tracePacket(run, events);
for (const id of ['rover', 'audit', 'capacity']) {
    const task = createMission(plan(id), { read });
    await task.advance();
    await task.advance({ accept: true });
    if (task.snapshot().status !== 'complete') throw new Error('Incomplete mission ' + id);
    traces[id] = tracePacket(...missionTrace(task.snapshot()));
}
const out = { study: session.export(), traces, memory, assessment: JSON.parse(exportAssessment(review)),
    report: JSON.parse(exportReport(draft)), simulation: JSON.parse(exportSimulation(story)) };
for (const votes of [116, 117]) {
    out[votes] = summarize(incident(data, session.select({ start: 4635, votes })), data);
}
console.log(JSON.stringify(out));
"""
    return json.loads(subprocess.check_output(
        ['node', '--permission', '--allow-fs-read=.', '--input-type=module', '-'],
        cwd=ROOT, input=source, text=True, timeout=25))


def pdf_text(path):
    return subprocess.check_output(['pdftotext', '-layout', '-enc', 'UTF-8', str(path), '-'],
                                   text=True, timeout=15)


def pdf_links(path):
    listing = subprocess.check_output(['pdfinfo', '-url', str(path)], text=True, timeout=15)
    return [line.split(maxsplit=2)[2] for line in listing.splitlines() if re.match(r'^\s*\d+\s+', line)]


def audit():
    result = Audit()
    pages = {path.stem: Page(path.read_text()) for path in ROOT.glob('*.html')}
    result.pages(pages)
    result.cards()
    result.media()
    facts = {row['id']: row for row in json.loads((ROOT / 'data/evidence.json').read_text())['facts']}
    result.facts(facts)
    resume = pdf_text(ROOT / RESUME)
    resume_source = Page((ROOT / '_tools/resume.html').read_text())
    result.resume(resume_source.text(), resume)
    result.resume_links(resume_source.links, pdf_links(ROOT / RESUME))
    result.roles(pages['experience'], resume, facts)
    packet = ROOT / 'downloads/Roman-Di-Domizio-Portfolio.pdf'
    result.expect('portfolio', packet.is_file(), 'Missing downloadable portfolio')
    if packet.is_file():
        result.portfolio(pages['portfolio'], pdf_text(packet))
    for file in sorted([*ROOT.glob('*.pdf'), *(ROOT / 'downloads').glob('*.pdf')]):
        if file.name != RESUME and file != packet:
            result.check(file.name, pdf_text(file), NAME)
    result.research(json.loads((ROOT / 'data/research/results.json').read_text()))
    result.exports(samples())
    return result


if __name__ == '__main__':
    report = audit()
    if report.errors:
        print('\n'.join(dict.fromkeys(report.errors)), file=sys.stderr)
        raise SystemExit(1)
    print('Checked public claims, structured data, share copy, PDFs, captions and lab exports.')
