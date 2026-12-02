import { expect, test } from '@playwright/test';

test.describe('Milestone v2.2 — Compiler, Watt I, Sliders & Linear Actuators', () => {
  test('switches through Watt I, Slider-Crank (centred & offset), Whitworth, and 6-Bar Slider with live diagnostics', async ({
    page,
  }) => {
    await page.goto('/');

    // 1. Watt I 6-bar
    await page.selectOption('#mechanism-select', 'watt1');
    await expect(page.locator('#input-cu')).toBeVisible();
    await expect(page.locator('#input-eu')).toBeVisible();
    await expect(page.locator('#input-e')).toBeVisible();
    await expect(page.locator('#input-f')).toBeVisible();
    await expect(page.locator('#input-o6x')).toHaveCount(0);

    await page.click('#tab-diagnostics');
    await expect(page.locator('#diag-solve-class')).toHaveText('closed-form');
    await expect(page.locator('#diag-full-rotation')).toHaveText('Yes');

    // 2. Slider-Crank (Centred)
    await page.selectOption('#mechanism-select', 'sliderCrank');
    await expect(page.locator('#diag-slider-card')).toBeVisible();
    await expect(page.locator('#diag-slider-stroke')).toContainText('60.0 mm');
    await expect(page.locator('#diag-time-ratio')).toContainText('1.000 : 1');

    // 3. Switch to Offset Slider-Crank preset and verify quick-return Q > 1
    await page.selectOption('#preset-select', 'slider-crank-offset');
    const ratioText = await page.locator('#diag-time-ratio').textContent();
    expect(ratioText).not.toBeNull();
    const qVal = Number(ratioText!.split(':')[0]!.trim());
    expect(qVal).toBeGreaterThan(1.05);

    // Lower pressure angle threshold to trigger warning badge
    const threshInput = page.locator('#pressure-threshold');
    await threshInput.fill('10');
    await threshInput.press('Enter');
    await expect(page.locator('#diag-pressure-warning')).toBeVisible();

    // 4. Whitworth Quick-Return (Inverted Slider-Crank)
    await page.selectOption('#mechanism-select', 'invertedSliderCrank');
    await expect(page.locator('#diag-solve-class')).toHaveText('closed-form');
    await expect(page.locator('#diag-full-rotation')).toHaveText('Yes');
    await page.click('#tab-parameters');
    await expect(page.locator('#input-slot-length')).toBeVisible();

    // 5. 6-Bar Slider Press
    await page.selectOption('#mechanism-select', 'sixbarSlider');
    await expect(page.locator('#input-guide-angle')).toBeVisible();
    await page.click('#tab-diagnostics');
    await expect(page.locator('#diag-slider-card')).toBeVisible();
    await expect(page.locator('#diag-solve-class')).toHaveText('closed-form');
  });

  test('switches to Cylinder-Driven 4-Bar Lift, scrubs stroke length, and computes actuator force', async ({
    page,
  }) => {
    await page.goto('/');

    // Select linear actuator mechanism
    await page.selectOption('#mechanism-select', 'actuatorFourBar');
    await expect(page.locator('#input-act-min')).toBeVisible();
    await expect(page.locator('#input-act-max')).toBeVisible();

    // Crank strip switches to linear stroke readout in mm
    const readout = page.locator('#crank-angle-readout');
    await expect(readout).toContainText('mm');
    const before = await readout.textContent();
    await page.click('#btn-step-fwd');
    const after = await readout.textContent();
    expect(after).not.toBe(before);

    // Diagnostics tab shows Linear Actuator card
    await page.click('#tab-diagnostics');
    await expect(page.locator('#diag-actuator-card')).toBeVisible();
    await expect(page.locator('#diag-solve-class')).toHaveText('closed-form');

    // Analysis tab switches to Force (N) instead of Torque (N·m)
    await page.click('#tab-analysis');
    await expect(page.locator('#kpi-peak-torque')).toContainText('Peak Force');
    await expect(page.locator('#kpi-peak-torque')).toContainText('N');

    // Add a point force load and verify Peak Force becomes non-zero
    await page.click('#btn-add-force');
    await expect(page.locator('#kpi-peak-torque')).not.toContainText('0.0 N');

    // Open Plot Panel and verify stroke readout & Force Total pill
    await page.click('#btn-toggle-plot-panel');
    await expect(page.locator('#analysis-plot-panel')).toBeVisible();
    await expect(page.locator('#analysis-plot-panel')).toContainText('Force Total');
    await expect(page.locator('#analysis-plot-panel')).toContainText('ℓ =');
  });
});
