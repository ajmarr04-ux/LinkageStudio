import {
  checkFourBarDefects,
  dyadPairToFourBar,
  precisionPointsToPoses,
  preprocessTarget,
  solveBurmester4PointAtParam,
  solveDyad2Point,
  solveDyad3Point,
  synthesizeFourBar5PointGuidance,
  synthesizeFourBar5PointTimed,
  wrapSignedAngleRad,
  type ExactFourBarSolution,
  type ExactSynthesisDefects,
  type FourBarParams,
  type MechanismType,
  type PrecisionPoseInput,
  type ResampledTarget,
  type TargetPath,
  type TargetPlacement,
  type Vec2,
} from '@linkage-studio/core';
import { fourBarToVector } from './constraints.js';
import {
  copyFitness,
  createEmptyFitness,
  MechanismEvaluator,
  type FitnessResult,
} from './fitness.js';
import { SeededRNG } from './prng.js';
import { finalizeCandidate } from './rank.js';
import {
  EFFORT_BUDGET_MS,
  type SynthesisCandidate,
  type SynthesisConstraints,
  type SynthesisOptions,
  type SynthesisProgress,
} from './types.js';

export interface ExactSynthesisRunResult {
  candidates: SynthesisCandidate[];
  evaluations: number;
  elapsedMs: number;
  cancelled: boolean;
}

const FIXED_PLACEMENT: TargetPlacement = {
  position: 'fixed',
  rotation: 'fixed',
  scale: 'fixed',
};

/**
 * Returns true if this mechanism + target should use the v2.5 exact / hybrid-exact 4-bar pipeline.
 */
export function isExactFourBarTarget(
  mechanismType: MechanismType,
  target: TargetPath,
): boolean {
  if (mechanismType !== 'fourbar') return false;
  if (target.precisionMode !== 'exact-path' && target.precisionMode !== 'exact-guidance') {
    return false;
  }
  const n = target.precision?.length ?? 0;
  return n >= 2 && n <= 5;
}

function preprocessExactTarget(target: TargetPath): ResampledTarget {
  if (target.points.length >= 2) {
    return preprocessTarget(target);
  }
  const pts = (target.precision ?? []).map((p) => p.point);
  return preprocessTarget({
    ...target,
    closed: false,
    points: pts,
  });
}

function finalizeExactSolution(
  params: FourBarParams,
  defects: ExactSynthesisDefects,
  index: number,
  resampled: ResampledTarget,
  constraints: SynthesisConstraints,
  evaluator: MechanismEvaluator,
  method: 'exact' | 'hybrid-exact',
  includeCognates: boolean,
): SynthesisCandidate {
  const vec = fourBarToVector(params);
  const fit = createEmptyFitness();
  evaluator.evaluate(vec, [params.branch], fit);

  const base = finalizeCandidate(
    { vector: vec, branches: [params.branch], fitness: fit },
    index,
    resampled,
    FIXED_PLACEMENT,
    constraints,
    evaluator,
    includeCognates,
  );

  // Preserve exact theta0 from the dyad construction
  if (base.mechanism.type === 'fourbar') {
    base.mechanism.params.theta0 = params.theta0;
  }
  base.theta0Rad = params.theta0;
  base.precisionMaxMm = defects.maxPositionErrorMm;
  base.exactDefects = defects;
  base.synthesisMethod = method;

  if (!defects.defectFree) {
    base.feasible = false;
    base.totalViolation = base.totalViolation + 10 * Math.max(1, defects.reasons.length);
  }

  return base;
}

/**
 * Direct finite 5-point Burmester-point synthesis for 4-bars (0 free choices).
 * Evaluates all finite solutions against defects and session constraints.
 */
