import {
  atlasParamCountForType,
  computeCurveCurvatureDescriptor,
  computeShapeSignatureFromSpectrum,
  createErrorScratch,
  degToRad,
  encodeFourBarAtlasBinary,
  encodeMechanismAtlasBinary,
  encodeOpenAtlasBinary,
  fftInPlace,
  FOURBAR_ATLAS_PARAM_COUNT,
  getFFTPlan,
  isFourBarCrankGrashofFast,
  OPEN_ENTRY_BYTES,
  packTwoBranches,
  resampleFloat64CurveArcLength,
  SIGNATURE_DIM,
  SIXBAR_ATLAS_PARAM_COUNT,
  STEPHENSON3_ATLAS_PARAM_COUNT,
  sweepFourBarFast,
  sweepMechanism,
  sweepStephenson3Fast,
  sweepWatt2Fast,
  WATT2_ATLAS_PARAM_COUNT,
  type Branch,
  type FastFourBarSweepOut,
  type FourBarAtlasData,
  type MechanismAtlasData,
  type MechanismConfig,
  type MechanismType,
  type OpenAtlasData,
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
  /** Length = count * 17: Tier-1 curvature-budget descriptors for open-target matching */
  openDescriptors: Uint8Array;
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
  const openDescriptors = new Uint8Array(targetCount * OPEN_ENTRY_BYTES);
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
      computeCurveCurvatureDescriptor(
        scratch.resX,
        scratch.resY,
        n,
        true,
        openDescriptors,
        count * OPEN_ENTRY_BYTES,
      );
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
    openDescriptors: openDescriptors.subarray(0, count * OPEN_ENTRY_BYTES),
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
  const openDescriptors = new Uint8Array(targetCount * OPEN_ENTRY_BYTES);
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
      computeCurveCurvatureDescriptor(
        scratch.resX,
        scratch.resY,
        n,
        true,
        openDescriptors,
        count * OPEN_ENTRY_BYTES,
      );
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
    openDescriptors: openDescriptors.subarray(0, count * OPEN_ENTRY_BYTES),
  };
}

export function generateWatt2AtlasChunk(options: GenerateAtlasOptions): GeneratedAtlasChunk {
  return generateSixBarAtlasChunk('watt2', options);
}

export function generateStephenson3AtlasChunk(options: GenerateAtlasOptions): GeneratedAtlasChunk {
  return generateSixBarAtlasChunk('stephenson3', options);
}

/**
 * General normalized 6-bar atlas generator for v2.4 catalogue types
 * (watt1, watt1Ternary, watt2Ternary, stephenson1, stephenson2A, stephenson2B, stephenson3B).
 * Ground O2=(0,0), O4=(1,0). For iterative triad types, samples valid initial poses at theta=0
 * to derive exact link lengths for high 360-degree full-rotation yield.
 */
