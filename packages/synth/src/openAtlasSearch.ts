import {
  circularCrossCorrelationFromSpectra,
  computeCurveCurvatureDescriptor,
  computeTurningFunction,
  createErrorScratch,
  fftInPlace,
  FOURBAR_ATLAS_PARAM_COUNT,
  getFFTPlan,
  OPEN_ENTRY_BYTES,
  OPEN_HIST_BINS,
  resampleFloat64CurveArcLength,
  SIXBAR_ATLAS_PARAM_COUNT,
  STEPHENSON3_ATLAS_PARAM_COUNT,
  sweepFourBarFast,
  sweepMechanism,
  sweepStephenson3Fast,
  sweepWatt2Fast,
  transformMechanism,
  TWO_PI,
  unpackTwoBranches,
  WATT2_ATLAS_PARAM_COUNT,
  type Branch,
  type FastFourBarSweepOut,
  type FourBarAtlasData,
  type FourBarParams,
  type MechanismAtlasData,
  type MechanismConfig,
  type OpenAtlasData,
  type ResampledTarget,
  type Stephenson3Params,
  type TargetPath,
  type Watt2Params,
} from '@linkage-studio/core';
import type { AtlasSeed } from './atlas.js';
import { mechanismToVector } from './constraints.js';
import {
  createEmptyFitness,
  isBetterDeb,
  MechanismEvaluator,
} from './fitness.js';

export interface OpenAtlasSearchOptions {
  /** Number of curves kept after Tier 1 coarse curvature filter (spec: 2000) */
  tier1TopK?: number;
  /** Number of (curve, window) pairs kept after Tier 2 FFT turning match (spec: 200) */
  tier2TopMatches?: number;
  /** Maximum evaluated seeds returned to Stage 2 (spec: 200) */
  maxSeeds?: number;
  /** Optional raw TargetPath (used to detect timed open targets) */
  rawTarget?: TargetPath | null;
  /** Optional stage progress callback */
  onStage?: (stage: 'tier1' | 'tier2') => void;
}

export interface OpenAtlasTimingStats {
  tier1Ms: number;
  tier2Ms: number;
  tier1Count: number;
  tier2Matches: number;
  seedsReturned: number;
  timedWindowUsed: boolean;
}

const RESAMPLE_M = 128;
const FFT_N = RESAMPLE_M * 2; // 256 (exact linear correlation for M offsets, L <= M)
const WINDOW_STEPS = 12;

function normalizeAtlas(atlas: MechanismAtlasData | FourBarAtlasData): MechanismAtlasData {
  if ('mechanismType' in atlas) return atlas;
  return {
    version: atlas.version,
    mechanismType: 'fourbar',
    seed: atlas.seed,
    count: atlas.count,
    sigDim: atlas.sigDim,
    paramCount: FOURBAR_ATLAS_PARAM_COUNT,
    signatures: atlas.signatures,
    params: atlas.params,
    branches: atlas.branches,
  };
}

/**
 * Tier 1 — Coarse curvature-budget filter over the precomputed 17-byte-per-entry open atlas.
 * A sub-arc cannot turn more, or bend more sharply, than its parent closed curve.
 * Runs in < 10 ms for 150k entries and keeps the top K (default 2000) curves.
 */
