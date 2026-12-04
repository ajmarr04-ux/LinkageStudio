import type {
  ActuatorDiagnostics,
  AngleRange,
  Bounds2D,
  DeadPoint,
  DyadTransmissionDiagnostics,
  FourBarDiagnostics,
  FourBarParams,
  GrashofClass,
  GrashofInfo,
  MechanismConfig,
  MechanismDiagnostics,
  MechanismSweepResult,
  MechanismUnassembledRange,
  SliderJointDiagnostics,
  SweepResult,
  Vec2,
} from './types.js';
import {
  findCrankLimitAngles,
  findMechanismLimitAngles,
  solveFourBarPose,
  solveMechanismPose,
  sweepMechanism,
} from './solver.js';
import { createSolvePlan, getTopologyForMechanism } from './plan.js';
import { TWO_PI, degToRad, normalizeAngleRad } from './units.js';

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
  /** Warning threshold for maximum slider pressure angle in degrees (default 30) */
  pressureWarningDeg?: number;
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

/**
 * FR-11: Full-rotation (or full-stroke for actuators) check for any supported mechanism.
 */
export function checkMechanismFullRotation(mechanism: MechanismConfig): boolean {
  if (mechanism.type === 'fourbar') {
    return checkFullRotation(mechanism.params);
  }

  if (mechanism.type === 'actuatorFourBar') {
    const p = mechanism.params;
    if (p.maxLength <= p.minLength || p.a <= 1e-9 || p.b <= 1e-9 || p.c <= 1e-9) return false;
    const N = 180;
    const step = (p.maxLength - p.minLength) / (N - 1);
    for (let i = 0; i < N; i++) {
      const pose = solveMechanismPose(mechanism, p.minLength + i * step);
      if (!pose.assembled) return false;
    }
    return true;
  }

  if (mechanism.type === 'sliderCrank') {
    const p = mechanism.params;
    if (p.a <= 1e-9 || p.b <= 1e-9) return false;
    // Analytic full-rotation check for slider-crank: max perp distance from O2 to guide + a <= b
    const ux = Math.cos(p.guideAngleRad);
    const uy = Math.sin(p.guideAngleRad);
    const wx = p.guideOrigin[0] - p.O2[0];
    const wy = p.guideOrigin[1] - p.O2[1];
    const offset = Math.abs(-wx * uy + wy * ux);
    return offset + p.a <= p.b + 1e-7 * Math.max(p.a, p.b, offset);
  }

  if (mechanism.type === 'invertedSliderCrank') {
    const p = mechanism.params;
    if (p.a <= 1e-9 || p.slotLength <= 1e-9) return false;
    const d = Math.hypot(p.O4[0] - p.O2[0], p.O4[1] - p.O2[1]);
    // Avoid pin A passing directly through pivot O4 (d === a)
    return Math.abs(d - p.a) > 1e-6 * Math.max(d, p.a);
  }

  if (
    mechanism.type === 'stephenson2A' ||
    mechanism.type === 'stephenson2B' ||
    mechanism.type === 'stephenson3B' ||
    mechanism.type === 'custom'
  ) {
    const sw = sweepMechanism(mechanism, { numSamples: 360, mode: 'crank' });
    for (let i = 0; i < sw.sampleCount; i++) {
      if (sw.assembled[i] !== 1) return false;
    }
    return sw.sampleCount > 0;
  }

  if (
    mechanism.type === 'watt1Ternary' ||
    mechanism.type === 'watt2Ternary' ||
    mechanism.type === 'stephenson1'
  ) {
    const sw = sweepMechanism(mechanism, { numSamples: 720, mode: 'crank' });
    for (let i = 0; i < sw.sampleCount; i++) {
      if (sw.assembled[i] !== 1) return false;
    }
    return sw.sampleCount > 0;
  }

  const p = mechanism.params;
  const d = Math.hypot(p.O4[0] - p.O2[0], p.O4[1] - p.O2[1]);
  if (d <= 1e-9 || p.a <= 1e-9 || p.b <= 1e-9 || p.c <= 1e-9) {
    return false;
  }

  // Quick Loop 1 analytic pre-check
  const rMin = Math.abs(d - p.a);
  const rMax = d + p.a;
  const bcMin = Math.abs(p.b - p.c);
  const bcMax = p.b + p.c;
  const scale = Math.max(d, p.a, p.b, p.c);
  const tol = 1e-7 * scale;
  if (rMin < bcMin - tol || rMax > bcMax + tol) {
    return false;
  }

  // 1440-sample full-cycle verification on the chosen branch combination
  const N = 1440;
  const step = TWO_PI / N;
  for (let i = 0; i < N; i++) {
    const pose = solveMechanismPose(mechanism, p.theta0 + i * step);
    if (!pose.assembled) return false;
  }
  return true;
}