export function generateCatalogueSixBarAtlasChunk(
  mechanismType: MechanismType,
  options: GenerateAtlasOptions,
): GeneratedAtlasChunk {
  const targetCount = options.targetCount;
  const dedupeL2Sq = (options.dedupeL2 ?? 8) ** 2;
  const rng = new SeededRNG(options.seed);

  const n = 128;
  const sweepSamples = 96;
  const plan = getFFTPlan(n);
  const scratch = createErrorScratch(n, sweepSamples);
  const paramCount = SIXBAR_ATLAS_PARAM_COUNT;

  const signatures = new Uint8Array(targetCount * SIGNATURE_DIM);
  const params = new Float32Array(targetCount * paramCount);
  const branches = new Int8Array(targetCount);
  const openDescriptors = new Uint8Array(targetCount * OPEN_ENTRY_BYTES);
  const sigBuf = new Uint8Array(SIGNATURE_DIM);
  const buckets = new Map<number, number[]>();

  let count = 0;
  let attempts = 0;
  const maxAttempts = targetCount * 60;

  while (count < targetCount && attempts < maxAttempts) {
    attempts++;
    const b1: Branch = rng.next() < 0.5 ? 1 : -1;
    const b2: Branch = rng.next() < 0.5 ? 1 : -1;

    let mech: MechanismConfig;
    let pRow: number[];

    if (mechanismType === 'watt1' || mechanismType === 'stephenson1') {
      const a = 0.14 + rng.next() * 0.28;
      const c = 0.55 + rng.next() * 0.85;
      const b = Math.max(0.55, Math.abs(1 - c) + a + 0.1 + rng.next() * 0.8);
      if (!isFourBarCrankGrashofFast(1, a, b, c)) continue;
      const cu = (rng.next() - 0.2) * 0.9;
      const cv = (rng.next() - 0.5) * 0.9;
      const eu = (rng.next() - 0.2) * 0.9;
      const ev = (rng.next() - 0.5) * 0.9;
      const e = 0.65 + rng.next() * 1.1;
      const f = 0.65 + rng.next() * 1.1;
      const pu = (rng.next() - 0.2) * 1.2;
      const pv = (rng.next() - 0.5) * 1.2;
      pRow = [a, b, c, cu, cv, eu, ev, e, f, pu, pv];
      mech =
        mechanismType === 'watt1'
          ? {
              type: 'watt1',
              params: { O2: [0, 0], O4: [1, 0], a, b, c, C: [cu, cv], E: [eu, ev], e, f, P: [pu, pv], branches: [b1, b2], theta0: 0 },
            }
          : {
              type: 'stephenson1',
              params: { O2: [0, 0], O4: [1, 0], a, b, c, C: [cu, cv], E: [eu, ev], e, f, P: [pu, pv], branches: [b1, b2], theta0: 0 },
            };
    } else if (mechanismType === 'watt1Ternary') {
      const c = 0.14 + rng.next() * 0.28;
      const a = 0.55 + rng.next() * 0.85;
      const b = Math.max(0.55, Math.abs(1 - a) + c + 0.1 + rng.next() * 0.8);
      if (!isFourBarCrankGrashofFast(1, c, b, a)) continue;
      const cu = (rng.next() - 0.2) * 0.9;
      const cv = (rng.next() - 0.5) * 0.9;
      const eu = (rng.next() - 0.2) * 0.45;
      const ev = (rng.next() - 0.5) * 0.45;
      const e = 0.65 + rng.next() * 1.1;
      const f = 0.65 + rng.next() * 1.1;
      const pu = (rng.next() - 0.2) * 1.2;
      const pv = (rng.next() - 0.5) * 1.2;
      pRow = [a, b, c, cu, cv, eu, ev, e, f, pu, pv];
      mech = {
        type: 'watt1Ternary',
        params: { O2: [0, 0], O4: [1, 0], a, b, c, C: [cu, cv], E: [eu, ev], e, f, P: [pu, pv], branches: [b1, b2], theta0: 0 },
      };
    } else if (mechanismType === 'watt2Ternary') {
      const o6x = 1.6 + rng.next() * 0.9;
      const o6y = (rng.next() - 0.5) * 0.6;
      const c = 0.14 + rng.next() * 0.26;
      const a = 0.55 + rng.next() * 0.85;
      const b = Math.max(0.55, Math.abs(1 - a) + c + 0.1 + rng.next() * 0.8);
      if (!isFourBarCrankGrashofFast(1, c, b, a)) continue;
      const eu = (rng.next() - 0.5) * 0.5;
      const ev = (rng.next() - 0.5) * 0.5;
      const e = 0.65 + rng.next() * 1.1;
      const f = 0.65 + rng.next() * 1.1;
      const pu = (rng.next() - 0.2) * 1.2;
      const pv = (rng.next() - 0.5) * 1.2;
      pRow = [o6x, o6y, a, b, c, eu, ev, e, f, pu, pv];
      mech = {
        type: 'watt2Ternary',
        params: { O2: [0, 0], O4: [1, 0], O6: [o6x, o6y], a, b, c, E: [eu, ev], e, f, P: [pu, pv], branches: [b1, b2], theta0: 0 },
      };
    } else if (mechanismType === 'stephenson2A') {
      // Sample exact valid pose at theta=0 with small ternary crank at O2=(0,0) and O4=(1,0)
      const a = 0.1 + rng.next() * 0.14;
      const cu = (rng.next() - 0.3) * 0.2;
      const cv = 0.08 + rng.next() * 0.14;
      const bx = 0.35 + rng.next() * 0.45;
      const by = 0.55 + rng.next() * 0.55;
      const dx = 0.8 + rng.next() * 0.45;
      const dy = 0.25 + rng.next() * 0.45;
      const b = Math.hypot(bx - a, by);
      const c = Math.hypot(dx - cu, dy - cv);
      const d2 = Math.hypot(dx - bx, dy - by);
      if (d2 < 0.25) continue;
      const eu = 0.2 * d2 + rng.next() * 0.5 * d2;
      const ev = -(0.2 + rng.next() * 0.4) * d2;
      const ux = (dx - bx) / d2;
      const uy = (dy - by) / d2;
      const exW = bx + eu * ux - ev * uy;
      const eyW = by + eu * uy + ev * ux;
      const f = Math.hypot(exW - 1, eyW);
      if (f < 0.35) continue;
      const pu = (rng.next() - 0.2) * d2 * 1.4;
      const pv = (rng.next() - 0.5) * d2 * 1.4;
      pRow = [a, b, c, cu, cv, eu, ev, d2, f, pu, pv];
      mech = {
        type: 'stephenson2A',
        params: {
          O2: [0, 0], O4: [1, 0], a, C: [cu, cv], b, c, d2, E: [eu, ev], f, P: [pu, pv], theta0: 0,
          assemblySeed: { B: [bx, by], D: [dx, dy] },
        },
      };
    } else if (mechanismType === 'stephenson2B') {
      const a = 0.1 + rng.next() * 0.14;
      const ax = 1 + a;
      const bx = (rng.next() - 0.5) * 0.3;
      const by = 0.5 + rng.next() * 0.4;
      const b = Math.hypot(bx, by);
      const cu = 0.3 * b + rng.next() * 0.4 * b;
      const cv = -(0.25 + rng.next() * 0.35) * b;
      const ubx = bx / b;
      const uby = by / b;
      const cxW = cu * ubx - cv * uby;
      const cyW = cu * uby + cv * ubx;
      const dx = 0.55 + rng.next() * 0.35;
      const dy = 0.5 + rng.next() * 0.4;
      const d2 = Math.hypot(dx - ax, dy);
      if (d2 < 0.3) continue;
      const eu = 0.3 * d2 + rng.next() * 0.4 * d2;
      const ev = (0.15 + rng.next() * 0.3) * d2;
      const udx = (dx - ax) / d2;
      const udy = dy / d2;
      const exW = ax + eu * udx - ev * udy;
      const eyW = eu * udy + ev * udx;
      const c = Math.hypot(dx - bx, dy - by);
      const e = Math.hypot(exW - cxW, eyW - cyW);
      if (c < 0.25 || e < 0.25) continue;
      const pu = (rng.next() - 0.2) * d2 * 1.2;
      const pv = (rng.next() - 0.5) * d2 * 1.2;
      pRow = [a, b, d2, cu, cv, eu, ev, c, e, pu, pv];
      mech = {
        type: 'stephenson2B',
        params: {
          O2: [0, 0], O4: [1, 0], a, b, C: [cu, cv], d2, E: [eu, ev], c, e, P: [pu, pv], theta0: 0,
          assemblySeed: { B: [bx, by], D: [dx, dy] },
        },
      };
    } else {
      // stephenson3B
      const o6x = 1.65 + rng.next() * 0.7;
      const o6y = (rng.next() - 0.5) * 0.4;
      const f = 0.12 + rng.next() * 0.14;
      const dxW = o6x + f;
      const dyW = o6y;
      const ax = (rng.next() - 0.5) * 0.25;
      const ay = 0.6 + rng.next() * 0.35;
      const bx = 1 + (rng.next() - 0.5) * 0.25;
      const by = 0.6 + rng.next() * 0.35;
      const a = Math.hypot(ax, ay);
      const c = Math.hypot(bx - 1, by);
      const b = Math.hypot(bx - ax, by - ay);
      const cu = 0.3 * b + rng.next() * 0.4 * b;
      const cv = 0.25 * b + rng.next() * 0.35 * b;
      const ux = (bx - ax) / b;
      const uy = (by - ay) / b;
      const cxW = ax + cu * ux - cv * uy;
      const cyW = ay + cu * uy + cv * ux;
      const d2 = Math.hypot(dxW - cxW, dyW - cyW);
      if (d2 < 0.4) continue;
      const pu = (rng.next() - 0.1) * d2 * 0.9;
      const pv = (rng.next() - 0.5) * d2 * 0.7;
      pRow = [o6x, o6y, a, b, c, cu, cv, d2, f, pu, pv];
      mech = {
        type: 'stephenson3B',
        params: {
          O2: [0, 0], O4: [1, 0], O6: [o6x, o6y], a, b, c, C: [cu, cv], d2, f, P: [pu, pv], theta0: 0,
          assemblySeed: { A: [ax, ay], B: [bx, by] },
        },
      };
    }

    const sweep = sweepMechanism(mech, { numSamples: sweepSamples, mode: 'crank' });
    if (!sweep.isClosedCircuit) continue;

    // Reject degenerate tiny curves
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < sweepSamples; i++) {
      const x = sweep.px[i]!;
      const y = sweep.py[i]!;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    if (Math.hypot(maxX - minX, maxY - minY) < 0.05) continue;

    resampleFloat64CurveArcLength(
      sweep.px,
      sweep.py,
      sweepSamples,
      n,
      true,
      scratch.resX,
      scratch.resY,
      scratch.cumLen,
    );

    let mx = 0, my = 0;
    for (let i = 0; i < n; i++) {
      mx += scratch.resX[i]!;
      my += scratch.resY[i]!;
    }
    mx /= n;
    my /= n;
    for (let i = 0; i < n; i++) {
      scratch.wRe[i] = scratch.resX[i]! - mx;
      scratch.wIm[i] = scratch.resY[i]! - my;
    }
    fftInPlace(scratch.wRe, scratch.wIm, plan, false);
    computeShapeSignatureFromSpectrum(scratch.wRe, scratch.wIm, sigBuf, false);

    const key = makeBucketKey(sigBuf);
    if (isDuplicateSignature(buckets, key, signatures, sigBuf, dedupeL2Sq)) continue;

    const sigOff = count * SIGNATURE_DIM;
    signatures.set(sigBuf, sigOff);
    computeCurveCurvatureDescriptor(
      scratch.resX,
      scratch.resY,
      n,
      true,
      openDescriptors,
      count * OPEN_ENTRY_BYTES,
    );
    const pOff = count * paramCount;
    for (let j = 0; j < paramCount; j++) {
      params[pOff + j] = pRow[j]!;
    }
    branches[count] = packTwoBranches(b1, b2);

    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = [];
      buckets.set(key, bucket);
    }
    bucket.push(count);
    count++;
  }

  return {
    mechanismType,
    count,
    signatures: count === targetCount ? signatures : signatures.slice(0, count * SIGNATURE_DIM),
    params: count === targetCount ? params : params.slice(0, count * paramCount),
    branches: count === targetCount ? branches : branches.slice(0, count),
    openDescriptors:
      count === targetCount ? openDescriptors : openDescriptors.slice(0, count * OPEN_ENTRY_BYTES),
  };
}