export function filterOpenAtlasTier1(
  openAtlas: OpenAtlasData,
  target: ResampledTarget,
  topK = 2000,
): Int32Array {
  const count = openAtlas.count;
  if (count === 0) return new Int32Array(0);

  const targetDesc = new Uint8Array(OPEN_ENTRY_BYTES);
  computeCurveCurvatureDescriptor(target.x, target.y, target.n, false, targetDesc, 0);

  const targetFlat = targetDesc[0]!;
  const targetTotal = targetDesc[16]!;
  const isNearStraight = targetTotal <= 6; // ~0.59 rad total turning

  // Upper-tail cumulative turning for target bins 1..15
  const tCum = new Int32Array(OPEN_HIST_BINS);
  let acc = 0;
  for (let b = OPEN_HIST_BINS - 1; b >= 1; b--) {
    acc += targetDesc[b]!;
    tCum[b] = acc;
  }

  const k = Math.min(topK, count);
  const heapScore = new Float32Array(k);
  const heapIdx = new Int32Array(k);
  let heapSize = 0;
  const desc = openAtlas.descriptors;

  const t1 = tCum[1]!, t2 = tCum[2]!, t3 = tCum[3]!, t4 = tCum[4]!, t5 = tCum[5]!;
  const t6 = tCum[6]!, t7 = tCum[7]!, t8 = tCum[8]!, t9 = tCum[9]!, t10 = tCum[10]!;
  const t11 = tCum[11]!, t12 = tCum[12]!, t13 = tCum[13]!, t14 = tCum[14]!, t15 = tCum[15]!;

  for (let i = 0; i < count; i++) {
    const off = i * OPEN_ENTRY_BYTES;
    const candFlat = desc[off]!;
    const candTotal = desc[off + 16]!;

    let score = 0;

    if (isNearStraight) {
      // Straight-line target: reward curves with large low-curvature arc fraction and low total turning
      score = (255 - candFlat) * 2.5 + candTotal * 0.2;
    } else {
      // Total turning budget deficit
      if (targetTotal > candTotal) {
        score += (targetTotal - candTotal) * 6;
      } else {
        // Mild preference for curves without wildly excessive complexity
        const excess = candTotal - targetTotal * 2;
        if (excess > 0) score += excess * 0.08;
      }

      // Upper-tail curvature budget dominance (unrolled for speed)
      let c = desc[off + 15]!;
      if (t15 > c) score += (t15 - c) * 3;
      c += desc[off + 14]!;
      if (t14 > c) score += (t14 - c) * 3;
      c += desc[off + 13]!;
      if (t13 > c) score += (t13 - c) * 3;
      c += desc[off + 12]!;
      if (t12 > c) score += (t12 - c) * 3;
      c += desc[off + 11]!;
      if (t11 > c) score += (t11 - c) * 3;
      c += desc[off + 10]!;
      if (t10 > c) score += (t10 - c) * 3;
      c += desc[off + 9]!;
      if (t9 > c) score += (t9 - c) * 3;
      c += desc[off + 8]!;
      if (t8 > c) score += (t8 - c) * 3;
      c += desc[off + 7]!;
      if (t7 > c) score += (t7 - c) * 3;
      c += desc[off + 6]!;
      if (t6 > c) score += (t6 - c) * 3;
      c += desc[off + 5]!;
      if (t5 > c) score += (t5 - c) * 3;
      c += desc[off + 4]!;
      if (t4 > c) score += (t4 - c) * 3;
      c += desc[off + 3]!;
      if (t3 > c) score += (t3 - c) * 3;
      c += desc[off + 2]!;
      if (t2 > c) score += (t2 - c) * 3;
      c += desc[off + 1]!;
      if (t1 > c) score += (t1 - c) * 3;

      // Flat-section check (helps J-hooks / straight-plus-bend strokes)
      if (targetFlat > 60 && candFlat < targetFlat * 0.35) {
        score += (targetFlat * 0.35 - candFlat) * 1.2;
      }
    }

    if (heapSize < k) {
      let cur = heapSize++;
      heapScore[cur] = score;
      heapIdx[cur] = i;
      while (cur > 0) {
        const parent = (cur - 1) >>> 1;
        if (heapScore[parent]! >= heapScore[cur]!) break;
        const ts = heapScore[parent]!;
        const ti = heapIdx[parent]!;
        heapScore[parent] = heapScore[cur]!;
        heapIdx[parent] = heapIdx[cur]!;
        heapScore[cur] = ts;
        heapIdx[cur] = ti;
        cur = parent;
      }
    } else if (score < heapScore[0]!) {
      heapScore[0] = score;
      heapIdx[0] = i;
      let cur = 0;
      for (;;) {
        const left = (cur << 1) + 1;
        if (left >= k) break;
        const right = left + 1;
        let largest = left;
        if (right < k && heapScore[right]! > heapScore[left]!) {
          largest = right;
        }
        if (heapScore[cur]! >= heapScore[largest]!) break;
        const ts = heapScore[cur]!;
        const ti = heapIdx[cur]!;
        heapScore[cur] = heapScore[largest]!;
        heapIdx[cur] = heapIdx[largest]!;
        heapScore[largest] = ts;
        heapIdx[largest] = ti;
        cur = largest;
      }
    }
  }

  return heapIdx.subarray(0, heapSize);
}

