"""Synchronize static metadata, breadcrumbs, crawler rules and the canonical sitemap."""
from html import escape, unescape
import json
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
SITE = 'https://romandidomizio.com/'
NAME = 'Roman Di Domizio'
PERSON = SITE + '#roman'
WEBSITE = SITE + '#website'
PAGES = {
    'index': 'Roman Di Domizio, software engineering, cybersecurity and applied AI',
    'experience': 'Work experience in software assurance and AI platforms, Roman Di Domizio',
    'projects': 'Engineering projects by Roman Di Domizio, from rover telemetry to mobile apps',
    'curiosity': 'Curiosity rover telemetry case study with a chart of channel P-10',
    'telemetry': 'Curiosity alert lab, an interactive two-agent review of a rover signal',
    'sugar': 'Sugar, a neighborhood food marketplace and a zero-dollar listing',
    'education': 'Computer science at the University of Colorado Boulder, Roman Di Domizio',
    'certifications': 'CompTIA Security+ and NASA Open Science 101, Roman Di Domizio',
    'about': 'Roman Di Domizio on the ice for CU Boulder',
}
STUDIES = {'curiosity', 'sugar'}
ICONS = '''    <meta name="theme-color" content="#060913">
    <link rel="icon" href="/favicon.ico" sizes="16x16 32x32 48x48 64x64">
    <link rel="icon" type="image/svg+xml" href="/favicon.svg" sizes="any">
    <link rel="apple-touch-icon" href="/apple-touch-icon.png">'''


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
            'knowsAbout': ['Software engineering', 'Cybersecurity', 'Applied AI', 'Cloud infrastructure'],
        })
    page = {
        '@type': {'about': 'ProfilePage', 'projects': 'CollectionPage'}.get(slug, 'WebPage'),
        '@id': url + '#page', 'url': url, 'name': title, 'description': description,
        'inLanguage': 'en-US', 'isPartOf': {'@id': WEBSITE}, 'author': {'@id': PERSON},
        'primaryImageOfPage': {'@type': 'ImageObject', 'url': image, 'width': 1200, 'height': 630}
    }
    graph = [website, author, page]
    if slug in ('index', 'about'):
        page['mainEntity'] = {'@id': PERSON}
    if slug in STUDIES or slug == 'telemetry':
        page['breadcrumb'] = {
            '@type': 'BreadcrumbList',
            'itemListElement': [
                {'@type': 'ListItem', 'position': 1, 'name': 'Home', 'item': SITE},
                {'@type': 'ListItem', 'position': 2, 'name': 'Projects', 'item': address('projects')},
                {'@type': 'ListItem', 'position': 3, 'name': heading, 'item': url}
            ]
        }
    if slug in STUDIES:
        article = {
            '@type': 'TechArticle', '@id': url + '#study', 'headline': heading,
            'url': url, 'author': {'@id': PERSON}, 'mainEntityOfPage': {'@id': page['@id']},
            'description': description, 'image': image, 'inLanguage': 'en-US',
            'articleSection': 'Engineering case studies',
            'citation': ('https://arxiv.org/abs/1802.04431' if slug == 'curiosity'
                         else 'https://github.com/romandidomizio/Sugar')
        }
        page['mainEntity'] = {'@id': article['@id']}
        graph.append(article)
    if slug == 'telemetry':
        page['mainEntity'] = {
            '@type': 'LearningResource', 'name': heading, 'url': url,
            'learningResourceType': 'Interactive demonstration', 'isAccessibleForFree': True,
            'author': {'@id': PERSON}, 'isBasedOn': address('curiosity'),
            'teaches': 'How two classifiers route conflicting telemetry alerts for human review'
        }
    if slug == 'projects':
        page['mainEntity'] = {
            '@type': 'ItemList', 'name': 'Featured projects',
            'itemListElement': [
                {'@type': 'ListItem', 'position': i, 'url': address(key), 'name': label}
                for i, (key, label) in enumerate([('curiosity', 'Curiosity rover telemetry'),
                                                 ('sugar', 'Sugar food marketplace')], start=1)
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
    kind = 'article' if slug in STUDIES else 'profile' if slug == 'about' else 'website'
    lines = [ICONS, '    <meta name="robots" content="max-image-preview:large">',
             f'    <link rel="canonical" href="{url}">']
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
    for slug in PAGES:
        path = ROOT / (slug + '.html')
        body = path.read_text()
        # Only replace the generated region between the description and font preloads.
        start = body.index('\n', body.index('<meta name="description"')) + 1
        end = body.index('    <link rel="preload"')
        save(path, body[:start] + metadata(slug, body) + '\n' + body[end:])
    for slug in ('404', 'training'):
        path = ROOT / (slug + '.html')
        body = path.read_text()
        noindex = '    <meta name="robots" content="noindex">'
        save(path, body.replace('\n' + ICONS, '').replace(noindex, noindex + '\n' + ICONS))
    urls = '\n'.join(f'    <url><loc>{address(page)}</loc></url>' for page in PAGES)
    save(ROOT / 'sitemap.xml', '<?xml version="1.0" encoding="UTF-8"?>\n'
         '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + urls + '\n</urlset>\n')
    save(ROOT / 'robots.txt', f'User-agent: *\nAllow: /\n\nSitemap: {SITE}sitemap.xml\n')
