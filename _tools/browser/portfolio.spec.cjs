const { test, expect, download } = require('./site.cjs');

const featured = ['assurance', 'platform', 'walkxr'];
const all = [...featured, 'sugar', 'hackcu', 'rover'];
const ids = selected => selected.map(key => 'sheet-' + key);

async function verify(page, selected) {
    await expect(page.locator('#selection :checked')).toHaveCount(selected.length);
    expect(await page.locator('#selection :checked').evaluateAll(list => list.map(item => item.value))).toEqual(selected);
    expect(await page.locator('.sheet:visible').evaluateAll(list => list.map(item => item.id))).toEqual(ids(selected));
}

test('portfolio controls keep selection, export and restore defaults', async ({ page }) => {
    await page.goto('/portfolio.html?context=private-marker');
    const scope = page.locator('#selection');
    await expect(scope).toBeVisible();
    await expect(scope).toHaveAttribute('autocomplete', 'off');
    await expect(scope.locator('input[autocomplete]')).toHaveCount(0);
    await verify(page, featured);
    await scope.locator('#all-cases').click();
    await verify(page, all);
    await scope.locator('input[value="platform"]').press('Space');
    const chosen = all.filter(key => key !== 'platform');
    await verify(page, chosen);
    const html = (await download(scope.locator('#html-cases'))).toString('utf8');
    expect([...html.matchAll(/<article class="sheet" id="([a-z-]+)"/g)].map(hit => hit[1])).toEqual(ids(chosen));
    expect(html).not.toContain('id="sheet-platform"');
    expect(html).not.toContain('private-marker');
    expect(html).toContain(await page.locator('#sheet-assurance .sheet-intro').innerText());
    await scope.locator('#reset-cases').click();
    await verify(page, featured);
});

test('a bookmarked custom case stays available until explicitly reset or deselected', async ({ page }) => {
    await page.goto('/portfolio.html#sheet-rover');
    await verify(page, [...featured, 'rover']);
    await expect(page.locator('#sheet-rover')).toBeInViewport();
    await page.keyboard.press('Tab');
    await expect(page.locator('#sheet-rover .sheet-links a').first()).toBeFocused();
    await page.locator('#reset-cases').press('Enter');
    await expect(page).toHaveURL('/portfolio.html');
    await page.reload();
    await verify(page, featured);
    await page.goto('/portfolio.html#sheet-sugar');
    await verify(page, [...featured, 'sugar']);
    await page.locator('input[value="sugar"]').press('Space');
    await expect(page).toHaveURL('/portfolio.html');
    await verify(page, featured);
});

test('keyboard preview and return follow the current selection', async ({ page }) => {
    await page.goto('/portfolio.html');
    await page.locator('input[value="assurance"]').press('Space');
    await page.locator('.packet-jump').press('Enter');
    await expect(page.locator('#pages')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.locator('#sheet-platform .sheet-links a').first()).toBeFocused();
    await page.locator('.packet-back').press('Enter');
    await expect(page).toHaveURL('/portfolio.html#selection');
    await page.keyboard.press('Tab');
    await expect(page.locator('input[value="assurance"]')).toBeFocused();
    await verify(page, ['platform', 'walkxr']);
});