interface SweptAtlasEntry {
  baseMech: MechanismConfig;
  branches: Branch[];
}

function sweepAtlasEntry(
  atlas: MechanismAtlasData,
  idx: number,
  sweepPx: Float64Array,
  sweepPy: Float64Array,
  sweepCount: number,
  sweepOut: FastFourBarSweepOut,
): SweptAtlasEntry | null {
  const mechType = atlas.mechanismType;
  const paramsArr = atlas.params;
  const branchesArr = atlas.branches;

  if (mechType === 'fourbar') {
    const pOff = idx * FOURBAR_ATLAS_PARAM_COUNT;
    const a = paramsArr[pOff]!;
    const b = paramsArr[pOff + 1]!;
    const c = paramsArr[pOff + 2]!;
    const pu = paramsArr[pOff + 3]!;
    const pv = paramsArr[pOff + 4]!;
    const branch = (branchesArr[idx]! >= 0 ? 1 : -1) as Branch;
    const ok = sweepFourBarFast(
      0, 0, 1, 0, a, b, c, pu, pv, branch,
      sweepCount, sweepPx, sweepPy, sweepOut, true,
    );
    if (!ok) return null;
    const p: FourBarParams = {
      O2: [0, 0], O4: [1, 0], a, b, c, P: [pu, pv], branch, theta0: 0,
    };
    return { baseMech: { type: 'fourbar', params: p }, branches: [branch] };
  }

  if (mechType === 'watt2') {
    const pOff = idx * WATT2_ATLAS_PARAM_COUNT;
    const o6x = paramsArr[pOff]!;
    const o6y = paramsArr[pOff + 1]!;
    const a = paramsArr[pOff + 2]!;
    const b = paramsArr[pOff + 3]!;
    const c = paramsArr[pOff + 4]!;
    const eu = paramsArr[pOff + 5]!;
    const ev = paramsArr[pOff + 6]!;
    const e = paramsArr[pOff + 7]!;
    const f = paramsArr[pOff + 8]!;
    const pu = paramsArr[pOff + 9]!;
    const pv = paramsArr[pOff + 10]!;
    const [b1, b2] = unpackTwoBranches(branchesArr[idx]!);
    const ok = sweepWatt2Fast(
      0, 0, 1, 0, o6x, o6y, a, b, c, eu, ev, e, f, pu, pv, b1, b2,
      sweepCount, sweepPx, sweepPy, sweepOut, true,
    );
    if (!ok) return null;
    const p: Watt2Params = {
      O2: [0, 0], O4: [1, 0], O6: [o6x, o6y],
      a, b, c, E: [eu, ev], e, f, P: [pu, pv], branches: [b1, b2], theta0: 0,
    };
    return { baseMech: { type: 'watt2', params: p }, branches: [b1, b2] };
  }

  if (mechType === 'stephenson3') {
    const pOff = idx * STEPHENSON3_ATLAS_PARAM_COUNT;
    const o6x = paramsArr[pOff]!;
    const o6y = paramsArr[pOff + 1]!;
    const a = paramsArr[pOff + 2]!;
    const b = paramsArr[pOff + 3]!;
    const c = paramsArr[pOff + 4]!;
    const cu = paramsArr[pOff + 5]!;
    const cv = paramsArr[pOff + 6]!;
    const d2 = paramsArr[pOff + 7]!;
    const f = paramsArr[pOff + 8]!;
    const pu = paramsArr[pOff + 9]!;
    const pv = paramsArr[pOff + 10]!;
    const [b1, b2] = unpackTwoBranches(branchesArr[idx]!);
    const ok = sweepStephenson3Fast(
      0, 0, 1, 0, o6x, o6y, a, b, c, cu, cv, d2, f, pu, pv, b1, b2,
      sweepCount, sweepPx, sweepPy, sweepOut, true,
    );
    if (!ok) return null;
    const p: Stephenson3Params = {
      O2: [0, 0], O4: [1, 0], O6: [o6x, o6y],
      a, b, c, C: [cu, cv], d2, f, P: [pu, pv], branches: [b1, b2], theta0: 0,
    };
    return { baseMech: { type: 'stephenson3', params: p }, branches: [b1, b2] };
  }

  // Remaining 6-bar catalogue types
  const pOff = idx * SIXBAR_ATLAS_PARAM_COUNT;
  const p0 = paramsArr[pOff]!;
  const p1 = paramsArr[pOff + 1]!;
  const p2 = paramsArr[pOff + 2]!;
  const p3 = paramsArr[pOff + 3]!;
  const p4 = paramsArr[pOff + 4]!;
  const p5 = paramsArr[pOff + 5]!;
  const p6 = paramsArr[pOff + 6]!;
  const p7 = paramsArr[pOff + 7]!;
  const p8 = paramsArr[pOff + 8]!;
  const p9 = paramsArr[pOff + 9]!;
  const p10 = paramsArr[pOff + 10]!;
  const [b1, b2] = unpackTwoBranches(branchesArr[idx]!);

  let baseMech: MechanismConfig;
  let branches: Branch[];
  if (mechType === 'watt1') {
    baseMech = { type: 'watt1', params: { O2: [0, 0], O4: [1, 0], a: p0, b: p1, c: p2, C: [p3, p4], E: [p5, p6], e: p7, f: p8, P: [p9, p10], branches: [b1, b2], theta0: 0 } };
    branches = [b1, b2];
  } else if (mechType === 'watt1Ternary') {
    baseMech = { type: 'watt1Ternary', params: { O2: [0, 0], O4: [1, 0], a: p0, b: p1, c: p2, C: [p3, p4], E: [p5, p6], e: p7, f: p8, P: [p9, p10], branches: [b1, b2], theta0: 0 } };
    branches = [b1, b2];
  } else if (mechType === 'watt2Ternary') {
    baseMech = { type: 'watt2Ternary', params: { O2: [0, 0], O4: [1, 0], O6: [p0, p1], a: p2, b: p3, c: p4, E: [p5, p6], e: p7, f: p8, P: [p9, p10], branches: [b1, b2], theta0: 0 } };
    branches = [b1, b2];
  } else if (mechType === 'stephenson1') {
    baseMech = { type: 'stephenson1', params: { O2: [0, 0], O4: [1, 0], a: p0, b: p1, c: p2, C: [p3, p4], E: [p5, p6], e: p7, f: p8, P: [p9, p10], branches: [b1, b2], theta0: 0 } };
    branches = [b1, b2];
  } else if (mechType === 'stephenson2A') {
    baseMech = { type: 'stephenson2A', params: { O2: [0, 0], O4: [1, 0], a: p0, b: p1, c: p2, C: [p3, p4], E: [p5, p6], d2: p7, f: p8, P: [p9, p10], theta0: 0 } };
    branches = [1];
  } else if (mechType === 'stephenson2B') {
    baseMech = { type: 'stephenson2B', params: { O2: [0, 0], O4: [1, 0], a: p0, b: p1, d2: p2, C: [p3, p4], E: [p5, p6], c: p7, e: p8, P: [p9, p10], theta0: 0 } };
    branches = [1];
  } else if (mechType === 'stephenson3B') {
    baseMech = { type: 'stephenson3B', params: { O2: [0, 0], O4: [1, 0], O6: [p0, p1], a: p2, b: p3, c: p4, C: [p5, p6], d2: p7, f: p8, P: [p9, p10], theta0: 0 } };
    branches = [1];
  } else {
    return null;
  }

  const sw = sweepMechanism(baseMech, { numSamples: sweepCount, mode: 'crank' });
  if (!sw.isClosedCircuit) return null;
  sweepPx.set(sw.px);
  sweepPy.set(sw.py);
  return { baseMech, branches };
}

