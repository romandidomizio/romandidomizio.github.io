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


# Use original symbols for responsibilities and projects. These independent
# demonstrations do not carry employer branding.
MARKS = {
    'shield': 'M16 3 5 7v9q0 7 11 13 11-6 11-13V7zM11 15l4 4 7-8',
    'server': 'M4 5h24v9H4zM4 18h24v9H4zM8 9.5h1m4 0h6M8 22.5h1m4 0h6',
    'path': 'M3 13h6v6H3zM23 4h6v6h-6zM23 22h6v6h-6zM9 16h7m7-9h-4q-3 0-3 3v12q0 3 3 3h4',
    'basket': 'M3 10h26l-3 16H6L3 10Zm5 0 5-6m11 6-5-6m-8 11 1 6m9-6-1 6',
    'chip': 'M7 7h18v18H7zM12 12h8v8h-8zM12 3v4m8-4v4m-8 18v4m8-4v4M3 12h4m-4 8h4m18-8h4m-4 8h4',
    'search': 'M13 3h6v6h-6zM16 9v6M6 21v-6h20v6M3 21h6v6H3zM23 21h6v6h-6z',
    'signal': 'M3 16h5l3-7 5 15 4-18 4 10h5M3 28h26',
}


def mark(source):
    return (f'<svg aria-hidden="true" viewBox="0 0 32 32" width="32" height="32" fill="none" '
            f'stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" '
            f'stroke-linecap="round"><path d="{MARKS[source]}"/></svg>')


def entry(lab, group):
    slug = lab['id']
    assert re.fullmatch('[a-z-]+', slug) and lab['version'] > 0
    assert all(lab[key] for key in ['topics', 'roles', 'controls', 'example', 'output', 'reset', 'export', 'limits'])
    assert (ROOT / lab['test']).is_file()
    assert (ROOT / urlsplit(lab['fallback']).path[1:]).is_file()
    topics = ' '.join(tag.lower() for tag in lab['topics'])
    info = lab['directory']
    assert group['url'] in {url for _, url in lab['roles']}
    assert info['work'] and 2 <= len(info['skills']) <= 4
    skills = ' · '.join(escape(skill) for skill in info['skills'])
    links = ''.join(f'<p class="demo-extra">{link(*row)}</p>' for row in info['links'])
    variants = ''
    if lab.get('variants'):
        items = ''.join('<li>' + link(*row) + '</li>' for row in lab['variants'])
        variants = f'<details><summary>More experiments</summary><ul>{items}</ul></details>'
    return f'''                    <article id="{slug}" data-topics="{escape(topics)}" aria-labelledby="title-{slug}">
                        <div class="demo-work">
                            <p class="demo-origin">{link(group['name'], group['url'])} · {escape(group['subtitle'])}</p>
                            <p>{escape(info['work'])}</p>
                            <p class="demo-skills"><span class="hm-sr-only">Skills </span>{skills}</p>
                        </div>
                        <div class="demo-action">
                            <p class="demo-data">{escape(lab['origin'])} · {escape(lab['duration'])}</p>
                            <h4 id="title-{slug}">{link(lab['title'], lab['route'])}</h4>
                            <p>{escape(lab['summary'])}</p>
                            <p class="lab-muted">{escape(lab['execution'])}</p>
                            {links}
                            {variants}
                        </div>
                    </article>'''.replace('                            \n', '')


def directory(group):
    key = group['id']
    assert re.fullmatch('[a-z-]+', key)
    assert group['section'] in ('experience', 'projects')
    assert group['url'].startswith('/' + group['section'] + '.html#')
    demos = [lab for lab in LABS if lab['directory']['group'] == key]
    assert demos
    rows = '\n'.join(entry(lab, group) for lab in demos)
    return f'''                <section id="group-{key}" class="demo-group" aria-labelledby="name-{key}">
                    <div class="demo-source">
                        {mark(group['mark'])}
                        <div>
                            <h3 id="name-{key}">{link(group['name'], group['url'])}</h3>
                            <p>{escape(group['subtitle'])}</p>
                        </div>
                    </div>
{rows}
                </section>'''


def generate_registry():
    # Include only the small contracts used by the builder. Keep rendering
    # content and large model artifacts out of a first visit to the site.
    fields = ['id', 'version', 'route', 'title', 'origin', 'execution', 'output', 'test']
    registry = {item['id']: {key: item[key] for key in fields} for item in LABS}
    missions = {item['id']: item for item in DATA['missions']}
    assert len(missions) == len(DATA['missions']) == 3
    for item in missions.values():
        assert (ROOT / item['test']).is_file()
        assert len(item['steps']) == len(set(item['steps'])) == 2
        assert set(item['controls']) == set(item['example'])
        for name, value in item['example'].items():
            spec = item['controls'][name]
            assert value in spec if isinstance(spec, list) else spec['min'] <= value <= spec['max']
        one = item['steps'][0]
        assert one in registry and item['firstLimits']
        assert registry[one]['output'] == item['handoff']
    path = ROOT / 'js/lab-catalog.js'
    text = '// Generated by _tools/lab_pages.py from data/labs.json.\n'
    for key, value in [('labs', registry), ('missions', missions)]:
        text += f'export const {key} = ' + json.dumps(value, ensure_ascii=False, indent=4) + ';\n'
    if not path.exists() or path.read_text() != text:
        if '--check' in sys.argv:
            raise SystemExit('Regenerate the lab contracts')
        path.write_text(text)


def launch_links():
    path = ROOT / 'operations.html'
    body = path.read_text()
    items = []
    sources = {row['id']: row for row in DATA['directory']}
    for lab in LABS:
        group = sources[lab['directory']['group']]
        name, role = group['name'], group['url']
        assert role == lab['roles'][0][1], f"Review source for {lab['id']}"
        items.append('                <li>' + link(lab['title'], lab['route']) +
                     '<span>' + escape(lab['origin']) + ' · ' + escape(lab['duration']) + ' ' +
                     link(name, role) + '</span></li>')
    updated, n = re.subn(r'(<!-- launch -->\n).*?(                <!-- end launch -->)',
                         lambda m: m[1] + '\n'.join(items) + '\n' + m[2], body, flags=re.S)
    assert n == 1
    if body != updated:
        if '--check' in sys.argv:
            raise SystemExit('Regenerate the Operations Center')
        path.write_text(updated)


def generate():
    launch_links()
    generate_registry()
    path = ROOT / 'labs.html'
    previous = body = path.read_text()
    assert DATA['schema'] == 1 and len(set(lab['id'] for lab in LABS)) == len(LABS)
    groups = DATA['directory']
    # Keep search results, simple launch links, filters and the visible
    # directory in one order. A shared demonstration has one primary home.
    assert len(groups) == len({g['id'] for g in groups})
    assert [lab['id'] for section in ('experience', 'projects') for group in groups
            if group['section'] == section for lab in LABS if lab['directory']['group'] == group['id']] == [
        lab['id'] for lab in LABS]
    for block in ['experience', 'projects']:
        items = '\n'.join(directory(group) for group in groups if group['section'] == block)
        pattern = f'(<!-- {block} -->\\n).*?(                <!-- end {block} -->)'
        body, n = re.subn(pattern, lambda m: m[1] + items + '\n' + m[2], body, flags=re.S)
        assert n == 1
    if previous != body:
        if '--check' in sys.argv:
            raise SystemExit('Regenerate the lab directory')
        path.write_text(body)


if __name__ == '__main__':
    generate()
