"""Synchronize document policies, static metadata, breadcrumbs, crawler rules and the canonical sitemap."""
from base64 import b64encode
from hashlib import sha256
from html import escape, unescape
import json
from pathlib import Path
import re
import sys

from navigation import LAB_PAGES

ROOT = Path(__file__).resolve().parents[1]
SITE = 'https://romandidomizio.com/'
NAME = 'Roman Di Domizio'
PERSON = SITE + '#roman'
WEBSITE = SITE + '#website'
THEME = (ROOT / '_tools/theme.js').read_text().strip()
THEME_HASH = b64encode(sha256(THEME.encode()).digest()).decode()
PAGES = {
    "privacy": "Privacy and controls on Roman Di Domizio’s portfolio. Browser storage, files, AI requests and contact.",
    "portfolio": "Roman Di Domizio’s downloadable engineering portfolio, with six cases on software, security, AI and infrastructure.",
    "engineering": "Roman Di Domizio’s test of a fictional report. One check stays approved and the other needs review.",
    "capacity": "Estimate the memory a local AI model needs. Compare a full cache with a shorter conversation.",
    "notes": "Roman Di Domizio’s engineering notes on reviewing evidence and testing rover alerts.",
    "evidence-change": "One record goes missing in a fictional report. Two paths show what needs review and what stays approved.",
    "rover-windows": "Seven correct test windows from one rover event. Two overlapping windows show how readings recur.",
    "film": "Roman Di Domizio’s narrated engineering overview. Software assurance, AI and infrastructure in one minute.",
    "ask": "Ask about Roman Di Domizio, compare a job description or find a cited engineering example",
    "simulation": "Fictional branching story simulator by Roman Di Domizio, comparing two repairs for a missing card",
    "memory": "A fictional brief in Roman Di Domizio’s memory lab. Four simulated roles share three constraints.",
    "inference": "Roman Di Domizio’s inference simulator, with illustrative prices and a fictional worker outage",
    "operations": "Operations Center by Roman Di Domizio, with fictional scenarios and recorded NASA data",
    "report": "A fictional report with a changed observation, by Roman Di Domizio",
    "verification": "Security verification lab with fictional observatory evidence, by Roman Di Domizio",
    'index': 'Roman Di Domizio, software engineering, cybersecurity and applied AI',
    'experience': 'Roman Di Domizio’s experience. Verification of 366 rules went from about 30 to 3 hours, including human review.',
    'projects': 'Full-stack and AI projects by Roman Di Domizio, from mobile apps to machine learning',
    'curiosity': 'Curiosity rover telemetry case study with a chart of channel P-10',
    'telemetry': 'Curiosity alert lab, a review of one recorded rover signal with two classifiers',
    'sugar': 'Sugar, a neighborhood food marketplace and a zero-dollar listing',
    'education': 'Computer science at the University of Colorado Boulder, Roman Di Domizio',
    'certifications': 'CompTIA Security+ and NASA Open Science 101, Roman Di Domizio',
    'labs': 'Interactive labs by Roman Di Domizio, with a diagram of two checks informing a report',
    'pruning': 'A search tree beside a comparison of minimax and alpha-beta on the same Mancala position',
    'playground': 'Sugar engineering playground, following a fictional free listing from the form to the cart',
    'about': 'Roman Di Domizio on the ice for CU Boulder',
}
STUDIES = {'curiosity', 'sugar'}
NOTES = {
    'evidence-change': SITE + 'report.html',
    'rover-windows': 'https://arxiv.org/abs/1802.04431',
}
# Browsers can fetch both declared icons. Keep the conventional root
# favicon.ico fallback on disk and advertise just the scalable mark.
ICONS = '''    <meta name="theme-color" content="#060913">
    <link rel="icon" type="image/svg+xml" href="/favicon.svg" sizes="any">
    <link rel="apple-touch-icon" href="/apple-touch-icon.png">'''