export function generateMechanismAtlasChunk(
  mechanismType: MechanismType,
  options: GenerateAtlasOptions,
): GeneratedAtlasChunk {
  if (mechanismType === 'fourbar') return generateFourBarAtlasChunk(options);
  if (mechanismType === 'watt2') return generateWatt2AtlasChunk(options);
  if (mechanismType === 'stephenson3') return generateStephenson3AtlasChunk(options);
  return generateCatalogueSixBarAtlasChunk(mechanismType, options);
}

/**
 * Convenience helper to generate an in-memory MechanismAtlasData + OpenAtlasData (e.g. for tests).
 */
export function buildMechanismAtlasInMemory(
  mechanismType: MechanismType,
  options: GenerateAtlasOptions,
): {
  data: MechanismAtlasData;
  binary: Uint8Array;
  openData: OpenAtlasData;
  openBinary: Uint8Array;
} {
  const chunk = generateMechanismAtlasChunk(mechanismType, options);
  const binary = encodeMechanismAtlasBinary(
    mechanismType,
    chunk.signatures,
    chunk.params,
    chunk.branches,
    options.seed,
  );
  const openBinary = encodeOpenAtlasBinary(
    mechanismType,
    chunk.openDescriptors,
    chunk.count,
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
    openData: {
      version: 1,
      mechanismType,
      seed: options.seed,
      count: chunk.count,
      entryBytes: OPEN_ENTRY_BYTES,
      descriptors: chunk.openDescriptors,
    },
    openBinary,
  };
}

/**
 * Backward-compatible 4-bar in-memory atlas builder.
 */
export function buildFourBarAtlasInMemory(options: GenerateAtlasOptions): {
  data: FourBarAtlasData;
  binary: Uint8Array;
  openData: OpenAtlasData;
  openBinary: Uint8Array;
} {
  const chunk = generateFourBarAtlasChunk(options);
  const binary = encodeFourBarAtlasBinary(
    chunk.signatures,
    chunk.params,
    chunk.branches,
    options.seed,
  );
  const openBinary = encodeOpenAtlasBinary(
    'fourbar',
    chunk.openDescriptors,
    chunk.count,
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
    openData: {
      version: 1,
      mechanismType: 'fourbar',
      seed: options.seed,
      count: chunk.count,
      entryBytes: OPEN_ENTRY_BYTES,
      descriptors: chunk.openDescriptors,
    },
    openBinary,
  };
}
