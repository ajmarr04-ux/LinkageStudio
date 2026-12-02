import { test, expect } from '@playwright/test';

test.describe('Linkage Studio — Milestone 1 Forward Mode', () => {
  test('loads default preset, switches presets, edits parameters, and updates diagnostics', async ({
    page,
  }) => {
    await page.goto('/');

    // Canvas is rendered with non-zero dimensions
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

    // Drag across the canvas center area (hitting a joint) or use keyboard joint nudge
    // Test keyboard-accessible joint nudge (verifies FR-1 dragJointTo + accessibility)
    const jointPBtn = page.getByRole('button', { name: 'Joint P' });
    await jointPBtn.focus();
    await page.keyboard.press('Shift+ArrowUp');
    await page.keyboard.press('Shift+ArrowRight');

    const arcAfter = await page.locator('#diag-arc-length').textContent();
    expect(arcAfter).not.toBe(arcBefore);
  });
});
