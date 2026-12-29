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
    function reveal() {
        const id = location.hash.slice(1);
        if (!ids.includes(id)) return;
        const target = document.getElementById(id);
        if (target.matches('details')) target.open = true;
        target.scrollIntoView({ block: 'start', behavior: 'instant' });
    }
    window.addEventListener('hashchange', reveal);
    reveal();
}
