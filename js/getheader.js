// Each page has usable navigation while the shared fragments load.
function pagePath(path) {
    return path === '/index.html' ? '/' : path;
}

function markCurrentPage(header) {
    for (const link of header.querySelectorAll('a[href]')) {
        if (!link.hash && link.origin === location.origin &&
            pagePath(link.pathname) === pagePath(location.pathname)) {
            link.setAttribute('aria-current', 'page');
        } else {
            link.removeAttribute('aria-current');
        }
    }
}

// Enhance the inline links immediately, then reuse the controls for the shared header.
function createNavigation() {
    const panel = document.createElement('div');
    panel.id = 'site-navigation';
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'menu-toggle';
    toggle.setAttribute('aria-controls', panel.id);
    toggle.innerHTML = `<span>Menu</span>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
             stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
            <path d="M3 5h18M3 12h18M3 19h18"/>
            <path d="M5 5l14 14M19 5L5 19"/>
        </svg>`;

    function setOpen(open) {
        toggle.setAttribute('aria-expanded', String(open));
        toggle.firstElementChild.textContent = open ? 'Close' : 'Menu';
        if (!open) panel.scrollTop = 0;
    }
    const isOpen = () => toggle.getAttribute('aria-expanded') === 'true';
    setOpen(false);

    toggle.addEventListener('click', () => setOpen(!isOpen()));
    function dismissOutside(event) {
        if (isOpen() && !toggle.contains(event.target) && !panel.contains(event.target)) {
            setOpen(false);
        }
    }
    document.addEventListener('click', dismissOutside);
    document.addEventListener('focusin', dismissOutside);
    panel.addEventListener('click', event => {
        if (isOpen() && event.target.closest('a')) setOpen(false);
    });
    document.addEventListener('keydown', event => {
        if (isOpen() && event.key === 'Escape') {
            setOpen(false);
            toggle.focus();
        }
    });
    window.matchMedia('(max-width: 62em)').addEventListener('change', () => setOpen(false));

    return function attach(header, placeholder) {
        const social = header.querySelector('.social-links');
        // A slow request must not replace a link while someone is using it.
        if (placeholder && (isOpen() || placeholder.contains(document.activeElement))) {
            if (social) panel.append(social);
            return;
        }
        panel.replaceChildren(header.querySelector('nav'));
        if (social) panel.append(social);
        header.append(toggle, panel);
        header.classList.add('has-menu');
        if (placeholder) placeholder.replaceChildren(header);
        markCurrentPage(header);
    };
}

async function loadComponent(id, path, selector) {
    const placeholder = document.getElementById(id);
    if (!placeholder) return;

    try {
        const response = await fetch(path);
        if (!response.ok) return;

        // A host can return an entire error page with HTTP 200.
        const template = document.createElement('template');
        template.innerHTML = await response.text();
        const fragment = template.content.firstElementChild;
        if (template.content.childElementCount !== 1 || !fragment.matches(selector)) return;
        if (!fragment.querySelector('nav a[href]')) return;

        if (id === 'header-placeholder') attachNavigation(fragment, placeholder);
        else if (!placeholder.contains(document.activeElement)) placeholder.replaceChildren(fragment);
    } catch {
        // Leave this component's static links intact if the network fails.
    }
}

const attachNavigation = createNavigation();
const initialHeader = document.querySelector('#header-placeholder .header-container');
if (initialHeader) attachNavigation(initialHeader);
loadComponent('header-placeholder', '/headerContainer.html', '.header-container');
loadComponent('footer-placeholder', '/footerContainer.html', 'footer.site-footer');
