// Only the base documents belong in search. Static declarations retain the canonical URL.
function markTransientView() {
    const robots = document.querySelector('meta[name="robots"]');
    if (!robots || !document.querySelector('link[rel="canonical"]')) return;
    robots.content = location.search ? 'noindex' : 'max-image-preview:large';
}
markTransientView();
window.addEventListener('popstate', markTransientView);
window.navigation?.addEventListener('currententrychange', markTransientView);

// Returning from a lab's background section can restore the viewport but
// leave keyboard focus on the article below it. Follow the same link back.
const contextLink = document.querySelector('.lab-page .hm-page-header .hm-eyebrow a[href^="#"]');
if (contextLink) {
    const article = document.getElementById(contextLink.hash.slice(1));
    let fromHeader = false;
    contextLink.addEventListener('click', () => { fromHeader = true; });
    window.addEventListener('hashchange', event => {
        if (!fromHeader || new URL(event.oldURL).hash !== contextLink.hash) return;
        fromHeader = false;
        if (!location.hash && document.activeElement === article) contextLink.focus({ preventScroll: true });
    });
}

// Native disclosure controls the adjacent link list even if this script is slow or unavailable.
const menu = document.querySelector('.site-menu');
const toggle = menu.querySelector('summary');
const panel = document.querySelector('#site-navigation');

function closeMenu() {
    panel.scrollTop = 0;
    menu.open = false;
}

// Do not move a menu that was opened before the deferred script loaded.
function enhanceMenu() {
    if (!menu.open) menu.classList.add('enhanced');
}

enhanceMenu();
menu.addEventListener('toggle', enhanceMenu);
toggle.addEventListener('click', () => {
    if (menu.open) panel.scrollTop = 0;
});

document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && menu.open) {
        closeMenu();
        toggle.focus();
    }
});

function closeOutside(event) {
    if (menu.open && !menu.contains(event.target) && !panel.contains(event.target)) closeMenu();
}

// Listen on the backdrop's own element so a tap also produces a click in mobile WebKit.
menu.closest('.site-header').addEventListener('click', closeOutside);
document.addEventListener('focusin', closeOutside);
panel.addEventListener('click', event => {
    if (menu.open && event.target.closest('a')) closeMenu();
});
// The layout can change when the text size changes, even at a fixed viewport.
new ResizeObserver(([entry]) => {
    if (!entry.contentRect.width && menu.open) closeMenu();
}).observe(menu);
window.addEventListener('pagehide', closeMenu);

// A failed module leaves its static example in place. Release the space
// for controls unless a data request is still in progress.
document.addEventListener('DOMContentLoaded', () => {
    for (const note of document.querySelectorAll('[data-reserve]:not([aria-busy=true])')) {
        note.removeAttribute('data-reserve');
    }
});

// Keep stored theme choices, computed lab results and their controls aligned
// on Back and Forward. A page restored intact can retain its entire run.
for (const control of document.querySelectorAll('input, select, textarea')) {
    if (control.form?.autocomplete === 'off') continue;
    if (!control.hasAttribute('autocomplete')) control.setAttribute('autocomplete', 'off');
}

// Palette and appearance are optional enhancements to the normal links.
const theme = document.getElementById('theme-select');
const palette = document.getElementById('open-palette');
if (theme && palette) {
    const setTheme = choice => {
        const root = document.documentElement;
        if (choice === 'light' || choice === 'dark') root.dataset.theme = choice;
        else delete root.dataset.theme;
        theme.value = root.dataset.theme || 'system';
        const light = theme.value === 'light' || (theme.value === 'system' && matchMedia('(prefers-color-scheme: light)').matches);
        document.querySelector('meta[name=theme-color]')?.setAttribute('content', light ? '#f4f8fc' : '#060913');
    };
    setTheme(document.documentElement.dataset.theme);
    theme.addEventListener('change', () => {
        setTheme(theme.value);
        try {
            if (theme.value === 'system') localStorage.removeItem('portfolio-theme');
            else localStorage.setItem('portfolio-theme', theme.value);
        } catch { /* Apply in this view without persisting. */ }
    });
    matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => setTheme(theme.value));
    window.addEventListener('storage', e => {
        if (e.key === 'portfolio-theme') setTheme(e.newValue);
    });
    window.addEventListener('pageshow', e => {
        if (e.persisted) {
            try { setTheme(localStorage.getItem('portfolio-theme')); } catch { /* Keep the current choice. */ }
        }
    });
    document.querySelector('.site-tools').classList.add('ready');
    let opening = false;
    async function openPalette() {
        if (opening || document.querySelector('dialog[open]')) return;
        opening = true;
        const returnTo = menu.offsetWidth ? toggle : palette;
        if (menu.open) closeMenu();
        try {
            const { show } = await import('./palette.js');
            show(returnTo);
        } catch {
            const note = document.createElement('span');
            note.setAttribute('role', 'status');
            note.textContent = 'Search is unavailable. Use the page links.';
            document.querySelector('main').prepend(note);
            setTimeout(() => note.remove(), 6000);
        } finally { opening = false; }
    }
    palette.addEventListener('click', openPalette);
    // The native button is keyboard reachable. Leave browser search shortcuts alone.
}
