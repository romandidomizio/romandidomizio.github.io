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
