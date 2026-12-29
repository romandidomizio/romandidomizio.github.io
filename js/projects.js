// Bookmarks from the original project list should still lead directly to the work.
function revealLinkedProject() {
    if (location.hash.length < 2) return;
    const target = document.getElementById(location.hash.slice(1));
    const project = target?.closest('details.hm-archive-item');
    if (!project || project.open) return;
    project.open = true;
    // The last rows can only reach the top of the viewport after expansion.
    target.scrollIntoView({ block: 'start', behavior: 'instant' });
}

revealLinkedProject();
window.addEventListener('hashchange', revealLinkedProject);

for (const video of document.querySelectorAll('.hm-archive-item video')) {
    const project = video.closest('details');
    project.addEventListener('toggle', () => {
        if (!project.open) video.pause();
    });
}
