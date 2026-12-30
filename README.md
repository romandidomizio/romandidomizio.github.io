# Roman Di Domizio’s portfolio

[romandidomizio.com](https://romandidomizio.com/) is a static HTML, CSS and JavaScript site. It has no build step.

## Preview locally

From this directory, run

```sh
python3 -m http.server 8765 --bind 127.0.0.1
```

Visit [the local homepage](http://127.0.0.1:8765/). Stop the server with Ctrl+C. Serve the repository root over HTTP because links start at the domain root and the telemetry lab loads its local data over HTTP. The local server does not emulate GitHub Pages error handling. Open `/404.html` directly, or use a test server that returns that file with status 404 at an unknown nested path.

## Check the experiments

Use Python 3.12 and Node 24 from the repository root. This command needs only the standard libraries. It runs the local lab tests, regenerates the three fictional static-analysis findings in memory and independently recounts the published channel decisions.

```sh
python3 _tools/evaluate.py
```

Use `--verbose` for individual test names. The standalone run reports two skipped signal checks. A third test, the Python comparison of 243 predictions, is conditional on the coursework exporter. The full command below requires all three to pass. It writes fresh temporary references outside the site, verifies the pinned input hashes and removes its temporary files. No command invokes a model provider, publishes a change or needs account access.

### Rebuild from source data

1. Use Python 3.12 with the pinned [scientific packages](_tools/research/requirements.txt) in a separate virtual environment. Keep source data and the virtual environment outside the website.
2. Obtain the [coursework snapshot at a71ac9d](https://github.com/romandidomizio/space-autonomy/tree/a71ac9d291b7a138276a6e908ca555c3bbad5f00/AegisNav-Anomaly-Detection). Keep its notebook, `data/labeled_anomalies.csv` and `data/test/P-10.npy` together in their original layout.
3. For the independent MSL-1 evaluation, follow the [version 1 archive instructions and terms](_tools/research/README.md#rebuild-the-results). The source ZIP is read in place.
4. Use either optional flag alone or both. A network connection is unnecessary once the inputs are present.

```sh
python3 _tools/evaluate.py \
  --coursework ../space-autonomy/AegisNav-Anomaly-Detection/data \
  --research ../msl-v1.zip
```

The study uses seed 42. Original tree votes, sample positions and labels must agree exactly. The allowed absolute difference for the logistic score is less than 1e-8. The sandbox also [checks per-feature differences, retrieval distances and perturbations](_tools/signal.test.mjs). The extended study compares serialized tables, channel files, calibration and the [MSL-1 protocol](_tools/research/PROTOCOL.md). Different partitions answer different questions.

### Inspect an expected failure

- In the [report test](_tools/notes.test.mjs), removing the location record clears the signature but leaves the password check approved. A [second test](_tools/report.test.mjs) rejects a claim that cites the wrong record. I created the [fictional observatory records](data/verification) for this site. [Catalog Lint](_tools/verification/catalog_lint.py) parses three fixed text files without executing them.
- In the [vote test](_tools/rover.test.mjs), a cutoff of 116 sends the window at 4,635 to review. At 117 both classifiers clear a positive window. The test passes when that miss is visible.
- The [memory example](_tools/hardware.test.mjs) crosses a byte boundary between 7,642 and 7,643 tokens per conversation. Both rounded totals display 48.00 GiB. The calculator compares unrounded byte counts.

The cases above use site-authored test inputs or derived results. See [data credit, license and limits](_tools/research/README.md#data-credit-and-limits) for the published research data. The public material includes no employer fixtures. Browser behavior, performance, CI, external providers and production availability require separate checks.

## Edit the site

- The six main pages are `index.html`, `experience.html`, `projects.html`, `education.html`, `certifications.html` and `about.html`. The old `training.html` route redirects to Certifications.
- The [lab registry](data/labs.json) drives the directory, Operations Center quick links and small browser catalog. Run `python3 _tools/lab_pages.py` after registry edits. Keep generated HTML usable without scripts.
- The shared navigation and footer are part of each page. Edit `_tools/header.html` and `_tools/footer.html`, then run `python3 _tools/navigation.py` to update the static copies, including the active menu link. A role opened by a fragment link also shows the compact author, résumé and contact links from `_tools/role-context.html`. Use `--check` to check for drift.
- At widths up to `77rem`, the native Menu disclosure shows the page links and profiles. With JavaScript the menu overlays the page, closes on Escape, outside focus, link activation or a breakpoint change, and stays within the available screen height. A ResizeObserver in `js/navigation.js` also handles changes to the text size.
- Responsive photos, logos, screenshots and posters live in `img/web`. Regenerate from the original files with `sh _tools/optimize_images.sh` using ImageMagick 7 and FFmpeg with WebP support. Check intrinsic sizes, responsive image choices, quality, and file sizes after replacing an original.
- `css/site.css` defines the palette, typography, layout, focus styles and breakpoints. Reserve Orbitron for the site name and each page’s `h1`. Space Grotesk is the default for section headings, card titles, body text, navigation and actions. Use Roboto Mono for category labels, locations, dates, skill tags and standalone benchmark values. Keep numbers within sentences in the surrounding font. All three fonts and their licenses are in `fonts/`. The two Roboto Mono files use the Fontsource 5.3.1 Latin subset. U+00A0 uses a simple empty glyph with the original advance width to avoid an empty composite warning in Firefox.
- Add a featured project as an article in `projects.html`. For earlier work, use a native `details` entry with a short result in its summary. Keep the ID on the outer element so `js/projects.js` can open old bookmarks. Give each media file its intrinsic size, alt text or a visible description. Include a WebVTT track for a narrated video. Link to the article with `/projects.html#your-id`.
- The static build has no active visitor tracking or live model requests. Keep executable dependencies local and check network activity on every route. Do not put credentials, provider configuration or visitor submissions in this tree.
- Review the individual entries in `data/evidence.json` when a source changes. A refreshed digest alone cannot confirm a claim. After editing the sources, regenerate the navigation and metadata, then run `python3 _tools/evidence.py`, `python3 _tools/data_integrity.py` and `python3 -B _tools/public_profile.py` in that order. Check each generator with `--check`. Rebuild the relevant social cards separately.

## Update the recruiting profile

[Profile JSON](profile.json) and the [plain-text reading guide](llms.txt) are linked on Home, About and Ask. They work without JavaScript or a model. The guide offers a short list of sources. Support for this text file varies across services.

- In the JSON, follow a skill’s `evidenceUrls` to read its context. Resolve `evidenceIds` against [public facts](data/evidence.json) by `id`. The profile and the facts must have matching source versions. Listed skills may have a page link alone.
- Keep employment, teamwork, courses, training, design work and study distinct. Independent examples reference the role or project that motivated them. Their results belong to the examples.
- Check the skill mappings, dates and source attribution in [the generator](_tools/public_profile.py) when the public material changes. Verify both exports after regenerating. The profile checks require Python 3.12 and Poppler’s `pdftotext`.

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

## Update the engineering portfolio

The [case selector](portfolio.html) works independently of the one-page résumé. Edit the six public articles in place. Run `python3 _tools/portfolio.py --pdf` with Python Playwright and Chromium to rebuild the self-contained HTML templates and the [three-case PDF](downloads/Roman-Di-Domizio-Portfolio.pdf). It prints the same case markup using the local Space Grotesk font. Keep the default three in sync with the checkboxes. To refresh HTML alone, omit `--pdf`.

Run `python3 _tools/portfolio.py --check` to compare the generated library, print inputs and PDF digests. Check the exported links, text extraction, reading order and printed breaks on Letter and A4 before committing. Custom downloads use the selected public cases only. The HTML has a local style hash and no scripts, images, external fonts or API calls.

## Update page titles and share previews

Edit the title and meta description in the relevant HTML file. After editing page scripts, styles, the rover chart or engine, Ask evidence or matching rules, or metadata, run `python3 _tools/site_meta.py` to synchronize the canonical URL, Open Graph and social tags, JSON-LD, sitemap and asset version URLs. It fingerprints page entry scripts and stylesheets, the rover chart and engine imports, and the Ask imports that share evidence rules. This keeps the question, job and scenario modes on the same rules when a returning visitor has cached scripts. Rerun the evidence and data integrity generators after this step. The `--check` flag detects drift. Add new indexable pages to `PAGES` and the share image definitions. Redirects and error pages remain outside the sitemap.

The 1200 × 630 previews live in `img/share/`. Update their headlines and visuals in `_tools/render_share.py` and the layout in `_tools/share.html`. Run `python3 _tools/render_share.py` with Python Playwright and Chromium to render the cards. These tools are for editing only. Production serves the resulting files directly.

The film includes its creation date and downloadable WebVTT captions. Its `uploadDate` records the [first completed Pages deployment of this overview](https://github.com/romandidomizio/romandidomizio.github.io/actions/runs/52690293363) at 2026-12-30T05:55:07Z. Preserve it on later site builds. If a new video replaces this one, verify its first publication time before updating the metadata and tests. Keep previews and search metadata tied to the public document. Query links identify specific examples, and the browser marks them `noindex` when it opens them. A response header is needed to cover clients that skip scripts.

## Reproduce the telemetry demo

Open [the Curiosity alert lab](https://romandidomizio.com/telemetry.html) to compare a single detector with a reviewer workflow. Two software roles use trained classifiers and explicit coordination rules. Model inference runs locally when the lab or its Operations Center mission needs it. The site keeps review decisions on the device. Run `node --test _tools/telemetry.test.mjs` with Node 24 to exercise all 200 cutoff choices, including false alerts, disagreements and human overrides.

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

## Run the pull request checks locally

Use Python 3.12, Node 24 with npm, Poppler's `pdftotext`, Java 17 or newer and the [Playwright browser libraries](https://playwright.dev/docs/browsers#install-system-dependencies). Run from the website root. Use your local PR base for the first command.

```sh
git diff --check origin/main...HEAD
python3 _tools/check_site.py
python3 _tools/evidence.py --check
python3 -B _tools/public_profile.py --check
python3 -B _tools/public_profile.test.py
python3 _tools/data_integrity.py --check
python3 _tools/portfolio.py --check
python3 _tools/claim_checks.py
python3 _tools/claim_checks.test.py
python3 _tools/evaluate.py
python3 _tools/check_html.py --download
sh _tools/browser/check.sh --global-timeout=480000
```

The first eight commands use checked-in data. The claim checks compare the timing scopes, source attributions, evidence labels and qualifications across the HTML, social card inputs, PDF text, structured data, captions and example exports. Their negative fixtures include turning projected savings into measured savings, announcing a planned tool as deployed and describing seven windows from one event as seven events. Review new source material, screenshots and the rendered film separately. The site checker runs the metadata, navigation and Labs generators in check mode. The evaluation prints the skipped checks. Follow the source data instructions for full Python parity and model fitting.

The HTML command downloads the pinned Nu checker from npm, verifies the archive and JAR, and runs Java on the root HTML files locally. With a copy of that same JAR, use `python3 _tools/check_html.py --jar /path/to/vnu.jar` offline. Add `--warnings` to review notices. File-based checks can warn about same-origin resources. Test the actual policy over HTTP as well.

The [browser checks](_tools/browser/README.md) use a local server. The first run needs access to npm and the Playwright browser downloads. Once the npm packages are cached, use `npm_config_offline=true BROWSER_PATH=/path/to/chromium sh _tools/browser/check.sh --global-timeout=480000` to avoid downloads. Choose the matching Playwright build. Inspect failure screenshots, axe review items and `payload.json` under the printed temporary directory. Keep these outputs outside the site.

Chromium measures initial requests, response body bytes and external JavaScript bytes during the phone and desktop reflow cases. These uncompressed local responses exclude HTTP headers. They cannot show real-user timing or the effect of production caching. The [route budgets](_tools/browser/payload.cjs) allow two extra requests and 10% headroom in total bytes. For scripts, use the greater of 10% and 4 KiB of headroom. Round up to whole KiB. Review unexpected files before changing a limit. The home page must defer model data, movies and downloads.

Review external links separately from pull request automation. Treat timeouts as unresolved, access denials and rate limits as restricted, and repeated 404 or 410 responses on a reviewed destination as broken. Verify redirects by reading the final destination before changing a link.

## Check before release

Use `python3 -B _tools/claim_checks.py` and `python3 -B _tools/claim_checks.test.py` with Python 3.12, Node 24 and Poppler’s `pdftotext`. These checks compare the public résumé, extracted portfolio pages, charts, article copy, metadata, social card sources, film text, evidence entries and representative lab exports. Review new statements and rendered material against their sources before changing an expected value. The tests cannot establish a new career claim.

1. Run `python3 _tools/check_site.py` to verify navigation, links, image attributes, local resources and metadata, then `git diff --check`. Review the changes, including file names, metadata, images, captions and external destinations.
2. Test keyboard navigation, skip links, expandable sections, videos, focus visibility, reduced motion and 200% zoom. Check phone and desktop layouts at 320, 390, 768 and 1440 pixels.
3. Follow direct links to `/#skills`, `/#explore`, `/#contact`, `/projects.html#curiosity`, `/projects.html#sugar` and `/projects.html#mancala`. Try browser Back and Forward. Confirm closing a project pauses its video.
4. Disable JavaScript and delay the navigation script in a separate test. Check that the native menu and nested 404 recovery links work. Verify the local preview sends no analytics requests.

GitHub Pages serves the root of `main` at the custom domain in `CNAME`. Changes merged into that branch can publish automatically.
