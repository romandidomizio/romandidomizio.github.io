const { test, expect, download } = require('./site.cjs');

test('portfolio controls keep selection, export and restore defaults', async ({ page }) => {
    await page.goto('/portfolio.html');
    const scope = page.locator('#selection');
    await expect(scope).toBeVisible();
    await expect(scope).toHaveAttribute('autocomplete', 'off');
    await expect(scope.locator('input[autocomplete]')).toHaveCount(0);
    await expect(scope.locator(':checked')).toHaveCount(3);
    await expect(page.locator('.sheet:visible')).toHaveCount(3);
    await scope.locator('#all-cases').click();
    await expect(page.locator('.sheet:visible')).toHaveCount(6);
    await scope.locator('input[value="platform"]').press('Space');
    await expect(page.locator('.sheet:visible')).toHaveCount(5);
    const html = (await download(scope.locator('#html-cases'))).toString('utf8');
    expect(html.match(/<article class="sheet"/g)).toHaveLength(5);
    expect(html).not.toContain('id="sheet-platform"');
    await scope.locator('#reset-cases').click();
    await expect(scope.locator(':checked')).toHaveCount(3);
    await expect(page.locator('.sheet:visible')).toHaveCount(3);
});
