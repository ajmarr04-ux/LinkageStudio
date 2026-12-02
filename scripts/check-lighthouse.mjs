import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import lighthouse from 'lighthouse';

const require = createRequire(import.meta.url);
const PREVIEW_PORT = 4174;
const DEBUG_PORT = 9223;
const BASE_URL = `http://127.0.0.1:${PREVIEW_PORT}`;
const MIN_PERFORMANCE = 90;
const MIN_ACCESSIBILITY = 90;

function findChromePath() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  try {
    const pw = require(require.resolve('@playwright/test', { paths: ['apps/web', '.'] }));
    return pw.chromium.executablePath();
  } catch {
    return 'chromium';
  }
}

async function waitForUrl(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // keep waiting
    }
    await delay(200);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function main() {
  const preview = spawn(
    'pnpm',
    ['--filter', '@linkage-studio/web', 'exec', 'vite', 'preview', '--port', String(PREVIEW_PORT), '--strictPort', '--host', '127.0.0.1'],
    { stdio: 'ignore' },
  );

  let chrome = null;
  try {
    await waitForUrl(`${BASE_URL}/`);

    const chromePath = findChromePath();
    chrome = spawn(
      chromePath,
      [
        `--remote-debugging-port=${DEBUG_PORT}`,
        '--headless=new',
        '--no-sandbox',
        '--disable-gpu',
        '--disable-dev-shm-usage',
        '--window-size=1350,940',
        'about:blank',
      ],
      { stdio: 'ignore' },
    );

    await waitForUrl(`http://127.0.0.1:${DEBUG_PORT}/json/version`, 15000);

    const targets = [
      { label: 'Workbench (/)', url: `${BASE_URL}/` },
      { label: 'Docs (/docs.html)', url: `${BASE_URL}/docs.html` },
    ];

    let failed = false;

    for (const target of targets) {
      const runnerResult = await lighthouse(target.url, {
        port: DEBUG_PORT,
        logLevel: 'error',
        output: 'json',
        onlyCategories: ['performance', 'accessibility', 'best-practices'],
        formFactor: 'desktop',
        screenEmulation: {
          mobile: false,
          width: 1350,
          height: 940,
          deviceScaleFactor: 1,
          disabled: false,
        },
        throttlingMethod: 'provided',
      });

      if (!runnerResult?.lhr) {
        throw new Error(`Lighthouse produced no report for ${target.url}`);
      }

      const { categories, audits } = runnerResult.lhr;
      const perf = Math.round((categories.performance?.score ?? 0) * 100);
      const a11y = Math.round((categories.accessibility?.score ?? 0) * 100);
      const bp = Math.round((categories['best-practices']?.score ?? 0) * 100);

      console.log(
        `[Lighthouse] ${target.label}: Performance=${perf} (min ${MIN_PERFORMANCE}), Accessibility=${a11y} (min ${MIN_ACCESSIBILITY}), BestPractices=${bp}`,
      );

      for (const audit of Object.values(audits)) {
        if (audit.score !== null && audit.score < 1 && audit.scoreDisplayMode === 'binary') {
          console.log(`  - Audit failed [${audit.id}]: ${audit.title}`);
        }
      }

      if (perf < MIN_PERFORMANCE || a11y < MIN_ACCESSIBILITY) {
        failed = true;
      }
    }

    if (failed) {
      console.error(
        `ERROR: Lighthouse gate failed (required Performance >= ${MIN_PERFORMANCE} and Accessibility >= ${MIN_ACCESSIBILITY}).`,
      );
      process.exitCode = 1;
    }
  } finally {
    if (chrome && !chrome.killed) chrome.kill('SIGTERM');
    if (!preview.killed) preview.kill('SIGTERM');
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
