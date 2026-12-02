import {
  createErrorScratch,
  evaluateClosedCurveError,
  isFourBarCrankGrashofFast,
  radToDeg,
  resampleFloat64CurveArcLength,
  sweepFourBarFast,
  type Branch,
  type ErrorScratch,
  type FastFourBarSweepOut,
  type ResampledTarget,
  type TargetPlacement,
} from '@linkage-studio/core';
import { computeBoxViolation } from './constraints.js';
import type { SynthesisConstraints } from './types.js';

export interface FitnessResult {
  feasible: boolean;
  /** Sum of hard constraint violations (0 when feasible) */
  violation: number;
  /** Fit RMS error in mm (Infinity if unassembled / rejected early) */
  rmsMm: number;
  /** Objective = rmsMm + softPenalty (used to compare feasible solutions) */
  objective: number;
  /** Minimum transmission angle in radians */
  minMuRad: number;
  /** Longest/shortest link length ratio */
  lengthRatio: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  matchedScale: number;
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

export class FourBarEvaluator {
  readonly target: ResampledTarget;
  readonly placement: TargetPlacement;
  readonly constraints: SynthesisConstraints;
  readonly scratch: ErrorScratch;
  private readonly sweepOut: FastFourBarSweepOut;
  evaluations = 0;

  constructor(
    target: ResampledTarget,
    placement: TargetPlacement,
    constraints: SynthesisConstraints,
    sweepSamples = 256,
  ) {
    this.target = target;
    this.placement = placement;
    this.constraints = constraints;
    this.scratch = createErrorScratch(target.n, sweepSamples);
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
   * Evaluate a 9D 4-bar parameter vector into `out` with zero heap allocations.
   */
  evaluate(v: Float64Array, branch: Branch, out: FitnessResult): void {
    this.evaluations++;
    const o2x = v[0]!;
    const o2y = v[1]!;
    const o4x = v[2]!;
    const o4y = v[3]!;
    const a = v[4]!;
    const b = v[5]!;
    const c = v[6]!;
    const pu = v[7]!;
    const pv = v[8]!;

    const d = Math.hypot(o4x - o2x, o4y - o2y);
    const pDist = Math.hypot(pu, pv);
    const lMin = this.constraints.minLinkLength;
    const lMax = this.constraints.maxLinkLength;

    // 1. Cheap hard constraint pre-checks (no trig!)
    let violation = 0;

    if (d < lMin) violation += lMin - d;
    if (a < lMin) violation += lMin - a;
    if (b < lMin) violation += lMin - b;
    if (c < lMin) violation += lMin - c;

    if (lMax !== null) {
      if (d > lMax) violation += d - lMax;
      if (a > lMax) violation += a - lMax;
      if (b > lMax) violation += b - lMax;
      if (c > lMax) violation += c - lMax;
      if (pDist > lMax) violation += pDist - lMax;
    }

    // Pivot box pre-check
    const box = this.constraints.boundingBox;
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

    // Grashof pre-check for full crank rotation
    if (this.constraints.fullRotation && !isFourBarCrankGrashofFast(d, a, b, c)) {
      const s = Math.min(d, a, b, c);
      const l = Math.max(d, a, b, c);
      const sum = d + a + b + c;
      // Continuous violation measure to guide DE back into Grashof region
      const grashofExcess = Math.max(0, 2 * (s + l) - sum);
      const shortestPenalty = s !== a && s !== d ? Math.min(a, d) - s : 0;
      violation += 10 + grashofExcess + shortestPenalty;

      out.feasible = false;
      out.violation = violation;
      out.rmsMm = 1e6;
      out.objective = 1e6;
      out.minMuRad = 0;
      out.lengthRatio = l / Math.max(s, 1e-6);
      out.minX = Math.min(o2x, o4x);
      out.maxX = Math.max(o2x, o4x);
      out.minY = Math.min(o2y, o4y);
      out.maxY = Math.max(o2y, o4y);
      out.matchedScale = 1;
      return;
    }

    // 2. Fast 256-sample sweep (aborts at first unassembled sample when fullRotation is on)
    const assembled = sweepFourBarFast(
      o2x,
      o2y,
      o4x,
      o4y,
      a,
      b,
      c,
      pu,
      pv,
      branch,
      this.scratch.sweepCount,
      this.scratch.sweepPx,
      this.scratch.sweepPy,
      this.sweepOut,
      this.constraints.fullRotation,
    );

    const sLen = Math.min(d, a, b, c);
    const lLen = Math.max(d, a, b, c);
    const lengthRatio = lLen / Math.max(sLen, 1e-6);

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
      return;
    }

    // 3. Mechanism bounding box check over full cycle
    if (box !== null) {
      const boxViol = computeBoxViolation(
        this.sweepOut.minX,
        this.sweepOut.maxX,
        this.sweepOut.minY,
        this.sweepOut.maxY,
        box,
      );
      violation += boxViol;
    }

    // 4. Arc-length resample & closed curve FFT error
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
    );

    // 5. Soft penalties (length ratio & min transmission angle)
    let softPenalty = 0;
    const scaleRef = this.target.diagonal * 0.01; // 1% of target diagonal

    if (lengthRatio > this.constraints.maxLengthRatio) {
      softPenalty += scaleRef * 0.5 * (lengthRatio - this.constraints.maxLengthRatio);
    }

    const minMuDeg = radToDeg(this.sweepOut.minMu);
    if (minMuDeg < this.constraints.minTransmissionAngleDeg) {
      const deficit = this.constraints.minTransmissionAngleDeg - minMuDeg;
      softPenalty += scaleRef * 0.25 * deficit;
    }

    out.feasible = violation <= 1e-9;
    out.violation = violation;
    out.rmsMm = err.rmsMm;
    out.objective = err.rmsMm + softPenalty;
    out.minMuRad = this.sweepOut.minMu;
    out.lengthRatio = lengthRatio;
    out.minX = this.sweepOut.minX;
    out.maxX = this.sweepOut.maxX;
    out.minY = this.sweepOut.minY;
    out.maxY = this.sweepOut.maxY;
    out.matchedScale = err.scale;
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
}