export function runExact5PointSynthesis(
  target: TargetPath,
  constraints: SynthesisConstraints,
  options: SynthesisOptions,
  onProgress?: (progress: SynthesisProgress) => void,
): ExactSynthesisRunResult {
  const startTime = performance.now();
  const resampled = preprocessExactTarget(target);
  const mode = target.precisionMode === 'exact-guidance' ? 'exact-guidance' : 'exact-path';

  // Use a copy of target without tolerance-based precision penalties (exact hit is verified by checkFourBarDefects)
  const evalTarget: TargetPath = { ...target, precision: undefined, placement: FIXED_PLACEMENT };
  const evaluator = new MechanismEvaluator(
    'fourbar',
    resampled,
    FIXED_PLACEMENT,
    constraints,
    256,
    evalTarget,
    options.loads,
    options.rpm,
    options.physical,
  );

  const poses = precisionPointsToPoses(target.precision ?? []);
  let solutions: ExactFourBarSolution[] = [];
  if (poses.length === 5) {
    const pts: [Vec2, Vec2, Vec2, Vec2, Vec2] = [
      poses[0]!.point,
      poses[1]!.point,
      poses[2]!.point,
      poses[3]!.point,
      poses[4]!.point,
    ];
    if (mode === 'exact-guidance') {
      const phis: [number, number, number, number, number] = [
        poses[0]!.phiRad ?? 0,
        poses[1]!.phiRad ?? 0,
        poses[2]!.phiRad ?? 0,
        poses[3]!.phiRad ?? 0,
        poses[4]!.phiRad ?? 0,
      ];
      solutions = synthesizeFourBar5PointGuidance(pts, phis, constraints.fullRotation);
    } else {
      const thetas: [number, number, number, number, number] = [
        poses[0]!.thetaRad ?? 0,
        poses[1]!.thetaRad ?? 0,
        poses[2]!.thetaRad ?? 0,
        poses[3]!.thetaRad ?? 0,
        poses[4]!.thetaRad ?? 0,
      ];
      solutions = synthesizeFourBar5PointTimed(pts, thetas, constraints.fullRotation);
    }
  }

  const candidates = solutions.map((sol, idx) =>
    finalizeExactSolution(
      sol.params,
      sol.defects,
      idx,
      resampled,
      constraints,
      evaluator,
      'exact',
      true,
    ),
  );

  candidates.sort(compareExactCandidates);
  // Re-number IDs cleanly after sort
  for (let i = 0; i < candidates.length; i++) {
    candidates[i]!.id = `fourbar-exact-${i + 1}`;
  }

  const elapsedMs = performance.now() - startTime;
  onProgress?.({
    stage: 'done',
    progress: 1,
    elapsedMs,
    evaluations: evaluator.evaluations,
    bestRmsMm: candidates[0]?.feasible ? candidates[0].rmsMm : null,
    bestFeasible: candidates[0]?.feasible ?? false,
    candidates,
  });

  return {
    candidates,
    evaluations: evaluator.evaluations,
    elapsedMs,
    cancelled: false,
  };
}

function compareExactCandidates(a: SynthesisCandidate, b: SynthesisCandidate): number {
  if (a.feasible !== b.feasible) return a.feasible ? -1 : 1;
  const aDf = a.exactDefects?.defectFree ?? false;
  const bDf = b.exactDefects?.defectFree ?? false;
  if (aDf !== bDf) return aDf ? -1 : 1;
  if (!a.feasible) {
    if (Math.abs(a.totalViolation - b.totalViolation) > 1e-6) {
      return a.totalViolation - b.totalViolation;
    }
  }
  if (Math.abs(a.rmsMm - b.rmsMm) > 1e-4) {
    return a.rmsMm - b.rmsMm;
  }
  return b.minTransmissionAngleDeg - a.minTransmissionAngleDeg;
}

/**
 * Decode a compact free-choice vector z into an exact FourBarParams for 2, 3, or 4 precision poses.
 */
