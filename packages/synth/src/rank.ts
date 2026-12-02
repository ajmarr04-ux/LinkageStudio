import {
  computeCognates,
  evaluateFourBarAgainstTarget,
  radToDeg,
  transformFourBar,
  type Branch,
  type FourBarParams,
  type ResampledTarget,
  type TargetPlacement,
} from '@linkage-studio/core';
import { FOURBAR_DIM, fourBarToVector, vectorToFourBar } from './constraints.js';
import { createEmptyFitness, FourBarEvaluator, isBetterDeb, type FitnessResult } from './fitness.js';
import type { CandidateCognate, SynthesisCandidate, SynthesisConstraints } from './types.js';

export interface RawCandidate {
  vector: Float64Array;
  branch: Branch;
  fitness: FitnessResult;
}

/**
 * Normalized parameter distance between two 4-bar vectors (0 = identical).
 */
export function normalizedParameterDistance(
  a: Float64Array,
  branchA: Branch,
  b: Float64Array,
  branchB: Branch,
  scaleRef: number,
): number {
  if (branchA !== branchB) return 1;
  let sumSq = 0;
  const invScale = 1 / Math.max(scaleRef, 1);
  for (let i = 0; i < FOURBAR_DIM; i++) {
    const d = (a[i]! - b[i]!) * invScale;
    sumSq += d * d;
  }
  return Math.sqrt(sumSq / FOURBAR_DIM);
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
    // Feasible: rank by fit error, tie-break by min transmission angle (higher is better)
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
          cand.branch,
          existing.vector,
          existing.branch,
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
  evaluator: FourBarEvaluator,
  constraints: SynthesisConstraints,
): CandidateCognate[] {
  const cognates = computeCognates(params);
  const out: CandidateCognate[] = [];
  const fit = createEmptyFitness();

  for (const cog of cognates) {
    const vec = fourBarToVector(cog);
    evaluator.evaluate(vec, cog.branch, fit);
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

    out.push({
      params: cog,
      feasible: fit.feasible,
      violations,
      minTransmissionAngleDeg: radToDeg(fit.minMuRad),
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
 * optional similarity alignment (for free placement), soft-constraint badges, and cognates.
 */
export function finalizeCandidate(
  raw: RawCandidate,
  index: number,
  target: ResampledTarget,
  placement: TargetPlacement,
  constraints: SynthesisConstraints,
  evaluator: FourBarEvaluator,
  includeCognates = true,
): SynthesisCandidate {
  let params = vectorToFourBar(raw.vector, raw.branch, 0);

  // Evaluate with full deviation details
  let detailed = evaluateFourBarAgainstTarget(params, target, placement, evaluator.scratch);

  // If placement has free components and candidate assembled, transform linkage so it sits directly on target
  const anyFree =
    placement.position === 'free' ||
    placement.rotation === 'free' ||
    placement.scale === 'free';
  let matchedScale = detailed.error?.scale ?? 1;

  if (anyFree && detailed.assembled && detailed.error) {
    const err = detailed.error;
    // Transform linkage by optimal similarity if it does not break hard constraints
    const transformed = transformFourBar(params, err.scale, err.rotRad, err.tx, err.ty);
    const tVec = fourBarToVector(transformed);
    const tFit = createEmptyFitness();
    evaluator.evaluate(tVec, transformed.branch, tFit);
    if (!raw.fitness.feasible || tFit.feasible || isBetterDeb(tFit, raw.fitness)) {
      params = transformed;
      detailed = evaluateFourBarAgainstTarget(
        params,
        target,
        { position: 'fixed', rotation: 'fixed', scale: 'fixed' },
        evaluator.scratch,
      );
      matchedScale = err.scale;
    }
  }

  // Re-evaluate final params for exact constraint numbers
  const finalFit = createEmptyFitness();
  evaluator.evaluate(fourBarToVector(params), params.branch, finalFit);

  const minMuDeg = radToDeg(detailed.minMu);
  const softViolations: string[] = [];
  if (minMuDeg < constraints.minTransmissionAngleDeg) {
    softViolations.push(
      `Min μ = ${minMuDeg.toFixed(1)}° (< ${constraints.minTransmissionAngleDeg}°)`,
    );
  }
  if (finalFit.lengthRatio > constraints.maxLengthRatio) {
    softViolations.push(
      `Link ratio ${finalFit.lengthRatio.toFixed(1)}× (> ${constraints.maxLengthRatio}×)`,
    );
  }

  const rmsMm = detailed.error?.rmsMm ?? finalFit.rmsMm;
  const maxMm = detailed.error?.maxMm ?? rmsMm;
  const rmsPercent = (rmsMm / target.diagonal) * 100;
  const deviations = detailed.error?.deviations ? Array.from(detailed.error.deviations) : [];

  return {
    id: `cand-${index + 1}`,
    mechanismType: 'fourbar',
    params,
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
    ...(includeCognates
      ? { cognates: evaluateCandidateCognates(params, evaluator, constraints) }
      : {}),
  };
}
