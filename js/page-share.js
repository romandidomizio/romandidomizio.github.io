import { copyLink } from './copy.js';

// Never share unrelated queries, text input or a visitor's comparison.
const canonical = document.querySelector('link[rel="canonical"]');
if (canonical) {
    for (const button of document.querySelectorAll('.copy-page')) {
        const section = button.dataset.copySection;
        const url = new URL(canonical.href);
        if (section && document.getElementById(section)?.contains(button)) url.hash = section;
        copyLink(button, () => url.href);
        button.hidden = false;
    }
}

// Native summaries remain available when this enhancement is absent.
function revealDecision() {
    const item = document.getElementById(location.hash.slice(1));
    if (item?.matches('.note-decisions details')) item.open = true;
}
if (document.querySelector('.note-decisions')) {
    revealDecision();
    addEventListener('hashchange', revealDecision);
}
