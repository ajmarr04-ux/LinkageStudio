import { circularCrossCorrelationFromSpectra, fftInPlace, getFFTPlan } from './fft.js';
import {
  resampleFloat64CurveArcLength,
  type ResampledTarget,
  type TargetPath,
  type TargetPlacement,
} from './target.js';
import { sweepMechanism } from './solver.js';
import type {
  Bounds2D,
  Branch,
  CrankDirection,
  FourBarParams,
  MechanismConfig,
  Stephenson3Params,
  Vec2,
  Watt2Params,
} from './types.js';
import { degToRad, normalizeAngleRad, TWO_PI } from './units.js';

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
  crankDirection: CrankDirection = 'either',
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

  const dirStart = crankDirection === 'cw' ? 1 : 0;
  const dirEnd = crankDirection === 'ccw' ? 1 : 2;
  for (let dir = dirStart; dir < dirEnd; dir++) {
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

/**
 * Apply a 2D similarity transform (scale, rotation rotRad, translation tx, ty) to a Watt II 6-bar.
 */
export function transformWatt2(
  params: Watt2Params,
  scale: number,
  rotRad: number,
  tx: number,
  ty: number,
): Watt2Params {
  const c = Math.cos(rotRad) * scale;
  const s = Math.sin(rotRad) * scale;
  return {
    O2: [tx + c * params.O2[0] - s * params.O2[1], ty + s * params.O2[0] + c * params.O2[1]],
    O4: [tx + c * params.O4[0] - s * params.O4[1], ty + s * params.O4[0] + c * params.O4[1]],
    O6: [tx + c * params.O6[0] - s * params.O6[1], ty + s * params.O6[0] + c * params.O6[1]],
    a: params.a * scale,
    b: params.b * scale,
    c: params.c * scale,
    E: [params.E[0] * scale, params.E[1] * scale],
    e: params.e * scale,
    f: params.f * scale,
    P: [params.P[0] * scale, params.P[1] * scale],
    branches: [params.branches[0], params.branches[1]],
    theta0: params.theta0 + rotRad,
  };
}

/**
 * Apply a 2D similarity transform (scale, rotation rotRad, translation tx, ty) to a Stephenson III 6-bar.
 */
export function transformStephenson3(
  params: Stephenson3Params,
  scale: number,
  rotRad: number,
  tx: number,
  ty: number,
): Stephenson3Params {
  const c = Math.cos(rotRad) * scale;
  const s = Math.sin(rotRad) * scale;
  return {
    O2: [tx + c * params.O2[0] - s * params.O2[1], ty + s * params.O2[0] + c * params.O2[1]],
    O4: [tx + c * params.O4[0] - s * params.O4[1], ty + s * params.O4[0] + c * params.O4[1]],
    O6: [tx + c * params.O6[0] - s * params.O6[1], ty + s * params.O6[0] + c * params.O6[1]],
    a: params.a * scale,
    b: params.b * scale,
    c: params.c * scale,
    C: [params.C[0] * scale, params.C[1] * scale],
    d2: params.d2 * scale,
    f: params.f * scale,
    P: [params.P[0] * scale, params.P[1] * scale],
    branches: [params.branches[0], params.branches[1]],
    theta0: params.theta0 + rotRad,
  };
}

/**
 * Apply a 2D similarity transform to any MechanismConfig.
 */
export function transformMechanism(
  mech: MechanismConfig,
  scale: number,
  rotRad: number,
  tx: number,
  ty: number,
): MechanismConfig {
  const c = Math.cos(rotRad);
  const s = Math.sin(rotRad);
  const xfPt = (pt: Vec2): Vec2 => [
    scale * (c * pt[0] - s * pt[1]) + tx,
    scale * (s * pt[0] + c * pt[1]) + ty,
  ];
  const xfVec = (v: Vec2): Vec2 => [scale * v[0], scale * v[1]];

  switch (mech.type) {
    case 'fourbar':
      return { type: 'fourbar', params: transformFourBar(mech.params, scale, rotRad, tx, ty) };
    case 'watt2':
      return { type: 'watt2', params: transformWatt2(mech.params, scale, rotRad, tx, ty) };
    case 'stephenson3':
      return { type: 'stephenson3', params: transformStephenson3(mech.params, scale, rotRad, tx, ty) };
    case 'watt1': {
      const p = mech.params;
      return {
        type: 'watt1',
        params: {
          O2: xfPt(p.O2),
          O4: xfPt(p.O4),
          a: p.a * scale,
          b: p.b * scale,
          c: p.c * scale,
          C: xfVec(p.C),
          E: xfVec(p.E),
          e: p.e * scale,
          f: p.f * scale,
          P: xfVec(p.P),
          branches: [p.branches[0], p.branches[1]],
          theta0: normalizeAngleRad(p.theta0 + rotRad),
        },
      };
    }
    case 'sliderCrank': {
      const p = mech.params;
      return {
        type: 'sliderCrank',
        params: {
          O2: xfPt(p.O2),
          a: p.a * scale,
          b: p.b * scale,
          guideOrigin: xfPt(p.guideOrigin),
          guideAngleRad: normalizeAngleRad(p.guideAngleRad + rotRad),
          P: xfVec(p.P),
          branch: p.branch,
          theta0: normalizeAngleRad(p.theta0 + rotRad),
        },
      };
    }
    case 'invertedSliderCrank': {
      const p = mech.params;
      return {
        type: 'invertedSliderCrank',
        params: {
          O2: xfPt(p.O2),
          O4: xfPt(p.O4),
          a: p.a * scale,
          slotLength: p.slotLength * scale,
          P: xfVec(p.P),
          theta0: normalizeAngleRad(p.theta0 + rotRad),
        },
      };
    }
    case 'sixbarSlider': {
      const p = mech.params;
      return {
        type: 'sixbarSlider',
        params: {
          O2: xfPt(p.O2),
          O4: xfPt(p.O4),
          a: p.a * scale,
          b: p.b * scale,
          c: p.c * scale,
          E: xfVec(p.E),
          e: p.e * scale,
          guideOrigin: xfPt(p.guideOrigin),
          guideAngleRad: normalizeAngleRad(p.guideAngleRad + rotRad),
          P: xfVec(p.P),
          branches: [p.branches[0], p.branches[1]],
          theta0: normalizeAngleRad(p.theta0 + rotRad),
        },
      };
    }
    case 'actuatorFourBar': {
      const p = mech.params;
      return {
        type: 'actuatorFourBar',
        params: {
          O2: xfPt(p.O2),
          O4: xfPt(p.O4),
          O6: xfPt(p.O6),
          a: p.a * scale,
          b: p.b * scale,
          c: p.c * scale,
          P: xfVec(p.P),
          minLength: p.minLength * scale,
          maxLength: p.maxLength * scale,
          branches: [p.branches[0], p.branches[1]],
        },
      };
    }
    case 'watt1Ternary': {
      const p = mech.params;
      return {
        type: 'watt1Ternary',
        params: {
          O2: xfPt(p.O2),
          O4: xfPt(p.O4),
          a: p.a * scale,
          b: p.b * scale,
          c: p.c * scale,
          C: xfVec(p.C),
          E: xfVec(p.E),
          e: p.e * scale,
          f: p.f * scale,
          P: xfVec(p.P),
          branches: [p.branches[0], p.branches[1]],
          theta0: normalizeAngleRad(p.theta0 + rotRad),
        },
      };
    }
    case 'watt2Ternary': {
      const p = mech.params;
      return {
        type: 'watt2Ternary',
        params: {
          O2: xfPt(p.O2),
          O4: xfPt(p.O4),
          O6: xfPt(p.O6),
          a: p.a * scale,
          b: p.b * scale,
          c: p.c * scale,
          E: xfVec(p.E),
          e: p.e * scale,
          f: p.f * scale,
          P: xfVec(p.P),
          branches: [p.branches[0], p.branches[1]],
          theta0: normalizeAngleRad(p.theta0 + rotRad),
        },
      };
    }
    case 'stephenson1': {
      const p = mech.params;
      return {
        type: 'stephenson1',
        params: {
          O2: xfPt(p.O2),
          O4: xfPt(p.O4),
          a: p.a * scale,
          b: p.b * scale,
          c: p.c * scale,
          C: xfVec(p.C),
          E: xfVec(p.E),
          e: p.e * scale,
          f: p.f * scale,
          P: xfVec(p.P),
          branches: [p.branches[0], p.branches[1]],
          theta0: normalizeAngleRad(p.theta0 + rotRad),
        },
      };
    }
    case 'stephenson2A': {
      const p = mech.params;
      const seed: Record<string, Vec2> | undefined = p.assemblySeed
        ? Object.fromEntries(Object.entries(p.assemblySeed).map(([k, v]) => [k, xfPt(v)]))
        : undefined;
      return {
        type: 'stephenson2A',
        params: {
          O2: xfPt(p.O2),
          O4: xfPt(p.O4),
          a: p.a * scale,
          C: xfVec(p.C),
          b: p.b * scale,
          c: p.c * scale,
          d2: p.d2 * scale,
          E: xfVec(p.E),
          f: p.f * scale,
          P: xfVec(p.P),
          theta0: normalizeAngleRad(p.theta0 + rotRad),
          ...(seed ? { assemblySeed: seed } : {}),
        },
      };
    }
    case 'stephenson2B': {
      const p = mech.params;
      const seed: Record<string, Vec2> | undefined = p.assemblySeed
        ? Object.fromEntries(Object.entries(p.assemblySeed).map(([k, v]) => [k, xfPt(v)]))
        : undefined;
      return {
        type: 'stephenson2B',
        params: {
          O2: xfPt(p.O2),
          O4: xfPt(p.O4),
          a: p.a * scale,
          b: p.b * scale,
          C: xfVec(p.C),
          d2: p.d2 * scale,
          E: xfVec(p.E),
          c: p.c * scale,
          e: p.e * scale,
          P: xfVec(p.P),
          theta0: normalizeAngleRad(p.theta0 + rotRad),
          ...(seed ? { assemblySeed: seed } : {}),
        },
      };
    }
    case 'stephenson3B': {
      const p = mech.params;
      const seed: Record<string, Vec2> | undefined = p.assemblySeed
        ? Object.fromEntries(Object.entries(p.assemblySeed).map(([k, v]) => [k, xfPt(v)]))
        : undefined;
      return {
        type: 'stephenson3B',
        params: {
          O2: xfPt(p.O2),
          O4: xfPt(p.O4),
          O6: xfPt(p.O6),
          a: p.a * scale,
          b: p.b * scale,
          c: p.c * scale,
          C: xfVec(p.C),
          d2: p.d2 * scale,
          f: p.f * scale,
          P: xfVec(p.P),
          theta0: normalizeAngleRad(p.theta0 + rotRad),
          ...(seed ? { assemblySeed: seed } : {}),
        },
      };
    }
    case 'custom': {
      const p = mech.params;
      const seed: Record<string, Vec2> | undefined = p.assemblySeed
        ? Object.fromEntries(Object.entries(p.assemblySeed).map(([k, v]) => [k, xfPt(v)]))
        : undefined;
      return {
        type: 'custom',
        params: {
          name: p.name,
          graph: {
            ...p.graph,
            joints: p.graph.joints.map((j) => ({
              ...j,
              ...(j.pos ? { pos: xfPt(j.pos) } : {}),
              ...(j.sliderAxis
                ? {
                    sliderAxis: {
                      ...j.sliderAxis,
                      origin: j.sliderAxis.carrierJoints
                        ? xfVec(j.sliderAxis.origin)
                        : xfPt(j.sliderAxis.origin),
                      angleRad: j.sliderAxis.carrierJoints
                        ? j.sliderAxis.angleRad
                        : normalizeAngleRad(j.sliderAxis.angleRad + rotRad),
                    },
                  }
                : {}),
            })),
            links: p.graph.links.map((lk) => ({
              ...lk,
              ...(lk.lengths
                ? { lengths: lk.lengths.map(([a, b, L]) => [a, b, L * scale] as [string, string, number]) }
                : {}),
              ...(lk.rigidPoints
                ? {
                    rigidPoints: lk.rigidPoints.map((rp) => ({
                      ...rp,
                      u: rp.u * scale,
                      v: rp.v * scale,
                    })),
                  }
                : {}),
            })),
            input:
              p.graph.input.kind === 'rotary'
                ? {
                    ...p.graph.input,
                    length: p.graph.input.length * scale,
                    theta0: normalizeAngleRad(p.graph.input.theta0 + rotRad),
                  }
                : {
                    ...p.graph.input,
                    armLength: p.graph.input.armLength * scale,
                    minLength: p.graph.input.minLength * scale,
                    maxLength: p.graph.input.maxLength * scale,
                  },
          },
          ...(seed ? { assemblySeed: seed } : {}),
        },
      };
    }
  }
}

/**
 * Allocation-free fast single-pose trace point P solver for a 4-bar at crank angle thetaRad.
 */
export function solveFourBarPointFast(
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
  thetaRad: number,
  outPt: Float64Array,
): boolean {
  const ax = o2x + a * Math.cos(thetaRad);
  const ay = o2y + a * Math.sin(thetaRad);
  const dx = o4x - ax;
  const dy = o4y - ay;
  const dSq = dx * dx + dy * dy;
  const d = Math.sqrt(dSq);
  if (d <= 1e-12) return false;
  const x = (b * b - c * c + dSq) / (2 * d);
  let hSq = b * b - x * x;
  if (hSq < 0) {
    const scale = Math.max(d, b, c);
    if (hSq < -1e-9 * scale * scale) return false;
    hSq = 0;
  }
  const h = Math.sqrt(hSq);
  const invD = 1 / d;
  const ex = dx * invD;
  const ey = dy * invD;
  const bx = ax + x * ex - branch * h * ey;
  const by = ay + x * ey + branch * h * ex;
  const invB = 1 / b;
  const cex = (bx - ax) * invB;
  const cey = (by - ay) * invB;
  outPt[0] = ax + pu * cex - pv * cey;
  outPt[1] = ay + pu * cey + pv * cex;
  return true;
}

/**
 * Allocation-free fast single-pose trace point P solver for a Watt II 6-bar at crank angle thetaRad.
 */
export function solveWatt2PointFast(
  o2x: number,
  o2y: number,
  o4x: number,
  o4y: number,
  o6x: number,
  o6y: number,
  a: number,
  b: number,
  c: number,
  eu: number,
  ev: number,
  eLen: number,
  fLen: number,
  pu: number,
  pv: number,
  b1: Branch,
  b2: Branch,
  thetaRad: number,
  outPt: Float64Array,
): boolean {
  // Loop 1: A -> dyad(A, O4; b, c) -> B
  const ax = o2x + a * Math.cos(thetaRad);
  const ay = o2y + a * Math.sin(thetaRad);
  const dx1 = o4x - ax;
  const dy1 = o4y - ay;
  const d1Sq = dx1 * dx1 + dy1 * dy1;
  const d1 = Math.sqrt(d1Sq);
  if (d1 <= 1e-12) return false;
  const x1 = (b * b - c * c + d1Sq) / (2 * d1);
  let h1Sq = b * b - x1 * x1;
  if (h1Sq < 0) {
    const sc1 = Math.max(d1, b, c);
    if (h1Sq < -1e-9 * sc1 * sc1) return false;
    h1Sq = 0;
  }
  const h1 = Math.sqrt(h1Sq);
  const invD1 = 1 / d1;
  const ex1 = dx1 * invD1;
  const ey1 = dy1 * invD1;
  const bx = ax + x1 * ex1 - b1 * h1 * ey1;
  const by = ay + x1 * ey1 + b1 * h1 * ex1;

  // Rigid E on O4 -> B
  const invC = 1 / c;
  const rex = (bx - o4x) * invC;
  const rey = (by - o4y) * invC;
  const exPt = o4x + eu * rex - ev * rey;
  const eyPt = o4y + eu * rey + ev * rex;

  // Loop 2: dyad(E, O6; eLen, fLen) -> F
  const dx2 = o6x - exPt;
  const dy2 = o6y - eyPt;
  const d2Sq = dx2 * dx2 + dy2 * dy2;
  const d2 = Math.sqrt(d2Sq);
  if (d2 <= 1e-12) return false;
  const x2 = (eLen * eLen - fLen * fLen + d2Sq) / (2 * d2);
  let h2Sq = eLen * eLen - x2 * x2;
  if (h2Sq < 0) {
    const sc2 = Math.max(d2, eLen, fLen);
    if (h2Sq < -1e-9 * sc2 * sc2) return false;
    h2Sq = 0;
  }
  const h2 = Math.sqrt(h2Sq);
  const invD2 = 1 / d2;
  const ex2 = dx2 * invD2;
  const ey2 = dy2 * invD2;
  const fx = exPt + x2 * ex2 - b2 * h2 * ey2;
  const fy = eyPt + x2 * ey2 + b2 * h2 * ex2;

  // Rigid P on E -> F
  const invE = 1 / eLen;
  const pex = (fx - exPt) * invE;
  const pey = (fy - eyPt) * invE;
  outPt[0] = exPt + pu * pex - pv * pey;
  outPt[1] = eyPt + pu * pey + pv * pex;
  return true;
}

/**
 * Allocation-free fast single-pose trace point P solver for a Stephenson III 6-bar at crank angle thetaRad.
 */
export function solveStephenson3PointFast(
  o2x: number,
  o2y: number,
  o4x: number,
  o4y: number,
  o6x: number,
  o6y: number,
  a: number,
  b: number,
  c: number,
  cu: number,
  cv: number,
  d2Len: number,
  fLen: number,
  pu: number,
  pv: number,
  b1: Branch,
  b2: Branch,
  thetaRad: number,
  outPt: Float64Array,
): boolean {
  // Loop 1: A -> dyad(A, O4; b, c) -> B
  const ax = o2x + a * Math.cos(thetaRad);
  const ay = o2y + a * Math.sin(thetaRad);
  const dx1 = o4x - ax;
  const dy1 = o4y - ay;
  const d1Sq = dx1 * dx1 + dy1 * dy1;
  const d1 = Math.sqrt(d1Sq);
  if (d1 <= 1e-12) return false;
  const x1 = (b * b - c * c + d1Sq) / (2 * d1);
  let h1Sq = b * b - x1 * x1;
  if (h1Sq < 0) {
    const sc1 = Math.max(d1, b, c);
    if (h1Sq < -1e-9 * sc1 * sc1) return false;
    h1Sq = 0;
  }
  const h1 = Math.sqrt(h1Sq);
  const invD1 = 1 / d1;
  const ex1 = dx1 * invD1;
  const ey1 = dy1 * invD1;
  const bx = ax + x1 * ex1 - b1 * h1 * ey1;
  const by = ay + x1 * ey1 + b1 * h1 * ex1;

  // Rigid C on A -> B
  const invB = 1 / b;
  const cex = (bx - ax) * invB;
  const cey = (by - ay) * invB;
  const cxPt = ax + cu * cex - cv * cey;
  const cyPt = ay + cu * cey + cv * cex;

  // Loop 2: dyad(C, O6; d2Len, fLen) -> D
  const dx2 = o6x - cxPt;
  const dy2 = o6y - cyPt;
  const d2Sq = dx2 * dx2 + dy2 * dy2;
  const d2 = Math.sqrt(d2Sq);
  if (d2 <= 1e-12) return false;
  const x2 = (d2Len * d2Len - fLen * fLen + d2Sq) / (2 * d2);
  let h2Sq = d2Len * d2Len - x2 * x2;
  if (h2Sq < 0) {
    const sc2 = Math.max(d2, d2Len, fLen);
    if (h2Sq < -1e-9 * sc2 * sc2) return false;
    h2Sq = 0;
  }
  const h2 = Math.sqrt(h2Sq);
  const invD2 = 1 / d2;
  const ex2 = dx2 * invD2;
  const ey2 = dy2 * invD2;
  const dxPt = cxPt + x2 * ex2 - b2 * h2 * ey2;
  const dyPt = cyPt + x2 * ey2 + b2 * h2 * ex2;

  // Rigid P on C -> D
  const invD2L = 1 / d2Len;
  const pex = (dxPt - cxPt) * invD2L;
  const pey = (dyPt - cyPt) * invD2L;
  outPt[0] = cxPt + pu * pex - pv * pey;
  outPt[1] = cyPt + pu * pey + pv * pex;
  return true;
}

/**
 * Allocation-free fast Watt II 6-bar sweep over numSamples crank angles.
 * Tracks minMu across BOTH dyads and full joint footprint (O2, O4, O6, A, B, E, F, P).
 */
export function sweepWatt2Fast(
  o2x: number,
  o2y: number,
  o4x: number,
  o4y: number,
  o6x: number,
  o6y: number,
  a: number,
  b: number,
  c: number,
  eu: number,
  ev: number,
  eLen: number,
  fLen: number,
  pu: number,
  pv: number,
  b1: Branch,
  b2: Branch,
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
  const invC = 1 / c;

  const eSq = eLen * eLen;
  const fSq = fLen * fLen;
  const eSqMinusFSq = eSq - fSq;
  const eSqPlusFSq = eSq + fSq;
  const inv2ef = 1 / (2 * eLen * fLen);
  const invE = 1 / eLen;

  let maxAbsCosMu = 0;
  let minX = Math.min(o2x, o4x, o6x);
  let maxX = Math.max(o2x, o4x, o6x);
  let minY = Math.min(o2y, o4y, o6y);
  let maxY = Math.max(o2y, o4y, o6y);
  let assembledCount = 0;

  for (let i = 0; i < numSamples; i++) {
    const ax = o2x + a * cos[i]!;
    const ay = o2y + a * sin[i]!;

    // Loop 1 dyad(A, O4; b, c) -> B
    const dx1 = o4x - ax;
    const dy1 = o4y - ay;
    const d1Sq = dx1 * dx1 + dy1 * dy1;
    const d1 = Math.sqrt(d1Sq);

    if (d1 <= 1e-12) {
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

    const x1 = (bSqMinusCSq + d1Sq) / (2 * d1);
    let h1Sq = bSq - x1 * x1;
    if (h1Sq < 0) {
      const sc1 = d1 > b ? (d1 > c ? d1 : c) : b > c ? b : c;
      if (h1Sq < -1e-9 * sc1 * sc1) {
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
      h1Sq = 0;
    }

    const h1 = Math.sqrt(h1Sq);
    const invD1 = 1 / d1;
    const ex1 = dx1 * invD1;
    const ey1 = dy1 * invD1;
    const bx = ax + x1 * ex1 - b1 * h1 * ey1;
    const by = ay + x1 * ey1 + b1 * h1 * ex1;

    // Rigid E on O4 -> B
    const rex = (bx - o4x) * invC;
    const rey = (by - o4y) * invC;
    const exPt = o4x + eu * rex - ev * rey;
    const eyPt = o4y + eu * rey + ev * rex;

    // Loop 2 dyad(E, O6; eLen, fLen) -> F
    const dx2 = o6x - exPt;
    const dy2 = o6y - eyPt;
    const d2Sq = dx2 * dx2 + dy2 * dy2;
    const d2 = Math.sqrt(d2Sq);

    if (d2 <= 1e-12) {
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

    const x2 = (eSqMinusFSq + d2Sq) / (2 * d2);
    let h2Sq = eSq - x2 * x2;
    if (h2Sq < 0) {
      const sc2 = d2 > eLen ? (d2 > fLen ? d2 : fLen) : eLen > fLen ? eLen : fLen;
      if (h2Sq < -1e-9 * sc2 * sc2) {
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
      h2Sq = 0;
    }

    const h2 = Math.sqrt(h2Sq);
    const invD2 = 1 / d2;
    const ex2 = dx2 * invD2;
    const ey2 = dy2 * invD2;
    const fx = exPt + x2 * ex2 - b2 * h2 * ey2;
    const fy = eyPt + x2 * ey2 + b2 * h2 * ex2;

    // Rigid P on E -> F
    const pex = (fx - exPt) * invE;
    const pey = (fy - eyPt) * invE;
    const px = exPt + pu * pex - pv * pey;
    const py = eyPt + pu * pey + pv * pex;

    outPx[i] = px;
    outPy[i] = py;
    assembledCount++;

    // Track worst |cos(mu)| across BOTH dyads
    const cosMu1 = (bSqPlusCSq - d1Sq) * inv2bc;
    const absCos1 = cosMu1 < 0 ? -cosMu1 : cosMu1;
    if (absCos1 > maxAbsCosMu) maxAbsCosMu = absCos1;

    const cosMu2 = (eSqPlusFSq - d2Sq) * inv2ef;
    const absCos2 = cosMu2 < 0 ? -cosMu2 : cosMu2;
    if (absCos2 > maxAbsCosMu) maxAbsCosMu = absCos2;

    // Track full joint envelope
    if (ax < minX) minX = ax;
    if (ax > maxX) maxX = ax;
    if (ay < minY) minY = ay;
    if (ay > maxY) maxY = ay;
    if (bx < minX) minX = bx;
    if (bx > maxX) maxX = bx;
    if (by < minY) minY = by;
    if (by > maxY) maxY = by;
    if (exPt < minX) minX = exPt;
    if (exPt > maxX) maxX = exPt;
    if (eyPt < minY) minY = eyPt;
    if (eyPt > maxY) maxY = eyPt;
    if (fx < minX) minX = fx;
    if (fx > maxX) maxX = fx;
    if (fy < minY) minY = fy;
    if (fy > maxY) maxY = fy;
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
 * Allocation-free fast Stephenson III 6-bar sweep over numSamples crank angles.
 * Tracks minMu across BOTH dyads and full joint footprint (O2, O4, O6, A, B, C, D, P).
 */
export function sweepStephenson3Fast(
  o2x: number,
  o2y: number,
  o4x: number,
  o4y: number,
  o6x: number,
  o6y: number,
  a: number,
  b: number,
  c: number,
  cu: number,
  cv: number,
  d2Len: number,
  fLen: number,
  pu: number,
  pv: number,
  b1: Branch,
  b2: Branch,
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

  const d2SqL = d2Len * d2Len;
  const fSq = fLen * fLen;
  const d2SqMinusFSq = d2SqL - fSq;
  const d2SqPlusFSq = d2SqL + fSq;
  const inv2d2f = 1 / (2 * d2Len * fLen);
  const invD2L = 1 / d2Len;

  let maxAbsCosMu = 0;
  let minX = Math.min(o2x, o4x, o6x);
  let maxX = Math.max(o2x, o4x, o6x);
  let minY = Math.min(o2y, o4y, o6y);
  let maxY = Math.max(o2y, o4y, o6y);
  let assembledCount = 0;

  for (let i = 0; i < numSamples; i++) {
    const ax = o2x + a * cos[i]!;
    const ay = o2y + a * sin[i]!;

    // Loop 1 dyad(A, O4; b, c) -> B
    const dx1 = o4x - ax;
    const dy1 = o4y - ay;
    const d1Sq = dx1 * dx1 + dy1 * dy1;
    const d1 = Math.sqrt(d1Sq);

    if (d1 <= 1e-12) {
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

    const x1 = (bSqMinusCSq + d1Sq) / (2 * d1);
    let h1Sq = bSq - x1 * x1;
    if (h1Sq < 0) {
      const sc1 = d1 > b ? (d1 > c ? d1 : c) : b > c ? b : c;
      if (h1Sq < -1e-9 * sc1 * sc1) {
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
      h1Sq = 0;
    }

    const h1 = Math.sqrt(h1Sq);
    const invD1 = 1 / d1;
    const ex1 = dx1 * invD1;
    const ey1 = dy1 * invD1;
    const bx = ax + x1 * ex1 - b1 * h1 * ey1;
    const by = ay + x1 * ey1 + b1 * h1 * ex1;

    // Rigid C on A -> B
    const cex = (bx - ax) * invB;
    const cey = (by - ay) * invB;
    const cxPt = ax + cu * cex - cv * cey;
    const cyPt = ay + cu * cey + cv * cex;

    // Loop 2 dyad(C, O6; d2Len, fLen) -> D
    const dx2 = o6x - cxPt;
    const dy2 = o6y - cyPt;
    const d2Sq = dx2 * dx2 + dy2 * dy2;
    const d2 = Math.sqrt(d2Sq);

    if (d2 <= 1e-12) {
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

    const x2 = (d2SqMinusFSq + d2Sq) / (2 * d2);
    let h2Sq = d2SqL - x2 * x2;
    if (h2Sq < 0) {
      const sc2 = d2 > d2Len ? (d2 > fLen ? d2 : fLen) : d2Len > fLen ? d2Len : fLen;
      if (h2Sq < -1e-9 * sc2 * sc2) {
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
      h2Sq = 0;
    }

    const h2 = Math.sqrt(h2Sq);
    const invD2 = 1 / d2;
    const ex2 = dx2 * invD2;
    const ey2 = dy2 * invD2;
    const dxPt = cxPt + x2 * ex2 - b2 * h2 * ey2;
    const dyPt = cyPt + x2 * ey2 + b2 * h2 * ex2;

    // Rigid P on C -> D
    const pex = (dxPt - cxPt) * invD2L;
    const pey = (dyPt - cyPt) * invD2L;
    const px = cxPt + pu * pex - pv * pey;
    const py = cyPt + pu * pey + pv * pex;

    outPx[i] = px;
    outPy[i] = py;
    assembledCount++;

    // Track worst |cos(mu)| across BOTH dyads
    const cosMu1 = (bSqPlusCSq - d1Sq) * inv2bc;
    const absCos1 = cosMu1 < 0 ? -cosMu1 : cosMu1;
    if (absCos1 > maxAbsCosMu) maxAbsCosMu = absCos1;

    const cosMu2 = (d2SqPlusFSq - d2Sq) * inv2d2f;
    const absCos2 = cosMu2 < 0 ? -cosMu2 : cosMu2;
    if (absCos2 > maxAbsCosMu) maxAbsCosMu = absCos2;

    // Track full joint envelope
    if (ax < minX) minX = ax;
    if (ax > maxX) maxX = ax;
    if (ay < minY) minY = ay;
    if (ay > maxY) maxY = ay;
    if (bx < minX) minX = bx;
    if (bx > maxX) maxX = bx;
    if (by < minY) minY = by;
    if (by > maxY) maxY = by;
    if (cxPt < minX) minX = cxPt;
    if (cxPt > maxX) maxX = cxPt;
    if (cyPt < minY) minY = cyPt;
    if (cyPt > maxY) maxY = cyPt;
    if (dxPt < minX) minX = dxPt;
    if (dxPt > maxX) maxX = dxPt;
    if (dyPt < minY) minY = dyPt;
    if (dyPt > maxY) maxY = dyPt;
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

export interface OpenCurveErrorResult {
  rmsMm: number;
  maxMm: number;
  rmsPercent: number;
  /** Start index on the K-point uniform closed candidate curve */
  startIdx: number;
  /** Number of steps along the K-point closed candidate curve */
  spanSteps: number;
  reversed: boolean;
  /** Matched sub-arc length in mm */
  subArcLength: number;
  /** Optimal similarity transform mapping candidate sub-arc -> target */
  scale: number;
  rotRad: number;
  tx: number;
  ty: number;
  deviations?: Float64Array;
}

function pointToSegDistSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-18) {
    const ex = px - ax;
    const ey = py - ay;
    return ex * ex + ey * ey;
  }
  let t = ((px - ax) * dx + (py - ay) * dy) / lenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const ex = px - (ax + t * dx);
  const ey = py - (ay + t * dy);
  return ex * ex + ey * ey;
}

/**
 * Evaluate open-target sub-arc fit error against a closed candidate coupler curve.
 * Matches the open target (N = 64) against the best monotonic contiguous sub-arc of the
 * closed candidate curve whose arc length is within ±20% of the target arc length (when scale is fixed).
 */
export function evaluateOpenCurveError(
  sweepPx: Float64Array,
  sweepPy: Float64Array,
  sweepCount: number,
  target: ResampledTarget,
  placement: TargetPlacement,
  scratch: ErrorScratch,
  computeDetails = false,
  crankDirection: CrankDirection = 'either',
): OpenCurveErrorResult {
  const K = 128;
  // Use scratch.wRe / wIm to hold K-point arc-length-resampled closed candidate curve
  // (ensure buffers >= K; allocate tiny fallback only if scratch.n < K)
  const candX = scratch.wRe.length >= K ? scratch.wRe : new Float64Array(K);
  const candY = scratch.wIm.length >= K ? scratch.wIm : new Float64Array(K);
  const candArcLen = resampleFloat64CurveArcLength(
    sweepPx,
    sweepPy,
    sweepCount,
    K,
    true,
    candX,
    candY,
    scratch.cumLen,
  );

  const n = target.n;
  const freePos = placement.position === 'free';
  const freeRot = placement.rotation === 'free';
  const freeScale = placement.scale === 'free';
  const anyFree = freePos || freeRot || freeScale;

  if (candArcLen <= 1e-6) {
    return {
      rmsMm: target.diagonal * 10,
      maxMm: target.diagonal * 10,
      rmsPercent: 1000,
      startIdx: 0,
      spanSteps: 1,
      reversed: false,
      subArcLength: 0,
      scale: 1,
      rotRad: 0,
      tx: 0,
      ty: 0,
    };
  }

  // Candidate span steps corresponding to [0.8, 1.2] * target.arcLength (or fraction spans when scale is free)
  const spans: number[] = [];
  let lengthPenaltyMm = 0;
  if (freeScale) {
    spans.push(Math.round(K * 0.2), Math.round(K * 0.35), Math.round(K * 0.5), Math.round(K * 0.65), Math.round(K * 0.8));
  } else {
    const idealSpan = (target.arcLength / candArcLen) * K;
    const minSpan = Math.max(2, Math.round(idealSpan * 0.8));
    const maxSpan = Math.min(K - 1, Math.max(minSpan, Math.round(idealSpan * 1.2)));
    if (idealSpan * 0.8 > K - 1) {
      // Candidate total curve is shorter than 80% of target length -> use max span and add smooth length penalty
      spans.push(K - 1);
      lengthPenaltyMm = (0.8 * target.arcLength - candArcLen) * 0.5;
    } else {
      const midSpan = Math.min(maxSpan, Math.max(minSpan, Math.round(idealSpan)));
      spans.push(minSpan);
      if (midSpan !== minSpan) spans.push(midSpan);
      if (maxSpan !== midSpan) spans.push(maxSpan);
    }
  }

  const dirStart = crankDirection === 'cw' ? 1 : 0;
  const dirEnd = crankDirection === 'ccw' ? 1 : 2;

  const evalSubArc = (
    startIdx: number,
    spanSteps: number,
    reversed: boolean,
    stride: number,
  ): { sse: number; scale: number; rot: number; tx: number; ty: number } => {
    const step = spanSteps / Math.max(1, n - 1);
    const dirSign = reversed ? -1 : 1;

    if (!anyFree) {
      let sse = 0;
      let count = 0;
      for (let i = 0; i < n; i += stride) {
        const f = startIdx + dirSign * i * step;
        let i0 = Math.floor(f);
        const frac = f - i0;
        i0 = ((i0 % K) + K) % K;
        const i1 = (i0 + 1) % K;
        const px = candX[i0]! + frac * (candX[i1]! - candX[i0]!);
        const py = candY[i0]! + frac * (candY[i1]! - candY[i0]!);
        const dx = px - target.x[i]!;
        const dy = py - target.y[i]!;
        sse += dx * dx + dy * dy;
        count++;
      }
      return { sse: (sse / Math.max(1, count)) * n, scale: 1, rot: 0, tx: 0, ty: 0 };
    }

    // Free placement: solve closed-form 2D alignment on sub-arc
    let cx = 0;
    let cy = 0;
    let tcx = 0;
    let tcy = 0;
    let count = 0;
    for (let i = 0; i < n; i += stride) {
      const f = startIdx + dirSign * i * step;
      let i0 = Math.floor(f);
      const frac = f - i0;
      i0 = ((i0 % K) + K) % K;
      const i1 = (i0 + 1) % K;
      cx += candX[i0]! + frac * (candX[i1]! - candX[i0]!);
      cy += candY[i0]! + frac * (candY[i1]! - candY[i0]!);
      tcx += target.x[i]!;
      tcy += target.y[i]!;
      count++;
    }
    cx /= count;
    cy /= count;
    tcx /= count;
    tcy /= count;

    const refCx = freePos ? cx : tcx;
    const refCy = freePos ? cy : tcy;

    let candE = 0;
    let targE = 0;
    let dotRe = 0;
    let dotIm = 0;
    for (let i = 0; i < n; i += stride) {
      const f = startIdx + dirSign * i * step;
      let i0 = Math.floor(f);
      const frac = f - i0;
      i0 = ((i0 % K) + K) % K;
      const i1 = (i0 + 1) % K;
      const wx = candX[i0]! + frac * (candX[i1]! - candX[i0]!) - refCx;
      const wy = candY[i0]! + frac * (candY[i1]! - candY[i0]!) - refCy;
      const zx = target.x[i]! - tcx;
      const zy = target.y[i]! - tcy;
      candE += wx * wx + wy * wy;
      targE += zx * zx + zy * zy;
      dotRe += wx * zx + wy * zy;
      dotIm += wx * zy - wy * zx;
    }

    let scale = 1;
    let rot = 0;
    let sse = targE;
    if (freeRot && freeScale) {
      if (candE > 1e-12) {
        const magSq = dotRe * dotRe + dotIm * dotIm;
        scale = Math.sqrt(magSq) / candE;
        rot = Math.atan2(dotIm, dotRe);
        sse = Math.max(0, targE - magSq / candE);
      }
    } else if (freeRot && !freeScale) {
      const mag = Math.sqrt(dotRe * dotRe + dotIm * dotIm);
      rot = mag > 1e-12 ? Math.atan2(dotIm, dotRe) : 0;
      sse = Math.max(0, candE + targE - 2 * mag);
    } else if (!freeRot && freeScale) {
      if (candE > 1e-12 && dotRe > 0) {
        scale = dotRe / candE;
        sse = Math.max(0, targE - (dotRe * dotRe) / candE);
      }
    } else {
      sse = Math.max(0, candE + targE - 2 * dotRe);
    }

    const cosR = Math.cos(rot) * scale;
    const sinR = Math.sin(rot) * scale;
    const tx = tcx - (cosR * refCx - sinR * refCy);
    const ty = tcy - (sinR * refCx + cosR * refCy);
    return { sse: (sse / Math.max(1, count)) * n, scale, rot, tx, ty };
  };

  // Coarse search (stride 4 in startIdx, stride 4 in target points)
  let bestStart = 0;
  let bestSpan = spans[0]!;
  let bestRev = false;
  let bestSse = Infinity;
  let bestScale = 1;
  let bestRot = 0;
  let bestTx = 0;
  let bestTy = 0;

  for (let dir = dirStart; dir < dirEnd; dir++) {
    const rev = dir === 1;
    for (let si = 0; si < spans.length; si++) {
      const span = spans[si]!;
      for (let start = 0; start < K; start += 4) {
        const r = evalSubArc(start, span, rev, 4);
        if (r.sse < bestSse) {
          bestSse = r.sse;
          bestStart = start;
          bestSpan = span;
          bestRev = rev;
          bestScale = r.scale;
          bestRot = r.rot;
          bestTx = r.tx;
          bestTy = r.ty;
        }
      }
    }
  }

  // Local fine refinement around bestStart (±3) and bestSpan (±3 within bounds)
  const idealSpan = freeScale ? bestSpan : (target.arcLength / candArcLen) * K;
  const minAllowedSpan = freeScale ? 4 : Math.max(2, Math.round(idealSpan * 0.8));
  const maxAllowedSpan = freeScale ? K - 1 : Math.min(K - 1, Math.max(minAllowedSpan, Math.round(idealSpan * 1.2)));

  let fineSse = Infinity;
  const baseStart = bestStart;
  const baseSpan = bestSpan;
  for (let ds = -3; ds <= 3; ds++) {
    const st = (((baseStart + ds) % K) + K) % K;
    for (let dl = -2; dl <= 2; dl++) {
      const sp = Math.min(maxAllowedSpan, Math.max(minAllowedSpan, baseSpan + dl));
      const r = evalSubArc(st, sp, bestRev, 1);
      if (r.sse < fineSse) {
        fineSse = r.sse;
        bestStart = st;
        bestSpan = sp;
        bestScale = r.scale;
        bestRot = r.rot;
        bestTx = r.tx;
        bestTy = r.ty;
      }
    }
  }

  let rmsMm = Math.sqrt(Math.max(0, fineSse) / n) + lengthPenaltyMm;
  let maxMm = rmsMm;
  let deviations: Float64Array | undefined;

  if (computeDetails) {
    // Compute exact one-sided monotonic polyline distance from each target point to matched sub-arc
    deviations = new Float64Array(n);
    const step = bestSpan / Math.max(1, n - 1);
    const dirSign = bestRev ? -1 : 1;
    const cosR = Math.cos(bestRot) * bestScale;
    const sinR = Math.sin(bestRot) * bestScale;

    let exactSse = 0;
    let mx = 0;
    const segSamples = Math.max(n, Math.ceil(bestSpan) + 1);
    const subX = new Float64Array(segSamples);
    const subY = new Float64Array(segSamples);
    for (let j = 0; j < segSamples; j++) {
      const f = bestStart + dirSign * ((j * bestSpan) / (segSamples - 1));
      let i0 = Math.floor(f);
      const frac = f - i0;
      i0 = ((i0 % K) + K) % K;
      const i1 = (i0 + 1) % K;
      const wx = candX[i0]! + frac * (candX[i1]! - candX[i0]!);
      const wy = candY[i0]! + frac * (candY[i1]! - candY[i0]!);
      subX[j] = bestTx + cosR * wx - sinR * wy;
      subY[j] = bestTy + sinR * wx + cosR * wy;
    }

    let minSeg = 0;
    for (let i = 0; i < n; i++) {
      const txPt = target.x[i]!;
      const tyPt = target.y[i]!;
      const approxJ = Math.round((i / Math.max(1, n - 1)) * (segSamples - 2));
      const loJ = Math.max(minSeg, approxJ - 3);
      const hiJ = Math.min(segSamples - 2, approxJ + 3);
      let bestDistSq = Infinity;
      let bestJ = loJ;
      for (let j = loJ; j <= hiJ; j++) {
        const dSq = pointToSegDistSq(txPt, tyPt, subX[j]!, subY[j]!, subX[j + 1]!, subY[j + 1]!);
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestJ = j;
        }
      }
      minSeg = bestJ;
      const d = Math.sqrt(bestDistSq);
      deviations[i] = d;
      exactSse += d * d;
      if (d > mx) mx = d;
    }
    rmsMm = Math.sqrt(exactSse / n) + lengthPenaltyMm;
    maxMm = mx;
    void step;
  }

  const subArcLength = (bestSpan / K) * candArcLen;
  return {
    rmsMm,
    maxMm,
    rmsPercent: (rmsMm / target.diagonal) * 100,
    startIdx: bestStart,
    spanSteps: bestSpan,
    reversed: bestRev,
    subArcLength,
    scale: bestScale,
    rotRad: bestRot,
    tx: bestTx,
    ty: bestTy,
    deviations,
  };
}

export interface TimedPin {
  x: number;
  y: number;
  /** Target crank angle in radians */
  thetaRad: number;
}

/**
 * Extract all timed pins (in world mm + radians) from a TargetPath's `timing` marks
 * and any `precision` points that carry a `theta` value.
 */
export function extractTimedPins(target: TargetPath): TimedPin[] {
  const pins: TimedPin[] = [];
  if (target.timing && target.timing.length > 0 && target.points.length > 0) {
    for (const tm of target.timing) {
      const idx = Math.max(0, Math.min(target.points.length - 1, Math.round(tm.index)));
      const pt = target.points[idx];
      if (pt && Number.isFinite(tm.theta)) {
        pins.push({ x: pt[0], y: pt[1], thetaRad: degToRad(tm.theta) });
      }
    }
  }
  if (target.precision && target.precision.length > 0) {
    for (const pr of target.precision) {
      if (pr.theta !== undefined && Number.isFinite(pr.theta)) {
        pins.push({ x: pr.point[0], y: pr.point[1], thetaRad: degToRad(pr.theta) });
      }
    }
  }
  return pins;
}

export interface TimedErrorResult {
  assembled: boolean;
  rmsMm: number;
  maxMm: number;
  /** Sum of max(0, dist_i - tolMm) across all pins */
  violationMm: number;
  /** Optimal (or locked) crank phase offset theta0 in radians in [0, 2*pi) */
  theta0Rad: number;
  /** Direction sign: +1 for CCW (theta0 + theta_i), -1 for CW (theta0 - theta_i) */
  dirSign: 1 | -1;
}

const PHI_INV = (Math.sqrt(5) - 1) / 2;

/**
 * Evaluate timed pin fit error for a mechanism via its fast single-angle trace-point solver.
 * When lockTheta0 is false, finds optimal theta0 via coarse 36-angle scan + golden-section polish.
 */
export function evaluateTimedCurveError(
  pins: readonly TimedPin[],
  solvePoint: (thetaRad: number, outPt: Float64Array) => boolean,
  crankDirection: CrankDirection,
  lockTheta0: boolean,
  lockedTheta0Rad: number,
  toleranceMm: number,
  ptScratch: Float64Array,
): TimedErrorResult {
  const m = pins.length;
  if (m === 0) {
    return { assembled: true, rmsMm: 0, maxMm: 0, violationMm: 0, theta0Rad: lockedTheta0Rad, dirSign: 1 };
  }

  const evalAt = (theta0: number, dirSign: 1 | -1, stride = 1): { ok: boolean; sse: number; maxD: number; viol: number; count: number } => {
    let sse = 0;
    let maxD = 0;
    let viol = 0;
    let count = 0;
    for (let i = 0; i < m; i += stride) {
      const p = pins[i]!;
      const th = theta0 + dirSign * p.thetaRad;
      if (!solvePoint(th, ptScratch)) {
        return { ok: false, sse: Infinity, maxD: Infinity, viol: Infinity, count };
      }
      const dx = ptScratch[0]! - p.x;
      const dy = ptScratch[1]! - p.y;
      const dSq = dx * dx + dy * dy;
      const d = Math.sqrt(dSq);
      sse += dSq;
      if (d > maxD) maxD = d;
      if (d > toleranceMm) viol += d - toleranceMm;
      count++;
    }
    return { ok: true, sse, maxD, viol, count };
  };

  const signs: Array<1 | -1> =
    crankDirection === 'ccw' ? [1] : crankDirection === 'cw' ? [-1] : [1, -1];

  let bestOk = false;
  let bestSse = Infinity;
  let bestMax = Infinity;
  let bestViol = Infinity;
  let bestTheta0 = normalizeAngleRad(lockedTheta0Rad);
  let bestSign: 1 | -1 = signs[0]!;

  if (lockTheta0) {
    for (const sign of signs) {
      const r = evalAt(lockedTheta0Rad, sign, 1);
      if (r.ok && r.sse < bestSse) {
        bestOk = true;
        bestSse = r.sse;
        bestMax = r.maxD;
        bestViol = r.viol;
        bestTheta0 = normalizeAngleRad(lockedTheta0Rad);
        bestSign = sign;
      }
    }
  } else {
    const coarseN = 36;
    const coarseStep = TWO_PI / coarseN;
    const coarseStride = m > 20 ? Math.max(1, Math.floor(m / 16)) : 1;

    for (const sign of signs) {
      let cBestTh = 0;
      let cBestSse = Infinity;
      for (let k = 0; k < coarseN; k++) {
        const th = k * coarseStep;
        const r = evalAt(th, sign, coarseStride);
        if (r.ok && r.sse < cBestSse) {
          cBestSse = r.sse;
          cBestTh = th;
        }
      }
      if (!Number.isFinite(cBestSse)) continue;

      // Golden-section polish in [cBestTh - coarseStep, cBestTh + coarseStep]
      let a = cBestTh - coarseStep;
      let b = cBestTh + coarseStep;
      let c = b - PHI_INV * (b - a);
      let d = a + PHI_INV * (b - a);
      let fc = evalAt(c, sign, 1).sse;
      let fd = evalAt(d, sign, 1).sse;

      for (let iter = 0; iter < 14; iter++) {
        if (fc < fd) {
          b = d;
          d = c;
          fd = fc;
          c = b - PHI_INV * (b - a);
          fc = evalAt(c, sign, 1).sse;
        } else {
          a = c;
          c = d;
          fc = fd;
          d = a + PHI_INV * (b - a);
          fd = evalAt(d, sign, 1).sse;
        }
      }

      const mid = 0.5 * (a + b);
      const finalR = evalAt(mid, sign, 1);
      if (finalR.ok && finalR.sse < bestSse) {
        bestOk = true;
        bestSse = finalR.sse;
        bestMax = finalR.maxD;
        bestViol = finalR.viol;
        bestTheta0 = normalizeAngleRad(mid);
        bestSign = sign;
      }
    }
  }

  if (!bestOk) {
    return {
      assembled: false,
      rmsMm: Infinity,
      maxMm: Infinity,
      violationMm: Infinity,
      theta0Rad: bestTheta0,
      dirSign: bestSign,
    };
  }

  return {
    assembled: true,
    rmsMm: Math.sqrt(bestSse / m),
    maxMm: bestMax,
    violationMm: bestViol,
    theta0Rad: bestTheta0,
    dirSign: bestSign,
  };
}

export interface PrecisionPointsErrorResult {
  rmsMm: number;
  maxMm: number;
  /** Sum of max(0, dist_i - tolMm) across all ordered precision points */
  violationMm: number;
  reversed: boolean;
}

/**
 * Evaluate ordered precision-point constraint against a closed candidate curve (sweepPx, sweepPy).
 * Uses a fast coarse DP over a 64-point cyclic view followed by exact full-resolution polyline
 * segment refinement so points are matched strictly in monotonic order along the cycle.
 */
export function evaluatePrecisionPointsError(
  precisionPoints: ReadonlyArray<{ x: number; y: number }>,
  sweepPx: Float64Array,
  sweepPy: Float64Array,
  sweepCount: number,
  crankDirection: CrankDirection,
  toleranceMm: number,
): PrecisionPointsErrorResult {
  const m = precisionPoints.length;
  if (m === 0) {
    return { rmsMm: 0, maxMm: 0, violationMm: 0, reversed: false };
  }

  const stride = Math.max(1, Math.floor(sweepCount / 64));
  const C = Math.floor(sweepCount / stride);

  const dirStart = crankDirection === 'cw' ? 1 : 0;
  const dirEnd = crankDirection === 'ccw' ? 1 : 2;

  let bestSse = Infinity;
  let bestMax = Infinity;
  let bestViol = Infinity;
  let bestRev = false;

  // Find candidate starting indices near precision point 0
  const p0x = precisionPoints[0]!.x;
  const p0y = precisionPoints[0]!.y;

  for (let dir = dirStart; dir < dirEnd; dir++) {
    const rev = dir === 1;
    const coarseIdx = (k: number): number => {
      const ck = ((k % C) + C) % C;
      return rev ? ((C - ck) % C) * stride : ck * stride;
    };

    // Pick top 2 starting indices closest to P0 (handles figure-8 self-crossings)
    let s1 = 0;
    let d1 = Infinity;
    let s2 = 0;
    let d2 = Infinity;
    for (let k = 0; k < C; k++) {
      const idx = coarseIdx(k);
      const dx = sweepPx[idx]! - p0x;
      const dy = sweepPy[idx]! - p0y;
      const dSq = dx * dx + dy * dy;
      if (dSq < d1) {
        d2 = d1;
        s2 = s1;
        d1 = dSq;
        s1 = k;
      } else if (dSq < d2 && Math.abs(k - s1) > 4) {
        d2 = dSq;
        s2 = k;
      }
    }

    const starts = d2 < Infinity ? [s1, s2] : [s1];
    for (const startK of starts) {
      // DP: dp[j] = min cost to match points 0..p ending at coarse offset j in [0..C]
      const dpPrev = new Float64Array(C + 1);
      const dpCurr = new Float64Array(C + 1);
      const back = new Int16Array(m * (C + 1));

      for (let j = 0; j <= C; j++) {
        const idx = coarseIdx(startK + j);
        const dx = sweepPx[idx]! - p0x;
        const dy = sweepPy[idx]! - p0y;
        dpPrev[j] = dx * dx + dy * dy;
        back[j] = j;
      }

      for (let p = 1; p < m; p++) {
        const px = precisionPoints[p]!.x;
        const py = precisionPoints[p]!.y;
        let runMin = Infinity;
        let runArg = 0;
        const rowOff = p * (C + 1);
        for (let j = 0; j <= C; j++) {
          if (dpPrev[j]! < runMin) {
            runMin = dpPrev[j]!;
            runArg = j;
          }
          const idx = coarseIdx(startK + j);
          const dx = sweepPx[idx]! - px;
          const dy = sweepPy[idx]! - py;
          dpCurr[j] = runMin + dx * dx + dy * dy;
          back[rowOff + j] = runArg;
        }
        dpPrev.set(dpCurr);
      }

      // Backtrack best monotonic coarse assignment
      let bestEnd = 0;
      let bestEndCost = Infinity;
      for (let j = 0; j <= C; j++) {
        if (dpPrev[j]! < bestEndCost) {
          bestEndCost = dpPrev[j]!;
          bestEnd = j;
        }
      }

      const assigned = new Int32Array(m);
      let curJ = bestEnd;
      for (let p = m - 1; p >= 0; p--) {
        assigned[p] = curJ;
        curJ = back[p * (C + 1) + curJ]!;
      }

      // Refine each point against local full-resolution sweep polyline segments
      let sse = 0;
      let maxD = 0;
      let viol = 0;
      for (let p = 0; p < m; p++) {
        const px = precisionPoints[p]!.x;
        const py = precisionPoints[p]!.y;
        const centerFull = coarseIdx(startK + assigned[p]!);
        let bestDistSq = Infinity;
        const win = stride + 2;
        for (let off = -win; off <= win; off++) {
          const i0 = (((centerFull + off) % sweepCount) + sweepCount) % sweepCount;
          const i1 = (i0 + 1) % sweepCount;
          const dSq = pointToSegDistSq(px, py, sweepPx[i0]!, sweepPy[i0]!, sweepPx[i1]!, sweepPy[i1]!);
          if (dSq < bestDistSq) bestDistSq = dSq;
        }
        const d = Math.sqrt(bestDistSq);
        sse += bestDistSq;
        if (d > maxD) maxD = d;
        if (d > toleranceMm) viol += d - toleranceMm;
      }

      if (sse < bestSse) {
        bestSse = sse;
        bestMax = maxD;
        bestViol = viol;
        bestRev = rev;
      }
    }
  }

  return {
    rmsMm: Math.sqrt(bestSse / m),
    maxMm: bestMax,
    violationMm: bestViol,
    reversed: bestRev,
  };
}

/**
 * Unified helper to evaluate any MechanismConfig (4-bar, Watt II, Stephenson III) against
 * a ResampledTarget (closed or open) with full deviation details.
 */
export function evaluateMechanismAgainstTarget(
  mech: MechanismConfig,
  target: ResampledTarget,
  placement: TargetPlacement,
  scratch?: ErrorScratch,
  crankDirection: CrankDirection = 'either',
): {
  assembled: boolean;
  minMu: number;
  footprint: Bounds2D;
  error: {
    rmsMm: number;
    maxMm: number;
    rmsPercent: number;
    scale: number;
    rotRad: number;
    tx: number;
    ty: number;
    deviations?: Float64Array;
  } | null;
} {
  const sc = scratch ?? createErrorScratch(Math.max(128, target.n), 256);
  const sweepOut: FastFourBarSweepOut = {
    assembled: false,
    assembledCount: 0,
    minMu: 0,
    minX: 0,
    maxX: 0,
    minY: 0,
    maxY: 0,
  };

  let ok = false;
  if (mech.type === 'fourbar') {
    const p = mech.params;
    ok = sweepFourBarFast(
      p.O2[0],
      p.O2[1],
      p.O4[0],
      p.O4[1],
      p.a,
      p.b,
      p.c,
      p.P[0],
      p.P[1],
      p.branch,
      sc.sweepCount,
      sc.sweepPx,
      sc.sweepPy,
      sweepOut,
      true,
    );
  } else if (mech.type === 'watt2') {
    const p = mech.params;
    ok = sweepWatt2Fast(
      p.O2[0],
      p.O2[1],
      p.O4[0],
      p.O4[1],
      p.O6[0],
      p.O6[1],
      p.a,
      p.b,
      p.c,
      p.E[0],
      p.E[1],
      p.e,
      p.f,
      p.P[0],
      p.P[1],
      p.branches[0],
      p.branches[1],
      sc.sweepCount,
      sc.sweepPx,
      sc.sweepPy,
      sweepOut,
      true,
    );
  } else if (mech.type === 'stephenson3') {
    const p = mech.params;
    ok = sweepStephenson3Fast(
      p.O2[0],
      p.O2[1],
      p.O4[0],
      p.O4[1],
      p.O6[0],
      p.O6[1],
      p.a,
      p.b,
      p.c,
      p.C[0],
      p.C[1],
      p.d2,
      p.f,
      p.P[0],
      p.P[1],
      p.branches[0],
      p.branches[1],
      sc.sweepCount,
      sc.sweepPx,
      sc.sweepPy,
      sweepOut,
      true,
    );
  } else {
    const sw = sweepMechanism(mech, { numSamples: sc.sweepCount, mode: 'crank' });
    let minMu = Math.PI;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let assembledCount = 0;
    for (let i = 0; i < sw.sampleCount; i++) {
      sc.sweepPx[i] = sw.px[i]!;
      sc.sweepPy[i] = sw.py[i]!;
      if (sw.assembled[i] === 1) {
        assembledCount++;
        for (const muArr of sw.mu) {
          const mv = muArr[i]!;
          if (Number.isFinite(mv)) {
            const eff = Math.min(mv, Math.PI - mv);
            if (eff < minMu) minMu = eff;
          }
        }
        for (const tr of Object.values(sw.jointTracks)) {
          const x = tr.x[i]!;
          const y = tr.y[i]!;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    sweepOut.assembledCount = assembledCount;
    sweepOut.assembled = assembledCount === sw.sampleCount;
    sweepOut.minMu = Number.isFinite(minMu) ? minMu : 0;
    sweepOut.minX = Number.isFinite(minX) ? minX : 0;
    sweepOut.maxX = Number.isFinite(maxX) ? maxX : 0;
    sweepOut.minY = Number.isFinite(minY) ? minY : 0;
    sweepOut.maxY = Number.isFinite(maxY) ? maxY : 0;
    ok = sweepOut.assembled;
  }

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

  if (target.closed) {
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
    const error = evaluateClosedCurveError(
      sc.resX,
      sc.resY,
      target,
      placement,
      sc,
      true,
      crankDirection,
    );
    return { assembled: true, minMu: sweepOut.minMu, footprint, error };
  }

  const error = evaluateOpenCurveError(
    sc.sweepPx,
    sc.sweepPy,
    sc.sweepCount,
    target,
    placement,
    sc,
    true,
    crankDirection,
  );
  return { assembled: true, minMu: sweepOut.minMu, footprint, error };
}