function findMechanismUnassembledRanges(sweep: MechanismSweepResult): MechanismUnassembledRange[] {
  if (sweep.mode !== 'crank' || sweep.sampleCount === 0) return [];
  const N = sweep.sampleCount;
  const isActuator = sweep.inputKind === 'actuator';
  const ranges: MechanismUnassembledRange[] = [];
  let activeFailed: 0 | 1 | 2 = 0;
  let start = 0;

  for (let i = 0; i < N; i++) {
    const fd = sweep.failedDyad[i] as 0 | 1 | 2;
    if (fd !== activeFailed) {
      if (activeFailed !== 0) {
        ranges.push({ start, end: sweep.thetas[i]!, failedDyad: activeFailed });
      }
      if (fd !== 0) {
        start = sweep.thetas[i]!;
      }
      activeFailed = fd;
    }
  }
  if (activeFailed !== 0) {
    const endVal = isActuator ? sweep.thetas[N - 1]! : sweep.thetas[0]! + TWO_PI;
    ranges.push({ start, end: endVal, failedDyad: activeFailed });
  }
  return ranges;
}

/**
 * Refine the crank angle of a discrete extremum using 3-point parabolic interpolation.
 */
function refineExtremumTheta(
  values: Float64Array,
  thetas: Float64Array,
  assembled: Uint8Array,
  idx: number,
  N: number,
): number {
  const prev = (idx - 1 + N) % N;
  const next = (idx + 1) % N;
  if (assembled[prev] !== 1 || assembled[next] !== 1) return thetas[idx]!;
  const y0 = values[prev]!;
  const y1 = values[idx]!;
  const y2 = values[next]!;
  if (!Number.isFinite(y0) || !Number.isFinite(y1) || !Number.isFinite(y2)) return thetas[idx]!;
  const denom = y0 - 2 * y1 + y2;
  if (Math.abs(denom) <= 1e-15) return thetas[idx]!;
  const delta = Math.max(-0.5, Math.min(0.5, 0.5 * (y0 - y2) / denom));
  const step = TWO_PI / N;
  return normalizeAngleRad(thetas[idx]! + delta * step);
}

/**
 * Compute all FR-10..FR-15 & v2.2 slider/actuator diagnostics for any supported mechanism.
 */
