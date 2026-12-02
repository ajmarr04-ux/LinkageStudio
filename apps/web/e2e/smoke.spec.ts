import { test, expect } from '@playwright/test';

test.describe('Linkage Studio — Forward Mode & I/O', () => {
  test('loads default preset, switches presets, edits parameters, and updates diagnostics', async ({
    page,
  }) => {
    await page.goto('/');

    const canvas = page.locator('#linkage-canvas');
    await expect(canvas).toBeVisible();
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThan(200);
    expect(box!.height).toBeGreaterThan(200);

    // Open Diagnostics tab and verify Crank-Rocker classification
    await page.click('#tab-diagnostics');
    await expect(page.locator('#diag-grashof-class')).toHaveText('crank-rocker');
    await expect(page.locator('#diag-full-rotation')).toHaveText('Yes');

    // Switch preset to Chebyshev (Grashof double-rocker, cannot fully rotate crank)
    await page.selectOption('#preset-select', 'chebyshev');
    await expect(page.locator('#diag-grashof-class')).toHaveText('double-rocker');
    await expect(page.locator('#diag-full-rotation')).toHaveText('No');

    // Switch to Hoeken straight-line preset
    await page.selectOption('#preset-select', 'hoeken');
    await expect(page.locator('#diag-grashof-class')).toHaveText('crank-rocker');
    await expect(page.locator('#diag-full-rotation')).toHaveText('Yes');

    // Switch back to Parameters tab, test expression input + undo
    await page.click('#tab-parameters');
    const crankInput = page.locator('#input-a');
    await crankInput.click();
    await crankInput.fill('20+5');
    await crankInput.press('Enter');
    await expect(crankInput).toHaveValue('25');

    // Undo restores previous value (30 for Hoeken)
    await page.click('#btn-undo');
    await expect(crankInput).toHaveValue('30');

    // Step crank +1 degree and verify readout changes
    const readoutBefore = await page.locator('#crank-angle-readout').textContent();
    await page.click('#btn-step-fwd');
    const readoutAfter = await page.locator('#crank-angle-readout').textContent();
    expect(readoutAfter).not.toBe(readoutBefore);

    // Switch units to inches and verify canvas/UI responds
    await page.click('#unit-in');
    await expect(crankInput).toHaveValue('1.181');
  });

  test('drags a joint on the canvas and updates diagnostics live', async ({ page }) => {
    await page.goto('/');

    const canvas = page.locator('#linkage-canvas');
    await expect(canvas).toBeVisible();

    await page.click('#tab-diagnostics');
    const arcBefore = await page.locator('#diag-arc-length').textContent();

    const jointPBtn = page.getByRole('button', { name: 'Joint P' });
    await jointPBtn.focus();
    await page.keyboard.press('Shift+ArrowUp');
    await page.keyboard.press('Shift+ArrowRight');

    const arcAfter = await page.locator('#diag-arc-length').textContent();
    expect(arcAfter).not.toBe(arcBefore);
  });

  test('switches to Watt II and Stephenson III, toggles branches, and shows Loop 2 limits', async ({
    page,
  }) => {
    await page.goto('/');

    // Switch to Watt II
    await page.selectOption('#mechanism-select', 'watt2');
    await expect(page.locator('#input-e')).toBeVisible();
    await expect(page.locator('#input-o6x')).toBeVisible();
    await expect(page.locator('#btn-branch2-minus')).toBeVisible();

    await page.click('#tab-diagnostics');
    await expect(page.locator('#diag-full-rotation')).toHaveText('Yes');
    await expect(page.locator('#diag-mu-min-1')).toBeVisible();
    const arcBefore = await page.locator('#diag-arc-length').textContent();

    // Flip Dyad 2 branch and verify curve updates
    await page.click('#tab-parameters');
    await page.click('#btn-branch2-minus');
    await page.click('#tab-diagnostics');
    const arcAfter = await page.locator('#diag-arc-length').textContent();
    expect(arcAfter).not.toBe(arcBefore);

    // Switch to Stephenson III and select the Loop 2 Limit preset
    await page.selectOption('#mechanism-select', 'stephenson3');
    await page.selectOption('#preset-select', 'stephenson3-limit');
    await expect(page.locator('#diag-grashof-class')).toHaveText('crank-rocker');
    await expect(page.locator('#diag-full-rotation')).toHaveText('No');
    const assembledText = await page.locator('#diag-assembled-pct').textContent();
    expect(assembledText).not.toBe('100.0%');
  });

  test('restores exact state from share link in a fresh browser context and persists autosave', async ({
    page,
    browser,
  }) => {
    await page.goto('/');

    // Configure a custom Watt II mechanism in inches
    await page.selectOption('#mechanism-select', 'watt2');
    const inputE = page.locator('#input-e');
    await inputE.click();
    await inputE.fill('82');
    await inputE.press('Enter');
    await expect(inputE).toHaveValue('82');
    await page.click('#unit-in');

    // Wait for debounced autosave (300ms) and verify reload restores it
    await page.waitForTimeout(450);
    await page.reload();
    await expect(page.locator('#mechanism-select')).toHaveValue('watt2');
    await expect(page.locator('#unit-in')).toHaveClass(/active/);

    // Generate share link
    await page.click('#btn-share-link');
    await expect(page.locator('#studio-toast')).toBeVisible();
    const shareUrl = page.url();
    expect(shareUrl).toContain('#s=');

    // Open share link in a brand new isolated browser context (empty localStorage)
    const freshContext = await browser.newContext();
    const freshPage = await freshContext.newPage();
    await freshPage.goto(shareUrl);

    await expect(freshPage.locator('#mechanism-select')).toHaveValue('watt2');
    await expect(freshPage.locator('#unit-in')).toHaveClass(/active/);
    // 82 mm in inches = 3.228 in
    await expect(freshPage.locator('#input-e')).toHaveValue('3.228');

    await freshContext.close();
  });

  test('exports DXF, SVG, CSV, and JSON files from Export menu', async ({ page }) => {
    await page.goto('/');
    await page.selectOption('#mechanism-select', 'stephenson3');

    for (const [btnId, ext] of [
      ['#export-dxf', '.dxf'],
      ['#export-svg', '.svg'],
      ['#export-csv', '.csv'],
      ['#export-json', '.json'],
    ] as const) {
      await page.click('#btn-export-menu');
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.click(btnId),
      ]);
      expect(download.suggestedFilename().endsWith(ext)).toBe(true);
    }
  });
});
