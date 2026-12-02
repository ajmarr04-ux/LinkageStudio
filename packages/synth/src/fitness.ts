import {
  createErrorScratch,
  defaultSessionLoads,
  degToRad,
  evaluateClosedCurveError,
  evaluateKineticsSweep,
  evaluateOpenCurveError,
  evaluatePrecisionPointsError,
  evaluateTimedCurveError,
  extractTimedPins,
  isFourBarCrankGrashofFast,
  radToDeg,
  resampleFloat64CurveArcLength,
  solveFourBarPointFast,
  solveStephenson3PointFast,
  solveWatt2PointFast,
  sweepFourBarFast,
  sweepKinematics,
  sweepMechanism,
  sweepStephenson3Fast,
  sweepWatt2Fast,
  type Branch,
  type ErrorScratch,
  type FastFourBarSweepOut,
  type MechanismType,
  type ResampledTarget,
  type SessionLoads,
  type TargetPath,
  type TargetPlacement,
  type TimedPin,
} from '@linkage-studio/core';
import {
  computeBoxViolation,
  computePivotViolation,
  dimForMechanismType,
  vectorToMechanism,
} from './constraints.js';
import type { SynthesisConstraints } from './types.js';

export interface FitnessResult {
  feasible: boolean;
  /** Sum of hard constraint violations (0 when feasible) */
  violation: number;
  /** Fit RMS error in mm (Infinity if unassembled / rejected early) */
  rmsMm: number;
  /** Objective = rmsMm + softPenalty (used to compare feasible solutions) */
  objective: number;
  /** Minimum transmission angle in radians (worst across all loops) */
  minMuRad: number;
  /** Longest/shortest link length ratio */
  lengthRatio: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  matchedScale: number;
  theta0Rad: number;
  timingMaxMm: number;
  precisionMaxMm: number;
  peakTorqueNm: number;
  peakAccelMmS2: number;
}

/**
 * Deb's feasibility comparison:
 * - Feasible always beats infeasible.
 * - Between two infeasible individuals, smaller total violation wins (tie-break by objective).
 * - Between two feasible individuals, smaller objective wins.
 */
export function isBetterDeb(a: FitnessResult, b: FitnessResult): boolean {
  if (a.feasible && !b.feasible) return true;
  if (!a.feasible && b.feasible) return false;
  if (!a.feasible && !b.feasible) {
    if (Math.abs(a.violation - b.violation) > 1e-12) {
      return a.violation < b.violation;
    }
    return a.objective < b.objective;
  }
  return a.objective < b.objective;
}

export class MechanismEvaluator {
  readonly mechanismType: MechanismType;
  readonly dim: number;
  readonly target: ResampledTarget;
  readonly rawTarget: TargetPath | null;
  readonly placement: TargetPlacement;
  readonly constraints: SynthesisConstraints;
  readonly loads: SessionLoads;
  readonly rpm: number;
  readonly hasDynamicConstraints: boolean;
  readonly scratch: ErrorScratch;
  readonly timedPins: TimedPin[];
  readonly precisionPoints: Array<{ x: number; y: number }>;
  readonly hasPath: boolean;
  private readonly sweepOut: FastFourBarSweepOut;
  private readonly ptScratch = new Float64Array(2);
  evaluations = 0;

  constructor(
    mechanismType: MechanismType,
    target: ResampledTarget,
    placement: TargetPlacement,
    constraints: SynthesisConstraints,
    sweepSamples = 256,
    rawTarget: TargetPath | null = null,
    loads?: SessionLoads | null,
    rpm = 30,
  ) {
    this.mechanismType = mechanismType;
    this.dim = dimForMechanismType(mechanismType);
    this.target = target;
    this.rawTarget = rawTarget;
    this.placement = placement;
    this.constraints = constraints;
    this.loads = loads ?? defaultSessionLoads();
    this.rpm = Number.isFinite(rpm) ? rpm : 30;
    this.hasDynamicConstraints =
      (constraints.maxPeakTorqueNm !== null && constraints.maxPeakTorqueNm !== undefined) ||
      (constraints.maxPeakAccelMmS2 !== null && constraints.maxPeakAccelMmS2 !== undefined);
    this.scratch = createErrorScratch(Math.max(128, target.n), sweepSamples);
    this.timedPins = rawTarget ? extractTimedPins(rawTarget) : [];
    this.precisionPoints = rawTarget?.precision
      ? rawTarget.precision.map((p) => ({ x: p.point[0], y: p.point[1] }))
      : [];
    this.hasPath = rawTarget ? rawTarget.points.length >= 2 : true;
    this.sweepOut = {
      assembled: false,
      assembledCount: 0,
      minMu: 0,
      minX: 0,
      maxX: 0,
      minY: 0,
      maxY: 0,
    };
  }

