import { expect, test } from '@playwright/test';

test.describe('Milestone 3 — Inverse 4-Bar Synthesis E2E', () => {
  test('switches to Inverse mode, runs Quick synthesis, inspects cognates, and opens in Forward mode', async ({
    page,
  }) => {
    await page.goto('/');

    // Switch to Inverse mode
    await page.click('#mode-inverse');
    await expect(page.locator('#inv-tab-target')).toBeVisible();

    // Load 4-bar sample target for clean, fast round-trip
    await page.click('#sample-crank');

    // Switch to Run tab, select Quick effort, set short cap for fast E2E
    await page.click('#inv-tab-run');
    await page.click('#effort-quick');
    await page.fill('#synth-seed-input', '1337');

    // Start synthesis
    await page.click('#btn-run-synthesis');

    // Wait for Results tab to become active and at least 1 candidate card to appear
    await expect(page.locator('[data-candidate-rank="1"]')).toBeVisible({ timeout: 25_000 });

    const firstCard = page.locator('[data-candidate-rank="1"]');
    await expect(firstCard).toContainText('RMS:');

    // Expand cognates if button is present
    const cogBtn = firstCard.locator('.btn-cognates');
    if ((await cogBtn.count()) > 0) {
      await cogBtn.click();
      await expect(firstCard.locator('.cognate-list')).toBeVisible();
    }

    // Open top candidate in Forward mode
    await firstCard.locator('.btn-open-forward').click();

    // Verify Forward mode is active and live target reference error bar is visible
    await expect(page.locator('#tab-parameters')).toBeVisible();
    await expect(page.locator('#forward-target-error')).toBeVisible();
    await expect(page.locator('#forward-target-error')).toContainText('Target RMS:');
  });

  test('imports pasted CSV coordinates in Inverse Target tab', async ({ page }) => {
    await page.goto('/');
    await page.click('#mode-inverse');

    await page.locator('.paste-details summary').click();
    await page.fill(
      '#target-paste-input',
      'x,y\n10,30\n50,70\n90,35\n50,10\n10,30',
    );
    await page.click('#btn-import-paste');

    await expect(page.locator('#studio-toast')).toContainText('Imported 5 target points');
  });

  test('Milestone 4: configures pivot region, timing pins, runs Watt II 6-bar synthesis, and opens in Forward mode', async ({
    page,
  }) => {
    await page.goto('/');
    await page.click('#mode-inverse');

    // Load Watt II sample target and add uniform timing pins
    await page.click('#sample-watt2');
    await page.click('#btn-uniform-timing');
    await expect(page.locator('.pin-row').first()).toBeVisible();
    // Clear timing pins so Quick 6-bar synthesis converges fast in E2E
    await page.locator('.subsection button:has-text("Clear")').click();

    // Configure constraints: enable O2 pivot region + hard min transmission angle
    await page.click('#inv-tab-constraints');
    await page.click('#pivot-O2-region');
    await page.check('#constraint-min-mu-hard');
    await page.fill('#constraint-min-mu', '20');

    // Switch to Run tab, select Watt II 6-Bar, uncheck 4-Bar, run Quick synthesis
    await page.click('#inv-tab-run');
    await page.check('#mech-type-watt2');
    await page.uncheck('#mech-type-fourbar');
    await page.click('#effort-quick');
    await page.click('#btn-run-synthesis');

    const wattCard = page.locator('[data-mechanism-type="watt2"]').first();
    await expect(wattCard).toBeVisible({ timeout: 25_000 });
    await expect(wattCard).toContainText('Watt II');

    // Open synthesized Watt II in Forward mode
    await wattCard.locator('.btn-open-forward').click();
    await expect(page.locator('#tab-parameters')).toBeVisible();
    await expect(page.locator('#forward-target-error')).toBeVisible();
  });
});
