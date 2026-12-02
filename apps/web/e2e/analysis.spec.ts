import { expect, test } from '@playwright/test';

test.describe('Milestone v2.1 — Motion, Torque Analysis & CAD Parameter Export', () => {
  test('adds loads, computes live peak/RMS torque, opens lazy plot panel, and exports CAD parameters', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.locator('#tab-analysis')).toBeVisible();

    // 1. Switch to Analysis tab
    await page.click('#tab-analysis');
    await expect(page.locator('#kpi-peak-torque')).toBeVisible();
    await expect(page.locator('#kpi-peak-torque')).toContainText('0.00 N·m');

    // 2. Add a point force and verify peak torque becomes non-zero
    await page.click('#btn-add-force');
    await expect(page.locator('#kpi-peak-torque')).not.toContainText('0.00 N·m');

    // 3. Add a spring and toggle gravity + inertia
    await page.click('#btn-add-spring');
    await page.check('#toggle-gravity');
    await page.check('#toggle-inertia');

    // 4. Toggle velocity vectors overlay
    await page.check('#toggle-velocity-vectors');
    await expect(page.locator('#vel-scale')).toBeVisible();

    // 5. Open lazy-loaded Plot Panel and scrub crank angle
    await page.click('#btn-toggle-plot-panel');
    await expect(page.locator('#analysis-plot-panel')).toBeVisible();
    const plotCanvas = page.locator('#analysis-plot-panel canvas');
    const box = await plotCanvas.boundingBox();
    expect(box).not.toBeNull();
    if (box) {
      await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
    }

    // 6. Export SolidWorks CAD parameters & Analysis CSV from Export menu
    await page.click('#btn-export-menu');
    const [dlSw] = await Promise.all([
      page.waitForEvent('download'),
      page.click('#export-params-sw'),
    ]);
    expect(dlSw.suggestedFilename()).toMatch(/-params\.txt$/);

    await page.click('#btn-export-menu');
    const [dlAnalysis] = await Promise.all([
      page.waitForEvent('download'),
      page.click('#export-analysis-csv'),
    ]);
    expect(dlAnalysis.suggestedFilename()).toMatch(/-analysis\.csv$/);

    // 7. Close plot panel
    await page.click('#btn-close-plot-panel');
    await expect(page.locator('#analysis-plot-panel')).toBeHidden();
  });
});
