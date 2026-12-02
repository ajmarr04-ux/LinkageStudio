import {
  atlasParamCountForType,
  computeShapeSignatureFromSpectrum,
  createErrorScratch,
  degToRad,
  encodeFourBarAtlasBinary,
  encodeMechanismAtlasBinary,
  fftInPlace,
  FOURBAR_ATLAS_PARAM_COUNT,
  getFFTPlan,
  isFourBarCrankGrashofFast,
  packTwoBranches,
  resampleFloat64CurveArcLength,
  SIGNATURE_DIM,
  STEPHENSON3_ATLAS_PARAM_COUNT,
  sweepFourBarFast,
  sweepStephenson3Fast,
  sweepWatt2Fast,
  WATT2_ATLAS_PARAM_COUNT,
  type Branch,
  type FastFourBarSweepOut,
  type FourBarAtlasData,
  type MechanismAtlasData,
  type MechanismType,
} from '@linkage-studio/core';
import { SeededRNG } from './prng.js';

export interface GenerateAtlasOptions {
  /** Target number of deduplicated entries (e.g., 150000 for 4-bar, 110000 for 6-bar, 4000 for fast tests) */
  targetCount: number;
  /** Deterministic RNG seed */
  seed: number;
  /** Minimum transmission angle in degrees (spec default: 20) */
  minTransmissionDeg?: number;
  /** Minimum L2 distance in 12-byte signature space for deduplication */
  dedupeL2?: number;
}

export interface GeneratedAtlasChunk {
  mechanismType: MechanismType;
  count: number;
  signatures: Uint8Array;
  params: Float32Array;
  branches: Int8Array;
}

function makeBucketKey(sigBuf: Uint8Array): number {
  return (
    ((sigBuf[1]! >>> 4) << 12) |
    ((sigBuf[2]! >>> 4) << 8) |
    ((sigBuf[6]! >>> 4) << 4) |
    (sigBuf[7]! >>> 4)
  );
}

function isDuplicateSignature(
  buckets: Map<number, number[]>,
  key: number,
  signatures: Uint8Array,
  sigBuf: Uint8Array,
  dedupeL2Sq: number,
): boolean {
  if (dedupeL2Sq <= 0) return false;
  const bucket = buckets.get(key);
  if (!bucket) return false;
  for (let bi = 0; bi < bucket.length; bi++) {
    const idx = bucket[bi]!;
    const off = idx * SIGNATURE_DIM;
    let dSq = 0;
    for (let k = 0; k < SIGNATURE_DIM; k++) {
      const diff = signatures[off + k]! - sigBuf[k]!;
      dSq += diff * diff;
      if (dSq >= dedupeL2Sq) break;
    }
    if (dSq < dedupeL2Sq) return true;
  }
  return false;
}

/**
 * Generate a deterministic chunk of normalized 4-bar atlas entries using @linkage-studio/core.
 * Ground is normalized to O2=(0,0), O4=(1,0); a, b, c sampled log-uniform in [0.1, 5];
 * coupler (u, v) sampled over [-2, 2]^2.
 */