/**
 * Determine if the open target carries >= 2 timing marks and compute the fixed
 * crank-angle window length (in samples out of RESAMPLE_M).
 */
function detectTimedCrankWindowLength(rawTarget?: TargetPath | null): number | null {
  if (!rawTarget || !rawTarget.timing || rawTarget.timing.length < 2) return null;
  const ptsLen = Math.max(2, rawTarget.points.length);
  const marks = [...rawTarget.timing]
    .filter((m) => Number.isFinite(m.theta) && m.index >= 0 && m.index < ptsLen)
    .sort((a, b) => a.index - b.index);
  if (marks.length < 2) return null;

  const first = marks[0]!;
  const last = marks[marks.length - 1]!;
  const indexFrac = Math.max(0.05, (last.index - first.index) / (ptsLen - 1));
  let degSpan = Math.abs(last.theta - first.theta);
  if (degSpan <= 1e-3) return null;
  if (degSpan > 360) degSpan = degSpan % 360;
  // Extrapolate crank span across full open target
  const fullDegSpan = Math.min(340, Math.max(15, degSpan / indexFrac));
  const winLen = Math.round((fullDegSpan / 360) * RESAMPLE_M);
  return Math.max(6, Math.min(RESAMPLE_M - 2, winLen));
}

interface PrecomputedWindowTemplate {
  windowLen: number;
  energy: number;
  fwdRe: Float64Array;
  fwdIm: Float64Array;
  revRe: Float64Array;
  revIm: Float64Array;
}

