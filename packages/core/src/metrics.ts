import { circularCrossCorrelationFromSpectra, fftInPlace, getFFTPlan } from './fft.js';
import {
  resampleFloat64CurveArcLength,
  type ResampledTarget,
  type TargetPlacement,
} from './target.js';
import type { Bounds2D, Branch, FourBarParams } from './types.js';
import { TWO_PI } from './units.js';

export const SIGNATURE_DIM = 12;

/**
 * Compute a 12-byte Fourier shape signature invariant to position, rotation, scale,
 * and cyclic starting point from an N-point centered curve's FFT spectrum.
 * Harmonics stored: n = +1..+6, then n = -1..-6.
 * If mirrored = true, swaps +n and -n (equivalent to reversing curve traversal direction).
 */
export function computeShapeSignatureFromSpectrum(
  zRe: Float64Array,
  zIm: Float64Array,
  out: Uint8Array,
  mirrored = false,
): void {
  const n = zRe.length;
  // Fundamental magnitude: |Z_{+1}| for normal, |Z_{-1}| for mirrored
  const f1Idx = mirrored ? n - 1 : 1;
  const f1Mag = Math.hypot(zRe[f1Idx]!, zIm[f1Idx]!);
  const fAltIdx = mirrored ? 1 : n - 1;
  const fAltMag = Math.hypot(zRe[fAltIdx]!, zIm[fAltIdx]!);
  const norm = Math.max(f1Mag, fAltMag * 1e-3, 1e-12);

  for (let k = 1; k <= 6; k++) {
    const posIdx = mirrored ? n - k : k;
    const negIdx = mirrored ? k : n - k;

    const rPos = Math.hypot(zRe[posIdx]!, zIm[posIdx]!) / norm;
    const rNeg = Math.hypot(zRe[negIdx]!, zIm[negIdx]!) / norm;

    // Monotonic compression [0, inf) -> [0, 255] so high harmonics never saturate
    out[k - 1] = Math.min(255, Math.round((255 * rPos) / (1 + rPos)));
    out[6 + k - 1] = Math.min(255, Math.round((255 * rNeg) / (1 + rNeg)));
  }
}

/**
 * Compute 12-byte shape signature directly from a ResampledTarget.
 */
export function computeTargetShapeSignature(
  target: ResampledTarget,
  mirrored = false,
): Uint8Array {
  const sig = new Uint8Array(SIGNATURE_DIM);
  computeShapeSignatureFromSpectrum(target.zRe, target.zIm, sig, mirrored);
  return sig;
}

/**
 * Reusable scratch buffers for zero-allocation curve resampling & FFT error evaluation.
 */
export interface ErrorScratch {
  readonly n: number;
  readonly sweepCount: number;
  readonly sweepPx: Float64Array;
  readonly sweepPy: Float64Array;
  readonly cumLen: Float64Array;
  readonly resX: Float64Array;
  readonly resY: Float64Array;
  readonly revX: Float64Array;
  readonly revY: Float64Array;
  readonly wRe: Float64Array;
  readonly wIm: Float64Array;
  readonly corrRe: Float64Array;
  readonly corrIm: Float64Array;
}

export function createErrorScratch(n = 128, sweepCount = 256): ErrorScratch {
  return {
    n,
    sweepCount,
    sweepPx: new Float64Array(sweepCount),
    sweepPy: new Float64Array(sweepCount),
    cumLen: new Float64Array(sweepCount + 1),
    resX: new Float64Array(n),
    resY: new Float64Array(n),
    revX: new Float64Array(n),
    revY: new Float64Array(n),
    wRe: new Float64Array(n),
    wIm: new Float64Array(n),
    corrRe: new Float64Array(n),
    corrIm: new Float64Array(n),
  };
}

export interface ClosedCurveErrorResult {
  rmsMm: number;
  maxMm: number;
  rmsPercent: number;
  shift: number;
  reversed: boolean;
  /** Optimal similarity transform that maps candidate curve -> target */
  scale: number;
  rotRad: number;
  tx: number;
  ty: number;
  /** Optional per-target-point Euclidean deviations in mm (populated when computeDeviations = true) */
  deviations?: Float64Array;
}

/**
 * Evaluate closed untimed fit error between a candidate curve (resX, resY of length target.n)
 * and a preprocessed closed target using FFT circular cross-correlation.
 *
 * When computeDetails = false (Stage 2 hot loop), computes exact RMS via Parseval/FFT
 * without looping over points to compute maxMm or deviations.
 */