export function generateFourBarAtlasChunk(options: GenerateAtlasOptions): GeneratedAtlasChunk {
  const targetCount = options.targetCount;
  const minMuRad = degToRad(options.minTransmissionDeg ?? 20);
  const dedupeL2Sq = (options.dedupeL2 ?? 10) ** 2;

  const rng = new SeededRNG(options.seed);
  const n = 128;
  const sweepSamples = 128;
  const plan = getFFTPlan(n);
  const scratch = createErrorScratch(n, sweepSamples);
  const sweepOut: FastFourBarSweepOut = {
    assembled: false,
    assembledCount: 0,
    minMu: 0,
    minX: 0,
    maxX: 0,
    minY: 0,
    maxY: 0,
  };

  const signatures = new Uint8Array(targetCount * SIGNATURE_DIM);
  const params = new Float32Array(targetCount * FOURBAR_ATLAS_PARAM_COUNT);
  const branches = new Int8Array(targetCount);
  const sigBuf = new Uint8Array(SIGNATURE_DIM);
  const buckets = new Map<number, number[]>();

  const gridVals = [-2, -1.33, -0.67, 0, 0.67, 1.33, 2];
  const logMin = Math.log(0.1);
  const logMax = Math.log(5.0);

  let count = 0;
  let attempts = 0;
  const maxAttempts = targetCount * 80;

  while (count < targetCount && attempts < maxAttempts) {
    attempts++;
    const a = Math.exp(rng.range(logMin, logMax));
    const b = Math.exp(rng.range(logMin, logMax));
    const c = Math.exp(rng.range(logMin, logMax));

    if (!isFourBarCrankGrashofFast(1, a, b, c)) continue;

    const dMin = Math.abs(1 - a);
    const dMax = 1 + a;
    if (dMax > b + c - 1e-4 || dMin < Math.abs(b - c) + 1e-4) continue;
    const cosMuMax = (b * b + c * c - dMin * dMin) / (2 * b * c);
    const cosMuMin = (b * b + c * c - dMax * dMax) / (2 * b * c);
    if (Math.abs(cosMuMax) > Math.cos(minMuRad) || Math.abs(cosMuMin) > Math.cos(minMuRad)) {
      continue;
    }

    const branch: Branch = rng.next() < 0.5 ? 1 : -1;

    for (let g = 0; g < 6 && count < targetCount; g++) {
      const pu = gridVals[rng.int(gridVals.length)]! + rng.range(-0.25, 0.25);
      const pv = gridVals[rng.int(gridVals.length)]! + rng.range(-0.25, 0.25);
      if (Math.hypot(pu, pv) < 0.12 || Math.hypot(pu - b, pv) < 0.12) continue;

      const ok = sweepFourBarFast(
        0, 0, 1, 0, a, b, c, pu, pv, branch,
        sweepSamples, scratch.sweepPx, scratch.sweepPy, sweepOut, true,
      );
      if (!ok || sweepOut.minMu < minMuRad) continue;

      const arcLen = resampleFloat64CurveArcLength(
        scratch.sweepPx, scratch.sweepPy, sweepSamples, n, true,
        scratch.resX, scratch.resY, scratch.cumLen,
      );
      if (arcLen < 0.05) continue;

      let cx = 0;
      let cy = 0;
      for (let i = 0; i < n; i++) {
        cx += scratch.resX[i]!;
        cy += scratch.resY[i]!;
      }
      cx /= n;
      cy /= n;
      for (let i = 0; i < n; i++) {
        scratch.wRe[i] = scratch.resX[i]! - cx;
        scratch.wIm[i] = scratch.resY[i]! - cy;
      }
      fftInPlace(scratch.wRe, scratch.wIm, plan, false);
      computeShapeSignatureFromSpectrum(scratch.wRe, scratch.wIm, sigBuf, false);

      const key = makeBucketKey(sigBuf);
      if (isDuplicateSignature(buckets, key, signatures, sigBuf, dedupeL2Sq)) continue;

      signatures.set(sigBuf, count * SIGNATURE_DIM);
      const pOff = count * FOURBAR_ATLAS_PARAM_COUNT;
      params[pOff] = a;
      params[pOff + 1] = b;
      params[pOff + 2] = c;
      params[pOff + 3] = pu;
      params[pOff + 4] = pv;
      branches[count] = branch;

      const bucket = buckets.get(key);
      if (bucket) {
        if (bucket.length < 32) bucket.push(count);
      } else {
        buckets.set(key, [count]);
      }
      count++;
    }
  }

  return {
    mechanismType: 'fourbar',
    count,
    signatures: signatures.subarray(0, count * SIGNATURE_DIM),
    params: params.subarray(0, count * FOURBAR_ATLAS_PARAM_COUNT),
    branches: branches.subarray(0, count),
  };
}

/**
 * Generate a deterministic chunk of normalized Watt II or Stephenson III 6-bar atlas entries.
 * Ground Loop 1 is normalized to O2=(0,0), O4=(1,0); full 360° assembly and minMu >= 20°
 * enforced across BOTH dyads.
 */
