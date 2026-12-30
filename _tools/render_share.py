"""Render social preview templates from local site assets. No external requests."""
from html import escape
import json
from pathlib import Path
from shutil import which
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright
from site_meta import PAGES, ROOT

SHARE = ROOT / 'img/share'
TEMPLATE = (ROOT / '_tools/share.html').read_text()


def signal(start):
    means = json.loads((ROOT / 'data/curiosity.json').read_text())['means']
    series = means[start // 5 - 22:start // 5 + 32]
    points = ' '.join(f'{10+i*6},{118-90*y:.1f}' for i, y in enumerate(series))
    return f'''<svg viewBox="0 0 340 235" fill="none">
        <path d="M0 28H340M0 118H340M0 208H340" stroke="#5081a0" stroke-dasharray="3 5"/>
        <rect x="139" y="12" width="60" height="215" fill="#1e7896" opacity=".38"/>
        <path d="M139 12V227M199 12V227" stroke="#57d4fc" stroke-dasharray="5 5"/>
        <polyline points="{points}" stroke="#5ee8e9" stroke-linejoin="round" stroke-width="5"/>
        </svg>'''


def illustration(path):
    return f'''<svg viewBox="0 0 300 300" fill="none" stroke-width="7" stroke-linecap="round"
        stroke-linejoin="round"><circle cx="150" cy="150" r="146" stroke-width="2" stroke="#4bacdc" opacity=".4"/>
        <circle cx="150" cy="150" r="126" stroke-width="1.5" stroke="#4bacdc" stroke-dasharray="3 8"/>
        {path}</svg>'''


code = illustration('''<path d="M108 100l-54 50 54 50m84-100 54 50-54 50" stroke="#59dbef"/>
                     <path d="M170 79l-40 142" stroke="#eef8ff"/>''')
degree = illustration('''<path d="M49 126l101-45 101 45-101 45zM242 132v53" stroke="#59dbef"/>
                       <path d="M86 160v36q64 46 128 0v-36" stroke="#eef8ff"/>''')
check = illustration('''<path d="M150 52l74 26v73q-4 55-74 93-70-38-74-93V78z" stroke="#59dbef"/>
                      <path d="M111 145l26 26 51-55" stroke="#eef8ff"/>''')
cards = {
    "privacy": ("Visitor guide", "Privacy and", "controls", illustration('<g stroke="#60dbe5"><path d="M78 103h35m28 0h80M78 150h77m28 0h38M78 197h23m28 0h92"/></g><g stroke="#e3f4ff"><circle cx="127" cy="103" r="14"/><circle cx="169" cy="150" r="14"/><circle cx="115" cy="197" r="14"/></g>'), "Storage, downloads and contact"),
    "portfolio": ("Selected work", "Engineering", "portfolio", illustration('<g stroke="#60dbe5"><path d="M75 87v138h110"/><path d="M92 69v138h110"/></g><g stroke="#e3f4ff"><path d="M110 52h109v137H110zM130 78h54M130 97h34"/></g><path stroke="#60dbe5" d="M133 165v-23m26 23v-38m26 38v-49"/>'), "Choose from six cases"),
    "engineering": ("Independent demo · Fictional report", "Which approval", "still holds?", illustration('<g stroke="#6fedef"><path d="M40 66h216v163H40zM78 112l12 12 24-27M137 113h76M137 180h76"/><path d="M80 166a14 14 0 1 1 21 12q-7 4-7 10M94 201h.1" stroke="#efdab8"/></g>'), "Test what happens when one record disappears"),
    "capacity": ("Local AI · Capacity estimate", "Will it fit", "in memory?", illustration('<g stroke="#6ddfea"><path d="M34 70h232v50H34zM34 178h232v50H34z"/><path d="M196 70v50M196 178v50M228 178v50M260 70v50" stroke="#eff6ff"/><path d="M246 40v218" stroke="#f6d086" stroke-dasharray="4 9"/></g>'), "Weights, conversation history and runtime"),
    "notes": ("Roman Di Domizio", "Engineering", "notes", illustration('<path d="M60 49h177v202H60zM92 140h115M92 180h72" stroke="#e8f0ff"/><path d="M92 98h115" stroke="#62e9ee"/>'), "Reviewing evidence and testing rover alerts"),
    "evidence-change": ("Fictional report · Design note", "One record", "goes missing.", illustration('<path d="M48 65h70v60H48z M48 173h70v60H48z M193 115h65v66h-65z" stroke="#e8f0ff"/><path d="M118 95h42l32 38" stroke="#62d7fa" stroke-dasharray="5 14"/><path d="M118 203h42l32-38" stroke="#64efdf"/>'), "Which approval still holds?"),
    "rover-windows": ("Engineering note · Curiosity", "Seven windows.", "One event.", illustration('<path d="M30 74H235V136H30Z" stroke="#58d4ed"/><path d="M53 164H258V226H53Z" stroke="#63eddc"/><path d="M53 43V254M235 43V254" stroke="#eff6ff" stroke-dasharray="4 13"/>'), "Why I changed the evaluation split"),
    "film": ("Narrated video · 1 minute", "Engineering", "overview", illustration('<g fill="none" stroke="#65e1ee" stroke-width="4"><circle cx="160" cy="140" r="106"/><circle cx="160" cy="140" r="83" opacity=".35"/><path fill="#65e1ee" d="M139 99 207 140 139 181Z"/></g>'), "Software engineering, cybersecurity and AI"),
    "ask": ("Portfolio assistant", "Ask about", "Roman.", illustration('<g stroke="#65e1ee"><path d="M66 81h168v116H130l-44 32v-32H66z M95 119h109 M95 151h69"/></g>'), "Questions, job comparisons and lab scenarios"),
    "simulation": ("Fictional story · Testing", "One shortcut.", "Two fixes.", illustration('<g stroke="#5defdd" transform="translate(24,40) scale(.8)"><path d="M55 130 H140 V60 H280 M140 130 V200 H280"/><circle cx="55" cy="130" r="12"/><circle cx="280" cy="60" r="12"/><circle cx="280" cy="200" r="12"/></g>'), "Seeded walks through an original story"),
    "memory": ("AI lab · Fictional brief", "Did the update", "reach the team?", illustration('<path d="M90 61h120v174H90zM110 97h76m-76 36h58m-58 36h30" stroke="#eef8ff"/><path d="M157 194l23 23 58-69" stroke="#5deedb"/>'), "Compare memory, sources and handoffs"),
    "inference": ("Inference simulation", "A worker", "goes offline", illustration('<path d="M44 193h204M50 195v-96m10 82 52-75 42 27 49-63 35 11" stroke="#5deedb"/><path d="M127 68v142" stroke="#e9f4fc" stroke-dasharray="5 14"/>'), "Illustrative costs, latency and completion"),
    "operations": ("Independent demo · Operations", "What changes", "downstream?", illustration('<path d="M61 106h61v66H61zM182 56h59v56h-59zM182 188h59v56h-59z" stroke="#58d4ed"/><path d="M122 139h30V84h30m-30 55v77h30" stroke="#f2f7ff"/>'), "Fictional scenarios and public rover data"),
    "report": ("Independent demo · Fictional", "One record", "changes", "<div class=\"benchmark\">1 → 2</div><div class=\"caption\">One source · Two claims</div>", "Inspect a report before and after review"),
    "verification": ("Independent demo", "Does a pass", "still hold?", check, "Review fictional observatory records"),
    'index': ('Engineering portfolio', 'Software engineering,<br>cybersecurity,', '& applied AI',
              '<img src="/img/headshot.jpg" alt="">', 'Boulder, Colorado'),
    'experience': ('Work experience', 'Software assurance', '& AI platforms',
                   '<div class="benchmark">≈30 h to 3 h</div><div class="caption">366 rules, human review<br>included</div>',
                   'Lockheed Martin Space and WeOwnNet'),
    'about': ('About me', 'From college hockey', 'to engineering',
              '<img class="hockey" src="/img/HockeyPic.jpg" alt="">', 'My path to building AI systems'),
    'education': ('Education', 'Computer science', 'at CU Boulder', degree, 'Degree and coursework'),
    'certifications': ('Credentials', 'CompTIA Security+', '& open science', check, 'Certifications and training'),
    'labs': ('Interactive labs', 'From evidence', 'to a decision',
             illustration('<path d="M109 105h28v45h42m-70 45h28v-45" stroke="#59dbef"/>'
                          '<g stroke="#eef8ff"><circle cx="89" cy="105" r="20"/><circle cx="89" cy="195" r="20"/>'
                          '<rect x="179" y="110" width="59" height="80" rx="6"/><path d="M195 133h27m-27 17h27m-27 17h15"/></g>'),
             'Software assurance, AI and cloud systems'),
    'pruning': ('Mancala · Search experiment', 'How much can', 'a search skip?',
                illustration('<path d="M150 65v45M150 105L88 147v27m62-69 62 42v27M88 174l-33 38m33-38 32 38m92-38-32 38" stroke="#59dbef"/><path d="M212 174l32 38m-25-3 24-27" stroke="#edf3fc" stroke-dasharray="4 10"/><circle cx="150" cy="65" r="12" fill="#59dbef"/>'),
                'Compare minimax and alpha-beta'),
    'playground': ('Fictional listings · Playground', 'Can food be', 'free?',
                   '<div class="price">$0.00</div><div class="caption">Two bags · One row</div>', 'Follow a listing into the cart'),
    'projects': ('Selected work', 'Full-stack', '& AI projects', code, 'Mobile apps and machine learning'),
    'curiosity': ('Case study', 'Detecting anomalies', 'on Curiosity', signal(4580), '6,100 rover readings'),
    'sugar': ('Case study', 'Sugar, a local', 'food marketplace',
              '<div class="price">$0.00</div><div class="caption">A free listing</div>', 'React Native, Node.js and MongoDB'),
    'telemetry': ('Interactive demo', 'Curiosity', 'alert lab', signal(4625), 'Compare two classifiers on a rover signal'),
}


def serve(route):
    path = (ROOT / urlparse(route.request.url).path.lstrip('/')).resolve()
    if path.is_file() and path.suffix in {'.woff2', '.svg', '.jpg', '.webp'} and ROOT in path.parents:
        route.fulfill(path=path)
    else:
        route.abort()


def render(page, slug):
    category, title, highlight, visual, footer = cards[slug]
    html = TEMPLATE.replace('{{category}}', category).replace('{{title}}', title)
    html = html.replace('{{highlight}}', escape(highlight)).replace('{{visual}}', visual)
    html = html.replace('{{footer}}', escape(footer))
    page.route('https://cards.test/', lambda r: r.fulfill(body=html, content_type='text/html'), times=1)
    page.goto('https://cards.test/')
    page.evaluate('document.fonts.ready')
    page.evaluate('''() => {
        const title = document.querySelector('h1');
        let size = 71;
        while (title.scrollWidth > 690 && size > 56) title.style.fontSize = --size + 'px';
    }''')
    assert page.evaluate('''() => Array.from(document.images).every(i => i.naturalWidth) &&
        document.body.scrollWidth === 1200 && document.body.scrollHeight === 630 &&
        document.querySelector("h1").scrollWidth <= 705'''), slug
    page.screenshot(path=SHARE / (slug + '.jpg'), quality=92)


if __name__ == '__main__':
    assert set(cards) == set(PAGES)
    SHARE.mkdir(exist_ok=True)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=which('chromium'))
        page = browser.new_page(viewport={'width': 1200, 'height': 630})
        page.route('**/*', serve)
        for slug in cards:
            render(page, slug)
        browser.close()
