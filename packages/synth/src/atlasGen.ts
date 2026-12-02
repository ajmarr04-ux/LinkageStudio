import {
  computeShapeSignatureFromSpectrum,
  createErrorScratch,
  degToRad,
  encodeFourBarAtlasBinary,
  fftInPlace,
  FOURBAR_ATLAS_PARAM_COUNT,
  getFFTPlan,
  isFourBarCrankGrashofFast,
  resampleFloat64CurveArcLength,
  SIGNATURE_DIM,
  sweepFourBarFast,
  type Branch,
  type FastFourBarSweepOut,
  type FourBarAtlasData,
} from '@linkage-studio/core';
import { SeededRNG } from './prng.js';

export interface GenerateAtlasOptions {
  /** Target number of deduplicated entries (e.g., 150000 for prod, 8000 for fast tests) */
  targetCount: number;
  /** Deterministic RNG seed */
  seed: number;
  /** Minimum transmission angle in degrees (spec default: 20) */
  minTransmissionDeg?: number;
  /** Minimum L2 distance in 12-byte signature space for deduplication */
  dedupeL2?: number;
}

export interface GeneratedAtlasChunk {
  count: number;
  signatures: Uint8Array;
  params: Float32Array;
  branches: Int8Array;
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

  // Coarse 6D bucket map for O(1) approximate deduplication in signature space
  const buckets = new Map<number, number[]>();

  // 7x7 coupler grid over [-2, 2]^2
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

    // Quick transmission angle check at d_min = |1 - a| and d_max = 1 + a
    const dMin = Math.abs(1 - a);
    const dMax = 1 + a;
    if (dMax > b + c - 1e-4 || dMin < Math.abs(b - c) + 1e-4) continue;
    const cosMuMax = (b * b + c * c - dMin * dMin) / (2 * b * c);
    const cosMuMin = (b * b + c * c - dMax * dMax) / (2 * b * c);
    if (Math.abs(cosMuMax) > Math.cos(minMuRad) || Math.abs(cosMuMin) > Math.cos(minMuRad)) {
      continue;
    }

    const branch: Branch = rng.next() < 0.5 ? 1 : -1;

    // Sample 6 coupler points per valid 4-bar linkage (mix of grid + jitter)
    for (let g = 0; g < 6 && count < targetCount; g++) {
      const pu = gridVals[rng.int(gridVals.length)]! + rng.range(-0.25, 0.25);
      const pv = gridVals[rng.int(gridVals.length)]! + rng.range(-0.25, 0.25);
      // Skip degenerate coupler points sitting right on joint A (0,0) or joint B (b,0)
      if (Math.hypot(pu, pv) < 0.12 || Math.hypot(pu - b, pv) < 0.12) continue;

      const ok = sweepFourBarFast(
        0,
        0,
        1,
        0,
        a,
        b,
        c,
        pu,
        pv,
        branch,
        sweepSamples,
        scratch.sweepPx,
        scratch.sweepPy,
        sweepOut,
        true,
      );
      if (!ok || sweepOut.minMu < minMuRad) continue;

      const arcLen = resampleFloat64CurveArcLength(
        scratch.sweepPx,
        scratch.sweepPy,
        sweepSamples,
        n,
        true,
        scratch.resX,
        scratch.resY,
        scratch.cumLen,
      );
      if (arcLen < 0.05) continue;

      // Center curve and compute FFT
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

      // Bucket key from 4 most informative harmonics (4 bits each -> 16-bit key)
      const key =
        ((sigBuf[1]! >>> 4) << 12) |
        ((sigBuf[2]! >>> 4) << 8) |
        ((sigBuf[6]! >>> 4) << 4) |
        (sigBuf[7]! >>> 4);

      let dup = false;
      const bucket = buckets.get(key);
      if (bucket && dedupeL2Sq > 0) {
        for (let bi = 0; bi < bucket.length; bi++) {
          const idx = bucket[bi]!;
          const off = idx * SIGNATURE_DIM;
          let dSq = 0;
          for (let k = 0; k < SIGNATURE_DIM; k++) {
            const diff = signatures[off + k]! - sigBuf[k]!;
            dSq += diff * diff;
            if (dSq >= dedupeL2Sq) break;
          }
          if (dSq < dedupeL2Sq) {
            dup = true;
            break;
          }
        }
      }
      if (dup) continue;

      const sOff = count * SIGNATURE_DIM;
      signatures.set(sigBuf, sOff);
      const pOff = count * FOURBAR_ATLAS_PARAM_COUNT;
      params[pOff] = a;
      params[pOff + 1] = b;
      params[pOff + 2] = c;
      params[pOff + 3] = pu;
      params[pOff + 4] = pv;
      branches[count] = branch;

      if (bucket) {
        if (bucket.length < 32) bucket.push(count);
      } else {
        buckets.set(key, [count]);
      }
      count++;
    }
  }

  return {
    count,
    signatures: signatures.subarray(0, count * SIGNATURE_DIM),
    params: params.subarray(0, count * FOURBAR_ATLAS_PARAM_COUNT),
    branches: branches.subarray(0, count),
  };
}

/**
 * Convenience helper to generate an in-memory FourBarAtlasData (e.g. for tests).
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
