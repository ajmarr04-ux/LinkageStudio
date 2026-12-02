import {
  analyzePhysicalCycle,
  autoAssignLayers,
  createErrorScratch,
  defaultSessionLoads,
  defaultSessionPhysical,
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
  type MechanismConfig,
  type MechanismType,
  type ResampledTarget,
  type SessionLoads,
  type SessionPhysical,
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
  readonly physical: SessionPhysical | null;
  readonly hasDynamicConstraints: boolean;
  readonly hasPhysicalConstraints: boolean;
  readonly physicalPadMm: number;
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
    physical?: SessionPhysical | null,
  ) {
    this.mechanismType = mechanismType;
    this.dim = dimForMechanismType(mechanismType);
    this.target = target;
    this.rawTarget = rawTarget;
    this.placement = placement;
    this.constraints = constraints;
    this.loads = loads ?? defaultSessionLoads();
    this.rpm = Number.isFinite(rpm) ? rpm : 30;
    this.physical = physical ?? null;
    this.hasDynamicConstraints =
      (constraints.maxPeakTorqueNm !== null && constraints.maxPeakTorqueNm !== undefined) ||
      (constraints.maxPeakAccelMmS2 !== null && constraints.maxPeakAccelMmS2 !== undefined);
    this.hasPhysicalConstraints = Boolean(
      constraints.noInterference ||
        (constraints.minClearanceMm !== null && constraints.minClearanceMm !== undefined),
    );
    this.physicalPadMm = this.physical?.enabled
      ? Math.max(this.physical.bossDiameterMm * 0.5, (this.physical.defaultBarWidthMm ?? 12) * 0.5)
      : 0;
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
    if (type !== 'fourbar' && type !== 'watt2' && type !== 'stephenson3') {
      this.evaluateGeneric(v, branches, out);
      return;
    }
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

    // 3. Full-cycle bounding box check (padded by physical outline radius when enabled)
    if (box !== null) {
      const pad = this.physicalPadMm;
      violation += computeBoxViolation(
        this.sweepOut.minX - pad,
        this.sweepOut.maxX + pad,
        this.sweepOut.minY - pad,
        this.sweepOut.maxY + pad,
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

    if (this.hasPhysicalConstraints && violation < 50) {
      const mech = vectorToMechanism(type, v, branches, theta0Rad);
      violation += this.evaluatePhysicalViolation(mech);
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

  private evaluatePhysicalViolation(mech: MechanismConfig): number {
    const c = this.constraints;
    const reqClearance =
      c.minClearanceMm !== null && c.minClearanceMm !== undefined
        ? c.minClearanceMm
        : (this.physical?.minClearanceMm ?? 1);
    const basePhys: SessionPhysical = {
      ...(this.physical ?? defaultSessionPhysical(mech.type)),
      enabled: true,
      minClearanceMm: reqClearance,
    };
    const assigned = autoAssignLayers(mech, basePhys, {
      numSamples: 48,
      minClearanceMm: reqClearance,
    });
    const stacked: SessionPhysical = {
      ...basePhys,
      links: Object.fromEntries(
        Object.entries(assigned.layers).map(([k, layer]) => [
          k,
          { ...(basePhys.links?.[k as keyof typeof basePhys.links] ?? {}), layer: layer! },
        ]),
      ),
    };
    const report = analyzePhysicalCycle(mech, stacked, {
      numSamples: 48,
      refineContacts: false,
    });
    let viol = 0;
    if (c.noInterference && report.hasInterference) {
      let pen = 0;
      for (const ev of report.events) pen += ev.maxPenetrationMm;
      viol += Math.max(0.5, pen);
    }
    if (
      c.minClearanceMm !== null &&
      c.minClearanceMm !== undefined &&
      Number.isFinite(report.minClearanceMm) &&
      report.minClearanceMm < c.minClearanceMm - 1e-6
    ) {
      viol += c.minClearanceMm - report.minClearanceMm;
    }
    return viol;
  }

  /**
   * Generic compiled-plan fitness evaluation for v2.2 mechanisms
   * (Watt I, slider-crank, inverted slider-crank, 6-bar slider, and actuator 4-bar).
   */
  private evaluateGeneric(v: Float64Array, branches: readonly Branch[], out: FitnessResult): void {
    const type = this.mechanismType;
    const c = this.constraints;
    const lMin = c.minLinkLength;
    const lMax = c.maxLinkLength;
    const box = c.boundingBox;
    const pc = c.pivotConstraints ?? {};

    const mech = vectorToMechanism(type, v, branches, 0);
    let violation = 0;

    // Extract bar lengths and ground pivots for basic bounds
    const barLengths: number[] = [];
    const groundPts: Array<[number, number]> = [];
    if (mech.type === 'sliderCrank') {
      const p = mech.params;
      groundPts.push(p.O2);
      barLengths.push(p.a, p.b);
      violation += computePivotViolation(p.O2[0], p.O2[1], pc.O2);
    } else if (mech.type === 'invertedSliderCrank') {
      const p = mech.params;
      groundPts.push(p.O2, p.O4);
      barLengths.push(Math.hypot(p.O4[0] - p.O2[0], p.O4[1] - p.O2[1]), p.a, p.slotLength);
      violation += computePivotViolation(p.O2[0], p.O2[1], pc.O2);
      violation += computePivotViolation(p.O4[0], p.O4[1], pc.O4);
    } else if (mech.type === 'watt1') {
      const p = mech.params;
      groundPts.push(p.O2, p.O4);
      barLengths.push(Math.hypot(p.O4[0] - p.O2[0], p.O4[1] - p.O2[1]), p.a, p.b, p.c, p.e, p.f);
      violation += computePivotViolation(p.O2[0], p.O2[1], pc.O2);
      violation += computePivotViolation(p.O4[0], p.O4[1], pc.O4);
    } else if (mech.type === 'sixbarSlider') {
      const p = mech.params;
      groundPts.push(p.O2, p.O4);
      barLengths.push(Math.hypot(p.O4[0] - p.O2[0], p.O4[1] - p.O2[1]), p.a, p.b, p.c, p.e);
      violation += computePivotViolation(p.O2[0], p.O2[1], pc.O2);
      violation += computePivotViolation(p.O4[0], p.O4[1], pc.O4);
    } else if (mech.type === 'actuatorFourBar') {
      const p = mech.params;
      groundPts.push(p.O2, p.O4, p.O6);
      barLengths.push(
        Math.hypot(p.O4[0] - p.O2[0], p.O4[1] - p.O2[1]),
        Math.hypot(p.O6[0] - p.O4[0], p.O6[1] - p.O4[1]),
        p.a,
        p.b,
        p.c,
      );
      violation += computePivotViolation(p.O2[0], p.O2[1], pc.O2);
      violation += computePivotViolation(p.O4[0], p.O4[1], pc.O4);
      violation += computePivotViolation(p.O6[0], p.O6[1], pc.O6);
      if (p.maxLength <= p.minLength + 1e-6) {
        violation += 10 + Math.abs(p.minLength - p.maxLength);
      }
      if (c.actuatorBoundsMm) {
        if (p.minLength < c.actuatorBoundsMm[0]) violation += c.actuatorBoundsMm[0] - p.minLength;
        if (p.maxLength > c.actuatorBoundsMm[1]) violation += p.maxLength - c.actuatorBoundsMm[1];
      }
    }

    let minBar = Infinity;
    let maxBar = 0;
    for (const L of barLengths) {
      if (L < lMin) violation += lMin - L;
      if (lMax !== null && L > lMax) violation += L - lMax;
      if (L < minBar) minBar = L;
      if (L > maxBar) maxBar = L;
    }
    const lengthRatio = maxBar / Math.max(minBar, 1e-6);

    const sw = sweepMechanism(mech, { numSamples: this.scratch.sweepCount, mode: 'crank' });
    const n = sw.sampleCount;
    let assembledCount = 0;
    let minMu = Math.PI;
    let maxPressureRad = 0;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const gp of groundPts) {
      if (gp[0] < minX) minX = gp[0];
      if (gp[0] > maxX) maxX = gp[0];
      if (gp[1] < minY) minY = gp[1];
      if (gp[1] > maxY) maxY = gp[1];
    }

    for (let i = 0; i < n; i++) {
      this.scratch.sweepPx[i] = sw.px[i]!;
      this.scratch.sweepPy[i] = sw.py[i]!;
      if (sw.assembled[i] === 1) {
        assembledCount++;
        for (const muArr of sw.mu) {
          const mv = muArr[i]!;
          if (Number.isFinite(mv)) {
            const eff = Math.min(mv, Math.PI - mv);
            if (eff < minMu) minMu = eff;
          }
        }
        if (sw.pressureAngles) {
          for (const paArr of sw.pressureAngles) {
            const pa = paArr[i]!;
            if (Number.isFinite(pa) && pa > maxPressureRad) maxPressureRad = pa;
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

    const isActuator = mech.type === 'actuatorFourBar';
    const fullyAssembled = assembledCount === n;
    if ((c.fullRotation || isActuator) && !fullyAssembled) {
      violation += 20 * (1 - assembledCount / n) + 5;
    }

    if (box !== null && assembledCount > 0) {
      violation += computeBoxViolation(minX, maxX, minY, maxY, box);
    }

    const minMuDeg = Number.isFinite(minMu) ? radToDeg(minMu) : 0;
    if (c.minTransmissionAngleHard && minMuDeg < c.minTransmissionAngleDeg) {
      violation += (c.minTransmissionAngleDeg - minMuDeg) * 0.5;
    }

    let rmsMm = 1e6;
    let matchedScale = 1;
    const theta0Rad = 0;

    if (assembledCount >= 16) {
      const compactCount = fullyAssembled
        ? n
        : (() => {
            let k = 0;
            for (let i = 0; i < n; i++) {
              if (sw.assembled[i] === 1) {
                this.scratch.sweepPx[k] = sw.px[i]!;
                this.scratch.sweepPy[k] = sw.py[i]!;
                k++;
              }
            }
            return k;
          })();

      const isClosedCurve = !isActuator && fullyAssembled && this.target.closed;
      if (isClosedCurve) {
        const resampled = resampleFloat64CurveArcLength(
          this.scratch.sweepPx,
          this.scratch.sweepPy,
          compactCount,
          this.target.n,
          true,
          this.scratch.resX,
          this.scratch.resY,
          this.scratch.cumLen,
        );
        if (resampled) {
          const err = evaluateClosedCurveError(
            this.scratch.resX,
            this.scratch.resY,
            this.target,
            this.placement,
            this.scratch,
            false,
          );
          rmsMm = err.rmsMm;
          matchedScale = err.scale;
        }
      } else {
        const err = evaluateOpenCurveError(
          this.scratch.sweepPx,
          this.scratch.sweepPy,
          compactCount,
          this.target,
          this.placement,
          this.scratch,
          false,
        );
        rmsMm = err.rmsMm;
        matchedScale = err.scale;
      }
    }

    let softPenalty = 0;
    if (!c.minTransmissionAngleHard && minMuDeg < c.minTransmissionAngleDeg) {
      softPenalty += (c.minTransmissionAngleDeg - minMuDeg) * 0.25;
    }
    if (lengthRatio > c.maxLengthRatio) {
      softPenalty += (lengthRatio - c.maxLengthRatio) * 0.5;
    }
    const maxPaDeg = c.maxPressureAngleDeg ?? 30;
    const actualPaDeg = radToDeg(maxPressureRad);
    if (actualPaDeg > maxPaDeg) {
      softPenalty += (actualPaDeg - maxPaDeg) * 0.3;
    }

    let peakTorqueNm = 0;
    let peakAccelMmS2 = 0;
    if (this.hasDynamicConstraints && fullyAssembled) {
      const kin = sweepKinematics(mech, sw);
      const kinetics = evaluateKineticsSweep(mech, sw, kin, this.loads, this.rpm);
      peakTorqueNm = Math.abs(kinetics.summary.peakTorqueNm);
      peakAccelMmS2 = kinetics.summary.peakAccelMmS2;
      if (c.maxPeakTorqueNm && peakTorqueNm > c.maxPeakTorqueNm) {
        softPenalty += ((peakTorqueNm - c.maxPeakTorqueNm) / Math.max(c.maxPeakTorqueNm, 1e-3)) * 20;
      }
      if (c.maxPeakAccelMmS2 && peakAccelMmS2 > c.maxPeakAccelMmS2) {
        softPenalty +=
          ((peakAccelMmS2 - c.maxPeakAccelMmS2) / Math.max(c.maxPeakAccelMmS2, 1)) * 20;
      }
    }

    if (this.hasPhysicalConstraints && fullyAssembled && violation < 50) {
      violation += this.evaluatePhysicalViolation(mech);
    }

    out.feasible = violation <= 1e-9 && Number.isFinite(rmsMm) && rmsMm < 1e5;
    out.violation = violation;
    out.rmsMm = rmsMm;
    out.objective = rmsMm + softPenalty;
    out.minMuRad = minMu;
    out.lengthRatio = lengthRatio;
    out.minX = Number.isFinite(minX) ? minX : 0;
    out.maxX = Number.isFinite(maxX) ? maxX : 0;
    out.minY = Number.isFinite(minY) ? minY : 0;
    out.maxY = Number.isFinite(maxY) ? maxY : 0;
    out.matchedScale = matchedScale;
    out.theta0Rad = theta0Rad;
    out.timingMaxMm = 0;
    out.precisionMaxMm = 0;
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