def secure_document(slug, body):
    """Set policies before the first resource or redirect, including on the 404 page."""
    rules = [
        "default-src 'none'", "base-uri 'none'", "object-src 'none'", "form-action 'none'",
        "img-src 'self'", "style-src 'self'", "font-src 'self'",
        "trusted-types 'none'", "require-trusted-types-for 'script'"
    ]
    if slug != 'training':
        rules.append(f"script-src 'self' 'sha256-{THEME_HASH}'")
    if slug == 'verification':
        rules[rules.index("trusted-types 'none'")] = 'trusted-types verification-worker'
        rules.append("worker-src 'self'")
    if slug in {'telemetry', 'report', 'operations', 'memory', 'ask'}:
        rules.append("connect-src 'self'")
    if slug in {'projects', 'index', 'film'}:
        rules.append("media-src 'self'")
    policy = '; '.join(rules)
    head = '    <meta charset="utf-8">'
    lines = [head, f'    <meta http-equiv="Content-Security-Policy" content="{policy}">',
             '    <meta name="referrer" content="no-referrer">']
    body = re.sub(r'    <meta (?:http-equiv="Content-Security-Policy"|name="referrer") [^>]+>\n',
                  '', body)
    if body.count(head) != 1:
        raise ValueError(f'Expected one character encoding in {slug}')
    return body.replace(head, '\n'.join(lines))


def version(path):
    return sha256(path.read_bytes()).hexdigest()[:12]


def version_rover_imports():
    """Cached P-10 chart and engine modules predate the new lab interfaces."""
    assets = ROOT / 'js'
    pattern = r"from '(\./telemetry-(?:chart|engine)\.js)(?:\?v=[a-f0-9]+)?'"
    for script in assets.glob('*.js'):
        source = script.read_text()
        revised = re.sub(pattern, lambda m: f"from '{m[1]}?v={version(assets / m[1])}'", source)
        if revised != source:
            save(script, revised)


def version_ask_imports():
    """Update from the shared evidence rules out to Ask's lazy mode imports."""
    assets = ROOT / 'js'
    pattern = re.compile(r"((?:from |import\()'\./(evidence|requirements|job-match|ask-job|plan-request|ask-scenario)\.js)(?:\?v=[a-f0-9]+)?'")

    def with_version(match):
        return f"{match[1]}?v={version(assets / (match[2] + '.js'))}'"

    # Each dependency must be finalized before its importers are fingerprinted.
    for name in ('requirements', 'job-match', 'ask-job', 'plan-request', 'ask-scenario', 'ask'):
        path = assets / (name + '.js')
        source = path.read_text()
        revised = pattern.sub(with_version, source)
        if source != revised:
            save(path, revised)


def version_assets(body):
    """Keep styles and page entry scripts in sync with their markup."""
    def with_version(match):
        attr, url = match[1], match[2]
        return f'{attr}="{url}?v={version(ROOT / url[1:])}"'

    # A hashed, synchronous preference read avoids both a flash and a blocking request.
    theme = f'    <script data-theme-init>{THEME}</script>\n'
    body = re.sub(r'    <script (?:data-theme-init|src="/js/theme.js")>.*?</script>\n', '', body, flags=re.S)
    if 'src="/js/navigation.js' in body:
        body = body.replace('    <link rel="stylesheet" href="/css/site.css', theme + '    <link rel="stylesheet" href="/css/site.css')
    pattern = r'(href|src)="(/(?:css/[a-z-]+\.css|js/[a-z-]+\.js))(?:\?v=[a-f0-9]+)?"'
    return re.sub(pattern, with_version, body)


def address(slug):
    return SITE if slug == 'index' else SITE + slug + '.html'


