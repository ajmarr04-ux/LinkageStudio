import {
  analyzePhysicalCycle,
  autoAssignLayers,
  computeCognates,
  defaultSessionPhysical,
  evaluateMechanismAgainstTarget,
  radToDeg,
  transformMechanism,
  type Branch,
  type FourBarParams,
  type MechanismConfig,
  type MovingLinkId,
  type ResampledTarget,
  type SessionPhysical,
  type TargetPlacement,
} from '@linkage-studio/core';
import {
  branchesOfMechanism,
  computePivotViolation,
  fourBarToVector,
  mechanismToVector,
  vectorToMechanism,
} from './constraints.js';
import {
  createEmptyFitness,
  isBetterDeb,
  MechanismEvaluator,
  type FitnessResult,
} from './fitness.js';
import type { CandidateCognate, SynthesisCandidate, SynthesisConstraints } from './types.js';

export interface RawCandidate {
  vector: Float64Array;
  branches: Branch[];
  fitness: FitnessResult;
}

/**
 * Normalized parameter distance between two D-dimensional mechanism vectors (0 = identical).
 */
export function normalizedParameterDistance(
  a: Float64Array,
  branchesA: readonly Branch[],
  b: Float64Array,
  branchesB: readonly Branch[],
  scaleRef: number,
): number {
  if (a.length !== b.length || branchesA.length !== branchesB.length) return 1;
  for (let i = 0; i < branchesA.length; i++) {
    if (branchesA[i] !== branchesB[i]) return 1;
  }
  const dim = a.length;
  let sumSq = 0;
  const invScale = 1 / Math.max(scaleRef, 1);
  for (let i = 0; i < dim; i++) {
    const d = (a[i]! - b[i]!) * invScale;
    sumSq += d * d;
  }
  return Math.sqrt(sumSq / dim);
}

/**
 * Deduplicate raw candidates within 2% normalized parameter distance and return top maxCount distinct.
 * Ranking: Deb feasibility -> fit error (rmsMm) -> min transmission angle tie-break.
 */
export function rankAndDedupeRaw(
  rawList: readonly RawCandidate[],
  scaleRef: number,
  maxCount = 10,
  dedupeThreshold = 0.02,
): RawCandidate[] {
  const sorted = [...rawList].sort((x, y) => {
    if (x.fitness.feasible !== y.fitness.feasible) {
      return x.fitness.feasible ? -1 : 1;
    }
    if (!x.fitness.feasible) {
      if (Math.abs(x.fitness.violation - y.fitness.violation) > 1e-9) {
        return x.fitness.violation - y.fitness.violation;
      }
      return x.fitness.rmsMm - y.fitness.rmsMm;
    }
    const errDiff = x.fitness.rmsMm - y.fitness.rmsMm;
    if (Math.abs(errDiff) > Math.max(1e-4, scaleRef * 1e-4)) {
      return errDiff;
    }
    return y.fitness.minMuRad - x.fitness.minMuRad;
  });

  const kept: RawCandidate[] = [];
  for (const cand of sorted) {
    let duplicate = false;
    for (const existing of kept) {
      if (
        normalizedParameterDistance(
          cand.vector,
          cand.branches,
          existing.vector,
          existing.branches,
          scaleRef,
        ) < dedupeThreshold
      ) {
        duplicate = true;
        break;
      }
    }
    if (!duplicate) {
      kept.push(cand);
      if (kept.length >= maxCount) break;
    }
  }
  return kept;
}

/**
 * Compute Roberts-Chebyshev cognates for a 4-bar candidate and re-check every constraint.
 */