function generateSixBarAtlasChunk(
  mechanismType: 'watt2' | 'stephenson3',
  options: GenerateAtlasOptions,
): GeneratedAtlasChunk {
  const targetCount = options.targetCount;
  const minMuRad = degToRad(options.minTransmissionDeg ?? 20);
  const cosMinMu = Math.cos(minMuRad);
  const dedupeL2Sq = (options.dedupeL2 ?? 10) ** 2;
  const paramCount =
    mechanismType === 'watt2' ? WATT2_ATLAS_PARAM_COUNT : STEPHENSON3_ATLAS_PARAM_COUNT;

  const rng = new SeededRNG(options.seed);
  const n = 128;
  const sweepSamples = 128;
  const coarseSamples = 32;
  const plan = getFFTPlan(n);
  const scratch = createErrorScratch(n, sweepSamples);
  const coarsePx = new Float64Array(coarseSamples);
  const coarsePy = new Float64Array(coarseSamples);
  const sweepOut: FastFourBarSweepOut = {
    assembled: false,
    assembledCount: 0,
    minMu: 0,
    minX: 0,
    maxX: 0,
    minY: 0,
    maxY: 0,
  };

  const signatures = new Uint8Array(targetCount * SIGNATURE_DIM);
  const params = new Float32Array(targetCount * paramCount);
  const branches = new Int8Array(targetCount);
  const sigBuf = new Uint8Array(SIGNATURE_DIM);
  const buckets = new Map<number, number[]>();

  const logMin1 = Math.log(0.18);
  const logMax1 = Math.log(2.8);
  const pGrid = [-1.5, -0.75, 0, 0.75, 1.5];

  let count = 0;
  let attempts = 0;
  const maxAttempts = targetCount * 500;

  while (count < targetCount && attempts < maxAttempts) {
    attempts++;
    // Loop 1 Grashof filter
    const a = Math.exp(rng.range(logMin1, logMax1));
    const b = Math.exp(rng.range(logMin1, logMax1));
    const c = Math.exp(rng.range(logMin1, logMax1));
    if (!isFourBarCrankGrashofFast(1, a, b, c)) continue;

    const dMin = Math.abs(1 - a);
    const dMax = 1 + a;
    if (dMax > b + c - 1e-4 || dMin < Math.abs(b - c) + 1e-4) continue;
    const cosMuMax = (b * b + c * c - dMin * dMin) / (2 * b * c);
    const cosMuMin = (b * b + c * c - dMax * dMax) / (2 * b * c);
    if (Math.abs(cosMuMax) > cosMinMu || Math.abs(cosMuMin) > cosMinMu) continue;

    // Sample Loop 2 geometry: O6, drive point E/C, bars (e, f) or (d2, f)
    const o6x = rng.range(-1.2, 2.5);
    const o6y = rng.range(-1.5, 1.5);
    if (Math.hypot(o6x - 1, o6y) < 0.25 || Math.hypot(o6x, o6y) < 0.25) continue;

    const drvU = mechanismType === 'watt2' ? rng.range(-0.6, 1.4) : rng.range(-1.2, 1.6);
    const drvV = mechanismType === 'watt2' ? rng.range(-0.9, 0.9) : rng.range(-1.2, 1.2);
    const dRef = Math.max(0.5, Math.hypot(o6x - 1, o6y));
    const l2a = Math.min(4.8, Math.max(0.2, dRef * rng.range(0.55, 1.55)));
    const l2b = Math.min(4.8, Math.max(0.2, dRef * rng.range(0.55, 1.55)));
    const b1: Branch = rng.next() < 0.5 ? 1 : -1;
    const b2: Branch = rng.next() < 0.5 ? 1 : -1;

    // Coarse 32-sample filter for Loop 2 assembly + transmission angle
    const coarseOk =
      mechanismType === 'watt2'
        ? sweepWatt2Fast(
            0, 0, 1, 0, o6x, o6y, a, b, c, drvU, drvV, l2a, l2b, 0.5 * l2a, 0, b1, b2,
            coarseSamples, coarsePx, coarsePy, sweepOut, true,
          )
        : sweepStephenson3Fast(
            0, 0, 1, 0, o6x, o6y, a, b, c, drvU, drvV, l2a, l2b, 0.5 * l2a, 0, b1, b2,
            coarseSamples, coarsePx, coarsePy, sweepOut, true,
          );
    if (!coarseOk || sweepOut.minMu < minMuRad) continue;

    const packedBranch = packTwoBranches(b1, b2);

    // Sample 4 trace points P(u, v) on the valid 6-bar
    for (let g = 0; g < 4 && count < targetCount; g++) {
      const pu = pGrid[rng.int(pGrid.length)]! + rng.range(-0.3, 0.3);
      const pv = pGrid[rng.int(pGrid.length)]! + rng.range(-0.3, 0.3);
      if (Math.hypot(pu, pv) < 0.12 || Math.hypot(pu - l2a, pv) < 0.12) continue;

      const ok =
        mechanismType === 'watt2'
          ? sweepWatt2Fast(
              0, 0, 1, 0, o6x, o6y, a, b, c, drvU, drvV, l2a, l2b, pu, pv, b1, b2,
              sweepSamples, scratch.sweepPx, scratch.sweepPy, sweepOut, true,
            )
          : sweepStephenson3Fast(
              0, 0, 1, 0, o6x, o6y, a, b, c, drvU, drvV, l2a, l2b, pu, pv, b1, b2,
              sweepSamples, scratch.sweepPx, scratch.sweepPy, sweepOut, true,
            );
      if (!ok || sweepOut.minMu < minMuRad) continue;

      const arcLen = resampleFloat64CurveArcLength(
        scratch.sweepPx, scratch.sweepPy, sweepSamples, n, true,
        scratch.resX, scratch.resY, scratch.cumLen,
      );
      if (arcLen < 0.05) continue;

      let cx = 0;
      let cy = 0;
      for (let i = 0; i < n; i++) {
        cx += scratch.resX[i]!;
        cy += scratch.resY[i]!;
      }
      cx /= n;
      cy /= n;
      for (let i = 0; i < n; i++) {
        scratch.wRe[i] = scratch.resX[i]! - cx;
        scratch.wIm[i] = scratch.resY[i]! - cy;
      }
      fftInPlace(scratch.wRe, scratch.wIm, plan, false);
      computeShapeSignatureFromSpectrum(scratch.wRe, scratch.wIm, sigBuf, false);

      const key = makeBucketKey(sigBuf);
      if (isDuplicateSignature(buckets, key, signatures, sigBuf, dedupeL2Sq)) continue;

      signatures.set(sigBuf, count * SIGNATURE_DIM);
      const pOff = count * paramCount;
      params[pOff] = o6x;
      params[pOff + 1] = o6y;
      params[pOff + 2] = a;
      params[pOff + 3] = b;
      params[pOff + 4] = c;
      params[pOff + 5] = drvU;
      params[pOff + 6] = drvV;
      params[pOff + 7] = l2a;
      params[pOff + 8] = l2b;
      params[pOff + 9] = pu;
      params[pOff + 10] = pv;
      branches[count] = packedBranch;

      const bucket = buckets.get(key);
      if (bucket) {
        if (bucket.length < 32) bucket.push(count);
      } else {
        buckets.set(key, [count]);
      }
      count++;
    }
  }

  return {
    mechanismType,
    count,
    signatures: signatures.subarray(0, count * SIGNATURE_DIM),
    params: params.subarray(0, count * paramCount),
    branches: branches.subarray(0, count),
  };
}