function decodeFreeChoicesToFourBar(
  z: Float64Array,
  poses: readonly PrecisionPoseInput[],
  mode: 'exact-path' | 'exact-guidance',
): FourBarParams | null {
  const N = poses.length;
  const P1 = poses[0]!.point;

  if (N === 2) {
    const P2 = poses[1]!.point;
    if (mode === 'exact-path') {
      const beta2 = wrapSignedAngleRad((poses[1]!.thetaRad ?? 0) - (poses[0]!.thetaRad ?? 0));
      const alpha2 = z[0]!;
      const gamma2 = z[1]!;
      const crank = solveDyad2Point(P1, P2, beta2, alpha2, [z[2]!, z[3]!]);
      if (!crank) return null;
      const rocker = solveDyad2Point(P1, P2, gamma2, alpha2, [z[4]!, z[5]!]);
      if (!rocker) return null;
      return dyadPairToFourBar(P1, crank, rocker, poses[0]!.thetaRad ?? 0);
    } else {
      const alpha2 = wrapSignedAngleRad((poses[1]!.phiRad ?? 0) - (poses[0]!.phiRad ?? 0));
      const beta2 = z[0]!;
      const gamma2 = z[1]!;
      const crank = solveDyad2Point(P1, P2, beta2, alpha2, [z[2]!, z[3]!]);
      if (!crank) return null;
      const rocker = solveDyad2Point(P1, P2, gamma2, alpha2, [z[4]!, z[5]!]);
      if (!rocker) return null;
      return dyadPairToFourBar(P1, crank, rocker, 0);
    }
  }

  if (N === 3) {
    const pts: [Vec2, Vec2, Vec2] = [P1, poses[1]!.point, poses[2]!.point];
    if (mode === 'exact-path') {
      const beta2 = wrapSignedAngleRad((poses[1]!.thetaRad ?? 0) - (poses[0]!.thetaRad ?? 0));
      const beta3 = wrapSignedAngleRad((poses[2]!.thetaRad ?? 0) - (poses[0]!.thetaRad ?? 0));
      const alpha2 = z[0]!;
      const alpha3 = z[1]!;
      const gamma2 = z[2]!;
      const gamma3 = z[3]!;
      const crank = solveDyad3Point(pts, [beta2, beta3], [alpha2, alpha3]);
      if (!crank) return null;
      const rocker = solveDyad3Point(pts, [gamma2, gamma3], [alpha2, alpha3]);
      if (!rocker) return null;
      return dyadPairToFourBar(P1, crank, rocker, poses[0]!.thetaRad ?? 0);
    } else {
      const alpha2 = wrapSignedAngleRad((poses[1]!.phiRad ?? 0) - (poses[0]!.phiRad ?? 0));
      const alpha3 = wrapSignedAngleRad((poses[2]!.phiRad ?? 0) - (poses[0]!.phiRad ?? 0));
      const beta2 = z[0]!;
      const beta3 = z[1]!;
      const gamma2 = z[2]!;
      const gamma3 = z[3]!;
      const crank = solveDyad3Point(pts, [beta2, beta3], [alpha2, alpha3]);
      if (!crank) return null;
      const rocker = solveDyad3Point(pts, [gamma2, gamma3], [alpha2, alpha3]);
      if (!rocker) return null;
      return dyadPairToFourBar(P1, crank, rocker, 0);
    }
  }

  if (N === 4) {
    const pts: [Vec2, Vec2, Vec2, Vec2] = [
      P1,
      poses[1]!.point,
      poses[2]!.point,
      poses[3]!.point,
    ];
    const u2a = z[0]!;
    const u2b = z[1]!;
    const code = Math.max(0, Math.min(3, Math.floor(z[2]!)));
    const bA: 0 | 1 = (code & 1) === 0 ? 0 : 1;
    const bB: 0 | 1 = (code & 2) === 0 ? 0 : 1;

    if (mode === 'exact-path') {
      const betas: [number, number, number] = [
        wrapSignedAngleRad((poses[1]!.thetaRad ?? 0) - (poses[0]!.thetaRad ?? 0)),
        wrapSignedAngleRad((poses[2]!.thetaRad ?? 0) - (poses[0]!.thetaRad ?? 0)),
        wrapSignedAngleRad((poses[3]!.thetaRad ?? 0) - (poses[0]!.thetaRad ?? 0)),
      ];
      const crank = solveBurmester4PointAtParam(pts, betas, 'beta', u2a, bA);
      if (!crank) return null;
      const alphas: [number, number, number] = [
        crank.alphas[0]!,
        crank.alphas[1]!,
        crank.alphas[2]!,
      ];
      const rocker = solveBurmester4PointAtParam(pts, alphas, 'alpha', u2b, bB);
      if (!rocker) return null;
      return dyadPairToFourBar(P1, crank, rocker, poses[0]!.thetaRad ?? 0);
    } else {
      const alphas: [number, number, number] = [
        wrapSignedAngleRad((poses[1]!.phiRad ?? 0) - (poses[0]!.phiRad ?? 0)),
        wrapSignedAngleRad((poses[2]!.phiRad ?? 0) - (poses[0]!.phiRad ?? 0)),
        wrapSignedAngleRad((poses[3]!.phiRad ?? 0) - (poses[0]!.phiRad ?? 0)),
      ];
      const crank = solveBurmester4PointAtParam(pts, alphas, 'alpha', u2a, bA);
      if (!crank) return null;
      const rocker = solveBurmester4PointAtParam(pts, alphas, 'alpha', u2b, bB);
      if (!rocker) return null;
      return dyadPairToFourBar(P1, crank, rocker, 0);
    }
  }

  return null;
}

interface HybridIndividual {
  z: Float64Array;
  F: number;
  CR: number;
  params: FourBarParams | null;
  defects: ExactSynthesisDefects | null;
  fitness: FitnessResult;
  totalViolation: number;
  feasible: boolean;
  objective: number;
}