export function evaluateCandidateCognates(
  params: FourBarParams,
  evaluator: MechanismEvaluator,
  constraints: SynthesisConstraints,
): CandidateCognate[] {
  const cognates = computeCognates(params);
  const out: CandidateCognate[] = [];
  const fit = createEmptyFitness();
  const pc = constraints.pivotConstraints ?? {};

  for (const cog of cognates) {
    const vec = fourBarToVector(cog);
    evaluator.evaluate(vec, [cog.branch], fit);
    const violations: string[] = [];

    const d = Math.hypot(cog.O4[0] - cog.O2[0], cog.O4[1] - cog.O2[1]);
    const pDist = Math.hypot(cog.P[0], cog.P[1]);
    if (constraints.fullRotation && !fit.feasible && fit.rmsMm >= 1e5) {
      violations.push('Crank cannot rotate 360°');
    }
    if (
      constraints.maxLinkLength !== null &&
      Math.max(d, cog.a, cog.b, cog.c, pDist) > constraints.maxLinkLength + 1e-6
    ) {
      violations.push(`Exceeds max link ${constraints.maxLinkLength.toFixed(1)} mm`);
    }
    if (Math.min(d, cog.a, cog.b, cog.c) < constraints.minLinkLength - 1e-6) {
      violations.push(`Below min link ${constraints.minLinkLength.toFixed(1)} mm`);
    }
    if (constraints.boundingBox) {
      const bb = constraints.boundingBox;
      if (
        fit.minX < bb.minX - 1e-4 ||
        fit.maxX > bb.maxX + 1e-4 ||
        fit.minY < bb.minY - 1e-4 ||
        fit.maxY > bb.maxY + 1e-4
      ) {
        violations.push('Exceeds bounding box');
      }
    }
    if (computePivotViolation(cog.O2[0], cog.O2[1], pc.O2) > 1e-4) {
      violations.push('O₂ outside pivot region');
    }
    if (computePivotViolation(cog.O4[0], cog.O4[1], pc.O4) > 1e-4) {
      violations.push('O₄ outside pivot region');
    }
    const minMuDeg = radToDeg(fit.minMuRad);
    if (constraints.minTransmissionAngleHard && minMuDeg < constraints.minTransmissionAngleDeg - 1e-3) {
      violations.push(`Min μ = ${minMuDeg.toFixed(1)}° (< ${constraints.minTransmissionAngleDeg}°)`);
    }

    out.push({
      params: cog,
      feasible: fit.feasible,
      violations,
      minTransmissionAngleDeg: minMuDeg,
      footprint: {
        minX: fit.minX,
        maxX: fit.maxX,
        minY: fit.minY,
        maxY: fit.maxY,
        width: fit.maxX - fit.minX,
        height: fit.maxY - fit.minY,
      },
    });
  }

  return out;
}

/**
 * Convert a RawCandidate into a full SynthesisCandidate with exact deviations,
 * optional similarity alignment (for free placement), soft-constraint badges, and cognates (for 4-bars).
 */
