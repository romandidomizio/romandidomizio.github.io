// A denied clipboard request must still leave the current link accessible.
export function copyLink(button, makeURL) {
    const status = document.createElement('span');
    status.className = 'lab-copy-status';
    status.setAttribute('role', 'status');
    button.after(status);
    let revision = 0;
    let timer;
    button.addEventListener('click', async () => {
        const attempt = ++revision;
        clearTimeout(timer);
        status.replaceChildren();
        const link = String(makeURL());
        try {
            await navigator.clipboard.writeText(link);
            if (attempt !== revision) return;
            status.textContent = 'Link copied';
            timer = setTimeout(() => { status.textContent = ''; }, 4500);
        } catch {
            if (attempt !== revision) return;
            const field = document.createElement('input');
            field.readOnly = true;
            field.setAttribute('aria-label', 'Link to copy');
            field.value = link;
            status.replaceChildren('Select and copy this link ', field);
            if (document.activeElement === button || document.activeElement === document.body) field.select();
        }
    });
}
