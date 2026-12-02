import {
  preprocessTarget,
  type FourBarAtlasData,
  type FourBarParams,
  type TargetPath,
} from '@linkage-studio/core';
import { lookupAtlasSeeds, type AtlasSeed } from './atlas.js';
import { deriveSearchBounds, FOURBAR_DIM, fourBarToVector } from './constraints.js';
import { copyFitness, createEmptyFitness, FourBarEvaluator } from './fitness.js';
import { JDEIsland } from './jde.js';
import { polishFourBarLM } from './lm.js';
import { finalizeCandidate, rankAndDedupeRaw, type RawCandidate } from './rank.js';
import {
  EFFORT_BUDGET_MS,
  type SynthesisCandidate,
  type SynthesisConstraints,
  type SynthesisOptions,
  type SynthesisProgress,
} from './types.js';

export interface RunFourBarSynthesisParams {
  target: TargetPath;
  constraints: SynthesisConstraints;
  options: SynthesisOptions;
  atlas?: FourBarAtlasData | null;
  onProgress?: (progress: SynthesisProgress) => void;
  shouldCancel?: () => boolean;
}

export interface RunFourBarSynthesisResult {
  candidates: SynthesisCandidate[];
  evaluations: number;
  elapsedMs: number;
  cancelled: boolean;
}

/**
 * Synchronous/cooperative 4-stage 4-bar synthesis pipeline.
 * Runs Stage 1 (atlas lookup) -> Stage 2 (jDE global search) -> Stage 3 (LM polish) -> Stage 4 (rank/dedupe/cognates).
 * Deterministic for a given seed when bounded by maxEvaluations (or single-threaded time budget).
 */
export function runFourBarSynthesis(params: RunFourBarSynthesisParams): RunFourBarSynthesisResult {
  const startTime = performance.now();
  const { target, constraints, options, atlas, onProgress, shouldCancel } = params;
  const resampled = preprocessTarget(target);
  const bounds = deriveSearchBounds(resampled, constraints);
  const evaluator = new FourBarEvaluator(resampled, target.placement, constraints, 256);

  const budgetMs = options.timeBudgetMs ?? EFFORT_BUDGET_MS[options.effort];
  const maxEvals = options.maxEvaluations ?? Infinity;
  // Reserve ~12% of time budget for Stage 3 LM polish
  const searchBudgetMs = Math.max(250, budgetMs * 0.88);
  const popSize = 10 * FOURBAR_DIM; // 90

  // Stage 1: Atlas lookup
  let atlasSeeds: AtlasSeed[] = [];
  if (atlas && resampled.closed) {
    onProgress?.({
      stage: 'atlas',
      progress: 0.02,
      elapsedMs: performance.now() - startTime,
      evaluations: evaluator.evaluations,
      bestRmsMm: null,
      bestFeasible: false,
      candidates: [],
    });
    atlasSeeds = lookupAtlasSeeds(atlas, resampled, evaluator, 500, 200);
  }

  // Stage 2: jDE global search
  const island = new JDEIsland(
    {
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
    // Early exit if already achieved ultra-tight feasible fit (< 0.05% RMS)
    if (best.fitness.feasible && best.fitness.rmsMm < resampled.diagonal * 0.0005 && island.generation >= 30) {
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
    rawPool.push({ vector: new Float64Array(ind.x), branch: ind.branch, fitness: f });
  }
  for (const seed of atlasSeeds.slice(0, 20)) {
    const f = createEmptyFitness();
    copyFitness(seed.fitness, f);
    rawPool.push({ vector: new Float64Array(seed.vector), branch: seed.branch, fitness: f });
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
    const polished = polishFourBarLM(cand.vector, cand.branch, bounds, evaluator, {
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

function collectRawFromIsland(
  island: JDEIsland,
  scaleRef: number,
  maxCount: number,
): RawCandidate[] {
  const list: RawCandidate[] = island.pop.map((ind) => {
    const f = createEmptyFitness();
    copyFitness(ind.fitness, f);
    return { vector: new Float64Array(ind.x), branch: ind.branch, fitness: f };
  });
  return rankAndDedupeRaw(list, scaleRef, maxCount, 0.02);
}

/**
 * IR-4: "Refine current" — runs only Stage 3 Levenberg-Marquardt starting from
 * the 4-bar linkage currently open in Forward mode.
 */
export function refineFourBarCurrent(
  currentParams: FourBarParams,
  target: TargetPath,
  constraints: SynthesisConstraints,
): { candidate: SynthesisCandidate; evaluations: number; elapsedMs: number } {
  const startTime = performance.now();
  const resampled = preprocessTarget(target);
  const bounds = deriveSearchBounds(resampled, constraints);
  const evaluator = new FourBarEvaluator(resampled, target.placement, constraints, 256);

  // Expand bounds if currentParams starts outside default target bounds
  const startVec = fourBarToVector(currentParams);
  for (let d = 0; d < FOURBAR_DIM; d++) {
    if (startVec[d]! < bounds.min[d]!) bounds.min[d] = startVec[d]! - Math.abs(startVec[d]!) * 0.25 - 10;
    if (startVec[d]! > bounds.max[d]!) bounds.max[d] = startVec[d]! + Math.abs(startVec[d]!) * 0.25 + 10;
  }

  const polished = polishFourBarLM(startVec, currentParams.branch, bounds, evaluator, {
    maxIterations: 45,
  });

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
