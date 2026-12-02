import type {
  AngleRange,
  Bounds2D,
  DeadPoint,
  FourBarDiagnostics,
  FourBarParams,
  GrashofClass,
  GrashofInfo,
  SweepResult,
} from './types.js';
import { findCrankLimitAngles, solveFourBarPose } from './solver.js';
import { TWO_PI, degToRad } from './units.js';

const GRASHOF_TOL = 1e-7;

/**
 * FR-10: Classify a 4-bar loop using Grashof's law.
 * d = ground, a = crank, b = coupler, c = rocker.
 */
export function classifyGrashof(d: number, a: number, b: number, c: number): GrashofInfo {
  const labeled: Array<{ key: 'ground' | 'crank' | 'coupler' | 'rocker'; len: number }> = [
    { key: 'ground', len: d },
    { key: 'crank', len: a },
    { key: 'coupler', len: b },
    { key: 'rocker', len: c },
  ];
  labeled.sort((u, v) => u.len - v.len);

  const s = labeled[0]!.len;
  const p = labeled[1]!.len;
  const q = labeled[2]!.len;
  const l = labeled[3]!.len;
  const shortestLink = labeled[0]!.key;

  const scale = Math.max(l, 1);
  const margin = p + q - (s + l);

  let classification: GrashofClass;
  let crankCanRotateFully = false;

  if (Math.abs(margin) <= GRASHOF_TOL * scale) {
    classification = 'change-point';
    // At change-point, crank can rotate 360 if s is ground or crank (or tied with them)
    crankCanRotateFully =
      Math.abs(a - s) <= GRASHOF_TOL * scale || Math.abs(d - s) <= GRASHOF_TOL * scale;
  } else if (margin > 0) {
    if (shortestLink === 'ground') {
      classification = 'double-crank';
      crankCanRotateFully = true;
    } else if (shortestLink === 'crank') {
      classification = 'crank-rocker';
      crankCanRotateFully = true;
    } else {
      // shortest is coupler or rocker -> Grashof double-rocker (for crank input on O2A)
      classification = 'double-rocker';
      crankCanRotateFully = false;
    }
  } else {
    classification = 'non-Grashof';
    crankCanRotateFully = false;
  }

  return {
    classification,
    d,
    s,
    l,
    p,
    q,
    margin,
    shortestLink,
    crankCanRotateFully,
  };
}

/**
 * FR-11: Full-rotation check for a 4-bar crank.
 * Combines Grashof check with 1440-sample verification + analytic limit check.
 */
export function checkFullRotation(params: FourBarParams): boolean {
  const d = Math.hypot(params.O4[0] - params.O2[0], params.O4[1] - params.O2[1]);
  if (d <= 1e-9 || params.a <= 1e-9 || params.b <= 1e-9 || params.c <= 1e-9) {
    return false;
  }

  // Analytic extreme distances of A(theta) to O4 are |d - a| and d + a.
  // For full rotation, every distance in [|d - a|, d + a] must satisfy |b - c| <= r <= b + c.
  const rMin = Math.abs(d - params.a);
  const rMax = d + params.a;
  const bcMin = Math.abs(params.b - params.c);
  const bcMax = params.b + params.c;
  const scale = Math.max(d, params.a, params.b, params.c);
  const tol = 1e-7 * scale;

  if (rMin < bcMin - tol || rMax > bcMax + tol) {
    return false;
  }

  // Also verify across 1440 samples as specified in FR-11
  const N = 1440;
  const step = TWO_PI / N;
  for (let i = 0; i < N; i++) {
    const pose = solveFourBarPose(params, params.theta0 + i * step);
    if (!pose.assembled) return false;
  }
  return true;
}

/**
 * Compute unassembled crank angle ranges in [0, 2*pi) from a crank-mode sweep.
 */
function findUnassembledRanges(sweep: SweepResult): AngleRange[] {
  if (sweep.mode !== 'crank' || sweep.sampleCount === 0) return [];
  const N = sweep.sampleCount;
  const ranges: AngleRange[] = [];
  let inUnassembled = false;
  let start = 0;

  for (let i = 0; i < N; i++) {
    const isAssembled = sweep.assembled[i] === 1;
    if (!isAssembled && !inUnassembled) {
      inUnassembled = true;
      start = sweep.thetas[i]!;
    } else if (isAssembled && inUnassembled) {
      inUnassembled = false;
      ranges.push({ start, end: sweep.thetas[i]! });
    }
  }
  if (inUnassembled) {
    ranges.push({ start, end: sweep.thetas[0]! + TWO_PI });
  }
  return ranges;
}

function makeBounds(minX: number, maxX: number, minY: number, maxY: number): Bounds2D | null {
  if (!Number.isFinite(minX) || !Number.isFinite(maxX) || minX > maxX) return null;
  return {
    minX,
    maxX,
    minY,
    maxY,
    width: maxX - minX,
    height: maxY - minY,
  };
}

export interface DiagnosticsOptions {
  /** Warning threshold for minimum transmission angle in degrees (default 40) */
  transmissionWarningDeg?: number;
}

/**
 * Compute all FR-10..FR-15 diagnostics for a 4-bar mechanism and its sweep.
 */
