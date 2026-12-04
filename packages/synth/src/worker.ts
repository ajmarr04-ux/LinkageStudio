import {
  decodeMechanismAtlasBinary,
  decodeOpenAtlasBinary,
  type Branch,
  type MechanismAtlasData,
  type MechanismConfig,
  type MechanismType,
  type OpenAtlasData,
  type SessionLoads,
  type SessionPhysical,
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
import { runHybridExactSynthesis } from './hybridExact.js';
import { JDEIsland } from './jde.js';
import { polishMechanismLM } from './lm.js';
import { buildRefinementSeeds, preprocessTargetForSynthesis } from './pipeline.js';
import { finalizeCandidate, rankAndDedupeRaw, type RawCandidate } from './rank.js';
import {
  estimateSynthesisDurationMs,
  isIterativeMechanismType,
  type EffortPreset,
  type SynthesisCandidate,
  type SynthesisConstraints,
  type SynthesisProgress,
} from './types.js';

export interface SerializedRawCandidate {
  x: number[];
  branches: Branch[];
  feasible: boolean;
  violation: number;
  rmsMm: number;
  minMuRad: number;
  theta0Rad: number;
}

export type WorkerInMessage =
  | {
      type: 'load-atlas';
      mechanismType: MechanismType;
      url: string;
    }
  | {
      type: 'load-open-atlas';
      mechanismType: MechanismType;
      url: string;
    }
  | {
      type: 'start-island';
      runId: number;
      mechanismType: MechanismType;
      islandIndex: number;
      target: TargetPath;
      constraints: SynthesisConstraints;
      loads?: SessionLoads;
      rpm?: number;
      physical?: SessionPhysical | null;
      seed: number;
      searchBudgetMs: number;
      maxEvaluations?: number;
      useAtlas: boolean;
      useOpenAtlas?: boolean;
    }
  | {
      type: 'run-exact';
      runId: number;
      target: TargetPath;
      constraints: SynthesisConstraints;
      loads?: SessionLoads;
      rpm?: number;
      physical?: SessionPhysical | null;
      seed: number;
      effort: EffortPreset;
      timeBudgetMs?: number;
      maxEvaluations?: number;
    }
  | {
      type: 'migrants';
      runId: number;
      migrants: Array<{ x: number[]; branches: Branch[] }>;
    }
  | {
      type: 'cancel';
      runId: number;
    }
  | {
      type: 'polish-batch';
      runId: number;
      mechanismType: MechanismType;
      target: TargetPath;
      constraints: SynthesisConstraints;
      loads?: SessionLoads;
      rpm?: number;
      physical?: SessionPhysical | null;
      rawList: Array<{ x: number[]; branches: Branch[] }>;
      maxIterations?: number;
    }
  | {
      type: 'refine-current';
      runId: number;
      mechanism: MechanismConfig;
      target: TargetPath;
      constraints: SynthesisConstraints;
      loads?: SessionLoads;
      rpm?: number;
      physical?: SessionPhysical | null;
      effort?: EffortPreset;
      timeBudgetMs?: number;
      seed?: number;
    };

export type WorkerOutMessage =
  | {
      type: 'atlas-status';
      mechanismType: MechanismType;
      loaded: boolean;
      count: number;
      error?: string;
    }
  | {
      type: 'open-atlas-status';
      mechanismType: MechanismType;
      loaded: boolean;
      count: number;
      error?: string;
    }
  | {
      type: 'atlas-progress';
      runId: number;
      mechanismType: MechanismType;
      stageDetail: string;
      progress: number;
    }
  | {
      type: 'island-progress';
      runId: number;
      mechanismType: MechanismType;
      islandIndex: number;
      generation: number;
      evaluations: number;
      bestRmsMm: number | null;
      bestFeasible: boolean;
      topRaw: SerializedRawCandidate[];
      previewCandidate?: SynthesisCandidate;
    }
  | {
      type: 'migration-export';
      runId: number;
      mechanismType: MechanismType;
      islandIndex: number;
      migrants: Array<{ x: number[]; branches: Branch[] }>;
    }
  | {
      type: 'island-done';
      runId: number;
      mechanismType: MechanismType;
      islandIndex: number;
      evaluations: number;
      topRaw: SerializedRawCandidate[];
    }
  | {
      type: 'polish-done';
      runId: number;
      mechanismType: MechanismType;
      candidates: SynthesisCandidate[];
      evaluations: number;
    }
  | {
      type: 'exact-progress';
      runId: number;
      progress: SynthesisProgress;
    }
  | {
      type: 'exact-done';
      runId: number;
      candidates: SynthesisCandidate[];
      evaluations: number;
      elapsedMs: number;
    }
  | {
      type: 'refine-progress';
      runId: number;
      progress: SynthesisProgress;
    }
  | {
      type: 'refine-done';
      runId: number;
      candidate: SynthesisCandidate;
      candidates: SynthesisCandidate[];
      startingRmsMm: number | null;
      evaluations: number;
      elapsedMs: number;
    }
  | {
      type: 'error';
      runId?: number;
      message: string;
    };

const cachedAtlases = new Map<MechanismType, { url: string; data: MechanismAtlasData }>();
const cachedOpenAtlases = new Map<MechanismType, { url: string; data: OpenAtlasData }>();
let activeRunId = 0;
let cancelledRunId = -1;
let pendingMigrants: Array<{ x: Float64Array; branches: Branch[] }> = [];

function post(msg: WorkerOutMessage): void {
  self.postMessage(msg);
}

async function handleLoadAtlas(mechanismType: MechanismType, url: string): Promise<void> {
  const existing = cachedAtlases.get(mechanismType);
  if (existing && existing.url === url) {
    post({
      type: 'atlas-status',
      mechanismType,
      loaded: true,
      count: existing.data.count,
    });
    return;
  }
  try {
    const resp = await fetch(url);
    if (!resp.ok) {
      post({
        type: 'atlas-status',
        mechanismType,
        loaded: false,
        count: 0,
        error: `HTTP ${resp.status}`,
      });
      return;
    }
    const buf = await resp.arrayBuffer();
    const data = decodeMechanismAtlasBinary(buf);
    cachedAtlases.set(mechanismType, { url, data });
    post({
      type: 'atlas-status',
      mechanismType,
      loaded: true,
      count: data.count,
    });
  } catch (err) {
    post({
      type: 'atlas-status',
      mechanismType,
      loaded: false,
      count: 0,
      error: err instanceof Error ? err.message : 'Failed to load atlas',
    });
  }
}

async function handleLoadOpenAtlas(mechanismType: MechanismType, url: string): Promise<void> {
  const existing = cachedOpenAtlases.get(mechanismType);
  if (existing && existing.url === url) {
    post({
      type: 'open-atlas-status',
      mechanismType,
      loaded: true,
      count: existing.data.count,
    });
    return;
  }
  try {
    const resp = await fetch(url);
    if (!resp.ok) {
      post({
        type: 'open-atlas-status',
        mechanismType,
        loaded: false,
        count: 0,
        error: `HTTP ${resp.status}`,
      });
      return;
    }
    const buf = await resp.arrayBuffer();
    const data = decodeOpenAtlasBinary(buf);
    cachedOpenAtlases.set(mechanismType, { url, data });
    post({
      type: 'open-atlas-status',
      mechanismType,
      loaded: true,
      count: data.count,
    });
  } catch (err) {
    post({
      type: 'open-atlas-status',
      mechanismType,
      loaded: false,
      count: 0,
      error: err instanceof Error ? err.message : 'Failed to load open atlas',
    });
  }
}

function serializeTopRaw(
  island: JDEIsland,
  scaleRef: number,
  maxCount: number,
): SerializedRawCandidate[] {
  const raw: RawCandidate[] = island.pop.map((ind) => {
    const f = createEmptyFitness();
    copyFitness(ind.fitness, f);
    return { vector: ind.x, branches: [...ind.branches], fitness: f };
  });
  return rankAndDedupeRaw(raw, scaleRef, maxCount, 0.02).map((r) => ({
    x: Array.from(r.vector),
    branches: [...r.branches],
    feasible: r.fitness.feasible,
    violation: r.fitness.violation,
    rmsMm: r.fitness.rmsMm,
    minMuRad: r.fitness.minMuRad,
    theta0Rad: r.fitness.theta0Rad,
  }));
}

function runIslandAsync(msg: Extract<WorkerInMessage, { type: 'start-island' }>): void {
  activeRunId = msg.runId;
  pendingMigrants = [];

  const startTime = performance.now();
  const mechType = msg.mechanismType;
  const resampled = preprocessTargetForSynthesis(msg.target);
  const bounds = deriveSearchBoundsForMechanism(mechType, resampled, msg.constraints);
  const evaluator = new MechanismEvaluator(
    mechType,
    resampled,
    msg.target.placement,
    msg.constraints,
    256,
    msg.target,
    msg.loads,
    msg.rpm,
    msg.physical,
  );

  const atlas = cachedAtlases.get(mechType)?.data ?? null;
  const openAtlas = cachedOpenAtlases.get(mechType)?.data ?? null;
  let atlasSeeds: AtlasSeed[] = [];
  if (msg.useAtlas && atlas && resampled.closed && evaluator.hasPath) {
    atlasSeeds = lookupAtlasSeeds(atlas, resampled, evaluator, 500, 200);
  } else if (
    msg.useAtlas &&
    msg.useOpenAtlas &&
    atlas &&
    openAtlas &&
    !resampled.closed &&
    evaluator.hasPath
  ) {
    atlasSeeds = lookupOpenAtlasSeeds(atlas, openAtlas, resampled, evaluator, {
      rawTarget: msg.target,
      onStage: (tier) => {
        if (msg.islandIndex === 0) {
          post({
            type: 'atlas-progress',
            runId: msg.runId,
            mechanismType: mechType,
            stageDetail:
              tier === 'tier1'
                ? 'Open atlas Tier 1: curvature filter…'
                : 'Open atlas Tier 2: sub-arc FFT match…',
            progress: tier === 'tier1' ? 0.03 : 0.07,
          });
        }
      },
    });
  }

  const staggeredSeeds =
    msg.islandIndex === 0
      ? atlasSeeds
      : atlasSeeds.filter((_, idx) => idx % 2 === msg.islandIndex % 2);

  const dim = dimForMechanismType(mechType);
  const island = new JDEIsland(
    {
      mechanismType: mechType,
      popSize: 10 * dim,
      seed: msg.seed,
      bounds,
      fullRotation: msg.constraints.fullRotation,
    },
    evaluator,
    staggeredSeeds,
  );

  const maxEvals = msg.maxEvaluations ?? Infinity;
  let lastProgressAt = startTime;

  function tickChunk(): void {
    if (cancelledRunId === msg.runId || activeRunId !== msg.runId) {
      post({
        type: 'island-done',
        runId: msg.runId,
        mechanismType: mechType,
        islandIndex: msg.islandIndex,
        evaluations: evaluator.evaluations,
        topRaw: serializeTopRaw(island, resampled.diagonal, 10),
      });
      return;
    }

    if (pendingMigrants.length > 0) {
      island.importMigrants(pendingMigrants, evaluator);
      pendingMigrants = [];
    }

    const chunkStart = performance.now();
    while (performance.now() - chunkStart < 40) {
      const elapsed = performance.now() - startTime;
      if (elapsed >= msg.searchBudgetMs || evaluator.evaluations >= maxEvals) {
        post({
          type: 'island-done',
          runId: msg.runId,
          mechanismType: mechType,
          islandIndex: msg.islandIndex,
          evaluations: evaluator.evaluations,
          topRaw: serializeTopRaw(island, resampled.diagonal, 10),
        });
        return;
      }

      island.stepGeneration(evaluator);

      if (island.generation % 50 === 0) {
        const migrants = island.exportBest(3).map((m) => ({
          x: Array.from(m.x),
          branches: [...m.branches],
        }));
        post({
          type: 'migration-export',
          runId: msg.runId,
          mechanismType: mechType,
          islandIndex: msg.islandIndex,
          migrants,
        });
      }

      const best = island.pop[island.bestIndex]!;
      if (
        best.fitness.feasible &&
        best.fitness.rmsMm < resampled.diagonal * 0.0004 &&
        island.generation >= 40
      ) {
        post({
          type: 'island-done',
          runId: msg.runId,
          mechanismType: mechType,
          islandIndex: msg.islandIndex,
          evaluations: evaluator.evaluations,
          topRaw: serializeTopRaw(island, resampled.diagonal, 10),
        });
        return;
      }
    }

    const now = performance.now();
    if (now - lastProgressAt >= 180) {
      lastProgressAt = now;
      const best = island.pop[island.bestIndex]!;
      post({
        type: 'island-progress',
        runId: msg.runId,
        mechanismType: mechType,
        islandIndex: msg.islandIndex,
        generation: island.generation,
        evaluations: evaluator.evaluations,
        bestRmsMm: best.fitness.feasible ? best.fitness.rmsMm : null,
        bestFeasible: best.fitness.feasible,
        topRaw: serializeTopRaw(island, resampled.diagonal, 4),
        previewCandidate: finalizeCandidate(
          { vector: best.x, branches: best.branches, fitness: best.fitness },
          0,
          resampled,
          msg.target.placement,
          msg.constraints,
          evaluator,
          false,
        ),
      });
    }

    setTimeout(tickChunk, 0);
  }

  tickChunk();
}

function handlePolishBatch(msg: Extract<WorkerInMessage, { type: 'polish-batch' }>): void {
  const mechType = msg.mechanismType;
  const resampled = preprocessTargetForSynthesis(msg.target);
  const bounds = deriveSearchBoundsForMechanism(mechType, resampled, msg.constraints);
  const evaluator = new MechanismEvaluator(
    mechType,
    resampled,
    msg.target.placement,
    msg.constraints,
    256,
    msg.target,
    msg.loads,
    msg.rpm,
    msg.physical,
  );

  const maxIter = msg.maxIterations ?? (isIterativeMechanismType(mechType) ? 10 : 28);
  const polished: RawCandidate[] = [];
  for (const item of msg.rawList) {
    const vec = Float64Array.from(item.x);
    if (maxIter <= 0 || cancelledRunId === msg.runId) {
      const f = createEmptyFitness();
      evaluator.evaluate(vec, item.branches, f);
      polished.push({ vector: vec, branches: [...item.branches], fitness: f });
    } else {
      polished.push(
        polishMechanismLM(vec, item.branches, bounds, evaluator, {
          maxIterations: maxIter,
        }),
      );
    }
  }

  const ranked = rankAndDedupeRaw(polished, resampled.diagonal, 10, 0.02);
  const candidates = ranked.map((r, idx) =>
    finalizeCandidate(r, idx, resampled, msg.target.placement, msg.constraints, evaluator, true),
  );

  post({
    type: 'polish-done',
    runId: msg.runId,
    mechanismType: mechType,
    candidates,
    evaluations: evaluator.evaluations,
  });
}

function runRefineCurrentAsync(
  msg: Extract<WorkerInMessage, { type: 'refine-current' }>,
): void {
  activeRunId = msg.runId;
  const startTime = performance.now();
  const mechType = msg.mechanism.type;
  const resampled = preprocessTargetForSynthesis(msg.target);
  const bounds = deriveSearchBoundsForMechanism(mechType, resampled, msg.constraints);
  const evaluator = new MechanismEvaluator(
    mechType,
    resampled,
    msg.target.placement,
    msg.constraints,
    256,
    msg.target,
    msg.loads,
    msg.rpm,
    msg.physical,
  );

  const startVec = mechanismToVector(msg.mechanism);
  const startBranches = branchesOfMechanism(msg.mechanism);
  const dim = evaluator.dim;
  for (let d = 0; d < dim; d++) {
    if (bounds.min[d]! === bounds.max[d]!) continue;
    if (startVec[d]! < bounds.min[d]!) {
      bounds.min[d] = startVec[d]! - Math.abs(startVec[d]!) * 0.25 - 10;
    }
    if (startVec[d]! > bounds.max[d]!) {
      bounds.max[d] = startVec[d]! + Math.abs(startVec[d]!) * 0.25 + 10;
    }
  }

  const budgetMs =
    msg.timeBudgetMs ??
    Math.max(1200, Math.round(estimateSynthesisDurationMs([mechType], msg.effort ?? 'quick') * 0.75));
  const searchBudgetMs = Math.max(400, budgetMs * 0.82);
  const popSize = Math.max(50, 8 * dim);
  const seedCount = Math.floor(popSize * 0.65);

  const seeds = buildRefinementSeeds(
    startVec,
    startBranches,
    bounds,
    evaluator,
    seedCount,
    msg.seed ?? 2026,
    resampled.diagonal,
  );
  const startingRmsMm = Number.isFinite(seeds[0]!.fitness.rmsMm) ? seeds[0]!.fitness.rmsMm : null;

  const island = new JDEIsland(
    {
      mechanismType: mechType,
      popSize,
      seed: (msg.seed ?? 2026) + 17,
      bounds,
      fullRotation: msg.constraints.fullRotation,
    },
    evaluator,
    seeds,
  );

  let lastReportTime = 0;

  function finishRefine(cancelled: boolean): void {
    post({
      type: 'refine-progress',
      runId: msg.runId,
      progress: {
        stage: 'polish',
        stageDetail: cancelled ? 'Finalizing partial refined designs…' : 'LM local polish on refined designs…',
        progress: 0.9,
        elapsedMs: performance.now() - startTime,
        evaluations: evaluator.evaluations,
        bestRmsMm: island.pop[island.bestIndex]?.fitness.feasible
          ? island.pop[island.bestIndex]!.fitness.rmsMm
          : null,
        bestFeasible: island.pop[island.bestIndex]?.fitness.feasible ?? false,
        candidates: [],
      },
    });

    const rawPool: RawCandidate[] = [
      { vector: new Float64Array(startVec), branches: [...startBranches], fitness: seeds[0]!.fitness },
    ];
    for (const ind of island.pop) {
      const f = createEmptyFitness();
      copyFitness(ind.fitness, f);
      rawPool.push({ vector: new Float64Array(ind.x), branches: [...ind.branches], fitness: f });
    }
    const prePolish = rankAndDedupeRaw(rawPool, resampled.diagonal, cancelled ? 3 : 6, 0.015);
    const polishedRaw: RawCandidate[] = [];
    for (const cand of prePolish) {
      if (cancelled) {
        polishedRaw.push(cand);
      } else {
        polishedRaw.push(
          polishMechanismLM(cand.vector, cand.branches, bounds, evaluator, {
            maxIterations: isIterativeMechanismType(mechType) ? 12 : 35,
          }),
        );
      }
    }

    const finalRaw = rankAndDedupeRaw(polishedRaw, resampled.diagonal, 6, 0.015);
    const candidates = finalRaw.map((raw, idx) =>
      finalizeCandidate(raw, idx, resampled, msg.target.placement, msg.constraints, evaluator, true),
    );
    const elapsedMs = performance.now() - startTime;

    post({
      type: 'refine-done',
      runId: msg.runId,
      candidate: candidates[0]!,
      candidates,
      startingRmsMm,
      evaluations: evaluator.evaluations,
      elapsedMs,
    });
  }

  function tickChunk(): void {
    if (cancelledRunId === msg.runId || activeRunId !== msg.runId) {
      finishRefine(true);
      return;
    }

    const chunkStart = performance.now();
    while (performance.now() - chunkStart < 24) {
      const elapsed = performance.now() - startTime;
      if (elapsed >= searchBudgetMs) {
        finishRefine(false);
        return;
      }
      island.stepGeneration(evaluator);
      const best = island.pop[island.bestIndex]!;
      if (
        best.fitness.feasible &&
        best.fitness.rmsMm < resampled.diagonal * 0.0005 &&
        island.generation >= 20
      ) {
        finishRefine(false);
        return;
      }
    }

    const now = performance.now();
    if (now - lastReportTime >= 150) {
      lastReportTime = now;
      const best = island.pop[island.bestIndex]!;
      const preview = finalizeCandidate(
        { vector: best.x, branches: best.branches, fitness: best.fitness },
        0,
        resampled,
        msg.target.placement,
        msg.constraints,
        evaluator,
        false,
      );
      post({
        type: 'refine-progress',
        runId: msg.runId,
        progress: {
          stage: 'search',
          stageDetail: 'Refining around current design…',
          progress: Math.min(0.86, (now - startTime) / Math.max(1, budgetMs)),
          elapsedMs: now - startTime,
          evaluations: evaluator.evaluations,
          bestRmsMm: best.fitness.feasible ? best.fitness.rmsMm : null,
          bestFeasible: best.fitness.feasible,
          candidates: [preview],
        },
      });
    }

    setTimeout(tickChunk, 0);
  }

  tickChunk();
}

self.onmessage = (event: MessageEvent<WorkerInMessage>) => {
  const msg = event.data;
  try {
    if (msg.type === 'load-atlas') {
      void handleLoadAtlas(msg.mechanismType, msg.url);
    } else if (msg.type === 'load-open-atlas') {
      void handleLoadOpenAtlas(msg.mechanismType, msg.url);
    } else if (msg.type === 'start-island') {
      runIslandAsync(msg);
    } else if (msg.type === 'run-exact') {
      activeRunId = msg.runId;
      const res = runHybridExactSynthesis(
        msg.target,
        msg.constraints,
        {
          effort: msg.effort,
          timeBudgetMs: msg.timeBudgetMs,
          maxEvaluations: msg.maxEvaluations,
          seed: msg.seed,
          loads: msg.loads,
          rpm: msg.rpm,
          physical: msg.physical,
        },
        (progress) => {
          post({ type: 'exact-progress', runId: msg.runId, progress });
        },
        () => cancelledRunId === msg.runId || activeRunId !== msg.runId,
      );
      post({
        type: 'exact-done',
        runId: msg.runId,
        candidates: res.candidates,
        evaluations: res.evaluations,
        elapsedMs: res.elapsedMs,
      });
    } else if (msg.type === 'migrants') {
      if (msg.runId === activeRunId) {
        for (const m of msg.migrants) {
          pendingMigrants.push({ x: Float64Array.from(m.x), branches: [...m.branches] });
        }
      }
    } else if (msg.type === 'cancel') {
      cancelledRunId = msg.runId;
    } else if (msg.type === 'polish-batch') {
      handlePolishBatch(msg);
    } else if (msg.type === 'refine-current') {
      runRefineCurrentAsync(msg);
    }
  } catch (err) {
    post({
      type: 'error',
      runId: 'runId' in msg ? msg.runId : undefined,
      message: err instanceof Error ? err.message : 'Worker error',
    });
  }
};
