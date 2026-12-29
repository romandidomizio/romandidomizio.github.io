# Check the portfolio in a browser

From the repository root, use Node 24, npm and a POSIX shell. The first run needs the npm registry, Playwright browser downloads and the [browser system libraries](https://playwright.dev/docs/browsers#install-system-dependencies).

```sh
sh _tools/browser/check.sh
```

The script copies the tests and lockfile to a fresh private directory under `TMPDIR`, prints its location, installs the locked test packages with lifecycle scripts disabled and runs Chromium headlessly. It starts a temporary static server on a random loopback port and closes it after the run. No build, credentials, API server or deployed site is needed.

## Run a subset or another browser

```sh
sh _tools/browser/check.sh rover.spec
sh _tools/browser/check.sh --grep 'nested 404'
ENGINE=firefox sh _tools/browser/check.sh
ENGINE=webkit sh _tools/browser/check.sh
```

Each invocation runs one browser with one worker and no retries. The default browser builds match the Playwright version in the lockfile. For local diagnosis, `BROWSER_PATH` can point to a compatible executable. Record its version separately when comparing results. WebKit media playback depends on the host codecs.

## What the tests cover

- The suite discovers root HTML pages, checks reflow and runs axe on a dark phone layout and a light desktop layout. The old training redirect has a separate destination check. Additional cases open menus and inspect changed lab states.
- Geometry checks look for offscreen controls, clipped primary actions and collisions over several viewport widths. They exercise reduced motion, landscape and enlarged root text. Use a real device and browser zoom as additional checks.
- The navigation cases cover missing scripts, delayed enhancement, keyboard and touch controls, history, denied storage, manual copy, nested 404 recovery, interrupted downloads and video pause.
- The film checks verify the poster waits for activation, captions cover the full minute and the downloadable transcript matches the scene text. They exercise native links and downloads with scripts disabled. Check actual playback and synchronization separately on supported devices.
- Timeline and chart checks follow native role links, compare the units in the labels and measure the relative bar lengths. Search checks include wrapped results and the empty field's hint in both themes.
- Lab journeys exercise decisions, counterexamples, recovery, handoffs, validation, replay and exported files. Run the separate Node suites to verify the calculations in isolation.
- Ask checks separate a scan comparison from the full human-reviewed verification, recover from a missing source file, follow a citation and decline an unsupported flight claim. Only the selected mode loads its supporting modules. A failed job module offers reload and public sources. The job comparison keeps unrelated qualifications separate. A scenario transfers only its registered settings to a preview. The next visit cannot reuse it.
- Delayed page modules check for headings that jump when a lab appears. Chromium also reports individual layout shifts when the API is available. Keep content reachable if a script never arrives.
- The static site must work without provider requests. One isolated drafting test substitutes a test-only client response and intercepts both API routes in memory. It delays a fixture reply past a newer edit and rejects an unsupported statement. This exercises the browser contract only.

## Investigate a failure

The command exits nonzero on failure. Review the failing test name and location, assertion and screenshot in the printed directory under `test-results`. Each accessibility audit also writes an `axe.json` with rule IDs, affected selectors and checks requiring manual review. Keep the output outside the checkout and review it before sharing. Reproduce with the same browser, revision and test filter.

These checks complement visual inspection, screen reader testing, keyboard walkthroughs and verification of the actual hosting headers. Loopback delivery cannot establish production behavior. Automated checks cannot certify accessibility.