export function analyzeFourBar(
  params: FourBarParams,
  sweep: SweepResult,
  options: DiagnosticsOptions = {},
): FourBarDiagnostics {
  const d = Math.hypot(params.O4[0] - params.O2[0], params.O4[1] - params.O2[1]);
  const grashof = classifyGrashof(d, params.a, params.b, params.c);
  const fullRotation = checkFullRotation(params);

  const thresholdRad = degToRad(options.transmissionWarningDeg ?? 40);

  let minMu = Infinity;
  let maxMu = -Infinity;
  let minMuTheta = 0;
  let maxMuTheta = 0;

  let pMinX = Infinity;
  let pMaxX = -Infinity;
  let pMinY = Infinity;
  let pMaxY = -Infinity;

  let fMinX = Math.min(params.O2[0], params.O4[0]);
  let fMaxX = Math.max(params.O2[0], params.O4[0]);
  let fMinY = Math.min(params.O2[1], params.O4[1]);
  let fMaxY = Math.max(params.O2[1], params.O4[1]);

  let assembledCount = 0;
  let arcLength = 0;
  let peakSpeed = 0;
  let peakSpeedTheta = 0;

  const N = sweep.sampleCount;
  const dTheta = N > 0 ? TWO_PI / N : 0;

  for (let i = 0; i < N; i++) {
    if (sweep.assembled[i] !== 1) continue;
    assembledCount++;

    const theta = sweep.thetas[i]!;
    const muVal = sweep.mu[i]!;
    // Effective transmission angle is min(mu, pi - mu) when evaluating acute transmission quality
    // Spec formula: cos(mu) = (L1^2 + L2^2 - d^2) / (2 L1 L2), mu in [0, pi].
    // We report mu directly, and warn if min(mu, pi - mu) < threshold.
    if (muVal < minMu) {
      minMu = muVal;
      minMuTheta = theta;
    }
    if (muVal > maxMu) {
      maxMu = muVal;
      maxMuTheta = theta;
    }

    const px = sweep.px[i]!;
    const py = sweep.py[i]!;
    const ax = sweep.ax[i]!;
    const ay = sweep.ay[i]!;
    const bx = sweep.bx[i]!;
    const by = sweep.by[i]!;

    if (px < pMinX) pMinX = px;
    if (px > pMaxX) pMaxX = px;
    if (py < pMinY) pMinY = py;
    if (py > pMaxY) pMaxY = py;

    // Footprint covers all joints O2, O4, A, B, P
    if (ax < fMinX) fMinX = ax;
    if (ax > fMaxX) fMaxX = ax;
    if (ay < fMinY) fMinY = ay;
    if (ay > fMaxY) fMaxY = ay;

    if (bx < fMinX) fMinX = bx;
    if (bx > fMaxX) fMaxX = bx;
    if (by < fMinY) fMinY = by;
    if (by > fMaxY) fMaxY = by;

    if (px < fMinX) fMinX = px;
    if (px > fMaxX) fMaxX = px;
    if (py < fMinY) fMinY = py;
    if (py > fMaxY) fMaxY = py;

    // Arc length between consecutive assembled samples
    const nextIdx = (i + 1) % N;
    if ((i + 1 < N || sweep.isClosedCircuit) && sweep.assembled[nextIdx] === 1) {
      const dx = sweep.px[nextIdx]! - px;
      const dy = sweep.py[nextIdx]! - py;
      arcLength += Math.hypot(dx, dy);
    }

    // Central difference for trace-point speed |dP / dtheta|
    if (sweep.mode === 'crank' && dTheta > 0) {
      const prevIdx = (i - 1 + N) % N;
      const nIdx = (i + 1) % N;
      if (sweep.assembled[prevIdx] === 1 && sweep.assembled[nIdx] === 1) {
        const vx = (sweep.px[nIdx]! - sweep.px[prevIdx]!) / (2 * dTheta);
        const vy = (sweep.py[nIdx]! - sweep.py[prevIdx]!) / (2 * dTheta);
        const speed = Math.hypot(vx, vy);
        if (speed > peakSpeed) {
          peakSpeed = speed;
          peakSpeedTheta = theta;
        }
      }
    }
  }

  const deadPoints: DeadPoint[] = findCrankLimitAngles(params);
  const unassembledRanges = findUnassembledRanges(sweep);

  const hasAssembled = assembledCount > 0;
  const effectiveMinMu = hasAssembled ? Math.min(minMu, Math.PI - maxMu) : 0;

  return {
    grashof,
    fullRotation,
    transmissionAngle: {
      min: hasAssembled ? minMu : NaN,
      max: hasAssembled ? maxMu : NaN,
      minTheta: minMuTheta,
      maxTheta: maxMuTheta,
      thresholdRad,
      warning: hasAssembled ? effectiveMinMu < thresholdRad : true,
    },
    deadPoints,
    unassembledRanges,
    curveStats: {
      bounds: hasAssembled ? makeBounds(pMinX, pMaxX, pMinY, pMaxY) : null,
      arcLength,
      peakSpeed,
      peakSpeedTheta,
      assembledFraction: N > 0 ? assembledCount / N : 0,
    },
    footprint: hasAssembled ? makeBounds(fMinX, fMaxX, fMinY, fMaxY) : null,
  };
}
