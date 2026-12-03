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

const ALL_TYPES = [
  'fourbar',
  'watt1',
  'watt1Ternary',
  'watt2',
  'watt2Ternary',
  'stephenson1',
  'stephenson2A',
  'stephenson2B',
  'stephenson3',
  'stephenson3B',
];

const DEFAULT_COUNTS = {
  fourbar: 150_000,
  watt1: 60_000,
  watt1Ternary: 50_000,
  watt2: 100_000,
  watt2Ternary: 50_000,
  stephenson1: 60_000,
  stephenson2A: 25_000,
  stephenson2B: 25_000,
  stephenson3: 100_000,
  stephenson3B: 25_000,
};

const SMALL_COUNTS = {
  fourbar: 15_000,
  watt1: 3_000,
  watt1Ternary: 2_000,
  watt2: 8_000,
  watt2Ternary: 2_000,
  stephenson1: 3_000,
  stephenson2A: 1_500,
  stephenson2B: 1_500,
  stephenson3: 8_000,
  stephenson3B: 1_500,
};

const PARAM_COUNTS = {
  fourbar: 5,
  watt1: 11,
  watt1Ternary: 11,
  watt2: 11,
  watt2Ternary: 11,
  stephenson1: 11,
  stephenson2A: 11,
  stephenson2B: 11,
  stephenson3: 11,
  stephenson3B: 11,
};

