"""Build the no-script lab index from the public scenario registry."""
import json
from html import escape
from pathlib import Path
import re
import sys
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
DATA = json.loads((ROOT / 'data/labs.json').read_text())
LABS = DATA['labs']


def link(text, href):
    url = urlsplit(href)
    if url.scheme or url.netloc or not href.startswith('/') or not (ROOT / url.path[1:]).is_file():
        raise ValueError(f'Unknown lab destination {href}')
    return f'<a href="{escape(href)}">{escape(text)}</a>'


def entry(lab):
    slug = lab['id']
    assert re.fullmatch('[a-z-]+', slug) and lab['version'] > 0
    assert all(lab[key] for key in ['topics', 'roles', 'controls', 'example', 'output', 'reset', 'export', 'limits'])
    assert (ROOT / lab['test']).is_file()
    assert (ROOT / urlsplit(lab['fallback']).path[1:]).is_file()
    topics = ' '.join(tag.lower() for tag in lab['topics'])
    roles = ' · '.join(link(*row) for row in lab['roles'])
    docs = ''
    if lab.get('variants'):
        variants = ''.join('<li>' + link(*row) + '</li>' for row in lab['variants'])
        docs = f'<details><summary>More experiments</summary><ul>{variants}</ul></details>'
    return f'''                <article id="{slug}" data-topics="{escape(topics)}">
                    <div>
                        <p class="hm-eyebrow">{escape(lab['duration'])} · {escape(lab['execution'])}</p>
                        <h3>{link(lab['title'], lab['route'])}</h3>
                        <p>{escape(lab['summary'])}</p>
                        <p class="lab-muted">{escape(lab['origin'])} · {roles}</p>
                        {docs}
                    </div>
                </article>'''.replace('                        \n', '')


def generate():
    path = ROOT / 'labs.html'
    previous = body = path.read_text()
    assert DATA['schema'] == 1 and len(set(lab['id'] for lab in LABS)) == len(LABS)
    for block in ['entries', 'exercises']:
        items = '\n'.join(entry(lab) for lab in LABS if bool(lab.get('playground')) == (block == 'exercises'))
        pattern = f'(<!-- {block} -->\n).*?(\n?                <!-- end {block} -->)'
        body, n = re.subn(pattern, lambda m: m[1] + items + '\n' + m[2].lstrip('\n'), body, flags=re.S)
        assert n == 1
    means = json.loads((ROOT / 'data/curiosity.json').read_text())['means'][690:740]
    low, high = min(means), max(means)
    points = ' '.join(f'{4 + 312 * (i + .5) / 50:.1f},{135 - 115 * (v - low) / (high - low):.1f}'
                      for i, v in enumerate(means))
    body = re.sub(r'(<polyline [^>]+points=")[^"]*"', lambda m: m[1] + points + '"', body)
    if previous != body:
        if '--check' in sys.argv:
            raise SystemExit('Regenerate the lab directory')
        path.write_text(body)


if __name__ == '__main__':
    generate()
