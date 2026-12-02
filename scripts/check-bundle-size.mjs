import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, extname, basename } from 'node:path';
import { gzipSync } from 'node:zlib';

const DIST_ROOT = join(process.cwd(), 'apps/web/dist');
const DIST_DIR = join(DIST_ROOT, 'assets');
const INITIAL_BUDGET_BYTES = 190 * 1024; // 150 kB v1 + 40 kB v2 initial JS gzip budget from spec

function walk(dir) {
  let results = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      results = results.concat(walk(full));
    } else {
      results.push(full);
    }
  }
  return results;
}

// Identify initial JS chunks referenced directly by dist/index.html
const indexHtml = readFileSync(join(DIST_ROOT, 'index.html'), 'utf8');
const initialFiles = new Set();
for (const m of indexHtml.matchAll(/assets\/([^"']+\.js)/g)) {
  initialFiles.add(m[1]);
}

const files = walk(DIST_DIR).filter((f) => extname(f) === '.js');
let initialGzip = 0;
let totalGzip = 0;

for (const file of files) {
  const buf = readFileSync(file);
  const gz = gzipSync(buf, { level: 9 }).length;
  const name = basename(file);
  const isInitial = initialFiles.has(name);
  totalGzip += gz;
  if (isInitial) initialGzip += gz;
  const tag = isInitial ? '[initial]' : '[lazy]   ';
  console.log(`  ${tag} ${name}: ${(buf.length / 1024).toFixed(2)} kB raw / ${(gz / 1024).toFixed(2)} kB gzip`);
}

console.log(`Initial JS (gzip): ${(initialGzip / 1024).toFixed(2)} kB / ${(INITIAL_BUDGET_BYTES / 1024).toFixed(0)} kB budget`);
console.log(`Total JS (gzip, incl. lazy & worker): ${(totalGzip / 1024).toFixed(2)} kB`);

if (initialGzip > INITIAL_BUDGET_BYTES) {
  console.error(`ERROR: Initial JS gzip size exceeds ${(INITIAL_BUDGET_BYTES / 1024).toFixed(0)} kB budget!`);
  process.exit(1);
}