def structured(slug, title, description, heading, image):
    url = address(slug)
    website = {'@type': 'WebSite', '@id': WEBSITE, 'name': NAME, 'url': SITE}
    author = {'@type': 'Person', '@id': PERSON, 'name': NAME, 'url': address('about')}
    if slug in ('index', 'about'):
        author.update({
            'image': SITE + 'img/headshot.jpg',
            'jobTitle': 'Cyber Systems Security Engineering Associate',
            'worksFor': {'@type': 'Organization', 'name': 'Lockheed Martin Space'},
            'alumniOf': {'@type': 'CollegeOrUniversity', 'name': 'University of Colorado Boulder'},
            'sameAs': ['https://github.com/romandidomizio', 'https://www.linkedin.com/in/roman-di-domizio'],
            'hasOccupation': {
                '@type': 'Occupation', 'name': 'Cyber Systems Security Engineering Associate',
                'skills': ['Software security assessments', 'Python', 'AI-assisted report verification']
            },
            'knowsAbout': ['Software engineering', 'Software assurance', 'Cybersecurity', 'Applied AI',
                           'Multi-agent systems', 'Python', 'Cloud infrastructure', 'Kubernetes'],
            'subjectOf': {
                '@type': 'DigitalDocument', 'name': 'Engineering profile',
                'url': SITE + 'profile.json', 'encodingFormat': 'application/json'
            },
        })
    page = {
        '@type': {'about': 'ProfilePage', 'projects': 'CollectionPage', 'labs': 'CollectionPage'}.get(slug, 'WebPage'),
        '@id': url + '#page', 'url': url, 'name': title, 'description': description,
        'inLanguage': 'en-US', 'isPartOf': {'@id': WEBSITE}, 'author': {'@id': PERSON},
        'primaryImageOfPage': {'@type': 'ImageObject', 'url': image, 'width': 1200, 'height': 630}
    }
    graph = [website, author, page]
    if slug in ('index', 'about'):
        page['mainEntity'] = {'@id': PERSON}
    if slug != 'index':
        trail = [('Home', SITE)]
        if slug in STUDIES:
            trail.append(('Projects', address('projects')))
        elif slug in NOTES:
            trail.append(('Engineering notes', address('notes')))
        elif slug in LAB_PAGES:
            trail.append(('Labs', address('labs')))
        trail.append((heading, url))
        page['breadcrumb'] = {
            '@type': 'BreadcrumbList',
            'itemListElement': [
                {'@type': 'ListItem', 'position': n, 'name': name, 'item': href}
                for n, (name, href) in enumerate(trail, start=1)
            ]
        }
    if slug in STUDIES or slug in NOTES:
        article = {
            '@type': 'TechArticle', '@id': url + '#study', 'headline': heading,
            'url': url, 'author': {'@id': PERSON}, 'mainEntityOfPage': {'@id': page['@id']},
            'description': description, 'image': image, 'inLanguage': 'en-US',
            'articleSection': 'Engineering case studies',
            'citation': ('https://arxiv.org/abs/1802.04431' if slug == 'curiosity'
                         else 'https://github.com/romandidomizio/Sugar')
        }
        if slug in NOTES:
            article.update({
                'articleSection': 'Engineering notes', 'dateCreated': '2026-12-29',
                'citation': NOTES[slug], '@id': url + '#note'
            })
        page['mainEntity'] = {'@id': article['@id']}
        graph.append(article)
    if slug == 'notes':
        page['@type'] = 'CollectionPage'
        page['mainEntity'] = {
            '@type': 'ItemList', 'name': heading,
            'itemListElement': [{'@type': 'ListItem', 'position': n, 'url': address(key)}
                                for n, key in enumerate(NOTES, start=1)]
        }
    if slug == 'telemetry':
        page['mainEntity'] = {
            '@type': 'LearningResource', 'name': heading, 'url': url,
            'learningResourceType': 'Interactive demonstration', 'isAccessibleForFree': True,
            'author': {'@id': PERSON}, 'isBasedOn': address('curiosity'),
            'teaches': 'How two classifiers route conflicting telemetry alerts for human review'
        }
    if slug == 'film':
        # The words visitors actually hear, including measurement qualifications.
        cues = (ROOT / 'videos/engineering-overview.vtt').read_text().strip().split('\n\n')[1:]
        speech = ' '.join(' '.join(cue.splitlines()[1:]) for cue in cues)
        page['mainEntity'] = {
            '@type': 'VideoObject', '@id': url + '#film', 'name': heading,
            'author': {'@id': PERSON}, 'description': description, 'inLanguage': 'en-US',
            'thumbnailUrl': [SITE + 'img/web/engineering-overview-960.webp', SITE + 'img/web/engineering-overview.webp'],
            'duration': 'PT1M', 'transcript': speech, 'about': {'@id': PERSON},
            'contentUrl': SITE + 'videos/engineering-overview.mp4', 'dateCreated': '2026-12-30',
            # First public release on romandidomizio.com, Pages run 52690293363.
            'uploadDate': '2026-12-30T05:55:07Z',
            'caption': {'@type': 'MediaObject', 'contentUrl': SITE + 'videos/engineering-overview.vtt',
                        'encodingFormat': 'text/vtt', 'inLanguage': 'en-US'},
            'isAccessibleForFree': True,
            'encodingFormat': 'video/mp4', 'width': 1920, 'height': 1080
        }
    if slug == 'portfolio':
        page['mainEntity'] = {
            '@type': 'DigitalDocument', 'name': 'Engineering portfolio', 'inLanguage': 'en-US',
            'author': {'@id': PERSON}, 'dateCreated': '2026-12-29', 'isAccessibleForFree': True,
            'encoding': {'@type': 'MediaObject', 'encodingFormat': 'application/pdf',
                         'contentUrl': SITE + 'downloads/Roman-Di-Domizio-Portfolio.pdf'},
        }
    if slug == 'labs':
        entries = json.loads((ROOT / 'data/labs.json').read_text())['labs']
        page['mainEntity'] = {
            '@type': 'ItemList', 'name': 'Engineering labs',
            'itemListElement': [
                {'@type': 'ListItem', 'position': n, 'url': SITE + row['route'][1:].split('?')[0],
                 'name': row['title']} for n, row in enumerate(entries, start=1)
            ]
        }
    if slug == 'projects':
        page['mainEntity'] = {
            '@type': 'ItemList', 'name': 'Featured projects',
            'itemListElement': [
                {'@type': 'ListItem', 'position': i, 'url': address(key), 'name': label}
                for i, (key, label) in enumerate([('sugar', 'Sugar food marketplace'),
                                                 ('curiosity', 'Curiosity rover telemetry')], start=1)
            ]
        }
    return json.dumps({'@context': 'https://schema.org', '@graph': graph},
                      ensure_ascii=False, indent=2).replace('<', r'\u003c')


