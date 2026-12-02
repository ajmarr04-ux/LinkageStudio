import { expect, test } from '@playwright/test';

test.describe('Milestone v2.3 — Physical Geometry, Layer Stack & Interference', () => {
  test('enables physical geometry, auto-assigns layers, estimates inertia, and configures inverse constraints', async ({
    page,
  }) => {
    await page.goto('/');

    // 1. Open Physical tab (disabled by default to preserve v1 behaviour)
    await page.click('#tab-physical');
    const toggle = page.locator('#physical-enable-toggle');
    await expect(toggle).toBeVisible();
    await expect(toggle).not.toBeChecked();

    // 2. Enable physical geometry -> Option A puts all moving links on L1
    await toggle.check();
    await expect(page.locator('#btn-auto-layers')).toBeVisible();
    await expect(page.locator('.stack-diagram')).toBeVisible();

    // 3. Auto-assign layers resolves same-layer collisions
    await page.click('#btn-auto-layers');
    await expect(page.locator('#studio-toast')).toContainText('Auto-assigned links');

    // 4. Estimate mass & inertia from physical outlines into Analysis
    await page.click('#btn-estimate-inertia');
    await expect(page.locator('#studio-toast')).toContainText('Estimated mass & inertia');

    // 5. Switch to Inverse mode -> Constraints tab shows physical hard constraints
    await page.click('#mode-inverse');
    await page.click('#inv-tab-constraints');
    const noInterf = page.locator('#constraint-no-interference');
    await expect(noInterf).toBeVisible();
    await noInterf.check();
    await expect(noInterf).toBeChecked();

    const minClrToggle = page.locator('#constraint-min-clearance-toggle');
    await minClrToggle.check();
    await expect(page.locator('#constraint-min-clearance-value')).toBeVisible();
  });
});