export function finalizeCandidate(
  raw: RawCandidate,
  index: number,
  target: ResampledTarget,
  placement: TargetPlacement,
  constraints: SynthesisConstraints,
  evaluator: MechanismEvaluator,
  includeCognates = true,
): SynthesisCandidate {
  const mechType = evaluator.mechanismType;
  let mech: MechanismConfig = vectorToMechanism(
    mechType,
    raw.vector,
    raw.branches,
    raw.fitness.theta0Rad,
  );

  let detailed = evaluateMechanismAgainstTarget(
    mech,
    target,
    placement,
    evaluator.scratch,
    constraints.crankDirection,
  );

  const anyFree =
    placement.position === 'free' ||
    placement.rotation === 'free' ||
    placement.scale === 'free';
  let matchedScale = detailed.error?.scale ?? 1;

  if (anyFree && detailed.assembled && detailed.error && evaluator.timedPins.length === 0) {
    const err = detailed.error;
    const transformed = transformMechanism(mech, err.scale, err.rotRad, err.tx, err.ty);
    const tVec = mechanismToVector(transformed);
    const tFit = createEmptyFitness();
    evaluator.evaluate(tVec, branchesOfMechanism(transformed), tFit);
    if (!raw.fitness.feasible || tFit.feasible || isBetterDeb(tFit, raw.fitness)) {
      mech = transformed;
      detailed = evaluateMechanismAgainstTarget(
        mech,
        target,
        { position: 'fixed', rotation: 'fixed', scale: 'fixed' },
        evaluator.scratch,
        constraints.crankDirection,
      );
      matchedScale = err.scale;
    }
  }

  const finalFit = createEmptyFitness();
  evaluator.evaluate(mechanismToVector(mech), branchesOfMechanism(mech), finalFit);

  // Store recovered/locked theta0 on rotary mechanism params
  if (mech.type !== 'actuatorFourBar' && mech.type !== 'custom') {
    mech.params.theta0 = finalFit.theta0Rad;
  }

  const minMuDeg = radToDeg(detailed.minMu);
  const softViolations: string[] = [];
  if (!constraints.minTransmissionAngleHard && minMuDeg < constraints.minTransmissionAngleDeg) {
    softViolations.push(
      `Min μ = ${minMuDeg.toFixed(1)}° (< ${constraints.minTransmissionAngleDeg}°)`,
    );
  }
  if (finalFit.lengthRatio > constraints.maxLengthRatio) {
    softViolations.push(
      `Link ratio ${finalFit.lengthRatio.toFixed(1)}× (> ${constraints.maxLengthRatio}×)`,
    );
  }
  if (!constraints.timingHard && evaluator.timedPins.length > 0 && finalFit.timingMaxMm > constraints.timingToleranceMm) {
    softViolations.push(
      `Timing max ${finalFit.timingMaxMm.toFixed(2)} mm (> ${constraints.timingToleranceMm} mm)`,
    );
  }
  if (
    constraints.maxPeakTorqueNm !== null &&
    constraints.maxPeakTorqueNm !== undefined &&
    finalFit.peakTorqueNm > constraints.maxPeakTorqueNm
  ) {
    softViolations.push(
      `Peak torque ${finalFit.peakTorqueNm.toFixed(2)} N·m (> ${constraints.maxPeakTorqueNm.toFixed(2)} N·m)`,
    );
  }
  if (
    constraints.maxPeakAccelMmS2 !== null &&
    constraints.maxPeakAccelMmS2 !== undefined &&
    finalFit.peakAccelMmS2 > constraints.maxPeakAccelMmS2
  ) {
    softViolations.push(
      `Peak accel ${finalFit.peakAccelMmS2.toFixed(0)} mm/s² (> ${constraints.maxPeakAccelMmS2.toFixed(0)} mm/s²)`,
    );
  }

  const rmsMm =
    evaluator.hasPath && detailed.error && evaluator.timedPins.length < 16
      ? detailed.error.rmsMm
      : finalFit.rmsMm;
  const maxMm =
    evaluator.hasPath && detailed.error && evaluator.timedPins.length < 16
      ? detailed.error.maxMm
      : Math.max(finalFit.timingMaxMm, finalFit.precisionMaxMm, finalFit.rmsMm);
  const rmsPercent = (rmsMm / target.diagonal) * 100;
  const deviations = detailed.error?.deviations ? Array.from(detailed.error.deviations) : [];

  let physicalMeta: {
    layersRequired?: number;
    assignedLayers?: Partial<Record<MovingLinkId, number>>;
    minClearanceMm?: number;
  } = {};
  if (evaluator.hasPhysicalConstraints || evaluator.physical?.enabled) {
    const reqClearance =
      constraints.minClearanceMm !== null && constraints.minClearanceMm !== undefined
        ? constraints.minClearanceMm
        : (evaluator.physical?.minClearanceMm ?? 1);
    const basePhys: SessionPhysical = {
      ...(evaluator.physical ?? defaultSessionPhysical(mech.type)),
      enabled: true,
      minClearanceMm: reqClearance,
    };
    const assigned = autoAssignLayers(mech, basePhys, {
      numSamples: 120,
      minClearanceMm: reqClearance,
    });
    const stacked: SessionPhysical = {
      ...basePhys,
      links: Object.fromEntries(
        Object.entries(assigned.layers).map(([k, layer]) => [
          k,
          { ...(basePhys.links?.[k as MovingLinkId] ?? {}), layer: layer! },
        ]),
      ),
    };
    const rep = analyzePhysicalCycle(mech, stacked, {
      numSamples: 120,
      refineContacts: false,
    });
    physicalMeta = {
      layersRequired: assigned.layerCount,
      assignedLayers: assigned.layers,
      ...(Number.isFinite(rep.minClearanceMm) ? { minClearanceMm: rep.minClearanceMm } : {}),
    };
  }

  return {
    id: `${mechType}-${index + 1}`,
    mechanismType: mechType,
    mechanism: mech,
    params: mech.params,
    feasible: finalFit.feasible,
    totalViolation: finalFit.violation,
    rmsMm,
    maxMm,
    rmsPercent,
    minTransmissionAngleDeg: minMuDeg,
    lengthRatio: finalFit.lengthRatio,
    footprint: detailed.footprint,
    softViolations,
    deviations,
    matchedScale,
    theta0Rad: finalFit.theta0Rad,
    ...(evaluator.timedPins.length > 0 ? { timingMaxMm: finalFit.timingMaxMm } : {}),
    ...(evaluator.precisionPoints.length > 0 ? { precisionMaxMm: finalFit.precisionMaxMm } : {}),
    ...(evaluator.hasDynamicConstraints
      ? { peakTorqueNm: finalFit.peakTorqueNm, peakAccelMmS2: finalFit.peakAccelMmS2 }
      : {}),
    ...physicalMeta,
    ...(includeCognates && mech.type === 'fourbar'
      ? { cognates: evaluateCandidateCognates(mech.params, evaluator, constraints) }
      : {}),
  };
}