export function analyzeMechanism(
  mechanism: MechanismConfig,
  sweep: MechanismSweepResult,
  options: DiagnosticsOptions = {},
): MechanismDiagnostics {
  const plan = createSolvePlan(mechanism);
  const topo = getTopologyForMechanism(mechanism);
  const isActuator = plan.inputKind === 'actuator';

  // Loop 1 Grashof info where applicable
  let grashof1: GrashofInfo;
  const grashofLoops: Array<{ label: string; info: GrashofInfo }> = [];

  if (
    mechanism.type === 'fourbar' ||
    mechanism.type === 'watt1' ||
    mechanism.type === 'watt1Ternary' ||
    mechanism.type === 'watt2' ||
    mechanism.type === 'watt2Ternary' ||
    mechanism.type === 'stephenson1' ||
    mechanism.type === 'stephenson3' ||
    mechanism.type === 'sixbarSlider'
  ) {
    const p = mechanism.params;
    const d1 = Math.hypot(p.O4[0] - p.O2[0], p.O4[1] - p.O2[1]);
    const crankLen =
      mechanism.type === 'watt1Ternary' || mechanism.type === 'watt2Ternary' ? p.c : p.a;
    const rockerLen =
      mechanism.type === 'watt1Ternary' || mechanism.type === 'watt2Ternary' ? p.a : p.c;
    grashof1 = classifyGrashof(d1, crankLen, p.b, rockerLen);
    grashofLoops.push({ label: 'Loop 1 (O₂–A–B–O₄)', info: grashof1 });

    if (mechanism.type === 'watt2' || mechanism.type === 'watt2Ternary') {
      const wp = mechanism.params;
      const d2Ground = Math.hypot(wp.O6[0] - wp.O4[0], wp.O6[1] - wp.O4[1]);
      const rO4E = Math.hypot(wp.E[0], wp.E[1]);
      if (d2Ground > 1e-9 && rO4E > 1e-9) {
        grashofLoops.push({
          label: 'Loop 2 (O₄–E–F–O₆)',
          info: classifyGrashof(d2Ground, rO4E, wp.e, wp.f),
        });
      }
    }
  } else if (mechanism.type === 'actuatorFourBar') {
    const p = mechanism.params;
    const d46 = Math.hypot(p.O6[0] - p.O4[0], p.O6[1] - p.O4[1]);
    grashof1 = classifyGrashof(d46, p.a, p.b, p.c);
    grashofLoops.push({ label: 'Driven 4-Bar (O₄–A–B–O₆)', info: grashof1 });
  } else {
    // Slider, triad 6-bar, or custom graph: synthetic Grashof placeholder
    const crankLen =
      mechanism.type === 'custom'
        ? mechanism.params.graph.input.kind === 'rotary'
          ? mechanism.params.graph.input.length
          : mechanism.params.graph.input.armLength
        : mechanism.type === 'stephenson3B'
          ? mechanism.params.f
          : mechanism.params.a;
    grashof1 = {
      classification: 'crank-rocker',
      d: 0,
      s: crankLen,
      l: crankLen,
      p: crankLen,
      q: crankLen,
      margin: 0,
      shortestLink: 'crank',
      crankCanRotateFully: checkMechanismFullRotation(mechanism),
    };
  }

  const fullRotation = checkMechanismFullRotation(mechanism);
  const thresholdRad = degToRad(options.transmissionWarningDeg ?? 40);
  const pressureThresholdRad = degToRad(options.pressureWarningDeg ?? 30);
  const dyadCount = sweep.mu.length;

  const dyadMinMu = new Array<number>(dyadCount).fill(Infinity);
  const dyadMaxMu = new Array<number>(dyadCount).fill(-Infinity);
  const dyadMinTheta = new Array<number>(dyadCount).fill(0);
  const dyadMaxTheta = new Array<number>(dyadCount).fill(0);
  const dyadValidCount = new Array<number>(dyadCount).fill(0);

  let pMinX = Infinity;
  let pMaxX = -Infinity;
  let pMinY = Infinity;
  let pMaxY = -Infinity;

  let fMinX = Infinity;
  let fMaxX = -Infinity;
  let fMinY = Infinity;
  let fMaxY = -Infinity;
  for (const pt of Object.values(plan.groundJoints)) {
    if (pt[0] < fMinX) fMinX = pt[0];
    if (pt[0] > fMaxX) fMaxX = pt[0];
    if (pt[1] < fMinY) fMinY = pt[1];
    if (pt[1] > fMaxY) fMaxY = pt[1];
  }

  let assembledCount = 0;
  let arcLength = 0;
  let peakSpeed = 0;
  let peakSpeedTheta = 0;

  const N = sweep.sampleCount;
  const dQ = isActuator
    ? N > 1
      ? (sweep.thetas[N - 1]! - sweep.thetas[0]!) / (N - 1)
      : 0
    : N > 0
      ? TWO_PI / N
      : 0;
  const trackEntries = Object.values(sweep.jointTracks);

  for (let i = 0; i < N; i++) {
    const theta = sweep.thetas[i]!;

    for (let dIdx = 0; dIdx < dyadCount; dIdx++) {
      const muVal = sweep.mu[dIdx]![i]!;
      if (Number.isFinite(muVal)) {
        dyadValidCount[dIdx]!++;
        if (muVal < dyadMinMu[dIdx]!) {
          dyadMinMu[dIdx] = muVal;
          dyadMinTheta[dIdx] = theta;
        }
        if (muVal > dyadMaxMu[dIdx]!) {
          dyadMaxMu[dIdx] = muVal;
          dyadMaxTheta[dIdx] = theta;
        }
      }
    }

    if (sweep.assembled[i] !== 1) continue;
    assembledCount++;

    const px = sweep.px[i]!;
    const py = sweep.py[i]!;
    if (px < pMinX) pMinX = px;
    if (px > pMaxX) pMaxX = px;
    if (py < pMinY) pMinY = py;
    if (py > pMaxY) pMaxY = py;

    for (const tr of trackEntries) {
      const tx = tr.x[i]!;
      const ty = tr.y[i]!;
      if (tx < fMinX) fMinX = tx;
      if (tx > fMaxX) fMaxX = tx;
      if (ty < fMinY) fMinY = ty;
      if (ty > fMaxY) fMaxY = ty;
    }

    const nextIdx = (i + 1) % N;
    if ((i + 1 < N || sweep.isClosedCircuit) && sweep.assembled[nextIdx] === 1) {
      const dx = sweep.px[nextIdx]! - px;
      const dy = sweep.py[nextIdx]! - py;
      arcLength += Math.hypot(dx, dy);
    }

    if (sweep.mode === 'crank' && dQ > 0) {
      const prevIdx = isActuator ? Math.max(0, i - 1) : (i - 1 + N) % N;
      const nIdx = isActuator ? Math.min(N - 1, i + 1) : (i + 1) % N;
      const span = isActuator ? (nIdx - prevIdx) * dQ : 2 * dQ;
      if (span > 0 && sweep.assembled[prevIdx] === 1 && sweep.assembled[nIdx] === 1) {
        const vx = (sweep.px[nIdx]! - sweep.px[prevIdx]!) / span;
        const vy = (sweep.py[nIdx]! - sweep.py[prevIdx]!) / span;
        const speed = Math.hypot(vx, vy);
        if (speed > peakSpeed) {
          peakSpeed = speed;
          peakSpeedTheta = theta;
        }
      }
    }
  }

  const transmissionAngles: DyadTransmissionDiagnostics[] = [];
  let overallMin = Infinity;
  let overallMax = -Infinity;
  let overallMinTheta = 0;
  let overallMaxTheta = 0;
  let anyWarning = false;

  for (let dIdx = 0; dIdx < dyadCount; dIdx++) {
    const valid = dyadValidCount[dIdx]! > 0;
    const minVal = valid ? dyadMinMu[dIdx]! : NaN;
    const maxVal = valid ? dyadMaxMu[dIdx]! : NaN;
    const effMin = valid ? Math.min(minVal, Math.PI - maxVal) : 0;
    const warn = valid ? effMin < thresholdRad : assembledCount === 0;
    if (warn) anyWarning = true;
    if (valid && minVal < overallMin) {
      overallMin = minVal;
      overallMinTheta = dyadMinTheta[dIdx]!;
    }
    if (valid && maxVal > overallMax) {
      overallMax = maxVal;
      overallMaxTheta = dyadMaxTheta[dIdx]!;
    }

    transmissionAngles.push({
      dyadIndex: dIdx,
      label: topo.dyadLabels[dIdx] ?? `Loop ${dIdx + 1}`,
      min: minVal,
      max: maxVal,
      minTheta: dyadMinTheta[dIdx]!,
      maxTheta: dyadMaxTheta[dIdx]!,
      thresholdRad,
      warning: warn,
    });
  }

  // Slider diagnostics (stroke, endpoints, quick-return time ratio, pressure angle)
  let sliderDiagnostics: SliderJointDiagnostics[] | undefined;
  if (topo.sliderJoints && topo.sliderJoints.length > 0 && sweep.sliderPositions && sweep.pressureAngles) {
    sliderDiagnostics = [];
    for (let sIdx = 0; sIdx < topo.sliderJoints.length; sIdx++) {
      const jointId = topo.sliderJoints[sIdx]!;
      const sArr = sweep.sliderPositions[sIdx]!;
      const pArr = sweep.pressureAngles[sIdx]!;
      const jTrack = sweep.jointTracks[jointId];

      let minS = Infinity;
      let maxS = -Infinity;
      let minIdx = -1;
      let maxIdx = -1;
      let maxPa = -Infinity;
      let maxPaInput = 0;

      for (let i = 0; i < N; i++) {
        if (sweep.assembled[i] !== 1) continue;
        const sv = sArr[i]!;
        if (Number.isFinite(sv)) {
          if (sv < minS) {
            minS = sv;
            minIdx = i;
          }
          if (sv > maxS) {
            maxS = sv;
            maxIdx = i;
          }
        }
        const pa = pArr[i]!;
        if (Number.isFinite(pa) && pa > maxPa) {
          maxPa = pa;
          maxPaInput = sweep.thetas[i]!;
        }
      }

      const valid = minIdx >= 0 && maxIdx >= 0;
      const minPos: Vec2 =
        valid && jTrack ? [jTrack.x[minIdx]!, jTrack.y[minIdx]!] : [NaN, NaN];
      const maxPos: Vec2 =
        valid && jTrack ? [jTrack.x[maxIdx]!, jTrack.y[maxIdx]!] : [NaN, NaN];
      const minInput = valid
        ? isActuator
          ? sweep.thetas[minIdx]!
          : refineExtremumTheta(sArr, sweep.thetas, sweep.assembled, minIdx, N)
        : 0;
      const maxInput = valid
        ? isActuator
          ? sweep.thetas[maxIdx]!
          : refineExtremumTheta(sArr, sweep.thetas, sweep.assembled, maxIdx, N)
        : 0;

      let timeRatio: number | null = null;
      if (mechanism.type === 'invertedSliderCrank' && fullRotation) {
        const d = Math.hypot(
          mechanism.params.O4[0] - mechanism.params.O2[0],
          mechanism.params.O4[1] - mechanism.params.O2[1],
        );
        const a = mechanism.params.a;
        const ratio = d > a ? a / d : d / a;
        if (ratio > 0 && ratio < 1) {
          const halfDiff = 2 * Math.asin(ratio);
          timeRatio = (Math.PI + halfDiff) / (Math.PI - halfDiff);
        } else {
          timeRatio = 1;
        }
      } else if (valid && !isActuator && fullRotation) {
        const dt1 = normalizeAngleRad(maxInput - minInput);
        const dt2 = TWO_PI - dt1;
        const lo = Math.min(dt1, dt2);
        const hi = Math.max(dt1, dt2);
        if (lo > 1e-6) {
          timeRatio = hi / lo;
        }
      }

      sliderDiagnostics.push({
        jointId,
        strokeMm: valid ? maxS - minS : 0,
        minPos,
        maxPos,
        minInput,
        maxInput,
        timeRatio,
        maxPressureAngleRad: Number.isFinite(maxPa) ? maxPa : NaN,
        maxPressureAngleInput: maxPaInput,
        thresholdRad: pressureThresholdRad,
        warning: Number.isFinite(maxPa) ? maxPa > pressureThresholdRad : true,
      });
    }
  }

  let actuatorDiagnostics: ActuatorDiagnostics | undefined;
  if (mechanism.type === 'actuatorFourBar') {
    actuatorDiagnostics = {
      minLengthMm: mechanism.params.minLength,
      maxLengthMm: mechanism.params.maxLength,
      strokeMm: mechanism.params.maxLength - mechanism.params.minLength,
      assembledFraction: N > 0 ? assembledCount / N : 0,
    };
  }

  const deadPoints = findMechanismLimitAngles(mechanism);
  const unassembledRanges = findMechanismUnassembledRanges(sweep);
  const hasAssembled = assembledCount > 0;

  return {
    type: mechanism.type,
    inputKind: plan.inputKind,
    solveClass: plan.solveClass,
    grashofLoops,
    grashof: grashof1,
    fullRotation,
    transmissionAngles,
    transmissionAngle: {
      min: Number.isFinite(overallMin) ? overallMin : NaN,
      max: Number.isFinite(overallMax) ? overallMax : NaN,
      minTheta: overallMinTheta,
      maxTheta: overallMaxTheta,
      thresholdRad,
      warning: anyWarning || !hasAssembled,
    },
    ...(sliderDiagnostics ? { sliderDiagnostics } : {}),
    ...(actuatorDiagnostics ? { actuatorDiagnostics } : {}),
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
    ...(sweep.maxResidualMm !== undefined ? { maxLoopResidualMm: sweep.maxResidualMm } : {}),
    ...(sweep.singularityAngles && sweep.singularityAngles.length > 0
      ? { singularityAngles: sweep.singularityAngles }
      : {}),
  };
}
