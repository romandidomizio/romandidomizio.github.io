// Send page views only from the public site, never from local copies or previews.
if (['romandidomizio.com', 'www.romandidomizio.com'].includes(location.hostname)) {
    const queue = window._paq = window._paq || [];
    queue.push(['setDocumentTitle', document.domain + '/' + document.title]);
    queue.push(['setCookieDomain', '*.romandidomizio.com']);
    queue.push(['setDomains', ['*.romandidomizio.com', '*.www.romandidomizio.com']]);
    queue.push(['enableCrossDomainLinking']);
    queue.push(['trackPageView']);
    queue.push(['enableLinkTracking']);

    const base = 'https://matomo.romandid.xyz/';
    queue.push(['setTrackerUrl', base + 'matomo.php']);
    queue.push(['setSiteId', '3']);
    const script = document.createElement('script');
    script.async = true;
    script.src = base + 'matomo.js';
    document.head.append(script);
}