export function evaluateClosedCurveError(
  candX: Float64Array,
  candY: Float64Array,
  target: ResampledTarget,
  placement: TargetPlacement,
  scratch: ErrorScratch,
  computeDetails = false,
): ClosedCurveErrorResult {
  const n = target.n;
  const plan = getFFTPlan(n);

  // Compute candidate centroid and energy
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < n; i++) {
    cx += candX[i]!;
    cy += candY[i]!;
  }
  cx /= n;
  cy /= n;

  const freePos = placement.position === 'free';
  const freeRot = placement.rotation === 'free';
  const freeScale = placement.scale === 'free';
  const useCentered = freePos || freeRot || freeScale;

  const refCx = freePos ? cx : target.cx;
  const refCy = freePos ? cy : target.cy;

  let candEnergy = 0;
  for (let i = 0; i < n; i++) {
    const dx = useCentered ? candX[i]! - refCx : candX[i]!;
    const dy = useCentered ? candY[i]! - refCy : candY[i]!;
    candEnergy += dx * dx + dy * dy;
  }

  const targetEnergy = useCentered ? target.centeredEnergy : target.rawEnergy;
  const zRe = useCentered ? target.zRe : target.zRawRe;
  const zIm = useCentered ? target.zIm : target.zRawIm;

  let bestSse = Infinity;
  let bestShift = 0;
  let bestReversed = false;
  let bestScale = 1;
  let bestRot = 0;

  // Forward FFT of candidate curve computed once; reversed direction uses DFT identity W_rev[m] = W[(n - m) % n]
  const wRe = scratch.wRe;
  const wIm = scratch.wIm;
  const revWRe = scratch.revX;
  const revWIm = scratch.revY;
  const corrRe = scratch.corrRe;
  const corrIm = scratch.corrIm;

  for (let i = 0; i < n; i++) {
    wRe[i] = useCentered ? candX[i]! - refCx : candX[i]!;
    wIm[i] = useCentered ? candY[i]! - refCy : candY[i]!;
  }
  fftInPlace(wRe, wIm, plan, false);

  revWRe[0] = wRe[0]!;
  revWIm[0] = wIm[0]!;
  for (let m = 1; m < n; m++) {
    revWRe[m] = wRe[n - m]!;
    revWIm[m] = wIm[n - m]!;
  }

  for (let dir = 0; dir < 2; dir++) {
    const reversed = dir === 1;
    const specRe = reversed ? revWRe : wRe;
    const specIm = reversed ? revWIm : wIm;

    circularCrossCorrelationFromSpectra(specRe, specIm, zRe, zIm, corrRe, corrIm, plan);

    for (let s = 0; s < n; s++) {
      const cr = corrRe[s]!;
      const ci = corrIm[s]!;
      let sse: number;
      let scale = 1;
      let rot = 0;

      if (freeRot && freeScale) {
        if (candEnergy <= 1e-12) {
          sse = targetEnergy;
        } else {
          const magSq = cr * cr + ci * ci;
          sse = Math.max(0, targetEnergy - magSq / candEnergy);
          scale = Math.sqrt(magSq) / candEnergy;
          rot = Math.atan2(ci, cr);
        }
      } else if (freeRot && !freeScale) {
        const mag = Math.sqrt(cr * cr + ci * ci);
        sse = Math.max(0, candEnergy + targetEnergy - 2 * mag);
        rot = mag > 1e-12 ? Math.atan2(ci, cr) : 0;
      } else if (!freeRot && freeScale) {
        if (candEnergy <= 1e-12 || cr <= 0) {
          scale = 1e-6;
          sse = targetEnergy;
        } else {
          scale = cr / candEnergy;
          sse = Math.max(0, targetEnergy - (cr * cr) / candEnergy);
        }
      } else {
        // Fixed rotation & scale
        sse = Math.max(0, candEnergy + targetEnergy - 2 * cr);
      }

      if (sse < bestSse) {
        bestSse = sse;
        bestShift = s;
        bestReversed = reversed;
        bestScale = scale;
        bestRot = rot;
      }
    }
  }

  // Translation mapping cand -> target:
  // target ≈ t + scale * R(rot) * cand
  const cosR = Math.cos(bestRot) * bestScale;
  const sinR = Math.sin(bestRot) * bestScale;
  const tx = useCentered ? target.cx - (cosR * refCx - sinR * refCy) : 0;
  const ty = useCentered ? target.cy - (sinR * refCx + cosR * refCy) : 0;

  let rmsMm = Math.sqrt(Math.max(0, bestSse) / n);
  let maxMm = rmsMm;
  let deviations: Float64Array | undefined;

  if (computeDetails) {
    deviations = new Float64Array(n);
    let exactSse = 0;
    let mx = 0;
    for (let k = 0; k < n; k++) {
      const idxShifted = (k + bestShift) % n;
      const srcIdx = bestReversed ? (idxShifted === 0 ? 0 : n - idxShifted) : idxShifted;
      const wx = candX[srcIdx]!;
      const wy = candY[srcIdx]!;
      const px = tx + cosR * wx - sinR * wy;
      const py = ty + sinR * wx + cosR * wy;
      const dx = px - target.x[k]!;
      const dy = py - target.y[k]!;
      const d = Math.sqrt(dx * dx + dy * dy);
      deviations[k] = d;
      exactSse += d * d;
      if (d > mx) mx = d;
    }
    rmsMm = Math.sqrt(exactSse / n);
    maxMm = mx;
  }

  return {
    rmsMm,
    maxMm,
    rmsPercent: (rmsMm / target.diagonal) * 100,
    shift: bestShift,
    reversed: bestReversed,
    scale: bestScale,
    rotRad: bestRot,
    tx,
    ty,
    deviations,
  };
}