function isBetterHybrid(a: HybridIndividual, b: HybridIndividual): boolean {
  if (a.feasible !== b.feasible) return a.feasible;
  if (!a.feasible) {
    if (Math.abs(a.totalViolation - b.totalViolation) > 1e-9) {
      return a.totalViolation < b.totalViolation;
    }
    return a.objective < b.objective;
  }
  return a.objective < b.objective;
}

/**
 * Hybrid exact-point + best-fit optimizer for 2-4 exact precision points (4-bar).
 * Every evaluated candidate passes through all precision points to < 1e-6 mm by construction;
 * jDE + coordinate polish optimize the free choices to eliminate defects and best-fit the target path.
 */
export function runHybridExactSynthesis(
  target: TargetPath,
  constraints: SynthesisConstraints,
  options: SynthesisOptions,
  onProgress?: (progress: SynthesisProgress) => void,
  shouldCancel?: () => boolean,
): ExactSynthesisRunResult {
  const startTime = performance.now();
  const poses = precisionPointsToPoses(target.precision ?? []);
  const N = poses.length;
  if (N === 5) {
    return runExact5PointSynthesis(target, constraints, options, onProgress);
  }

  const mode = target.precisionMode === 'exact-guidance' ? 'exact-guidance' : 'exact-path';
  const resampled = preprocessExactTarget(target);
  const evalTarget: TargetPath = { ...target, precision: undefined, placement: FIXED_PLACEMENT };
  const evaluator = new MechanismEvaluator(
    'fourbar',
    resampled,
    FIXED_PLACEMENT,
    constraints,
    256,
    evalTarget,
    options.loads,
    options.rpm,
    options.physical,
  );

  // Build free-choice bounds
  const diag = Math.max(40, resampled.diagonal);
  let dim: number;
  let lb: Float64Array;
  let ub: Float64Array;
  if (N === 2) {
    dim = 6;
    const r = diag * 1.5;
    lb = Float64Array.from([-Math.PI, -Math.PI, -r, -r, -r, -r]);
    ub = Float64Array.from([Math.PI, Math.PI, r, r, r, r]);
  } else if (N === 3) {
    dim = 4;
    lb = Float64Array.from([-Math.PI, -Math.PI, -Math.PI, -Math.PI]);
    ub = Float64Array.from([Math.PI, Math.PI, Math.PI, Math.PI]);
  } else {
    // N === 4: [u2a, u2b, branchCode]
    dim = 3;
    lb = Float64Array.from([-Math.PI, -Math.PI, 0]);
    ub = Float64Array.from([Math.PI, Math.PI, 3.999]);
  }

  const rng = new SeededRNG(options.seed ^ 0x51a7e25);
  const budgetMs = options.timeBudgetMs ?? EFFORT_BUDGET_MS[options.effort];
  const maxEvals = options.maxEvaluations ?? Infinity;
  const searchBudgetMs = Math.max(250, budgetMs * 0.85);
  const popSize = Math.max(40, dim * 14);
  const hasPath = target.points.length >= 3;
  const fitScratch = createEmptyFitness();

  const evaluateZ = (z: Float64Array, dst: HybridIndividual): void => {
    const params = decodeFreeChoicesToFourBar(z, poses, mode);
    dst.params = params;
    if (!params) {
      dst.defects = null;
      dst.feasible = false;
      dst.totalViolation = 1e6;
      dst.objective = 1e6;
      return;
    }

    // Quick sanity filter on link scale before full sweep
    const maxLen = Math.max(params.a, params.b, params.c);
    const minLen = Math.min(params.a, params.b, params.c);
    if (maxLen > diag * 25 || minLen < 0.5) {
      dst.defects = null;
      dst.feasible = false;
      dst.totalViolation = 1e4 + maxLen / diag;
      dst.objective = 1e4;
      return;
    }

    const vec = fourBarToVector(params);
    evaluator.evaluate(vec, [params.branch], fitScratch);
    copyFitness(fitScratch, dst.fitness);

    // Check defects only if geometry is reasonably valid (saves time on infeasible random seeds)
    const defects = checkFourBarDefects(params, poses, {
      mode,
      requireFullRotation: constraints.fullRotation,
      positionTolMm: 1e-3,
    });
    dst.defects = defects;

    let viol = fitScratch.violation;
    if (defects.branchDefect) viol += 50;
    if (defects.orderDefect) viol += 30;
    if (defects.rotationDefect) viol += 40;
    if (!Number.isFinite(defects.maxPositionErrorMm) || defects.maxPositionErrorMm > 1e-3) {
      viol += 20 + Math.min(100, defects.maxPositionErrorMm);
    }

    dst.totalViolation = viol;
    dst.feasible = fitScratch.feasible && defects.defectFree && viol <= 1e-9;
    // Objective: fitScratch.objective already equals rmsMm + softPenalty
    const softExtra = Math.max(0, fitScratch.objective - (Number.isFinite(fitScratch.rmsMm) ? fitScratch.rmsMm : 0));
    dst.objective = hasPath ? fitScratch.objective : fitScratch.lengthRatio + softExtra;
  };

  const makeBlankInd = (): HybridIndividual => ({
    z: new Float64Array(dim),
    F: 0.5,
    CR: 0.9,
    params: null,
    defects: null,
    fitness: createEmptyFitness(),
    totalViolation: 1e6,
    feasible: false,
    objective: 1e6,
  });

  // Initialize population
  const pop: HybridIndividual[] = [];
  let bestIdx = 0;
  for (let i = 0; i < popSize; i++) {
    const ind = makeBlankInd();
    for (let d = 0; d < dim; d++) {
      ind.z[d] = lb[d]! + rng.next() * (ub[d]! - lb[d]!);
    }
    evaluateZ(ind.z, ind);
    pop.push(ind);
    if (i > 0 && isBetterHybrid(ind, pop[bestIdx]!)) {
      bestIdx = i;
    }
  }

  const trial = makeBlankInd();
  let cancelled = false;
  let lastReport = startTime;
  let generation = 0;

  while (true) {
    if (shouldCancel?.()) {
      cancelled = true;
      break;
    }
    const elapsed = performance.now() - startTime;
    if (elapsed >= searchBudgetMs || evaluator.evaluations >= maxEvals) {
      break;
    }
    generation++;

    for (let i = 0; i < popSize; i++) {
      const targetInd = pop[i]!;
      const F = rng.next() < 0.1 ? 0.1 + rng.next() * 0.9 : targetInd.F;
      const CR = rng.next() < 0.1 ? rng.next() : targetInd.CR;

      let r1 = Math.floor(rng.next() * popSize);
      while (r1 === i) r1 = Math.floor(rng.next() * popSize);
      let r2 = Math.floor(rng.next() * popSize);
      while (r2 === i || r2 === r1) r2 = Math.floor(rng.next() * popSize);
      let r3 = Math.floor(rng.next() * popSize);
      while (r3 === i || r3 === r1 || r3 === r2) r3 = Math.floor(rng.next() * popSize);

      const useBest = rng.next() < 0.35;
      const baseInd = useBest ? pop[bestIdx]! : pop[r1]!;
      const p2 = pop[r2]!;
      const p3 = pop[r3]!;
      const jRand = Math.floor(rng.next() * dim);

      for (let d = 0; d < dim; d++) {
        if (d === jRand || rng.next() < CR) {
          let val = baseInd.z[d]! + F * (p2.z[d]! - p3.z[d]!);
          // Wrap angle dimensions, clamp non-angle dimensions
          if ((N === 3) || (N === 4 && d < 2) || (N === 2 && d < 2)) {
            val = wrapSignedAngleRad(val);
          } else if (N === 4 && d === 2) {
            val = ((val % 4) + 4) % 4;
            if (val >= 3.999) val = 3.998;
          } else {
            val = Math.max(lb[d]!, Math.min(ub[d]!, val));
          }
          trial.z[d] = val;
        } else {
          trial.z[d] = targetInd.z[d]!;
        }
      }

      evaluateZ(trial.z, trial);
      if (isBetterHybrid(trial, targetInd)) {
        targetInd.z.set(trial.z);
        targetInd.F = F;
        targetInd.CR = CR;
        targetInd.params = trial.params;
        targetInd.defects = trial.defects;
        copyFitness(trial.fitness, targetInd.fitness);
        targetInd.totalViolation = trial.totalViolation;
        targetInd.feasible = trial.feasible;
        targetInd.objective = trial.objective;
        if (isBetterHybrid(targetInd, pop[bestIdx]!)) {
          bestIdx = i;
        }
      }
    }

    const best = pop[bestIdx]!;
    if (best.feasible && hasPath && best.fitness.rmsMm < resampled.diagonal * 0.0005 && generation >= 20) {
      break;
    }

    const now = performance.now();
    if (onProgress && now - lastReport >= 160) {
      lastReport = now;
      const preview: SynthesisCandidate[] = [];
      if (best.params && best.defects) {
        preview.push(
          finalizeExactSolution(
            best.params,
            best.defects,
            0,
            resampled,
            constraints,
            evaluator,
            'hybrid-exact',
            false,
          ),
        );
      }
      onProgress({
        stage: 'search',
        progress: Math.min(0.85, (now - startTime) / Math.max(1, budgetMs)),
        elapsedMs: now - startTime,
        evaluations: evaluator.evaluations,
        bestRmsMm: best.feasible ? best.fitness.rmsMm : null,
        bestFeasible: best.feasible,
        candidates: preview,
      });
    }
  }

  // Stage 3: Coordinate pattern-search polish in free-choice space (preserves exact precision hits!)
  const sortedPop = pop
    .filter((ind) => ind.params !== null && ind.defects !== null)
    .sort((a, b) => (isBetterHybrid(a, b) ? -1 : isBetterHybrid(b, a) ? 1 : 0));

  const distinct: HybridIndividual[] = [];
  for (const ind of sortedPop) {
    if (distinct.length >= 8) break;
    let isDup = false;
    for (const k of distinct) {
      if (!ind.params || !k.params) continue;
      const diff =
        Math.hypot(ind.params.O2[0] - k.params.O2[0], ind.params.O2[1] - k.params.O2[1]) +
        Math.hypot(ind.params.O4[0] - k.params.O4[0], ind.params.O4[1] - k.params.O4[1]) +
        Math.abs(ind.params.a - k.params.a) +
        Math.abs(ind.params.b - k.params.b);
      if (diff < diag * 0.03) {
        isDup = true;
        break;
      }
    }
    if (!isDup) distinct.push(ind);
  }

  onProgress?.({
    stage: 'polish',
    progress: 0.9,
    elapsedMs: performance.now() - startTime,
    evaluations: evaluator.evaluations,
    bestRmsMm: distinct[0]?.feasible ? distinct[0].fitness.rmsMm : null,
    bestFeasible: distinct[0]?.feasible ?? false,
    candidates: [],
  });

  const continuousDims = N === 4 ? 2 : dim;
  const candProbe = makeBlankInd();
  for (const ind of distinct) {
    let stepAngle = 0.08;
    let stepPos = diag * 0.05;
    for (let iter = 0; iter < 16; iter++) {
      let improved = false;
      for (let d = 0; d < continuousDims; d++) {
        const isAngle = N === 3 || (N === 4 && d < 2) || (N === 2 && d < 2);
        const delta = isAngle ? stepAngle : stepPos;
        for (const sign of [1, -1] as const) {
          candProbe.z.set(ind.z);
          candProbe.z[d] = isAngle
            ? wrapSignedAngleRad(ind.z[d]! + sign * delta)
            : Math.max(lb[d]!, Math.min(ub[d]!, ind.z[d]! + sign * delta));
          evaluateZ(candProbe.z, candProbe);
          if (isBetterHybrid(candProbe, ind)) {
            ind.z.set(candProbe.z);
            ind.params = candProbe.params;
            ind.defects = candProbe.defects;
            copyFitness(candProbe.fitness, ind.fitness);
            ind.totalViolation = candProbe.totalViolation;
            ind.feasible = candProbe.feasible;
            ind.objective = candProbe.objective;
            improved = true;
            break;
          }
        }
      }
      if (!improved) {
        stepAngle *= 0.5;
        stepPos *= 0.5;
        if (stepAngle < 1e-4) break;
      }
    }
  }

  const candidates = distinct
    .filter((ind) => ind.params !== null && ind.defects !== null)
    .map((ind, idx) =>
      finalizeExactSolution(
        ind.params!,
        ind.defects!,
        idx,
        resampled,
        constraints,
        evaluator,
        'hybrid-exact',
        true,
      ),
    )
    .sort(compareExactCandidates);

  for (let i = 0; i < candidates.length; i++) {
    candidates[i]!.id = `fourbar-hybrid-${i + 1}`;
  }

  const elapsedMs = performance.now() - startTime;
  onProgress?.({
    stage: 'done',
    progress: 1,
    elapsedMs,
    evaluations: evaluator.evaluations,
    bestRmsMm: candidates[0]?.feasible ? candidates[0].rmsMm : null,
    bestFeasible: candidates[0]?.feasible ?? false,
    candidates,
  });

  return {
    candidates,
    evaluations: evaluator.evaluations,
    elapsedMs,
    cancelled,
  };
}