function buildWindowTemplates(
  targetTheta: Float64Array,
  targetN: number,
  windowLengths: number[],
): PrecomputedWindowTemplate[] {
  const plan = getFFTPlan(FFT_N);
  const templates: PrecomputedWindowTemplate[] = [];

  for (const L of windowLengths) {
    const tL = new Float64Array(L);
    let mean = 0;
    const denom = Math.max(1, L - 1);
    for (let j = 0; j < L; j++) {
      const f = (j / denom) * (targetN - 1);
      const i0 = Math.min(targetN - 1, Math.floor(f));
      const i1 = Math.min(targetN - 1, i0 + 1);
      const frac = f - i0;
      const v = targetTheta[i0]! + frac * (targetTheta[i1]! - targetTheta[i0]!);
      tL[j] = v;
      mean += v;
    }
    mean /= L;
    let energy = 0;
    for (let j = 0; j < L; j++) {
      const v = tL[j]! - mean;
      tL[j] = v;
      energy += v * v;
    }

    const fwdRe = new Float64Array(FFT_N);
    const fwdIm = new Float64Array(FFT_N);
    for (let j = 0; j < L; j++) fwdRe[j] = tL[j]!;
    fftInPlace(fwdRe, fwdIm, plan, false);

    const revRe = new Float64Array(FFT_N);
    const revIm = new Float64Array(FFT_N);
    for (let j = 0; j < L; j++) revRe[j] = tL[L - 1 - j]!;
    fftInPlace(revRe, revIm, plan, false);

    templates.push({ windowLen: L, energy, fwdRe, fwdIm, revRe, revIm });
  }

  return templates;
}

interface SubArcCandidate {
  atlasIdx: number;
  startOffset: number;
  windowLen: number;
  reversed: boolean;
  score: number;
}

/**
 * Compute optimal 2D proper similarity transform (scale, rotRad, tx, ty) mapping
 * source curve (srcX, srcY) onto target curve (dstX, dstY) via closed-form Procrustes.
 */