/**
 * Apply a 2D similarity transform (scale, rotation rotRad, translation tx, ty) to a 4-bar linkage.
 * Preserves exact coupler curve shape under the similarity transform.
 */
export function transformFourBar(
  params: FourBarParams,
  scale: number,
  rotRad: number,
  tx: number,
  ty: number,
): FourBarParams {
  const c = Math.cos(rotRad) * scale;
  const s = Math.sin(rotRad) * scale;
  const o2x = tx + c * params.O2[0] - s * params.O2[1];
  const o2y = ty + s * params.O2[0] + c * params.O2[1];
  const o4x = tx + c * params.O4[0] - s * params.O4[1];
  const o4y = ty + s * params.O4[0] + c * params.O4[1];
  return {
    O2: [o2x, o2y],
    O4: [o4x, o4y],
    a: params.a * scale,
    b: params.b * scale,
    c: params.c * scale,
    P: [params.P[0] * scale, params.P[1] * scale],
    branch: params.branch,
    theta0: params.theta0 + rotRad,
  };
}

// Cached trig tables for fast 4-bar sweeps
const trigCache = new Map<number, { cos: Float64Array; sin: Float64Array }>();

function getTrigTable(numSamples: number): { cos: Float64Array; sin: Float64Array } {
  let entry = trigCache.get(numSamples);
  if (!entry) {
    const cos = new Float64Array(numSamples);
    const sin = new Float64Array(numSamples);
    const step = TWO_PI / numSamples;
    for (let i = 0; i < numSamples; i++) {
      const th = i * step;
      cos[i] = Math.cos(th);
      sin[i] = Math.sin(th);
    }
    entry = { cos, sin };
    trigCache.set(numSamples, entry);
  }
  return entry;
}

