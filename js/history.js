// Reapply a preset only when its query changes. Following a section link
// or returning to an intact page should keep the visitor's current edits.
export function presetHistory(restore, view = window) {
    let search = view.location.search;
    function sync() {
        if (search === view.location.search) return;
        search = view.location.search;
        restore();
    }
    view.addEventListener('popstate', sync);
    view.addEventListener('pageshow', sync);
    // replaceState does not fire popstate. Remember local resets and imports.
    return url => {
        view.history.replaceState(null, '', url);
        search = view.location.search;
    };
}

// A fragment may point into a hidden lab before its inputs have loaded.
export function followSections(...ids) {
    function reveal(event) {
        const id = location.hash.slice(1);
        if (!ids.includes(id)) return;
        const target = document.getElementById(id);
        // A reset can remove records that belonged to an earlier file.
        if (!target) return;
        // Don't interrupt a visitor who moved on while the lab was loading.
        if (!event && document.activeElement !== document.body) return;
        if (target.matches('details')) {
            target.open = true;
            // WebKit can otherwise tab past the entire disclosure.
            target.querySelector('summary').focus({ preventScroll: true });
        }
        target.scrollIntoView({ block: 'start', behavior: 'instant' });
    }
    window.addEventListener('hashchange', reveal);
    // Initial fragment navigation can clear focus set by an earlier script.
    if (document.readyState === 'complete') reveal();
    else window.addEventListener('pageshow', () => reveal(), { once: true });
}

// Back can restore the viewport while leaving keyboard focus in the article.
function restoreContextLink(root) {
    const link = root.querySelector('.hm-page-header .hm-eyebrow a[href^="#"]');
    if (!link) return;
    const article = document.getElementById(link.hash.slice(1));
    let fromHeader = false;
    link.addEventListener('click', () => { fromHeader = true; });
    window.addEventListener('hashchange', event => {
        if (!fromHeader || new URL(event.oldURL).hash !== link.hash) return;
        fromHeader = false;
        if (!location.hash && document.activeElement === article) link.focus({ preventScroll: true });
    });
}

// Presentation stays in the page so controls, context and keyboard behavior survive.
export function enableLabHeader() {
    const root = document.getElementById('main');
    restoreContextLink(root);
    const button = document.getElementById('present');
    if (!button) return;
    let from;
    function toggle(active) {
        if (active) from = { left: scrollX, top: scrollY, behavior: 'instant' };
        document.body.classList.toggle('presenting', active);
        root.classList.toggle('is-presenting', active);
        button.textContent = active ? 'Exit focus view' : 'Focus view';
        button.setAttribute('aria-pressed', String(active));
        button.focus({ preventScroll: true });
        if (active) root.scrollIntoView({ block: 'start', behavior: 'instant' });
        else if (from) window.scrollTo(from);
    }
    button.hidden = false;
    button.addEventListener('click', () => toggle(!root.classList.contains('is-presenting')));
    document.addEventListener('keydown', e => {
        if (e.key === 'Escape' && root.classList.contains('is-presenting') && !document.querySelector('dialog[open]')) {
            e.preventDefault();
            toggle(false);
        }
    });
    window.addEventListener('pagehide', () => {
        if (root.classList.contains('is-presenting')) toggle(false);
    });
}