function solveSimilarityProcrustes(
  srcX: Float64Array,
  srcY: Float64Array,
  dstX: Float64Array,
  dstY: Float64Array,
  n: number,
): { scale: number; rotRad: number; tx: number; ty: number } | null {
  let sx = 0;
  let sy = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < n; i++) {
    sx += srcX[i]!;
    sy += srcY[i]!;
    dx += dstX[i]!;
    dy += dstY[i]!;
  }
  sx /= n;
  sy /= n;
  dx /= n;
  dy /= n;

  let a = 0;
  let b = 0;
  let denom = 0;
  for (let i = 0; i < n; i++) {
    const px = srcX[i]! - sx;
    const py = srcY[i]! - sy;
    const qx = dstX[i]! - dx;
    const qy = dstY[i]! - dy;
    a += px * qx + py * qy;
    b += px * qy - py * qx;
    denom += px * px + py * py;
  }
  if (denom <= 1e-12) return null;

  const mag = Math.hypot(a, b);
  const scale = mag / denom;
  if (!Number.isFinite(scale) || scale <= 1e-4 || scale > 1e5) return null;

  const rotRad = Math.atan2(b, a);
  const cosR = Math.cos(rotRad);
  const sinR = Math.sin(rotRad);
  const tx = dx - scale * (cosR * sx - sinR * sy);
  const ty = dy - scale * (sinR * sx + cosR * sy);
  return { scale, rotRad, tx, ty };
}

/**
 * Two-tier open-target atlas seeding:
 * - Tier 1: Coarse curvature-budget filter over all entries -> top 2000 curves (< 10 ms).
 * - Tier 2: Regenerate top 2000 curves (256 samples), compare turning function across 12
 *   window lengths (10-90% perimeter; or 1 fixed crank-angle window for timed open targets)
 *   in both directions via FFT cross-correlation -> top 200 (curve, window) pairs ->
 *   Procrustes alignment + constraint evaluation -> sorted AtlasSeed[] (< 1.5 s).
 */