  /**
   * Evaluate a D-dimensional mechanism parameter vector into `out`.
   */
  evaluate(v: Float64Array, branches: readonly Branch[], out: FitnessResult): void {
    this.evaluations++;
    const type = this.mechanismType;
    const c = this.constraints;
    const lMin = c.minLinkLength;
    const lMax = c.maxLinkLength;
    const box = c.boundingBox;
    const pc = c.pivotConstraints ?? {};

    let violation = 0;

    // Extract Loop 1 geometry (common to all 3 types)
    const o2x = v[0]!;
    const o2y = v[1]!;
    const o4x = v[2]!;
    const o4y = v[3]!;
    const is6 = type !== 'fourbar';
    const o6x = is6 ? v[4]! : 0;
    const o6y = is6 ? v[5]! : 0;
    const a = is6 ? v[6]! : v[4]!;
    const b = is6 ? v[7]! : v[5]!;
    const cLen = is6 ? v[8]! : v[6]!;
    const d1 = Math.hypot(o4x - o2x, o4y - o2y);

    // 1. Cheap hard constraint pre-checks (no trig!)
    if (d1 < lMin) violation += lMin - d1;
    if (a < lMin) violation += lMin - a;
    if (b < lMin) violation += lMin - b;
    if (cLen < lMin) violation += lMin - cLen;

    let minBar = Math.min(d1, a, b, cLen);
    let maxBar = Math.max(d1, a, b, cLen);

    if (is6) {
      const drvU = v[9]!;
      const drvV = v[10]!;
      const l2a = v[11]!;
      const l2b = v[12]!;
      const pu = v[13]!;
      const pv = v[14]!;
      const drvDist = Math.hypot(drvU, drvV);
      const pDist = Math.hypot(pu, pv);
      const d46 = Math.hypot(o6x - o4x, o6y - o4y);
      const d26 = Math.hypot(o6x - o2x, o6y - o2y);

      if (l2a < lMin) violation += lMin - l2a;
      if (l2b < lMin) violation += lMin - l2b;
      if (d46 < lMin) violation += lMin - d46;

      minBar = Math.min(minBar, l2a, l2b);
      maxBar = Math.max(maxBar, l2a, l2b, d46, d26);

      if (lMax !== null) {
        if (d1 > lMax) violation += d1 - lMax;
        if (a > lMax) violation += a - lMax;
        if (b > lMax) violation += b - lMax;
        if (cLen > lMax) violation += cLen - lMax;
        if (l2a > lMax) violation += l2a - lMax;
        if (l2b > lMax) violation += l2b - lMax;
        if (drvDist > lMax) violation += drvDist - lMax;
        if (pDist > lMax) violation += pDist - lMax;
      }

      violation += computePivotViolation(o2x, o2y, pc.O2);
      violation += computePivotViolation(o4x, o4y, pc.O4);
      violation += computePivotViolation(o6x, o6y, pc.O6);

      if (box !== null) {
        if (o2x < box.minX) violation += box.minX - o2x;
        if (o2x > box.maxX) violation += o2x - box.maxX;
        if (o2y < box.minY) violation += box.minY - o2y;
        if (o2y > box.maxY) violation += o2y - box.maxY;
        if (o4x < box.minX) violation += box.minX - o4x;
        if (o4x > box.maxX) violation += o4x - box.maxX;
        if (o4y < box.minY) violation += box.minY - o4y;
        if (o4y > box.maxY) violation += o4y - box.maxY;
        if (o6x < box.minX) violation += box.minX - o6x;
        if (o6x > box.maxX) violation += o6x - box.maxX;
        if (o6y < box.minY) violation += box.minY - o6y;
        if (o6y > box.maxY) violation += o6y - box.maxY;
      }
    } else {
      const pu = v[7]!;
      const pv = v[8]!;
      const pDist = Math.hypot(pu, pv);
      if (lMax !== null) {
        if (d1 > lMax) violation += d1 - lMax;
        if (a > lMax) violation += a - lMax;
        if (b > lMax) violation += b - lMax;
        if (cLen > lMax) violation += cLen - lMax;
        if (pDist > lMax) violation += pDist - lMax;
      }
      violation += computePivotViolation(o2x, o2y, pc.O2);
      violation += computePivotViolation(o4x, o4y, pc.O4);

      if (box !== null) {
        if (o2x < box.minX) violation += box.minX - o2x;
        if (o2x > box.maxX) violation += o2x - box.maxX;
        if (o2y < box.minY) violation += box.minY - o2y;
        if (o2y > box.maxY) violation += o2y - box.maxY;
        if (o4x < box.minX) violation += box.minX - o4x;
        if (o4x > box.maxX) violation += o4x - box.maxX;
        if (o4y < box.minY) violation += box.minY - o4y;
        if (o4y > box.maxY) violation += o4y - box.maxY;
      }
    }

    const lengthRatio = maxBar / Math.max(minBar, 1e-6);

    // Loop 1 Grashof pre-check for full crank rotation
    if (c.fullRotation && !isFourBarCrankGrashofFast(d1, a, b, cLen)) {
      const s = Math.min(d1, a, b, cLen);
      const l = Math.max(d1, a, b, cLen);
      const sum = d1 + a + b + cLen;
      const grashofExcess = Math.max(0, 2 * (s + l) - sum);
      const shortestPenalty = s !== a && s !== d1 ? Math.min(a, d1) - s : 0;
      violation += 10 + grashofExcess + shortestPenalty;

      out.feasible = false;
      out.violation = violation;
      out.rmsMm = 1e6;
      out.objective = 1e6;
      out.minMuRad = 0;
      out.lengthRatio = lengthRatio;
      out.minX = is6 ? Math.min(o2x, o4x, o6x) : Math.min(o2x, o4x);
      out.maxX = is6 ? Math.max(o2x, o4x, o6x) : Math.max(o2x, o4x);
      out.minY = is6 ? Math.min(o2y, o4y, o6y) : Math.min(o2y, o4y);
      out.maxY = is6 ? Math.max(o2y, o4y, o6y) : Math.max(o2y, o4y);
      out.matchedScale = 1;
      out.theta0Rad = 0;
      out.timingMaxMm = 0;
      out.precisionMaxMm = 0;
      out.peakTorqueNm = 0;
      out.peakAccelMmS2 = 0;
      return;
    }

    // 2. Fast 256-sample sweep
    const b1: Branch = branches[0] ?? 1;
    const b2: Branch = branches[1] ?? 1;
    let assembled = false;

    if (type === 'fourbar') {
      assembled = sweepFourBarFast(
        o2x,
        o2y,
        o4x,
        o4y,
        a,
        b,
        cLen,
        v[7]!,
        v[8]!,
        b1,
        this.scratch.sweepCount,
        this.scratch.sweepPx,
        this.scratch.sweepPy,
        this.sweepOut,
        c.fullRotation,
      );
    } else if (type === 'watt2') {
      assembled = sweepWatt2Fast(
        o2x,
        o2y,
        o4x,
        o4y,
        o6x,
        o6y,
        a,
        b,
        cLen,
        v[9]!,
        v[10]!,
        v[11]!,
        v[12]!,
        v[13]!,
        v[14]!,
        b1,
        b2,
        this.scratch.sweepCount,
        this.scratch.sweepPx,
        this.scratch.sweepPy,
        this.sweepOut,
        c.fullRotation,
      );
    } else {
      assembled = sweepStephenson3Fast(
        o2x,
        o2y,
        o4x,
        o4y,
        o6x,
        o6y,
        a,
        b,
        cLen,
        v[9]!,
        v[10]!,
        v[11]!,
        v[12]!,
        v[13]!,
        v[14]!,
        b1,
        b2,
        this.scratch.sweepCount,
        this.scratch.sweepPx,
        this.scratch.sweepPy,
        this.sweepOut,
        c.fullRotation,
      );
    }

    if (!assembled) {
      const fracMissing = 1 - this.sweepOut.assembledCount / this.scratch.sweepCount;
      violation += 20 * (0.2 + fracMissing);
      out.feasible = false;
      out.violation = violation;
      out.rmsMm = 1e6;
      out.objective = 1e6;
      out.minMuRad = 0;
      out.lengthRatio = lengthRatio;
      out.minX = this.sweepOut.minX;
      out.maxX = this.sweepOut.maxX;
      out.minY = this.sweepOut.minY;
      out.maxY = this.sweepOut.maxY;
      out.matchedScale = 1;
      out.theta0Rad = 0;
      out.timingMaxMm = 0;
      out.precisionMaxMm = 0;
      return;
    }

    // 3. Full-cycle bounding box check
    if (box !== null) {
      violation += computeBoxViolation(
        this.sweepOut.minX,
        this.sweepOut.maxX,
        this.sweepOut.minY,
        this.sweepOut.maxY,
        box,
      );
    }

    // 4. Transmission angle (hard or soft)
    const minMuDeg = radToDeg(this.sweepOut.minMu);
    let softPenalty = 0;
    const scaleRef = this.target.diagonal * 0.01;
    if (minMuDeg < c.minTransmissionAngleDeg) {
      const deficit = c.minTransmissionAngleDeg - minMuDeg;
      if (c.minTransmissionAngleHard) {
        violation += deficit;
      } else {
        softPenalty += scaleRef * 0.25 * deficit;
      }
    }

    if (lengthRatio > c.maxLengthRatio) {
      softPenalty += scaleRef * 0.5 * (lengthRatio - c.maxLengthRatio);
    }

    // 5. Fit error: path (closed or open) + timing pins + ordered precision points
    let rmsMm = 0;
    let matchedScale = 1;
    let theta0Rad = c.lockTheta0 ? degToRad(c.theta0Deg) : 0;
    let timingMaxMm = 0;
    let precisionMaxMm = 0;

    if (this.hasPath) {
      if (this.target.closed) {
        resampleFloat64CurveArcLength(
          this.scratch.sweepPx,
          this.scratch.sweepPy,
          this.scratch.sweepCount,
          this.target.n,
          true,
          this.scratch.resX,
          this.scratch.resY,
          this.scratch.cumLen,
        );
        const err = evaluateClosedCurveError(
          this.scratch.resX,
          this.scratch.resY,
          this.target,
          this.placement,
          this.scratch,
          false,
          c.crankDirection,
        );
        rmsMm = err.rmsMm;
        matchedScale = err.scale;
      } else {
        const err = evaluateOpenCurveError(
          this.scratch.sweepPx,
          this.scratch.sweepPy,
          this.scratch.sweepCount,
          this.target,
          this.placement,
          this.scratch,
          false,
          c.crankDirection,
        );
        rmsMm = err.rmsMm;
        matchedScale = err.scale;
      }
    }

    if (this.timedPins.length > 0) {
      const solvePt = (th: number, ptOut: Float64Array): boolean => {
        if (type === 'fourbar') {
          return solveFourBarPointFast(o2x, o2y, o4x, o4y, a, b, cLen, v[7]!, v[8]!, b1, th, ptOut);
        }
        if (type === 'watt2') {
          return solveWatt2PointFast(
            o2x, o2y, o4x, o4y, o6x, o6y, a, b, cLen,
            v[9]!, v[10]!, v[11]!, v[12]!, v[13]!, v[14]!, b1, b2, th, ptOut,
          );
        }
        return solveStephenson3PointFast(
          o2x, o2y, o4x, o4y, o6x, o6y, a, b, cLen,
          v[9]!, v[10]!, v[11]!, v[12]!, v[13]!, v[14]!, b1, b2, th, ptOut,
        );
      };

      const timedRes = evaluateTimedCurveError(
        this.timedPins,
        solvePt,
        c.crankDirection,
        c.lockTheta0,
        degToRad(c.theta0Deg),
        c.timingToleranceMm,
        this.ptScratch,
      );

      if (!timedRes.assembled) {
        violation += 20;
      } else {
        theta0Rad = timedRes.theta0Rad;
        timingMaxMm = timedRes.maxMm;
        if (c.timingHard) {
          violation += timedRes.violationMm;
        } else {
          softPenalty += timedRes.rmsMm * 1.5;
        }
        if (!this.hasPath || this.timedPins.length >= 16) {
          rmsMm = timedRes.rmsMm;
        } else {
          // Partial timing alongside a path: include timing RMS in objective so feasible points improve smoothly
          rmsMm = Math.hypot(rmsMm, timedRes.rmsMm * 0.5);
        }
      }
    }

    if (this.precisionPoints.length > 0) {
      const precRes = evaluatePrecisionPointsError(
        this.precisionPoints,
        this.scratch.sweepPx,
        this.scratch.sweepPy,
        this.scratch.sweepCount,
        c.crankDirection,
        c.precisionToleranceMm,
      );
      precisionMaxMm = precRes.maxMm;
      violation += precRes.violationMm;
      if (!this.hasPath && this.timedPins.length === 0) {
        rmsMm = precRes.rmsMm;
      }
    }

    let peakTorqueNm = 0;
    let peakAccelMmS2 = 0;
    if (this.hasDynamicConstraints) {
      const mech = vectorToMechanism(type, v, branches, theta0Rad);
      const dynSweep = sweepMechanism(mech, { numSamples: 96, mode: 'crank' });
      const dynKin = sweepKinematics(mech, dynSweep);
      const dynKinetics = evaluateKineticsSweep(mech, dynSweep, dynKin, this.loads, this.rpm);
      peakTorqueNm = Math.abs(dynKinetics.summary.peakTorqueNm);
      peakAccelMmS2 = dynKinetics.summary.peakAccelMmS2;

      const maxT = c.maxPeakTorqueNm;
      if (maxT !== null && maxT !== undefined && peakTorqueNm > maxT) {
        softPenalty += ((peakTorqueNm - maxT) / Math.max(maxT, 0.1)) * this.target.diagonal * 0.15;
      }
      const maxA = c.maxPeakAccelMmS2;
      if (maxA !== null && maxA !== undefined && peakAccelMmS2 > maxA) {
        softPenalty +=
          ((peakAccelMmS2 - maxA) / Math.max(maxA, 10)) * this.target.diagonal * 0.15;
      }
    }

    out.feasible = violation <= 1e-9;
    out.violation = violation;
    out.rmsMm = rmsMm;
    out.objective = rmsMm + softPenalty;
    out.minMuRad = this.sweepOut.minMu;
    out.lengthRatio = lengthRatio;
    out.minX = this.sweepOut.minX;
    out.maxX = this.sweepOut.maxX;
    out.minY = this.sweepOut.minY;
    out.maxY = this.sweepOut.maxY;
    out.matchedScale = matchedScale;
    out.theta0Rad = theta0Rad;
    out.timingMaxMm = timingMaxMm;
    out.precisionMaxMm = precisionMaxMm;
    out.peakTorqueNm = peakTorqueNm;
    out.peakAccelMmS2 = peakAccelMmS2;
  }
}

