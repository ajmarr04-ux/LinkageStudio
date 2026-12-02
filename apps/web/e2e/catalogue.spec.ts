import { expect, test } from '@playwright/test';

test.describe('Milestone v2.4 — Full Catalogue, Newton Triads & Custom Builder', () => {
  test('opens Mechanism Catalogue, selects Stephenson III Triad, and runs Find Other Assemblies', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.locator('#mechanism-select')).toBeVisible();

    // Open Mechanism Catalogue modal
    await page.click('#btn-catalogue');
    const modal = page.locator('#mechanism-catalogue-modal');
    await expect(modal).toBeVisible();
    await expect(modal).toContainText('Norton / Erdman & Sandor');

    // Select Stephenson III · Triad Input (iterative)
    await page.click('[data-catalogue-type="stephenson3B"]');
    await expect(modal).not.toBeVisible();
    await expect(page.locator('#mechanism-select')).toHaveValue('stephenson3B');

    // Switch to Diagnostics tab and verify iterative Newton triad status
    await page.click('#tab-diagnostics');
    await expect(page.locator('#diag-solve-class')).toHaveText('iterative');
    await expect(page.locator('#diag-newton-card')).toBeVisible();
    await expect(page.locator('#diag-loop-residual')).toBeVisible();

    // Run Find Other Assemblies and switch to a mode
    await page.click('#btn-find-other-assemblies');
    const modesList = page.locator('#assembly-modes-list .assembly-item');
    await expect(modesList.first()).toBeVisible();
    expect(await modesList.count()).toBeGreaterThanOrEqual(2);
    await modesList.nth(1).click();
    await expect(page.locator('#studio-toast')).toContainText('Switched to assembly mode #2');
  });

  test('validates Grübler DOF in Custom Builder and compiles a 6-bar custom mechanism', async ({
    page,
  }) => {
    await page.goto('/');

    // Open Custom Builder
    await page.click('#btn-custom-builder');
    const builder = page.locator('#custom-builder-modal');
    await expect(builder).toBeVisible();

    // 0-DOF truss should be rejected
    await page.click('#tpl-0dof');
    await expect(page.locator('#builder-dof-status')).toContainText('0 DOF');
    await expect(page.locator('#btn-builder-simulate')).toBeDisabled();

    // 2-DOF 5-bar should be rejected
    await page.click('#tpl-2dof');
    await expect(page.locator('#builder-dof-status')).toContainText('2 DOF');
    await expect(page.locator('#btn-builder-simulate')).toBeDisabled();

    // 6-bar 1-DOF should be valid and compilable
    await page.click('#tpl-6bar');
    await expect(page.locator('#builder-dof-status')).toContainText('Valid 1-DOF');
    await expect(page.locator('#btn-builder-simulate')).toBeEnabled();

    await page.click('#btn-builder-simulate');
    await expect(builder).not.toBeVisible();
    await expect(page.locator('#mechanism-select')).toHaveValue('custom');
    await expect(page.locator('#studio-toast')).toContainText('Compiled and loaded');
  });
});
