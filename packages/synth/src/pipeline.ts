import {
  preprocessTarget,
  type FourBarAtlasData,
  type FourBarParams,
  type MechanismAtlasData,
  type MechanismConfig,
  type MechanismType,
  type OpenAtlasData,
  type ResampledTarget,
  type TargetPath,
} from '@linkage-studio/core';
import { lookupAtlasSeeds, type AtlasSeed } from './atlas.js';
import { lookupOpenAtlasSeeds } from './openAtlasSearch.js';
import {
  branchesOfMechanism,
  deriveSearchBoundsForMechanism,
  dimForMechanismType,
  mechanismToVector,
} from './constraints.js';
import { copyFitness, createEmptyFitness, MechanismEvaluator } from './fitness.js';
import {
  isExactFourBarTarget,
  runHybridExactSynthesis,
} from './hybridExact.js';
import { JDEIsland } from './jde.js';
import { polishMechanismLM } from './lm.js';
import { finalizeCandidate, rankAndDedupeRaw, type RawCandidate } from './rank.js';
import {
  estimateSynthesisDurationMs,
  type SynthesisCandidate,
  type SynthesisConstraints,
  type SynthesisOptions,
  type SynthesisProgress,
} from './types.js';

export interface RunMechanismSynthesisParams {
  mechanismType: MechanismType;
  target: TargetPath;
  constraints: SynthesisConstraints;
  options: SynthesisOptions;
  atlas?: MechanismAtlasData | FourBarAtlasData | null;
  openAtlas?: OpenAtlasData | null;
  onProgress?: (progress: SynthesisProgress) => void;
  shouldCancel?: () => boolean;
}

export interface RunFourBarSynthesisParams {
  target: TargetPath;
  constraints: SynthesisConstraints;
  options: SynthesisOptions;
  atlas?: FourBarAtlasData | MechanismAtlasData | null;
  openAtlas?: OpenAtlasData | null;
  onProgress?: (progress: SynthesisProgress) => void;
  shouldCancel?: () => boolean;
}

export interface RunFourBarSynthesisResult {
  candidates: SynthesisCandidate[];
  evaluations: number;
  elapsedMs: number;
  cancelled: boolean;
}

export function preprocessTargetForSynthesis(target: TargetPath): ResampledTarget {
  if (target.points.length >= 2) {
    return preprocessTarget(target);
  }
  if (target.precision && target.precision.length >= 2) {
    return preprocessTarget({
      ...target,
      closed: false,
      points: target.precision.map((p) => p.point),
    });
  }
  return preprocessTarget(target);
}

/**
 * Synchronous/cooperative 4-stage synthesis pipeline for 4-bar, Watt II, or Stephenson III.
 * Runs Stage 1 (atlas lookup) -> Stage 2 (jDE global search) -> Stage 3 (LM polish) -> Stage 4 (rank/dedupe/cognates).
 * When a 4-bar target uses exact precision mode (2-5 points), routes to exact Burmester / hybrid exact synthesis.
 */