def metadata(slug, body):
    title = unescape(re.search(r'<title>(.*?)</title>', body)[1])
    description = unescape(re.search(r'<meta name="description" content="([^"]+)">', body)[1])
    heading = unescape(re.sub('<.*?>', '', re.search(r'<h1[^>]*>(.*?)</h1>', body)[1]))
    url = address(slug)
    image = SITE + 'img/share/' + slug + '.jpg'
    kind = 'article' if slug in STUDIES or slug in NOTES else 'profile' if slug == 'about' else 'website'
    lines = [ICONS, '    <meta name="robots" content="max-image-preview:large">',
             f'    <link rel="canonical" href="{url}">']
    if slug in ('index', 'about'):
        lines.append(f'    <link rel="alternate" type="application/json" title="Engineering profile" href="{SITE}profile.json">')
    entries = {
        'og:type': kind, 'og:site_name': NAME, 'og:locale': 'en_US', 'og:title': title,
        'og:description': description, 'og:url': url, 'og:image': image, 'og:image:type': 'image/jpeg',
        'og:image:width': '1200', 'og:image:height': '630', 'og:image:alt': PAGES[slug],
        'twitter:card': 'summary_large_image', 'twitter:title': title,
        'twitter:description': description, 'twitter:image': image, 'twitter:image:alt': PAGES[slug],
    }
    for key, value in entries.items():
        attr = 'property' if key.startswith('og:') else 'name'
        lines.append(f'    <meta {attr}="{key}" content="{escape(value)}">')
    lines.extend(['    <script type="application/ld+json">',
                  structured(slug, title, description, heading, image), '    </script>'])
    return '\n'.join(lines)


def save(path, content):
    if '--check' in sys.argv:
        if not path.exists() or path.read_text() != content:
            raise SystemExit(f'Regenerate metadata for {path.name}')
    else:
        path.write_text(content)


if __name__ == '__main__':
    version_rover_imports()
    version_ask_imports()
    for slug in PAGES:
        path = ROOT / (slug + '.html')
        body = version_assets(secure_document(slug, path.read_text()))
        # Only replace the generated region between the description and font preloads.
        start = body.index('\n', body.index('<meta name="description"')) + 1
        end = body.index('    <link rel="preload"')
        save(path, body[:start] + metadata(slug, body) + '\n' + body[end:])
    for slug in ('404', 'training'):
        path = ROOT / (slug + '.html')
        body = version_assets(secure_document(slug, path.read_text()))
        noindex = '    <meta name="robots" content="noindex">'
        start = body.index(noindex) + len(noindex)
        link = 'preload' if slug == '404' else 'canonical'
        end = body.index(f'    <link rel="{link}"', start)
        save(path, body[:start] + '\n' + ICONS + '\n' + body[end:])
    urls = '\n'.join(f'    <url><loc>{address(page)}</loc></url>' for page in PAGES)
    save(ROOT / 'sitemap.xml', '<?xml version="1.0" encoding="UTF-8"?>\n'
         '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + urls + '\n</urlset>\n')
    save(ROOT / 'robots.txt', f'User-agent: *\nAllow: /\n\nSitemap: {SITE}sitemap.xml\n')