export function generateWatt2AtlasChunk(options: GenerateAtlasOptions): GeneratedAtlasChunk {
  return generateSixBarAtlasChunk('watt2', options);
}

export function generateStephenson3AtlasChunk(options: GenerateAtlasOptions): GeneratedAtlasChunk {
  return generateSixBarAtlasChunk('stephenson3', options);
}

export function generateMechanismAtlasChunk(
  mechanismType: MechanismType,
  options: GenerateAtlasOptions,
): GeneratedAtlasChunk {
  if (mechanismType === 'fourbar') return generateFourBarAtlasChunk(options);
  if (mechanismType === 'watt2') return generateWatt2AtlasChunk(options);
  return generateStephenson3AtlasChunk(options);
}

/**
 * Convenience helper to generate an in-memory MechanismAtlasData (e.g. for tests).
 */
export function buildMechanismAtlasInMemory(
  mechanismType: MechanismType,
  options: GenerateAtlasOptions,
): {
  data: MechanismAtlasData;
  binary: Uint8Array;
} {
  const chunk = generateMechanismAtlasChunk(mechanismType, options);
  const binary = encodeMechanismAtlasBinary(
    mechanismType,
    chunk.signatures,
    chunk.params,
    chunk.branches,
    options.seed,
  );
  return {
    data: {
      version: 1,
      mechanismType,
      seed: options.seed,
      count: chunk.count,
      sigDim: SIGNATURE_DIM,
      paramCount: atlasParamCountForType(mechanismType),
      signatures: chunk.signatures,
      params: chunk.params,
      branches: chunk.branches,
    },
    binary,
  };
}

/**
 * Backward-compatible 4-bar in-memory atlas builder.
 */
export function buildFourBarAtlasInMemory(options: GenerateAtlasOptions): {
  data: FourBarAtlasData;
  binary: Uint8Array;
} {
  const chunk = generateFourBarAtlasChunk(options);
  const binary = encodeFourBarAtlasBinary(
    chunk.signatures,
    chunk.params,
    chunk.branches,
    options.seed,
  );
  return {
    data: {
      version: 1,
      seed: options.seed,
      count: chunk.count,
      sigDim: SIGNATURE_DIM,
      signatures: chunk.signatures,
      params: chunk.params,
      branches: chunk.branches,
    },
    binary,
  };
}