export function runMechanismSynthesis(
  params: RunMechanismSynthesisParams,
): RunFourBarSynthesisResult {
  const { mechanismType, target, constraints, options, atlas, openAtlas, onProgress, shouldCancel } = params;
  if (isExactFourBarTarget(mechanismType, target)) {
    return runHybridExactSynthesis(target, constraints, options, onProgress, shouldCancel);
  }
  const startTime = performance.now();
  const resampled = preprocessTargetForSynthesis(target);
  const bounds = deriveSearchBoundsForMechanism(mechanismType, resampled, constraints);
  const evaluator = new MechanismEvaluator(
    mechanismType,
    resampled,
    target.placement,
    constraints,
    256,
    target,
    options.loads,
    options.rpm,
    options.physical,
  );

  const dim = dimForMechanismType(mechanismType);
  const budgetMs = options.timeBudgetMs ?? estimateSynthesisDurationMs([mechanismType], options.effort);
  const maxEvals = options.maxEvaluations ?? Infinity;
  const searchBudgetMs = Math.max(250, budgetMs * 0.88);
  const popSize = 10 * dim; // 90 for 4-bar, 150 for 6-bar

  // Stage 1: Atlas lookup (closed targets via Fourier signatures; open targets via 2-tier curvature + turning FFT)
  let atlasSeeds: AtlasSeed[] = [];
  if (atlas && resampled.closed && evaluator.hasPath) {
    onProgress?.({
      stage: 'atlas',
      stageDetail: 'Scanning shape atlas…',
      progress: 0.02,
      elapsedMs: performance.now() - startTime,
      evaluations: evaluator.evaluations,
      bestRmsMm: null,
      bestFeasible: false,
      candidates: [],
    });
    atlasSeeds = lookupAtlasSeeds(atlas, resampled, evaluator, 500, 200);
  } else if (atlas && openAtlas && !resampled.closed && evaluator.hasPath) {
    atlasSeeds = lookupOpenAtlasSeeds(atlas, openAtlas, resampled, evaluator, {
      rawTarget: target,
      onStage: (tier) => {
        onProgress?.({
          stage: 'atlas',
          stageDetail:
            tier === 'tier1'
              ? 'Open atlas Tier 1: curvature filter…'
              : 'Open atlas Tier 2: sub-arc FFT match…',
          progress: tier === 'tier1' ? 0.02 : 0.05,
          elapsedMs: performance.now() - startTime,
          evaluations: evaluator.evaluations,
          bestRmsMm: null,
          bestFeasible: false,
          candidates: [],
        });
      },
    });
  }

  // Stage 2: jDE global search
  const island = new JDEIsland(
    {
      mechanismType,
      popSize,
      seed: options.seed,
      bounds,
      fullRotation: constraints.fullRotation,
    },
    evaluator,
    atlasSeeds,
  );

  let cancelled = false;
  let lastReportTime = startTime;

  while (true) {
    if (shouldCancel?.()) {
      cancelled = true;
      break;
    }
    const elapsed = performance.now() - startTime;
    if (elapsed >= searchBudgetMs || evaluator.evaluations >= maxEvals) {
      break;
    }

    island.stepGeneration(evaluator);

    const best = island.pop[island.bestIndex]!;
    if (
      best.fitness.feasible &&
      best.fitness.rmsMm < resampled.diagonal * 0.0005 &&
      island.generation >= 30
    ) {
      break;
    }

    const now = performance.now();
    if (onProgress && now - lastReportTime >= 150) {
      lastReportTime = now;
      const progTime = Math.min(0.88, (now - startTime) / Math.max(1, budgetMs));
      const progEval = Number.isFinite(maxEvals)
        ? Math.min(0.88, evaluator.evaluations / Math.max(1, maxEvals))
        : 0;
      const topRaw = collectRawFromIsland(island, resampled.diagonal, 5);
      const previewCands = topRaw.map((r, idx) =>
        finalizeCandidate(r, idx, resampled, target.placement, constraints, evaluator, false),
      );
      onProgress({
        stage: 'search',
        progress: Math.max(progTime, progEval),
        elapsedMs: now - startTime,
        evaluations: evaluator.evaluations,
        bestRmsMm: best.fitness.feasible ? best.fitness.rmsMm : null,
        bestFeasible: best.fitness.feasible,
        candidates: previewCands,
      });
    }
  }

  // Gather top 10 distinct candidates for Stage 3 LM polish
  const rawPool: RawCandidate[] = [];
  for (const ind of island.pop) {
    const f = createEmptyFitness();
    copyFitness(ind.fitness, f);
    rawPool.push({ vector: new Float64Array(ind.x), branches: [...ind.branches], fitness: f });
  }
  for (const seed of atlasSeeds.slice(0, 20)) {
    const f = createEmptyFitness();
    copyFitness(seed.fitness, f);
    rawPool.push({ vector: new Float64Array(seed.vector), branches: [...seed.branches], fitness: f });
  }

  const prePolish = rankAndDedupeRaw(rawPool, resampled.diagonal, 10, 0.02);

  // Stage 3: LM local refinement on top 10 distinct candidates
  onProgress?.({
    stage: 'polish',
    progress: 0.9,
    elapsedMs: performance.now() - startTime,
    evaluations: evaluator.evaluations,
    bestRmsMm: prePolish[0]?.fitness.feasible ? prePolish[0].fitness.rmsMm : null,
    bestFeasible: prePolish[0]?.fitness.feasible ?? false,
    candidates: [],
  });

  const polishedRaw: RawCandidate[] = [];
  for (const cand of prePolish) {
    const polished = polishMechanismLM(cand.vector, cand.branches, bounds, evaluator, {
      maxIterations: cancelled ? 10 : 28,
    });
    polishedRaw.push(polished);
  }

  // Stage 4: Final rank, dedupe, and cognates
  const finalRaw = rankAndDedupeRaw(polishedRaw, resampled.diagonal, 10, 0.02);
  const candidates = finalRaw.map((raw, idx) =>
    finalizeCandidate(raw, idx, resampled, target.placement, constraints, evaluator, true),
  );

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

/**
 * Backward-compatible 4-bar synthesis pipeline wrapper.
 */
export function runFourBarSynthesis(params: RunFourBarSynthesisParams): RunFourBarSynthesisResult {
  return runMechanismSynthesis({
    ...params,
    mechanismType: 'fourbar',
  });
}

function collectRawFromIsland(
  island: JDEIsland,
  scaleRef: number,
  maxCount: number,
): RawCandidate[] {
  const list: RawCandidate[] = island.pop.map((ind) => {
    const f = createEmptyFitness();
    copyFitness(ind.fitness, f);
    return { vector: new Float64Array(ind.x), branches: [...ind.branches], fitness: f };
  });
  return rankAndDedupeRaw(list, scaleRef, maxCount, 0.02);
}

/**
 * IR-4: "Refine current" — runs only Stage 3 Levenberg-Marquardt starting from
 * any mechanism (4-bar, Watt II, or Stephenson III) currently open in Forward mode.
 */
export function refineCurrentMechanism(
  currentMech: MechanismConfig,
  target: TargetPath,
  constraints: SynthesisConstraints,
  loads?: SynthesisOptions['loads'],
  rpm?: number,
  physical?: SynthesisOptions['physical'],
): { candidate: SynthesisCandidate; evaluations: number; elapsedMs: number } {
  const startTime = performance.now();
  const resampled = preprocessTargetForSynthesis(target);
  const bounds = deriveSearchBoundsForMechanism(currentMech.type, resampled, constraints);
  const evaluator = new MechanismEvaluator(
    currentMech.type,
    resampled,
    target.placement,
    constraints,
    256,
    target,
    loads,
    rpm,
    physical,
  );

  const startVec = mechanismToVector(currentMech);
  const dim = evaluator.dim;
  for (let d = 0; d < dim; d++) {
    // Do not relax locked dimensions (fixed pivots)
    if (bounds.min[d]! === bounds.max[d]!) continue;
    if (startVec[d]! < bounds.min[d]!) {
      bounds.min[d] = startVec[d]! - Math.abs(startVec[d]!) * 0.25 - 10;
    }
    if (startVec[d]! > bounds.max[d]!) {
      bounds.max[d] = startVec[d]! + Math.abs(startVec[d]!) * 0.25 + 10;
    }
  }

  const polished = polishMechanismLM(
    startVec,
    branchesOfMechanism(currentMech),
    bounds,
    evaluator,
    { maxIterations: 45 },
  );

  const candidate = finalizeCandidate(
    polished,
    0,
    resampled,
    target.placement,
    constraints,
    evaluator,
    true,
  );

  return {
    candidate,
    evaluations: evaluator.evaluations,
    elapsedMs: performance.now() - startTime,
  };
}

/**
 * Backward-compatible 4-bar Refine Current wrapper.
 */
export function refineFourBarCurrent(
  currentParams: FourBarParams,
  target: TargetPath,
  constraints: SynthesisConstraints,
): { candidate: SynthesisCandidate; evaluations: number; elapsedMs: number } {
  return refineCurrentMechanism(
    { type: 'fourbar', params: currentParams },
    target,
    constraints,
  );
}
