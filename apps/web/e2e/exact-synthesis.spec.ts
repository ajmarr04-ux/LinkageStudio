import { expect, test } from '@playwright/test';

test.describe('Milestone v2.5 — Exact Precision-Point Synthesis & Burmester E2E', () => {
  test('solves 5-point timed Burmester problem with defect badges and opens in Forward mode', async ({
    page,
  }) => {
    await page.goto('/');
    await page.click('#mode-inverse');
    await expect(page.locator('#inv-tab-target')).toBeVisible();

    // Switch precision mode to Timed, Exact and load 5-point timed example
    await page.click('#prec-mode-exact-path');
    await page.click('#exact-sample-timed5');

    // Verify 5-point Burmester panel appears and solve immediately
    await expect(page.locator('#burmester-5pt-panel')).toBeVisible();
    await page.click('#btn-solve-5pt-exact');

    // Results tab should open with finite Burmester candidates
    const firstCard = page.locator('[data-candidate-rank="1"]');
    await expect(firstCard).toBeVisible({ timeout: 10_000 });
    await expect(firstCard).toContainText('Exact');
    await expect(firstCard.locator('[data-defect-status="free"]')).toBeVisible();
    await expect(firstCard).toContainText('Prec max:');

    // Open top solution in Forward mode
    await firstCard.locator('.btn-open-forward').click();
    await expect(page.locator('#tab-parameters')).toBeVisible();
  });

  test('displays 4-point Burmester curves for rigid-body guidance and runs Hybrid Exact synthesis', async ({
    page,
  }) => {
    await page.goto('/');
    await page.click('#mode-inverse');

    // Switch to Body Guidance mode and load 4-point guidance example
    await page.click('#prec-mode-exact-guidance');
    await page.click('#exact-sample-guidance4');

    // 4-point Burmester panel should be visible
    await expect(page.locator('#burmester-4pt-panel')).toBeVisible();

    // Switch to Run tab, verify Hybrid Exact banner, run with short cap
    await page.click('#inv-tab-run');
    await expect(page.locator('#exact-mode-banner')).toContainText('Hybrid Exact (4-Pt)');
    await page.click('#effort-quick');
    await page.locator('input[placeholder="Auto"]').fill('2');
    await page.click('#btn-run-synthesis');

    const firstCard = page.locator('[data-candidate-rank="1"]');
    await expect(firstCard).toBeVisible({ timeout: 20_000 });
    await expect(firstCard).toContainText('Hybrid');
    await expect(firstCard).toContainText('Prec max:');
  });
});