export interface FastFourBarSweepOut {
  assembled: boolean;
  assembledCount: number;
  minMu: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/**
 * Fast, zero-allocation Grashof full-rotation check for a 4-bar crank (d=ground, a=crank, b=coupler, c=rocker).
 * Returns true iff the crank can rotate a full 360° (with small safety margin against degenerate change-point).
 */
export function isFourBarCrankGrashofFast(d: number, a: number, b: number, c: number): boolean {
  if (d <= 1e-6 || a <= 1e-6 || b <= 1e-6 || c <= 1e-6) return false;
  // Find min and max without allocating an array
  const s = Math.min(d, a, b, c);
  const l = Math.max(d, a, b, c);
  const sum = d + a + b + c;
  // s + l <= p + q  <=>  2*(s + l) <= d + a + b + c
  if (2 * (s + l) > sum + 1e-9 * l) return false;
  // Shortest link must be ground (d) or crank (a)
  return s === a || s === d;
}

/**
 * Allocation-free fast 4-bar sweep over numSamples crank angles for Stage 2 optimization.
 * Writes trace point P coordinates into outPx / outPy, and populates minMu and full joint bounding box.
 */
export function sweepFourBarFast(
  o2x: number,
  o2y: number,
  o4x: number,
  o4y: number,
  a: number,
  b: number,
  c: number,
  pu: number,
  pv: number,
  branch: Branch,
  numSamples: number,
  outPx: Float64Array,
  outPy: Float64Array,
  out: FastFourBarSweepOut,
  abortOnUnassembled = true,
): boolean {
  const { cos, sin } = getTrigTable(numSamples);

  const bSq = b * b;
  const cSq = c * c;
  const bSqMinusCSq = bSq - cSq;
  const bSqPlusCSq = bSq + cSq;
  const inv2bc = 1 / (2 * b * c);
  const invB = 1 / b;

  let maxAbsCosMu = 0;
  let minX = Math.min(o2x, o4x);
  let maxX = Math.max(o2x, o4x);
  let minY = Math.min(o2y, o4y);
  let maxY = Math.max(o2y, o4y);
  let assembledCount = 0;

  for (let i = 0; i < numSamples; i++) {
    const ax = o2x + a * cos[i]!;
    const ay = o2y + a * sin[i]!;

    const dx = o4x - ax;
    const dy = o4y - ay;
    const dSq = dx * dx + dy * dy;
    const d = Math.sqrt(dSq);

    if (d <= 1e-12) {
      if (abortOnUnassembled) {
        out.assembled = false;
        out.assembledCount = assembledCount;
        out.minMu = 0;
        out.minX = minX;
        out.maxX = maxX;
        out.minY = minY;
        out.maxY = maxY;
        return false;
      }
      outPx[i] = NaN;
      outPy[i] = NaN;
      continue;
    }

    const x = (bSqMinusCSq + dSq) / (2 * d);
    let hSq = bSq - x * x;

    if (hSq < 0) {
      const scale = d > b ? (d > c ? d : c) : b > c ? b : c;
      if (hSq < -1e-9 * scale * scale) {
        if (abortOnUnassembled) {
          out.assembled = false;
          out.assembledCount = assembledCount;
          out.minMu = 0;
          out.minX = minX;
          out.maxX = maxX;
          out.minY = minY;
          out.maxY = maxY;
          return false;
        }
        outPx[i] = NaN;
        outPy[i] = NaN;
        continue;
      }
      hSq = 0;
    }

    const h = Math.sqrt(hSq);
    const invD = 1 / d;
    const ex = dx * invD;
    const ey = dy * invD;
    const bx = ax + x * ex - branch * h * ey;
    const by = ay + x * ey + branch * h * ex;

    // Coupler unit frame A -> B has length b
    const cex = (bx - ax) * invB;
    const cey = (by - ay) * invB;
    const px = ax + pu * cex - pv * cey;
    const py = ay + pu * cey + pv * cex;

    outPx[i] = px;
    outPy[i] = py;
    assembledCount++;

    // Track max |cos(mu)| -> min(mu, pi - mu) = acos(maxAbsCosMu)
    const cosMu = (bSqPlusCSq - dSq) * inv2bc;
    const absCos = cosMu < 0 ? -cosMu : cosMu;
    if (absCos > maxAbsCosMu) maxAbsCosMu = absCos;

    // Track joint envelope
    if (ax < minX) minX = ax;
    if (ax > maxX) maxX = ax;
    if (ay < minY) minY = ay;
    if (ay > maxY) maxY = ay;
    if (bx < minX) minX = bx;
    if (bx > maxX) maxX = bx;
    if (by < minY) minY = by;
    if (by > maxY) maxY = by;
    if (px < minX) minX = px;
    if (px > maxX) maxX = px;
    if (py < minY) minY = py;
    if (py > maxY) maxY = py;
  }

  out.assembled = assembledCount === numSamples;
  out.assembledCount = assembledCount;
  out.minMu = Math.acos(maxAbsCosMu > 1 ? 1 : maxAbsCosMu);
  out.minX = minX;
  out.maxX = maxX;
  out.minY = minY;
  out.maxY = maxY;
  return out.assembled;
}

/**
 * Convenience helper to evaluate a FourBarParams against a ResampledTarget with full details.
 */
export function evaluateFourBarAgainstTarget(
  params: FourBarParams,
  target: ResampledTarget,
  placement: TargetPlacement,
  scratch?: ErrorScratch,
): {
  assembled: boolean;
  minMu: number;
  footprint: Bounds2D;
  error: ClosedCurveErrorResult | null;
} {
  const sc = scratch ?? createErrorScratch(target.n, 256);
  const sweepOut: FastFourBarSweepOut = {
    assembled: false,
    assembledCount: 0,
    minMu: 0,
    minX: 0,
    maxX: 0,
    minY: 0,
    maxY: 0,
  };
  const ok = sweepFourBarFast(
    params.O2[0],
    params.O2[1],
    params.O4[0],
    params.O4[1],
    params.a,
    params.b,
    params.c,
    params.P[0],
    params.P[1],
    params.branch,
    sc.sweepCount,
    sc.sweepPx,
    sc.sweepPy,
    sweepOut,
    true,
  );
  const footprint: Bounds2D = {
    minX: sweepOut.minX,
    maxX: sweepOut.maxX,
    minY: sweepOut.minY,
    maxY: sweepOut.maxY,
    width: sweepOut.maxX - sweepOut.minX,
    height: sweepOut.maxY - sweepOut.minY,
  };
  if (!ok) {
    return { assembled: false, minMu: 0, footprint, error: null };
  }

  resampleFloat64CurveArcLength(
    sc.sweepPx,
    sc.sweepPy,
    sc.sweepCount,
    target.n,
    true,
    sc.resX,
    sc.resY,
    sc.cumLen,
  );

  const error = evaluateClosedCurveError(sc.resX, sc.resY, target, placement, sc, true);
  return { assembled: true, minMu: sweepOut.minMu, footprint, error };
}
