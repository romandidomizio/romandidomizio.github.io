// Resolve an explicit preference before painting. CSS follows the OS otherwise.
try {
    const preference = localStorage.getItem('portfolio-theme');
    if (preference === 'light' || preference === 'dark') document.documentElement.dataset.theme = preference;
} catch { /* The page remains usable with storage blocked. */ }
