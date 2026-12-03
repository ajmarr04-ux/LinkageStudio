import { expect, test } from '@playwright/test';

test.describe('Milestone v2.6 — Open-Target Atlas Seeding & Image Tracing E2E', () => {
  test('synthesizes an open-arc target using the lazy-loaded open-target atlas', async ({ page }) => {
    const openAtlasRequests: string[] = [];
    page.on('request', (req) => {
      if (req.url().includes('.open.bin')) {
        openAtlasRequests.push(req.url());
      }
    });

    await page.goto('/');
    await page.click('#mode-inverse');
    await expect(page.locator('#inv-tab-target')).toBeVisible();

    // Load the Open Arc sample target
    await page.click('#sample-open-arc');

    // Switch to Run tab and run quick synthesis with a short cap
    await page.click('#inv-tab-run');
    await page.click('#effort-quick');
    await page.locator('input[placeholder="Auto"]').fill('2');
    await page.click('#btn-run-synthesis');

    const firstCard = page.locator('[data-candidate-rank="1"]');
    await expect(firstCard).toBeVisible({ timeout: 20_000 });
    expect(openAtlasRequests.length).toBeGreaterThanOrEqual(1);
  });

  test('traces a synthetic sketch PNG through the lazy-loaded wizard and enables canvas underlay controls', async ({
    page,
  }) => {
    await page.goto('/');
    await page.click('#mode-inverse');
    await expect(page.locator('#btn-open-image-trace')).toBeVisible();

    // Open lazy-loaded image trace modal
    await page.click('#btn-open-image-trace');
    await expect(page.locator('#trace-modal-title')).toBeVisible();

    // Synthesize a 280x200 PNG containing a dark arc on white paper and feed it to #trace-file-input
    await page.evaluate(async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 280;
      canvas.height = 200;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('2D context unavailable');
      ctx.fillStyle = '#f6f6f6';
      ctx.fillRect(0, 0, 280, 200);
      ctx.strokeStyle = '#141414';
      ctx.lineWidth = 4.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(140, 125, 78, Math.PI + 0.25, 2 * Math.PI - 0.25);
      ctx.stroke();

      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/png');
      });
      const file = new File([blob], 'sketch-arc.png', { type: 'image/png' });
      const dt = new DataTransfer();
      dt.items.add(file);
      const input = document.getElementById('trace-file-input') as HTMLInputElement | null;
      if (!input) throw new Error('#trace-file-input not found');
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });

    // Advances to Step 2 (Clean & Thin) with preview canvas visible
    await expect(page.locator('#trace-preview-canvas')).toBeVisible({ timeout: 10_000 });

    // Proceed to Step 3 (Pick Curve) -> at least 1 curve detected & auto-selected
    await page.click('#trace-btn-next');
    await expect(page.locator('.curve-item.selected')).toHaveCount(1);

    // Proceed to Step 4 (Scale & Apply), set distance to 120 mm, and apply
    await page.click('#trace-btn-next');
    await page.locator('#trace-scale-distance').fill('120');
    await page.click('#trace-btn-apply');

    // Modal closes, target is applied, and underlay opacity controls appear in Target tab
    await expect(page.locator('#trace-modal-title')).toBeHidden();
    await expect(page.locator('#image-underlay-controls')).toBeVisible();
    await page.locator('#underlay-opacity-slider').fill('0.6');
    await page.click('#btn-toggle-underlay');
    await expect(page.locator('#btn-toggle-underlay')).toContainText('Show');
    await page.click('#btn-clear-underlay');
    await expect(page.locator('#image-underlay-controls')).toBeHidden();
  });
});
