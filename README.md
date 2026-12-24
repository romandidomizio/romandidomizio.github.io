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

## Update page titles and share previews

Edit the title and meta description in the relevant HTML file. Run `python3 _tools/site_meta.py` to synchronize the canonical URL, Open Graph and social tags, JSON-LD and sitemap. The `--check` flag detects drift. Add new indexable pages to `PAGES` and the share image definitions. Redirects and error pages remain outside the sitemap.

The 1200 × 630 previews live in `img/share/`. Update their headlines and visuals in `_tools/render_share.py` and the layout in `_tools/share.html`. Run `python3 _tools/render_share.py` with Python Playwright and Chromium to render the cards. These tools are for editing only. Production serves the resulting files directly.

## Reproduce the telemetry demo

Open [the Curiosity alert lab](https://romandidomizio.com/telemetry.html) to compare a detector with a two-agent workflow. The static site loads the models only here. Inference runs locally, and the site never sends review decisions to a server. Run `node --test _tools/telemetry.test.mjs` with Node 24 to exercise all 200 cutoff choices, including false alerts, disagreements and human overrides.

The data source is [NASA/JPL MSL P-10, Hundman et al. (2018)](https://arxiv.org/abs/1802.04431). Use [the pinned project revision](https://github.com/romandidomizio/space-autonomy/tree/a71ac9d291b7a138276a6e908ca555c3bbad5f00/AegisNav-Anomaly-Detection/data) with `test/P-10.npy` and `labeled_anomalies.csv` in a separate directory. The exporter checks both source hashes. To reproduce the checked-in artifact, use Python 3.12 with NumPy 2.3.5, SciPy 1.17.0 and scikit-learn 1.8.0.

```sh
python3 _tools/build_telemetry.py ../space-autonomy/AegisNav-Anomaly-Detection/data --check --reference ../reference.json
PYTHON_REFERENCE=../reference.json node --test _tools/telemetry.test.mjs
```

Omit `--check` to regenerate `data/curiosity.json`. Review any numerical differences across platforms. The Node parity test compares all 243 windows with the Python models. Only derived features, training labels, fitted parameters and five-sample means ship to the browser. The chart uses sample indices and normalized values.

The notebook split has overlapping windows from one event. Its outlier bounds use the full series and the scaler uses the training partition. This reproduces the original experiment for inspection. Performance does not establish generalization to new events. The JavaScript workflow adds a logistic review step at a fixed 0.5 cutoff and retrieves three non-overlapping training examples for each disagreement. Evaluation applies test annotations after routing. Decisions stay in memory unless a visitor downloads a JSON report.

## Check before release

1. Run `git diff --check`. Review the changes, including file names, metadata, images, captions and external destinations.
2. Test keyboard navigation, skip links, expandable sections, videos, focus visibility, reduced motion and 200% zoom. Check phone and desktop layouts at 320, 390, 768 and 1440 pixels.
3. Follow direct links to `/#skills`, `/#explore`, `/#contact`, `/projects.html#curiosity` and `/projects.html#sugar`. Try browser Back and Forward.
4. Disable JavaScript and fail each shared component request separately. Check that the fallback navigation and nested 404 recovery links work. Verify the local preview sends no analytics requests.

GitHub Pages serves the root of `main` at the custom domain in `CNAME`. Changes merged into that branch can publish automatically.
