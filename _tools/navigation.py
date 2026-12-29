"""Inline the shared navigation before publishing. No client-side HTML fetches."""
from pathlib import Path
import re
import sys
from textwrap import indent

TOOLS = Path(__file__).resolve().parent
HEADER = (TOOLS / 'header.html').read_text().rstrip()
FOOTER = (TOOLS / 'footer.html').read_text().rstrip()
PROJECT_PAGES = {'curiosity', 'sugar'}
LAB_PAGES = {'pruning', 'engineering', 'capacity', 'notes', 'evidence-change', 'rover-windows', 'film', 'simulation', 'memory', 'inference', 'operations', 'report', 'verification', 'telemetry', 'playground'}


def components(slug):
    header = HEADER
    footer = FOOTER
    if slug == 'index':
        footer = footer.replace('class="site-footer"', 'class="site-footer hm-home-footer"')
        footer = re.sub(r'\n        <nav .*?</nav>', '', footer, flags=re.DOTALL)
    if slug in {'portfolio', 'privacy'}:
        footer = footer.replace(f'href="/{slug}.html"', f'href="/{slug}.html" aria-current="page"')
    elif slug != '404':
        route = '/' if slug == 'index' else f'/{slug}.html'
        current = 'page'
        if slug in PROJECT_PAGES:
            route, current = '/projects.html', 'location'
        if slug in LAB_PAGES:
            route, current = '/labs.html', 'location'
        href = f'href="{route}"'
        if header.count(href) != 1:
            raise ValueError(f'No unique menu item for {slug}')
        header = header.replace(href, f'{href} aria-current="{current}"')
    return header, footer


def update(page):
    original = page.read_text()
    content = original
    for tag, fragment in zip(('header', 'footer'), components(page.stem)):
        # Restrict to the shared elements, leaving page and article headers alone.
        pattern = rf'^    <{tag} class="site-{tag}[^"]*">.*?^    </{tag}>'
        content, count = re.subn(pattern, indent(fragment, '    '), content, flags=re.M | re.S)
        if count != 1:
            raise ValueError(f'Expected one site {tag} on {page.name}')
    if page.stem in {'film', 'index'}:
        player = (TOOLS / 'film-player.html').read_text().rstrip()
        if page.stem == 'film':
            # The dedicated watch page exposes a video without requesting
            # playback. Home keeps the smaller lazy poster.
            player = re.sub(r'<img [^>]+>', '<video width="1920" height="1080" muted playsinline '
                            'preload="none" poster="/img/web/second-look-960.webp" '
                            'src="/videos/second-look.mp4" aria-label="A second look, silent"></video>', player)
        pattern = r'^( +)<!-- player -->.*?<!-- /player -->'
        content, count = re.subn(pattern, lambda m: indent('<!-- player -->\n' + player +
                                 '\n<!-- /player -->', m[1]), content, flags=re.M | re.S)
        if count != 1:
            raise ValueError(f'Expected one film player on {page.name}')
    if page.stem == 'experience':
        # A direct role link skips the global navigation, even with JS disabled.
        context = (TOOLS / 'role-context.html').read_text().rstrip()
        pattern = (r'^( +)(<article id="[\w-]+" class="hm-entry">\n)'
                   r'(?: +<div class="role-context">.*?^ +</div>\n)?')
        content, count = re.subn(pattern, lambda m: m[1] + m[2] +
                                 indent(context, m[1] + '    ') + '\n', content, flags=re.M | re.S)
        if not count or count != content.count('class="hm-entry"'):
            raise ValueError('Expected one set of links per role')
    if content != original:
        if '--check' in sys.argv:
            raise SystemExit(f'Regenerate navigation for {page.name}')
        page.write_text(content)


if __name__ == '__main__':
    for page in TOOLS.parent.glob('*.html'):
        if page.stem != 'training':
            update(page)