function parseArgs(argv) {
  const args = {
    types: [...ALL_TYPES],
    preset: 'full',
    countOverride: null,
    seed: 20261201,
    workers: Math.max(1, Math.min(8, cpus().length)),
    outDir: join(ROOT, 'apps/web/public/atlas'),
    dedupeL2: 8,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--type' && argv[i + 1]) {
      const t = argv[i + 1];
      if (t === 'all') {
        args.types = [...ALL_TYPES];
      } else if (ALL_TYPES.includes(t)) {
        args.types = [t];
      } else {
        throw new Error(`Unknown --type: ${t}`);
      }
      i++;
    } else if (a === '--preset' && argv[i + 1] === 'small') {
      args.preset = 'small';
      i++;
    } else if (a === '--count' && argv[i + 1]) {
      args.countOverride = Number.parseInt(argv[i + 1], 10);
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
  const { bundleUrl, mechanismType, targetCount, seed, dedupeL2 } = workerData;
  const mod = await import(bundleUrl);
  const chunk = mod.generateMechanismAtlasChunk(mechanismType, {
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
      openDescriptors: chunk.openDescriptors,
    },
    [
      chunk.signatures.buffer,
      chunk.params.buffer,
      chunk.branches.buffer,
      chunk.openDescriptors.buffer,
    ],
  );
  process.exit(0);
}

async function generateOneType(
  mechanismType,
  targetCount,
  opts,
  bundleUrl,
  encodeMechanismAtlasBinary,
  encodeOpenAtlasBinary,
) {
  const t0 = performance.now();
  const typeIndex = Math.max(0, ALL_TYPES.indexOf(mechanismType));
  const typeSeedOffset = typeIndex * 10007;
  const baseSeed = (opts.seed + typeSeedOffset) >>> 0;

  console.log(
    `Generating ${mechanismType} atlas: target=${targetCount.toLocaleString()} entries, seed=${baseSeed}, workers=${opts.workers}`,
  );

  const perWorker = Math.ceil(targetCount / opts.workers);
  const workerPromises = [];
  for (let w = 0; w < opts.workers; w++) {
    const countForWorker =
      w === opts.workers - 1 ? targetCount - perWorker * (opts.workers - 1) : perWorker;
    if (countForWorker <= 0) continue;
    workerPromises.push(
      new Promise((resolveWorker, rejectWorker) => {
        const worker = new Worker(__filename, {
          workerData: {
            bundleUrl,
            mechanismType,
            targetCount: countForWorker,
            seed: (baseSeed + w * 2654435761) >>> 0,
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
  const openEntryBytes = 17;
  const paramCount = PARAM_COUNTS[mechanismType];
  const allSigs = new Uint8Array(totalCount * sigDim);
  const allParams = new Float32Array(totalCount * paramCount);
  const allBranches = new Int8Array(totalCount);
  const allOpenDesc = new Uint8Array(totalCount * openEntryBytes);

  let offset = 0;
  for (const c of chunks) {
    allSigs.set(c.signatures, offset * sigDim);
    allParams.set(c.params, offset * paramCount);
    allBranches.set(c.branches, offset);
    allOpenDesc.set(c.openDescriptors, offset * openEntryBytes);
    offset += c.count;
  }

  const binary = encodeMechanismAtlasBinary(mechanismType, allSigs, allParams, allBranches, baseSeed);
  const sha256 = createHash('sha256').update(binary).digest('hex');
  const gzipped = gzipSync(binary, { level: 9 });

  const fileName = `${mechanismType}.atlas.bin`;
  const binPath = join(opts.outDir, fileName);
  writeFileSync(binPath, binary);

  const openBinary = encodeOpenAtlasBinary(mechanismType, allOpenDesc, totalCount, baseSeed);
  const openSha256 = createHash('sha256').update(openBinary).digest('hex');
  const openGzipped = gzipSync(openBinary, { level: 9 });
  const openFileName = `${mechanismType}.open.bin`;
  writeFileSync(join(opts.outDir, openFileName), openBinary);

  const elapsedSec = ((performance.now() - t0) / 1000).toFixed(2);
  const rawMB = (binary.byteLength / (1024 * 1024)).toFixed(2);
  const gzMB = (gzipped.byteLength / (1024 * 1024)).toFixed(2);
  const openRawMB = (openBinary.byteLength / (1024 * 1024)).toFixed(2);
  const openGzMB = (openGzipped.byteLength / (1024 * 1024)).toFixed(2);
  console.log(
    `  ${mechanismType}: ${totalCount.toLocaleString()} entries in ${elapsedSec}s (${rawMB} MB raw, ${gzMB} MB gzip; open ${openRawMB} MB raw, ${openGzMB} MB gzip)`,
  );

  if (gzipped.byteLength > 3 * 1024 * 1024) {
    console.error(`ERROR: ${mechanismType} atlas gzip size (${gzMB} MB) exceeds 3.00 MB budget!`);
    process.exit(1);
  }
  if (openGzipped.byteLength > 3 * 1024 * 1024) {
    console.error(`ERROR: ${mechanismType} open atlas gzip size (${openGzMB} MB) exceeds 3.00 MB budget!`);
    process.exit(1);
  }

  return {
    version: 1,
    mechanism: mechanismType,
    seed: baseSeed,
    count: totalCount,
    file: fileName,
    rawBytes: binary.byteLength,
    gzipBytes: gzipped.byteLength,
    sha256,
    openFile: openFileName,
    openRawBytes: openBinary.byteLength,
    openGzipBytes: openGzipped.byteLength,
    openSha256,
  };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const { createRequire } = await import('node:module');
  const webReq = createRequire(join(ROOT, 'apps/web/package.json'));
  const vitePkg = webReq.resolve('vite/package.json');
  const viteReq = createRequire(vitePkg);
  const { build } = viteReq('esbuild');

  const tmpBundle = join(tmpdir(), `linkage-atlas-gen-${process.pid}.mjs`);
  const tmpCore = join(tmpdir(), `linkage-core-atlas-${process.pid}.mjs`);
  const tmpOpen = join(tmpdir(), `linkage-core-open-atlas-${process.pid}.mjs`);

  await build({
    entryPoints: [join(ROOT, 'packages/synth/src/atlasGen.ts')],
    outfile: tmpBundle,
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node22',
    minify: false,
  });

  await build({
    entryPoints: [join(ROOT, 'packages/core/src/atlasFormat.ts')],
    outfile: tmpCore,
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node22',
  });

  await build({
    entryPoints: [join(ROOT, 'packages/core/src/openAtlas.ts')],
    outfile: tmpOpen,
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node22',
  });

  const bundleUrl = pathToFileURL(tmpBundle).href;
  const { encodeMechanismAtlasBinary } = await import(pathToFileURL(tmpCore).href);
  const { encodeOpenAtlasBinary } = await import(pathToFileURL(tmpOpen).href);

  mkdirSync(opts.outDir, { recursive: true });
  const atlases = {};

  for (const mechType of opts.types) {
    const baseCounts = opts.preset === 'small' ? SMALL_COUNTS : DEFAULT_COUNTS;
    const targetCount = opts.countOverride ?? baseCounts[mechType];
    atlases[mechType] = await generateOneType(
      mechType,
      targetCount,
      opts,
      bundleUrl,
      encodeMechanismAtlasBinary,
      encodeOpenAtlasBinary,
    );
  }

  const manifestPath = join(opts.outDir, 'manifest.json');
  const primary = atlases.fourbar ?? Object.values(atlases)[0];
  const manifest = {
    version: 1,
    seed: opts.seed,
    ...(primary ? { mechanism: primary.mechanism, count: primary.count, file: primary.file } : {}),
    atlases,
  };
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');

  rmSync(tmpBundle, { force: true });
  rmSync(tmpCore, { force: true });
  rmSync(tmpOpen, { force: true });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
