"""Render the public resume locally. Requires Playwright for Python and Chromium."""
from pathlib import Path
from shutil import which
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
source = root / "_tools/resume.html"
font = root / "fonts/space-grotesk-latin-wght-normal.woff2"
destination = root / "Roman-Di-Domizio-Resume.pdf"


def local_assets(route):
    # No external requests or local paths in the printed document.
    files = {"/_tools/resume.html": source, "/fonts/" + font.name: font}
    path = files.get(urlparse(route.request.url).path)
    if path:
        route.fulfill(path=path)
    else:
        route.abort()


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=which("chromium"))
    page = browser.new_page()
    page.route("**/*", local_assets)
    page.emulate_media(media="print")
    page.goto("https://resume.test/_tools/resume.html")
    page.evaluate("document.fonts.ready")
    if not page.evaluate("document.fonts.check('700 11pt Space')"):
        raise SystemExit("The heading font failed to load.")
    if page.evaluate("document.body.scrollHeight") > 11 * 96:
        raise SystemExit("Content exceeds one US Letter page. Shorten the copy first.")
    page.pdf(path=destination, prefer_css_page_size=True, print_background=True, tagged=True, outline=True)
    browser.close()
print(f"Check the text, links and print layout of {destination.name} before committing.")