export function lookupOpenAtlasSeeds(
  rawAtlas: MechanismAtlasData | FourBarAtlasData,
  openAtlas: OpenAtlasData,
  target: ResampledTarget,
  evaluator: MechanismEvaluator,
  options: OpenAtlasSearchOptions = {},
  statsOut?: OpenAtlasTimingStats,
): AtlasSeed[] {
  const atlas = normalizeAtlas(rawAtlas);
  if (target.closed || atlas.count === 0 || openAtlas.count !== atlas.count) return [];
  if (atlas.mechanismType !== evaluator.mechanismType || openAtlas.mechanismType !== atlas.mechanismType) {
    return [];
  }

  const tier1TopK = options.tier1TopK ?? 2000;
  const tier2TopMatches = options.tier2TopMatches ?? 200;
  const maxSeeds = options.maxSeeds ?? 200;

  // --- Tier 1 ---
  options.onStage?.('tier1');
  const t1Start = performance.now();
  const topIndices = filterOpenAtlasTier1(openAtlas, target, tier1TopK);
  const tier1Ms = performance.now() - t1Start;

  if (topIndices.length === 0) return [];

  // --- Tier 2 ---
  options.onStage?.('tier2');
  const t2Start = performance.now();

  const targetTheta = new Float64Array(target.n);
  computeTurningFunction(target.x, target.y, target.n, false, targetTheta);

  const timedWinLen = detectTimedCrankWindowLength(options.rawTarget);
  const windowLengths: number[] = [];
  if (timedWinLen !== null) {
    windowLengths.push(timedWinLen);
  } else {
    for (let w = 0; w < WINDOW_STEPS; w++) {
      const frac = 0.1 + (0.8 * w) / (WINDOW_STEPS - 1);
      windowLengths.push(Math.max(8, Math.min(RESAMPLE_M - 2, Math.round(RESAMPLE_M * frac))));
    }
  }

  const templates = buildWindowTemplates(targetTheta, target.n, windowLengths);
  const plan256 = getFFTPlan(FFT_N);
  const scratch = createErrorScratch(RESAMPLE_M, 256);
  const sweepOut: FastFourBarSweepOut = {
    assembled: false,
    assembledCount: 0,
    minMu: 0,
    minX: 0,
    maxX: 0,
    minY: 0,
    maxY: 0,
  };

  const candX = new Float64Array(RESAMPLE_M);
  const candY = new Float64Array(RESAMPLE_M);
  const candTheta = new Float64Array(FFT_N);
  const pref1 = new Float64Array(FFT_N + 1);
  const pref2 = new Float64Array(FFT_N + 1);
  const cRe = new Float64Array(FFT_N);
  const cIm = new Float64Array(FFT_N);
  const corrRe = new Float64Array(FFT_N);
  const corrIm = new Float64Array(FFT_N);

  const allowFwd = evaluator.constraints.crankDirection !== 'cw';
  const allowRev = evaluator.constraints.crankDirection !== 'ccw';

  // Bounded max-heap of top Tier 2 (curve, window) matches
  const bestMatches: SubArcCandidate[] = [];
  const pushMatch = (cand: SubArcCandidate) => {
    if (bestMatches.length < tier2TopMatches) {
      bestMatches.push(cand);
      let cur = bestMatches.length - 1;
      while (cur > 0) {
        const parent = (cur - 1) >>> 1;
        if (bestMatches[parent]!.score >= bestMatches[cur]!.score) break;
        const tmp = bestMatches[parent]!;
        bestMatches[parent] = bestMatches[cur]!;
        bestMatches[cur] = tmp;
        cur = parent;
      }
    } else if (cand.score < bestMatches[0]!.score) {
      bestMatches[0] = cand;
      let cur = 0;
      const len = bestMatches.length;
      for (;;) {
        const left = (cur << 1) + 1;
        if (left >= len) break;
        const right = left + 1;
        let largest = left;
        if (right < len && bestMatches[right]!.score > bestMatches[left]!.score) {
          largest = right;
        }
        if (bestMatches[cur]!.score >= bestMatches[largest]!.score) break;
        const tmp = bestMatches[cur]!;
        bestMatches[cur] = bestMatches[largest]!;
        bestMatches[largest] = tmp;
        cur = largest;
      }
    }
  };

  for (let ti = 0; ti < topIndices.length; ti++) {
    const atlasIdx = topIndices[ti]!;
    const entry = sweepAtlasEntry(
      atlas,
      atlasIdx,
      scratch.sweepPx,
      scratch.sweepPy,
      256,
      sweepOut,
    );
    if (!entry) continue;

    if (timedWinLen !== null) {
      // Uniform crank-angle samples (stride 2 from 256 -> 128)
      for (let i = 0; i < RESAMPLE_M; i++) {
        candX[i] = scratch.sweepPx[i << 1]!;
        candY[i] = scratch.sweepPy[i << 1]!;
      }
    } else {
      const arcLen = resampleFloat64CurveArcLength(
        scratch.sweepPx,
        scratch.sweepPy,
        256,
        RESAMPLE_M,
        true,
        candX,
        candY,
        scratch.cumLen,
      );
      if (arcLen <= 1e-6) continue;
    }

    computeTurningFunction(candX, candY, RESAMPLE_M, true, candTheta);

    // Prefix sums of candTheta and candTheta^2 for O(1) window variance
    pref1[0] = 0;
    pref2[0] = 0;
    for (let i = 0; i < FFT_N; i++) {
      const v = candTheta[i]!;
      pref1[i + 1] = pref1[i]! + v;
      pref2[i + 1] = pref2[i]! + v * v;
      cRe[i] = v;
      cIm[i] = 0;
    }
    fftInPlace(cRe, cIm, plan256, false);

    let bestCurveScore = Infinity;
    let bestStart = 0;
    let bestWinLen = windowLengths[0]!;
    let bestRev = false;

    for (let w = 0; w < templates.length; w++) {
      const tpl = templates[w]!;
      const L = tpl.windowLen;
      const invL = 1 / L;
      const energyT = tpl.energy;

      if (allowFwd) {
        circularCrossCorrelationFromSpectra(
          cRe, cIm, tpl.fwdRe, tpl.fwdIm, corrRe, corrIm, plan256,
        );
        for (let s = 0; s < RESAMPLE_M; s++) {
          const sum1 = pref1[s + L]! - pref1[s]!;
          const sum2 = pref2[s + L]! - pref2[s]!;
          const varS = sum2 - sum1 * sum1 * invL;
          const d2 = (varS + energyT - 2 * corrRe[s]!) * invL;
          if (d2 < bestCurveScore) {
            bestCurveScore = d2;
            bestStart = s;
            bestWinLen = L;
            bestRev = false;
          }
        }
      }

      if (allowRev) {
        circularCrossCorrelationFromSpectra(
          cRe, cIm, tpl.revRe, tpl.revIm, corrRe, corrIm, plan256,
        );
        for (let s = 0; s < RESAMPLE_M; s++) {
          const sum1 = pref1[s + L]! - pref1[s]!;
          const sum2 = pref2[s + L]! - pref2[s]!;
          const varS = sum2 - sum1 * sum1 * invL;
          const d2 = (varS + energyT - 2 * corrRe[s]!) * invL;
          if (d2 < bestCurveScore) {
            bestCurveScore = d2;
            bestStart = s;
            bestWinLen = L;
            bestRev = true;
          }
        }
      }
    }

    if (Number.isFinite(bestCurveScore)) {
      pushMatch({
        atlasIdx,
        startOffset: bestStart,
        windowLen: bestWinLen,
        reversed: bestRev,
        score: bestCurveScore,
      });
    }
  }

  bestMatches.sort((a, b) => a.score - b.score);

  // Align top 200 (curve, window) matches via Procrustes and evaluate under active constraints
  const subX = new Float64Array(target.n);
  const subY = new Float64Array(target.n);
  const seeds: AtlasSeed[] = [];

  for (let m = 0; m < bestMatches.length; m++) {
    const match = bestMatches[m]!;
    const entry = sweepAtlasEntry(
      atlas,
      match.atlasIdx,
      scratch.sweepPx,
      scratch.sweepPy,
      256,
      sweepOut,
    );
    if (!entry) continue;

    if (timedWinLen !== null) {
      for (let i = 0; i < RESAMPLE_M; i++) {
        candX[i] = scratch.sweepPx[i << 1]!;
        candY[i] = scratch.sweepPy[i << 1]!;
      }
    } else {
      resampleFloat64CurveArcLength(
        scratch.sweepPx,
        scratch.sweepPy,
        256,
        RESAMPLE_M,
        true,
        candX,
        candY,
        scratch.cumLen,
      );
    }

    // Extract target.n points along [startOffset, startOffset + windowLen] (or reversed)
    const denom = Math.max(1, target.n - 1);
    for (let i = 0; i < target.n; i++) {
      const frac = i / denom;
      const pos = match.reversed
        ? match.startOffset + (1 - frac) * match.windowLen
        : match.startOffset + frac * match.windowLen;
      let i0 = Math.floor(pos);
      const t = pos - i0;
      i0 = ((i0 % RESAMPLE_M) + RESAMPLE_M) % RESAMPLE_M;
      const i1 = (i0 + 1) % RESAMPLE_M;
      subX[i] = candX[i0]! + t * (candX[i1]! - candX[i0]!);
      subY[i] = candY[i0]! + t * (candY[i1]! - candY[i0]!);
    }

    const align = solveSimilarityProcrustes(subX, subY, target.x, target.y, target.n);
    if (!align) continue;

    const aligned = transformMechanism(
      entry.baseMech,
      align.scale,
      align.rotRad,
      align.tx,
      align.ty,
    );
    const vec = mechanismToVector(aligned);
    const fit = createEmptyFitness();
    evaluator.evaluate(vec, entry.branches, fit);

    seeds.push({
      mechanism: aligned,
      vector: vec,
      branches: entry.branches,
      fitness: fit,
    });
  }

  seeds.sort((x, y) =>
    isBetterDeb(x.fitness, y.fitness) ? -1 : isBetterDeb(y.fitness, x.fitness) ? 1 : 0,
  );
  const finalSeeds = seeds.slice(0, maxSeeds);
  const tier2Ms = performance.now() - t2Start;

  if (statsOut) {
    statsOut.tier1Ms = tier1Ms;
    statsOut.tier2Ms = tier2Ms;
    statsOut.tier1Count = topIndices.length;
    statsOut.tier2Matches = bestMatches.length;
    statsOut.seedsReturned = finalSeeds.length;
    statsOut.timedWindowUsed = timedWinLen !== null;
  }

  return finalSeeds;
}

export const OPEN_ATLAS_WINDOW_STEPS = WINDOW_STEPS;
export const OPEN_ATLAS_RESAMPLE_M = RESAMPLE_M;
export const OPEN_ATLAS_TWO_PI = TWO_PI;
