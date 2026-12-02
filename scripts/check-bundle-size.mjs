import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import { gzipSync } from 'node:zlib';

const DIST_DIR = join(process.cwd(), 'apps/web/dist/assets');
const BUDGET_BYTES = 150 * 1024; // 150 kB gzipped initial JS budget from spec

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

const files = walk(DIST_DIR).filter((f) => extname(f) === '.js');
let totalGzip = 0;

for (const file of files) {
  const buf = readFileSync(file);
  const gz = gzipSync(buf, { level: 9 }).length;
  totalGzip += gz;
  console.log(`  ${file.split('/assets/')[1]}: ${(buf.length / 1024).toFixed(2)} kB raw / ${(gz / 1024).toFixed(2)} kB gzip`);
}

console.log(`Total JS (gzip): ${(totalGzip / 1024).toFixed(2)} kB / ${(BUDGET_BYTES / 1024).toFixed(0)} kB budget`);

if (totalGzip > BUDGET_BYTES) {
  console.error(`ERROR: Initial JS gzip size exceeds 150 kB budget!`);
  process.exit(1);
}
