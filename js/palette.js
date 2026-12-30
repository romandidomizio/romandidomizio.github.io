import { el } from './lab-ui.js';

// Enter opens the first match. Lead with the role before related examples.
const pages = [
    ['Home', '/'],
    ['Download engineering résumé (PDF)', '/Roman-Di-Domizio-Resume.pdf', 'cv resume background'],
    ['Contact Roman', '/#contact', 'email linkedin github'],
    ['Work experience', '/experience.html', 'roles team leadership'],
    ['Lockheed Martin Space · Cybersecurity & AI', '/experience.html#assurance',
        'software assurance security assessments reviews automation Python STIG SAST satellite ground software reports Cyber Systems Security Engineering Associate'],
    ['Projects', '/projects.html'],
    ['Engineering labs', '/labs.html', 'interactive demos experiments'],
    ['Skills', '/#skills', 'Python infrastructure cybersecurity'],
    ['Education and courses', '/education.html', 'CU Boulder computer science degree'],
    ['Certifications and training', '/certifications.html', 'CompTIA Security+ NASA open science'],
    ['About Roman', '/about.html', 'hockey Colorado goals entrepreneurship'],
    ['Video · Engineering overview', '/film.html', 'film transcript profile'],

    ['Compare a job description', '/ask.html?mode=job', 'fit interview requirements gaps recruiting role'],
    ['Ask about Roman', '/ask.html', 'assistant questions recruiter contact compare job requirements chat'],

    ['Lockheed Martin Space · Internship', '/experience.html#internship', 'cyber security STIG prototype'],
    ['WeOwnNet · AI platform', '/experience.html#weownnet', 'Kubernetes cloud DigitalOcean Docker Helm PostgreSQL pgvector RAG'],
    ['The Verse · WalkXR', '/experience.html#walkxr', 'simulation retrieval AI LangGraph storyboard'],
    ['HackCU 11 · Website launch', '/experience.html#hackcu', 'React Tailwind'],

    ['Security verification lab', '/verification.html', 'STIG SAST evidence review observatory software assurance'],
    ['Evidence-backed reporting lab', '/report.html', 'signoff evidence revisions citations report assessment'],
    ['Operations Center', '/operations.html', 'missions scenario builder handoff workflow'],
    ['AI inference and outage simulator', '/inference.html', 'latency queues Kubernetes cost recovery cloud worker replicas p95'],
    ['Memory and retrieval playground', '/memory.html', 'agents lexical vector RAG query SVD citations WeOwnNet WalkXR'],
    ['Story simulation', '/simulation.html', 'branching regression automation testing WalkXR The Verse'],

    ['Sugar · Food marketplace', '/sugar.html', 'React Native Node.js Express MongoDB full-stack mobile app capstone'],
    ['Playground · Zero-dollar listings', '/playground.html', 'Sugar free price cart'],
    ['Current projects', '/projects.html#in-progress', 'private AI side projects'],
    ['Local AI research', '/projects.html#local-ai', 'memory GPUs'],
    ['Local AI memory calculator', '/capacity.html', 'GPU cache VRAM RAM disk model size context hardware quantitative estimate quantization tokens'],
    ['Rangebook', '/projects.html#rangebook', 'private real estate comparison'],
    ['Security research', '/projects.html#research', 'private AI'],
    ['Application tracker', '/projects.html#tracker', 'private job listings'],
    ['Mancala · Compare searches', '/pruning.html', 'alpha beta pruning minimax board nodes search algorithms'],
    ['Mancala agents', '/projects.html#mancala', 'minimax Python'],
    ['Property Predictor', '/projects.html#property', 'Python regression pandas scikit-learn'],
    ['Mountain Hike Planner', '/projects.html#hike', 'JavaFX'],
    ['A Love Letter to Love Letter', '/projects.html#love-letter', 'video Flask Python'],
    ['3D UFO Adventure', '/projects.html#ufo', 'video OpenGL'],
    ['Dungeon Escape', '/projects.html#dungeon', 'C++'],
    ['This website', '/projects.html#website'],

    ['Curiosity alert lab', '/telemetry.html?start=3550', 'NASA model rover'],
    ['Rover case study', '/curiosity.html', 'machine learning ML Curiosity telemetry'],
    ['Extended evaluation', '/telemetry.html?mode=extended', 'NASA benchmark'],
    ['Fault sandbox', '/telemetry.html?mode=sandbox', 'signal spike'],
    ['Blind challenge', '/telemetry.html?mode=challenge', 'training'],

    ['Engineering notes', '/notes.html', 'writing papers articles decisions design constraints'],
    ['When one evidence record goes missing', '/evidence-change.html', 'engineering notes reports citations signoff stale review'],
    ['What seven correct rover windows can tell us', '/rover-windows.html', 'engineering notes research P-10 testing data leakage windows overlap generalization'],
    ['Code and test results', '/engineering.html', 'GitHub tests evaluation public source results benchmarks timing reproducibility'],
    ['Engineering portfolio', '/portfolio.html', 'printed downloadable packet cases pdf resume'],
    ['Privacy and controls', '/privacy.html', 'files storage consent preference provider requests retention delete analytics']
];

