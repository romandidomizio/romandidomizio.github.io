const enabled = false;
const deletionEnabled = false;

// The static site never loads this entry point. A separately approved service
// can supply the controls. Keep receipt deletion available during a shutdown.
if (enabled || (deletionEnabled && location.pathname === '/privacy.html')) {
    // Older browsers cannot reconstruct visibility from the performance timeline.
    let continuous = document.visibilityState === 'visible' && !document.prerendering;
    document.addEventListener('visibilitychange', () => { continuous = false; }, { once: true });
    import('./choices.js').then(({ start }) => start({
        enabled, deletionEnabled: enabled || deletionEnabled, continuouslyVisible: () => continuous
    })).catch(() => {
        const notice = document.getElementById('privacy-default');
        if (notice) notice.textContent = 'Analytics are off on this page. Reload to try the deletion controls again.';
    });
}
