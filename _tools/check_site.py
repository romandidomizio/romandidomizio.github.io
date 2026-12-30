"""Offline release checks for a static site. Uses only the Python standard library."""
from html.parser import HTMLParser
import json
import subprocess
import sys
from urllib.parse import unquote, urljoin, urlsplit

from site_meta import PAGES, ROOT, SITE, THEME, address


class Document(HTMLParser):
    def __init__(self, path):
        super().__init__()
        self.path = path
        self.url = address(path.stem)
        self.ids = set()
        self.refs = set()
        self.links = set()
        self.canonicals = []
        self.titles = 0
        self.structured = []
        self.in_json = self.in_theme = False
        self.feed(path.read_text())
        self.close()

    def require(self, ok, message):
        if not ok:
            raise SystemExit(f'{self.path.name}: {message}')

    def handle_starttag(self, tag, items):
        attrs = dict(items)
        if 'id' in attrs:
            self.require(attrs['id'] not in self.ids, f"Duplicate ID {attrs['id']}")
            self.ids.add(attrs['id'])
        for attr in ('aria-controls', 'aria-labelledby', 'aria-describedby', 'for'):
            self.refs.update(attrs.get(attr, '').split())
        self.require(all(not key.startswith('on') and key != 'style' for key in attrs),
                     f'Inline handler or style in <{tag}>')
        if tag == 'script':
            self.in_json = attrs.get('type') == 'application/ld+json'
            self.in_theme = attrs == {'data-theme-init': None}
            self.require('src' in attrs or self.in_json or self.in_theme, 'Unexpected inline script')
        if tag == 'h1':
            self.titles += 1
        if tag == 'img':
            self.require({'alt', 'width', 'height'} <= attrs.keys(), f"Incomplete image {attrs.get('src')}")
        if attrs.get('rel') == 'canonical':
            self.canonicals.append(attrs['href'])
        if attrs.get('target') == '_blank':
            self.require({'noopener', 'noreferrer'} <= set(attrs.get('rel', '').split()),
                         f"Missing link protection on {attrs['href']}")
        for attr in ('href', 'src', 'poster'):
            if attr in attrs:
                self.link(attrs[attr], tag == 'a')
        if 'srcset' in attrs:
            for item in attrs['srcset'].split(','):
                self.link(item.split()[0])
        if attrs.get('property') == 'og:image':
            self.link(attrs['content'])

    def handle_data(self, data):
        if self.in_theme:
            self.require(data == THEME, 'Unexpected theme initializer')
        if self.in_json:
            self.structured.append(json.loads(data))

    def handle_endtag(self, tag):
        if tag == 'script':
            self.in_theme = self.in_json = False

    def link(self, value, outbound=False):
        url = urlsplit(urljoin(self.url, value))
        if outbound and url.scheme == 'mailto':
            return
        self.require(url.scheme == 'https', f'Unexpected scheme in {value}')
        if url.netloc != urlsplit(SITE).netloc:
            self.require(outbound, f'Off-site resource {value}')
            return
        target = unquote(url.path).lstrip('/') or 'index.html'
        self.require((ROOT / target).is_file(), f'Missing file {value}')
        self.links.add((target, unquote(url.fragment)))


def main():
    if not (ROOT / 'favicon.ico').is_file():
        raise SystemExit('Missing the conventional favicon fallback')
    for tool in ['site_meta.py', 'navigation.py', 'lab_pages.py']:
        subprocess.run([sys.executable, str(ROOT / '_tools' / tool), '--check'], check=True)
    docs = {p.name: Document(p) for p in sorted(ROOT.glob('*.html'))}
    for doc in docs.values():
        if doc.path.stem not in ('404', 'training'):
            doc.require(doc.path.stem in PAGES, 'Missing sitemap entry')
            doc.require(doc.canonicals == [doc.url], 'Wrong canonical URL')
            doc.require(doc.titles == 1, 'Expected a single h1')
            doc.require(len(doc.structured) == 1 and doc.structured[0].get('@graph'), 'Missing JSON-LD')
        doc.require(not doc.refs - doc.ids, f'Missing ID references {doc.refs - doc.ids}')
        for target, fragment in doc.links:
            if fragment and target in docs:
                doc.require(fragment in docs[target].ids, f'Missing anchor {target}#{fragment}')
    print(f'Checked {len(docs)} documents, {len(PAGES)} indexable pages and their local resources.')


if __name__ == '__main__':
    main()