/**
 * Backward-compatible 4-bar evaluator wrapper.
 */
export class FourBarEvaluator extends MechanismEvaluator {
  private readonly singleBranch: [Branch] = [1];

  constructor(
    target: ResampledTarget,
    placement: TargetPlacement,
    constraints: SynthesisConstraints,
    sweepSamples = 256,
    rawTarget: TargetPath | null = null,
    loads?: SessionLoads | null,
    rpm = 30,
  ) {
    super('fourbar', target, placement, constraints, sweepSamples, rawTarget, loads, rpm);
  }

  override evaluate(v: Float64Array, branch: Branch | readonly Branch[], out: FitnessResult): void {
    if (typeof branch === 'number') {
      this.singleBranch[0] = branch;
      super.evaluate(v, this.singleBranch, out);
    } else {
      super.evaluate(v, branch, out);
    }
  }
}

export function createEmptyFitness(): FitnessResult {
  return {
    feasible: false,
    violation: Infinity,
    rmsMm: Infinity,
    objective: Infinity,
    minMuRad: 0,
    lengthRatio: Infinity,
    minX: 0,
    maxX: 0,
    minY: 0,
    maxY: 0,
    matchedScale: 1,
    theta0Rad: 0,
    timingMaxMm: 0,
    precisionMaxMm: 0,
    peakTorqueNm: 0,
    peakAccelMmS2: 0,
  };
}

export function copyFitness(src: FitnessResult, dst: FitnessResult): void {
  dst.feasible = src.feasible;
  dst.violation = src.violation;
  dst.rmsMm = src.rmsMm;
  dst.objective = src.objective;
  dst.minMuRad = src.minMuRad;
  dst.lengthRatio = src.lengthRatio;
  dst.minX = src.minX;
  dst.maxX = src.maxX;
  dst.minY = src.minY;
  dst.maxY = src.maxY;
  dst.matchedScale = src.matchedScale;
  dst.theta0Rad = src.theta0Rad;
  dst.timingMaxMm = src.timingMaxMm;
  dst.precisionMaxMm = src.precisionMaxMm;
  dst.peakTorqueNm = src.peakTorqueNm;
  dst.peakAccelMmS2 = src.peakAccelMmS2;
}
