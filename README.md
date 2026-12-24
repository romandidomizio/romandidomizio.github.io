# Roman Di Domizio’s portfolio

[romandidomizio.com](https://romandidomizio.com/) is a static HTML, CSS and JavaScript site. It has no build step.

## Preview locally

From this directory, run

```sh
python3 -m http.server 8765 --bind 127.0.0.1
```

Visit [the local homepage](http://127.0.0.1:8765/). Stop the server with Ctrl+C. Serve the repository root over HTTP because links start at the domain root and shared components load with fetch. The local server does not emulate GitHub Pages error handling. Open `/404.html` directly, or use a test server that returns that file with status 404 at an unknown nested path.

## Edit the site

- The six main pages are `index.html`, `experience.html`, `projects.html`, `education.html`, `certifications.html` and `about.html`. The old `training.html` route redirects to Certifications.
- `headerContainer.html` and `footerContainer.html` hold the shared navigation. Each page includes fallback links for offline scripts or failed requests. Keep the fallback links in sync when changing destinations. `js/getheader.js` loads each component independently and marks the current page.
- At widths up to `62em`, the Menu button opens the navigation and social links. Keep the breakpoint in `css/site.css` and `js/getheader.js` in sync. With JavaScript disabled, the page links remain visible.
- `css/site.css` defines the palette, typography, layout, focus styles and breakpoints. Reserve Orbitron for the site name and each page’s `h1`. Space Grotesk is the default for section headings, card titles, body text, navigation and actions. Use Roboto Mono for category labels, locations, dates, skill tags and standalone benchmark values. Keep numbers within sentences in the surrounding font. All three fonts and their licenses are in `fonts/`.
- To add a project, copy a similar article in `projects.html`, assign a unique and stable ID, and describe your contribution, the result and any limitations. Give each media file its intrinsic size, alt text or a visible description. Include a WebVTT track for a narrated video. Link to the article with `/projects.html#your-id`.
- The site runs without analytics, tracking cookies or third-party scripts. Keep executable dependencies local and check network activity on every route.

## Update the public résumé

Edit the public copy in `_tools/resume.html`, then run `python3 _tools/print_resume.py` with Python Playwright and Chromium installed. The generated one-page PDF is served directly. Check that the text is selectable and the email, profile links, project links and dates are current. Keep private application materials out of the repository.

The homepage offers a readable email link and an optional clipboard action in `js/contact.js`. With JavaScript disabled the link stays visible. A denied clipboard request selects the address and shows manual copy instructions.

## Check before release

1. Run `git diff --check`. Review the changes, including file names, metadata, images, captions and external destinations.
2. Test keyboard navigation, skip links, expandable sections, videos, focus visibility, reduced motion and 200% zoom. Check phone and desktop layouts at 320, 390, 768 and 1440 pixels.
3. Follow direct links to `/#skills`, `/#explore`, `/#contact`, `/projects.html#curiosity` and `/projects.html#sugar`. Try browser Back and Forward.
4. Disable JavaScript and fail each shared component request separately. Check that the fallback navigation and nested 404 recovery links work. Verify the local preview sends no analytics requests.

GitHub Pages serves the root of `main` at the custom domain in `CNAME`. Changes merged into that branch can publish automatically.
