import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { gzipSync } from 'node:zlib';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const ROOT = resolve(__dirname, '../..');

function parseArgs(argv) {
  const args = {
    count: 150_000,
    seed: 20261201,
    workers: Math.max(1, Math.min(8, cpus().length)),
    outDir: join(ROOT, 'apps/web/public/atlas'),
    dedupeL2: 8,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--preset' && argv[i + 1] === 'small') {
      args.count = 15_000;
      i++;
    } else if (a === '--count' && argv[i + 1]) {
      args.count = Number.parseInt(argv[i + 1], 10);
      i++;
    } else if (a === '--seed' && argv[i + 1]) {
      args.seed = Number.parseInt(argv[i + 1], 10);
      i++;
    } else if (a === '--workers' && argv[i + 1]) {
      args.workers = Number.parseInt(argv[i + 1], 10);
      i++;
    } else if (a === '--out' && argv[i + 1]) {
      args.outDir = resolve(argv[i + 1]);
      i++;
    }
  }
  return args;
}

if (!isMainThread) {
  // Worker thread: import bundled ESM module and generate chunk
  const { bundleUrl, targetCount, seed, dedupeL2 } = workerData;
  const mod = await import(bundleUrl);
  const chunk = mod.generateFourBarAtlasChunk({
    targetCount,
    seed,
    dedupeL2,
  });
  parentPort.postMessage(
    {
      count: chunk.count,
      signatures: chunk.signatures,
      params: chunk.params,
      branches: chunk.branches,
    },
    [chunk.signatures.buffer, chunk.params.buffer, chunk.branches.buffer],
  );
  process.exit(0);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const t0 = performance.now();

  // Resolve esbuild via vite (installed in apps/web) under pnpm's strict node_modules layout
  const { createRequire } = await import('node:module');
  const webReq = createRequire(join(ROOT, 'apps/web/package.json'));
  const vitePkg = webReq.resolve('vite/package.json');
  const viteReq = createRequire(vitePkg);
  const { build } = viteReq('esbuild');
  const tmpBundle = join(tmpdir(), `linkage-atlas-gen-${process.pid}.mjs`);

  await build({
    entryPoints: [join(ROOT, 'packages/synth/src/atlasGen.ts')],
    outfile: tmpBundle,
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    minify: false,
  });

  const bundleUrl = pathToFileURL(tmpBundle).href;
  const mod = await import(bundleUrl);
  const { encodeFourBarAtlasBinary } = await import(
    pathToFileURL(
      await (async () => {
        const tmpCore = join(tmpdir(), `linkage-core-atlas-${process.pid}.mjs`);
        await build({
          entryPoints: [join(ROOT, 'packages/core/src/atlasFormat.ts')],
          outfile: tmpCore,
          bundle: true,
          format: 'esm',
          platform: 'node',
          target: 'node22',
        });
        return tmpCore;
      })(),
    ).href
  );

  console.log(
    `Generating 4-bar atlas: target=${opts.count.toLocaleString()} entries, seed=${opts.seed}, workers=${opts.workers}`,
  );

  const perWorker = Math.ceil(opts.count / opts.workers);
  const workerPromises = [];
  for (let w = 0; w < opts.workers; w++) {
    const countForWorker =
      w === opts.workers - 1 ? opts.count - perWorker * (opts.workers - 1) : perWorker;
    if (countForWorker <= 0) continue;
    workerPromises.push(
      new Promise((resolveWorker, rejectWorker) => {
        const worker = new Worker(__filename, {
          workerData: {
            bundleUrl,
            targetCount: countForWorker,
            seed: (opts.seed + w * 2654435761) >>> 0,
            dedupeL2: opts.dedupeL2,
          },
        });
        worker.on('message', resolveWorker);
        worker.on('error', rejectWorker);
      }),
    );
  }

  const chunks = await Promise.all(workerPromises);
  const totalCount = chunks.reduce((acc, c) => acc + c.count, 0);

  const sigDim = 12;
  const paramCount = 5;
  const allSigs = new Uint8Array(totalCount * sigDim);
  const allParams = new Float32Array(totalCount * paramCount);
  const allBranches = new Int8Array(totalCount);

  let offset = 0;
  for (const c of chunks) {
    allSigs.set(c.signatures, offset * sigDim);
    allParams.set(c.params, offset * paramCount);
    allBranches.set(c.branches, offset);
    offset += c.count;
  }

  const binary = encodeFourBarAtlasBinary(allSigs, allParams, allBranches, opts.seed);
  const sha256 = createHash('sha256').update(binary).digest('hex');
  const gzipped = gzipSync(binary, { level: 9 });

  mkdirSync(opts.outDir, { recursive: true });
  const binPath = join(opts.outDir, 'fourbar.atlas.bin');
  const manifestPath = join(opts.outDir, 'manifest.json');
  writeFileSync(binPath, binary);

  const manifest = {
    version: 1,
    mechanism: 'fourbar',
    seed: opts.seed,
    count: totalCount,
    file: 'fourbar.atlas.bin',
    rawBytes: binary.byteLength,
    gzipBytes: gzipped.byteLength,
    sha256,
  };
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');

  // Cleanup temp bundle
  rmSync(tmpBundle, { force: true });
  rmSync(join(tmpdir(), `linkage-core-atlas-${process.pid}.mjs`), { force: true });

  const elapsedSec = ((performance.now() - t0) / 1000).toFixed(2);
  const rawMB = (binary.byteLength / (1024 * 1024)).toFixed(2);
  const gzMB = (gzipped.byteLength / (1024 * 1024)).toFixed(2);
  console.log(
    `Atlas written: ${totalCount.toLocaleString()} entries in ${elapsedSec}s (${rawMB} MB raw, ${gzMB} MB gzip)`,
  );

  if (gzipped.byteLength > 3 * 1024 * 1024) {
    console.error(`ERROR: Atlas gzip size (${gzMB} MB) exceeds 3.00 MB budget!`);
    process.exit(1);
  }
  void mod;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
