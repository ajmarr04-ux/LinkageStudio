import { test, expect } from '@playwright/test';

test.describe('Linkage Studio — Milestone 5 Polish', () => {
  test('exports an animated GIF89a cycle from the Export menu', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#linkage-canvas')).toBeVisible();

    await page.click('#btn-export-menu');
    await page.click('#export-gif');

    const dialog = page.locator('#gif-export-dialog');
    await expect(dialog).toBeVisible();

    await page.selectOption('#gif-resolution', '480x300');
    await page.selectOption('#gif-frames', '12');

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.click('#gif-btn-export'),
    ]);

    expect(download.suggestedFilename()).toMatch(/\.gif$/);
    const stream = await download.createReadStream();
    const chunks: Uint8Array[] = [];
    for await (const chunk of stream) {
      chunks.push(chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk));
    }
    const totalLen = chunks.reduce((sum, c) => sum + c.byteLength, 0);
    const bytes = new Uint8Array(totalLen);
    let offset = 0;
    for (const c of chunks) {
      bytes.set(c, offset);
      offset += c.byteLength;
    }
    const header = new TextDecoder().decode(bytes.subarray(0, 6));
    expect(header).toBe('GIF89a');
    expect(bytes[bytes.length - 1]).toBe(0x3b);
    expect(bytes.byteLength).toBeGreaterThan(2000);
  });

  test('navigates to Docs page and opens worked examples via deep links', async ({ page }) => {
    await page.goto('/');
    await page.click('#link-docs');
    await expect(page).toHaveURL(/docs\.html$/);
    await expect(page.locator('h1')).toContainText('Linkage Studio Documentation');

    // Open Example 1 (Hoeken Straight-Line)
    await page.click('#example-link-hoeken');
    await expect(page).toHaveURL(/\?example=hoeken-straight-line/);
    await expect(page.locator('#preset-select')).toHaveValue('hoeken');
    await expect(page.locator('#tab-diagnostics')).toHaveAttribute('aria-selected', 'true');

    // Open Example 4 (Inverse D-Curve)
    await page.goto('/docs.html');
    await page.click('#example-link-inverse');
    await expect(page).toHaveURL(/\?example=inverse-d-curve/);
    await expect(page.locator('#mode-inverse')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#inv-tab-run')).toHaveAttribute('aria-selected', 'true');
  });

  test('supports keyboard accessibility for landmarks, tabs, menus, and joint nudging', async ({
    page,
  }) => {
    await page.goto('/');

    // Semantic main landmark and skip link
    await expect(page.locator('main#main-workspace')).toBeVisible();
    await expect(page.locator('a.skip-link')).toHaveAttribute('href', '#main-workspace');

    // Forward tablist ArrowRight switches tab without changing crank angle
    const angleBefore = await page.locator('#crank-angle-readout').textContent();
    await page.locator('#tab-parameters').focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('#tab-diagnostics')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#tab-diagnostics')).toBeFocused();
    const angleAfterTab = await page.locator('#crank-angle-readout').textContent();
    expect(angleAfterTab).toBe(angleBefore);

    // Export menu Escape closes and restores focus to trigger
    await page.click('#btn-export-menu');
    await expect(page.locator('#export-dxf')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#export-dxf')).toBeHidden();
    await expect(page.locator('#btn-export-menu')).toBeFocused();

    // Keyboard joint nudging does not step crank angle
    const jointBtn = page.locator('.sr-joints button', { hasText: 'Joint O4' });
    await jointBtn.focus();
    await page.keyboard.press('ArrowRight');
    const angleAfterJoint = await page.locator('#crank-angle-readout').textContent();
    expect(angleAfterJoint).toBe(angleBefore);
  });

  test('registers service worker and runs offline after first load', async ({ page, context }) => {
    await page.goto('/');
    await expect(page.locator('#linkage-canvas')).toBeVisible();

    // Wait for SW registration and activation
    const swActive = await page.evaluate(async () => {
      if (!('serviceWorker' in navigator)) return false;
      const reg = await navigator.serviceWorker.ready;
      return Boolean(reg.active);
    });
    expect(swActive).toBe(true);

    // Reload once so the page is controlled by the active SW
    await page.reload();
    await expect(page.locator('#linkage-canvas')).toBeVisible();

    // Go offline and verify both workbench and docs load from SW cache
    await context.setOffline(true);
    await page.reload();
    await expect(page.locator('#linkage-canvas')).toBeVisible();
    await expect(page.locator('#offline-indicator')).toBeVisible();

    await page.goto('/docs.html');
    await expect(page.locator('h1')).toContainText('Linkage Studio Documentation');

    await context.setOffline(false);
  });
});
