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
  vectorToMechanism,
} from './constraints.js';
import { copyFitness, createEmptyFitness, MechanismEvaluator } from './fitness.js';
import {
  isExactFourBarTarget,
  runHybridExactSynthesis,
} from './hybridExact.js';
import { JDEIsland } from './jde.js';
import { polishMechanismLM } from './lm.js';
import { SeededRNG } from './prng.js';
import { finalizeCandidate, rankAndDedupeRaw, type RawCandidate } from './rank.js';
import {
  estimateSynthesisDurationMs,
  isIterativeMechanismType,
  type SearchBounds,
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

  const polishCount = isIterativeMechanismType(mechanismType) ? 3 : 10;
  const prePolish = rankAndDedupeRaw(rawPool, resampled.diagonal, polishCount, 0.02);

  // Stage 3: LM local refinement on top distinct candidates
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

export interface RefineCurrentOptions {
  effort?: SynthesisOptions['effort'];
  timeBudgetMs?: number;
  seed?: number;
  onProgress?: (progress: SynthesisProgress) => void;
  shouldCancel?: () => boolean;
}

export interface RefineCurrentResult {
  candidate: SynthesisCandidate;
  candidates: SynthesisCandidate[];
  startingRmsMm: number | null;
  evaluations: number;
  elapsedMs: number;
  cancelled: boolean;
}

/**
 * Build a multi-scale neighborhood of seed vectors centered on `startVec` for seeded refinement.
 */
export function buildRefinementSeeds(
  startVec: Float64Array,
  startBranches: readonly (-1 | 1)[],
  bounds: SearchBounds,
  evaluator: MechanismEvaluator,
  count: number,
  seed: number,
  scaleRef: number,
): AtlasSeed[] {
  const rng = new SeededRNG(seed);
  const dim = evaluator.dim;
  const seeds: AtlasSeed[] = [];

  // Seed 0: exact starting mechanism
  const fit0 = createEmptyFitness();
  const vec0 = new Float64Array(startVec);
  const br0 = [...startBranches];
  evaluator.evaluate(vec0, br0, fit0);
  seeds.push({
    mechanism: vectorToMechanism(evaluator.mechanismType, vec0, br0, 0),
    vector: vec0,
    branches: br0,
    fitness: fit0,
  });

  const tiers = [0.015, 0.04, 0.1, 0.22, 0.35];
  for (let i = 1; i < count; i++) {
    const frac = tiers[(i - 1) % tiers.length]!;
    const v = new Float64Array(dim);
    for (let d = 0; d < dim; d++) {
      const lo = bounds.min[d]!;
      const hi = bounds.max[d]!;
      if (hi - lo < 1e-9) {
        v[d] = lo;
        continue;
      }
      // Approximate standard normal via Box-Muller / sum of uniforms
      const g = (rng.next() + rng.next() + rng.next() - 1.5) * 1.15;
      const span = Math.min(hi - lo, Math.max(Math.abs(startVec[d]!) * 0.8, scaleRef * 0.5, 10));
      v[d] = Math.max(lo, Math.min(hi, startVec[d]! + g * span * frac));
    }
    const br = [...startBranches];
    const fit = createEmptyFitness();
    evaluator.evaluate(v, br, fit);
    seeds.push({
      mechanism: vectorToMechanism(evaluator.mechanismType, v, br, 0),
      vector: v,
      branches: br,
      fitness: fit,
    });
  }
  return seeds;
}

/**
 * IR-4: "Refine current" — runs a seeded neighborhood jDE search starting from the open
 * mechanism followed by Stage 3 Levenberg-Marquardt polish, always preserving the
 * polished starting design so refinement never degrades the open mechanism.
 */
export function refineCurrentMechanism(
  currentMech: MechanismConfig,
  target: TargetPath,
  constraints: SynthesisConstraints,
  loads?: SynthesisOptions['loads'],
  rpm?: number,
  physical?: SynthesisOptions['physical'],
  refineOptions: RefineCurrentOptions = {},
): RefineCurrentResult {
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
  const startBranches = branchesOfMechanism(currentMech);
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

  const budgetMs =
    refineOptions.timeBudgetMs ??
    Math.max(1200, Math.round(estimateSynthesisDurationMs([currentMech.type], refineOptions.effort ?? 'quick') * 0.75));
  const searchBudgetMs = Math.max(400, budgetMs * 0.82);
  const popSize = Math.max(50, 8 * dim);
  const seedCount = Math.floor(popSize * 0.65);

  const seeds = buildRefinementSeeds(
    startVec,
    startBranches,
    bounds,
    evaluator,
    seedCount,
    refineOptions.seed ?? 2026,
    resampled.diagonal,
  );
  const startingRmsMm = Number.isFinite(seeds[0]!.fitness.rmsMm) ? seeds[0]!.fitness.rmsMm : null;

  const island = new JDEIsland(
    {
      mechanismType: currentMech.type,
      popSize,
      seed: (refineOptions.seed ?? 2026) + 17,
      bounds,
      fullRotation: constraints.fullRotation,
    },
    evaluator,
    seeds,
  );

  let cancelled = false;
  let lastReportTime = startTime;
  const onProgress = refineOptions.onProgress;
  const shouldCancel = refineOptions.shouldCancel;

  while (true) {
    if (shouldCancel?.()) {
      cancelled = true;
      break;
    }
    const elapsed = performance.now() - startTime;
    if (elapsed >= searchBudgetMs) break;

    island.stepGeneration(evaluator);

    const best = island.pop[island.bestIndex]!;
    if (
      best.fitness.feasible &&
      best.fitness.rmsMm < resampled.diagonal * 0.0005 &&
      island.generation >= 20
    ) {
      break;
    }

    const now = performance.now();
    if (onProgress && now - lastReportTime >= 150) {
      lastReportTime = now;
      const topRaw = collectRawFromIsland(island, resampled.diagonal, 4);
      const previewCands = topRaw.map((r, idx) =>
        finalizeCandidate(r, idx, resampled, target.placement, constraints, evaluator, false),
      );
      onProgress({
        stage: 'search',
        stageDetail: 'Refining around current design…',
        progress: Math.min(0.85, (now - startTime) / Math.max(1, budgetMs)),
        elapsedMs: now - startTime,
        evaluations: evaluator.evaluations,
        bestRmsMm: best.fitness.feasible ? best.fitness.rmsMm : null,
        bestFeasible: best.fitness.feasible,
        candidates: previewCands,
      });
    }
  }

  onProgress?.({
    stage: 'polish',
    stageDetail: 'LM local polish on refined designs…',
    progress: 0.9,
    elapsedMs: performance.now() - startTime,
    evaluations: evaluator.evaluations,
    bestRmsMm: island.pop[island.bestIndex]?.fitness.feasible
      ? island.pop[island.bestIndex]!.fitness.rmsMm
      : null,
    bestFeasible: island.pop[island.bestIndex]?.fitness.feasible ?? false,
    candidates: [],
  });

  // Always include the starting design alongside the top distinct jDE individuals for LM polish
  const rawPool: RawCandidate[] = [
    { vector: new Float64Array(startVec), branches: [...startBranches], fitness: seeds[0]!.fitness },
  ];
  for (const ind of island.pop) {
    const f = createEmptyFitness();
    copyFitness(ind.fitness, f);
    rawPool.push({ vector: new Float64Array(ind.x), branches: [...ind.branches], fitness: f });
  }
  const prePolish = rankAndDedupeRaw(rawPool, resampled.diagonal, 6, 0.015);
  const polishedRaw: RawCandidate[] = [];
  for (const cand of prePolish) {
    polishedRaw.push(
      polishMechanismLM(cand.vector, cand.branches, bounds, evaluator, {
        maxIterations: cancelled ? 12 : 35,
      }),
    );
  }

  const finalRaw = rankAndDedupeRaw(polishedRaw, resampled.diagonal, 6, 0.015);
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
    candidate: candidates[0]!,
    candidates,
    startingRmsMm,
    evaluations: evaluator.evaluations,
    elapsedMs,
    cancelled,
  };
}

/**
 * Backward-compatible 4-bar Refine Current wrapper.
 */
export function refineFourBarCurrent(
  currentParams: FourBarParams,
  target: TargetPath,
  constraints: SynthesisConstraints,
): RefineCurrentResult {
  return refineCurrentMechanism(
    { type: 'fourbar', params: currentParams },
    target,
    constraints,
  );
}
