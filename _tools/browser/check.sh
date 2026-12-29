#!/bin/sh
# Run from any directory. Keep dependencies, reports and screenshots out of the site.
set -eu
umask 077
root=$(cd "$(dirname "$0")/../.." && pwd -P)
temp=$(cd "${TMPDIR:-/tmp}" && pwd -P)
case "$temp/" in "$root/"*) echo "Choose a TMPDIR outside the website." >&2; exit 1;; esac
case "${ENGINE:=chromium}" in chromium|firefox|webkit) ;; *) echo "Unknown browser." >&2; exit 1;; esac
work=$(mktemp -d "$temp/portfolio-browser.XXXXXXXX")
echo "Local browser checks in $work"
cp "$root"/_tools/browser/*.cjs "$root"/_tools/browser/package*.json "$work"
cd "$work"
export SITE_ROOT="$root" ENGINE PLAYWRIGHT_SKIP_BROWSER_GC=1
npm ci --include=dev --ignore-scripts --no-fund --no-audit
if [ -z "${BROWSER_PATH:-}" ]; then
    if [ "$ENGINE" = chromium ]; then
        node_modules/.bin/playwright install --only-shell chromium
    else
        node_modules/.bin/playwright install "$ENGINE"
    fi
fi
exec node_modules/.bin/playwright test --config=playwright.config.cjs "$@"