const folded = text => text.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();

export function show(trigger) {
    const input = el('input', { id: 'palette-search', type: 'search', placeholder: 'Try Python or Kubernetes',
        maxlength: 80, autocomplete: 'off', autocapitalize: 'none', enterkeyhint: 'go' });
    const list = el('nav', { 'aria-label': 'Matching pages' });
    const status = el('p', { role: 'status' });
    const exit = el('button', { type: 'button' }, 'Close');
    const modal = el('dialog', { class: 'palette', 'aria-labelledby': 'palette-label' },
        el('div', {}, el('label', { id: 'palette-label', for: input.id }, 'Find a page or project'), exit),
        input, status, list);
    function refresh() {
        const terms = folded(input.value.trim()).split(/\s+/);
        const matches = pages.filter(([title, , tags = '']) => {
            const text = folded(title + ' ' + tags);
            // Keep a short search like “AI” from matching “email” or “training”.
            return terms.every(t => t.length < 3 ? text.split(/\s+/).some(word => word.startsWith(t)) : text.includes(t));
        });
        status.textContent = matches.length ?
            matches.length + (matches.length === 1 ? ' result' : ' results') + ' · Use ↑ ↓ and Enter to open.' :
            'No matches. Try a project, role or skill.';
        list.replaceChildren(...matches.map(([name, href]) => el('a', { href, download: href.endsWith('.pdf') }, name)));
        list.scrollTop = 0;
    }
    input.addEventListener('input', refresh);
    modal.addEventListener('keydown', e => {
        if (e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
        if (e.key === 'Escape') {
            // Search inputs otherwise consume the first Escape to clear a query.
            e.preventDefault();
            modal.close();
            return;
        }
        if (e.key === 'Enter' && e.target === input) {
            e.preventDefault();
            list.firstElementChild?.click();
        }
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        const links = [input, ...list.children];
        const index = links.indexOf(e.target);
        if (index < 0) return;
        e.preventDefault();
        links[(index + (e.key === 'ArrowDown' ? 1 : -1) + links.length) % links.length].focus();
    });
    let destination;
    list.addEventListener('click', e => {
        const link = e.target.closest('a');
        if (!link || e.ctrlKey || e.metaKey || e.shiftKey) return;
        if (link.pathname === location.pathname && link.hash) destination = document.getElementById(link.hash.slice(1));
        modal.close();
    });
    exit.addEventListener('click', () => modal.close());
    modal.addEventListener('close', () => {
        modal.remove();
        if (destination) {
            // Reopening a collapsed project at the current hash fires no hashchange.
            const summary = destination.querySelector(':scope > summary');
            if (summary) destination.open = true;
            else if (!destination.hasAttribute('tabindex')) destination.tabIndex = -1;
            (summary || destination).focus({ preventScroll: true });
            destination.scrollIntoView({ block: 'start', behavior: 'instant' });
        } else trigger.focus({ preventScroll: true });
    }, { once: true });
    refresh();
    document.body.append(modal);
    modal.showModal();
    input.focus();
}
