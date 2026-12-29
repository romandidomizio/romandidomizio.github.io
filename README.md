# Roman Di Domizio’s portfolio

[romandidomizio.com](https://romandidomizio.com/) is a static HTML, CSS and JavaScript site. It has no build step.

## Preview locally

From this directory, run

```sh
python3 -m http.server 8765 --bind 127.0.0.1
```

Visit [the local homepage](http://127.0.0.1:8765/). Stop the server with Ctrl+C. Serve the repository root over HTTP because links start at the domain root and the telemetry lab loads its local data over HTTP. The local server does not emulate GitHub Pages error handling. Open `/404.html` directly, or use a test server that returns that file with status 404 at an unknown nested path.

## Edit the site

- The six main pages are `index.html`, `experience.html`, `projects.html`, `education.html`, `certifications.html` and `about.html`. The old `training.html` route redirects to Certifications.
- The shared navigation and footer are part of each page. Edit `_tools/header.html` and `_tools/footer.html`, then run `python3 _tools/navigation.py` to update the static copies, including the active menu link. Use `--check` to check for drift.
- At widths up to `62rem`, the native Menu disclosure shows the page links and profiles. With JavaScript the menu overlays the page, closes on Escape, outside focus, link activation or a breakpoint change, and stays within the available screen height. A ResizeObserver in `js/navigation.js` also handles changes to the text size.
- Responsive photos, logos, screenshots and posters live in `img/web`. Regenerate from the original files with `sh _tools/optimize_images.sh` using ImageMagick 7 with WebP support. Check intrinsic sizes, responsive image choices, quality, and file sizes after replacing an original.
- `css/site.css` defines the palette, typography, layout, focus styles and breakpoints. Reserve Orbitron for the site name and each page’s `h1`. Space Grotesk is the default for section headings, card titles, body text, navigation and actions. Use Roboto Mono for category labels, locations, dates, skill tags and standalone benchmark values. Keep numbers within sentences in the surrounding font. All three fonts and their licenses are in `fonts/`. The two Roboto Mono files use the Fontsource 5.3.1 Latin subset. U+00A0 uses a simple empty glyph with the original advance width to avoid an empty composite warning in Firefox.
- Add a featured project as an article in `projects.html`. For earlier work, use a native `details` entry with a short result in its summary. Keep the ID on the outer element so `js/projects.js` can open old bookmarks. Give each media file its intrinsic size, alt text or a visible description. Include a WebVTT track for a narrated video. Link to the article with `/projects.html#your-id`.
- The site runs without analytics, tracking cookies or third-party scripts. Keep executable dependencies local and check network activity on every route.

## Security and hosting

GitHub Pages enforces HTTPS for the custom domain. It does not support arbitrary response headers from this repository. The first tags after the character encoding set a Content Security Policy and a no-referrer policy. The default is to deny resource loads. Scripts, styles, fonts and images stay on this origin. The alert, memory, reporting, Operations Center and assistant pages can fetch same-origin data. Only the verification exercise can start a worker. Home, Projects and the film page allow local media. The theme bootstrap is pinned by hash. Keep the policies in `_tools/site_meta.py` in sync with the pages. Avoid inline event handlers, arbitrary HTML injection and third-party embeds.

If an HTTP edge with header controls is added, send these protections as **response headers** on every HTML route, including errors. Preserve the page policies and test the résumé download and clipboard action. Set HSTS only after checking HTTPS for the full lifetime of that policy.

```http
Content-Security-Policy: frame-ancestors 'none'
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()
```

## Update the public résumé

Edit the public copy in `_tools/resume.html`, then run `python3 _tools/print_resume.py` with Python Playwright and Chromium installed. The generated one-page PDF is served directly. Check that the text is selectable and the email, profile links, project links and dates are current. Keep private application materials out of the repository.

The homepage offers a readable email link and an optional clipboard action in `js/contact.js`. With JavaScript disabled the link stays visible. A denied clipboard request selects the address and shows manual copy instructions.

## Update page titles and share previews

Edit the title and meta description in the relevant HTML file. After editing styles or metadata, run `python3 _tools/site_meta.py` to synchronize the canonical URL, Open Graph and social tags, JSON-LD, sitemap and stylesheet version URLs. The `--check` flag detects drift. Add new indexable pages to `PAGES` and the share image definitions. Redirects and error pages remain outside the sitemap.

The 1200 × 630 previews live in `img/share/`. Update their headlines and visuals in `_tools/render_share.py` and the layout in `_tools/share.html`. Run `python3 _tools/render_share.py` with Python Playwright and Chromium to render the cards. These tools are for editing only. Production serves the resulting files directly.

## Reproduce the telemetry demo

Open [the Curiosity alert lab](https://romandidomizio.com/telemetry.html) to compare a detector with a two-agent workflow. Model inference runs locally when the lab or its Operations Center mission needs it. The site keeps review decisions on the device. Run `node --test _tools/telemetry.test.mjs` with Node 24 to exercise all 200 cutoff choices, including false alerts, disagreements and human overrides.

The data source is [NASA/JPL MSL P-10, Hundman et al. (2018)](https://arxiv.org/abs/1802.04431). Use [the pinned project revision](https://github.com/romandidomizio/space-autonomy/tree/a71ac9d291b7a138276a6e908ca555c3bbad5f00/AegisNav-Anomaly-Detection/data) with `test/P-10.npy` and `labeled_anomalies.csv` in a separate directory. The exporter checks both source hashes. To reproduce the checked-in artifact, use Python 3.12 with NumPy 2.3.5, SciPy 1.17.0 and scikit-learn 1.8.0.

```sh
python3 _tools/build_telemetry.py ../space-autonomy/AegisNav-Anomaly-Detection/data --check --reference ../reference.json
PYTHON_REFERENCE=../reference.json node --test _tools/telemetry.test.mjs
```

Omit `--check` to regenerate `data/curiosity.json`. Review any numerical differences across platforms. The Node parity test compares all 243 windows with the Python models. The browser uses derived features, training labels, fitted parameters and five-sample means. The sandbox adds aggregate study metadata and recorded edits in `data/signal.json`. The chart uses sample indices and normalized values.

The notebook split has overlapping windows from one event. Its outlier bounds use the full series and the scaler uses the training partition. This reproduces the original experiment for inspection. Performance does not establish generalization to new events. The JavaScript workflow adds a logistic review step at a fixed 0.5 cutoff and retrieves three non-overlapping training examples for each disagreement. Evaluation applies test annotations after routing. Decisions stay in memory unless a visitor downloads a JSON report.

To check the original notebook and edited signals against Python, provide the pinned files and choose a fresh output path outside the site.

```sh
DATA=../space-autonomy/AegisNav-Anomaly-Detection/data
python3 _tools/signal_study.py "$DATA" --notebook "$DATA/../anomaly_detection_final.ipynb" --check --reference ../signal-reference.json
P10_FILE="$DATA/test/P-10.npy" SIGNAL_REFERENCE=../signal-reference.json node --test _tools/signal.test.mjs
node --test _tools/rover.test.mjs
```

[Reproduce MSL-1](_tools/research/README.md) separately. The extended lab replays recorded scores and recomputes routing. Its [frozen protocol](_tools/research/PROTOCOL.md) and [results](_tools/research/RESULTS.md) explain the two experiments, event matching and the post-freeze count check. The published and held-out channel results have different populations.

## Check before release

1. Run `python3 _tools/check_site.py` to verify navigation, links, image attributes, local resources and metadata, then `git diff --check`. Review the changes, including file names, metadata, images, captions and external destinations.
2. Test keyboard navigation, skip links, expandable sections, videos, focus visibility, reduced motion and 200% zoom. Check phone and desktop layouts at 320, 390, 768 and 1440 pixels.
3. Follow direct links to `/#skills`, `/#explore`, `/#contact`, `/projects.html#curiosity`, `/projects.html#sugar` and `/projects.html#mancala`. Try browser Back and Forward. Confirm closing a project pauses its video.
4. Disable JavaScript and delay the navigation script in a separate test. Check that the native menu and nested 404 recovery links work. Verify the local preview sends no analytics requests.

GitHub Pages serves the root of `main` at the custom domain in `CNAME`. Changes merged into that branch can publish automatically.
