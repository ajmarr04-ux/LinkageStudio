import {
  decodeFourBarAtlasBinary,
  preprocessTarget,
  type Branch,
  type FourBarAtlasData,
  type FourBarParams,
  type TargetPath,
} from '@linkage-studio/core';
import { lookupAtlasSeeds } from './atlas.js';
import { deriveSearchBounds, FOURBAR_DIM } from './constraints.js';
import { copyFitness, createEmptyFitness, FourBarEvaluator } from './fitness.js';
import { JDEIsland } from './jde.js';
import { polishFourBarLM } from './lm.js';
import { refineFourBarCurrent } from './pipeline.js';
import { finalizeCandidate, rankAndDedupeRaw, type RawCandidate } from './rank.js';
import type { SynthesisCandidate, SynthesisConstraints } from './types.js';

export type WorkerInMessage =
  | {
      type: 'load-atlas';
      url: string;
    }
  | {
      type: 'start-island';
      runId: number;
      islandIndex: number;
      target: TargetPath;
      constraints: SynthesisConstraints;
      seed: number;
      searchBudgetMs: number;
      maxEvaluations?: number;
      useAtlas: boolean;
    }
  | {
      type: 'migrants';
      runId: number;
      migrants: Array<{ x: number[]; branch: Branch }>;
    }
  | {
      type: 'cancel';
      runId: number;
    }
  | {
      type: 'polish-batch';
      runId: number;
      target: TargetPath;
      constraints: SynthesisConstraints;
      rawList: Array<{ x: number[]; branch: Branch }>;
    }
  | {
      type: 'refine-current';
      runId: number;
      params: FourBarParams;
      target: TargetPath;
      constraints: SynthesisConstraints;
    };

export type WorkerOutMessage =
  | { type: 'atlas-status'; loaded: boolean; count: number; error?: string }
  | {
      type: 'island-progress';
      runId: number;
      islandIndex: number;
      generation: number;
      evaluations: number;
      bestRmsMm: number | null;
      bestFeasible: boolean;
      topRaw: Array<{ x: number[]; branch: Branch; feasible: boolean; violation: number; rmsMm: number; minMuRad: number }>;
    }
  | {
      type: 'migration-export';
      runId: number;
      islandIndex: number;
      migrants: Array<{ x: number[]; branch: Branch }>;
    }
  | {
      type: 'island-done';
      runId: number;
      islandIndex: number;
      evaluations: number;
      topRaw: Array<{ x: number[]; branch: Branch; feasible: boolean; violation: number; rmsMm: number; minMuRad: number }>;
    }
  | {
      type: 'polish-done';
      runId: number;
      candidates: SynthesisCandidate[];
      evaluations: number;
    }
  | {
      type: 'refine-done';
      runId: number;
      candidate: SynthesisCandidate;
      evaluations: number;
      elapsedMs: number;
    }
  | {
      type: 'error';
      runId?: number;
      message: string;
    };

let cachedAtlas: FourBarAtlasData | null = null;
let cachedAtlasUrl = '';
let activeRunId = 0;
let cancelledRunId = -1;
let pendingMigrants: Array<{ x: Float64Array; branch: Branch }> = [];

function post(msg: WorkerOutMessage): void {
  self.postMessage(msg);
}

async function handleLoadAtlas(url: string): Promise<void> {
  if (cachedAtlas && cachedAtlasUrl === url) {
    post({ type: 'atlas-status', loaded: true, count: cachedAtlas.count });
    return;
  }
  try {
    const resp = await fetch(url);
    if (!resp.ok) {
      post({ type: 'atlas-status', loaded: false, count: 0, error: `HTTP ${resp.status}` });
      return;
    }
    const buf = await resp.arrayBuffer();
    cachedAtlas = decodeFourBarAtlasBinary(buf);
    cachedAtlasUrl = url;
    post({ type: 'atlas-status', loaded: true, count: cachedAtlas.count });
  } catch (err) {
    post({
      type: 'atlas-status',
      loaded: false,
      count: 0,
      error: err instanceof Error ? err.message : 'Failed to load atlas',
    });
  }
}

function serializeTopRaw(
  island: JDEIsland,
  scaleRef: number,
  maxCount: number,
): Array<{ x: number[]; branch: Branch; feasible: boolean; violation: number; rmsMm: number; minMuRad: number }> {
  const raw: RawCandidate[] = island.pop.map((ind) => {
    const f = createEmptyFitness();
    copyFitness(ind.fitness, f);
    return { vector: ind.x, branch: ind.branch, fitness: f };
  });
  return rankAndDedupeRaw(raw, scaleRef, maxCount, 0.02).map((r) => ({
    x: Array.from(r.vector),
    branch: r.branch,
    feasible: r.fitness.feasible,
    violation: r.fitness.violation,
    rmsMm: r.fitness.rmsMm,
    minMuRad: r.fitness.minMuRad,
  }));
}

function runIslandAsync(msg: Extract<WorkerInMessage, { type: 'start-island' }>): void {
  activeRunId = msg.runId;
  pendingMigrants = [];

  const startTime = performance.now();
  const resampled = preprocessTarget(msg.target);
  const bounds = deriveSearchBounds(resampled, msg.constraints);
  const evaluator = new FourBarEvaluator(resampled, msg.target.placement, msg.constraints, 256);

  const atlasSeeds =
    msg.useAtlas && cachedAtlas && resampled.closed
      ? lookupAtlasSeeds(cachedAtlas, resampled, evaluator, 500, 200)
      : [];

  // Stagger atlas seeds across islands so each island explores distinct basins
  const staggeredSeeds =
    msg.islandIndex === 0
      ? atlasSeeds
      : atlasSeeds.filter((_, idx) => idx % 2 === msg.islandIndex % 2);

  const island = new JDEIsland(
    {
      popSize: 10 * FOURBAR_DIM,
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
    // Run ~40ms slices so cancel/migration messages are processed promptly
    while (performance.now() - chunkStart < 40) {
      const elapsed = performance.now() - startTime;
      if (elapsed >= msg.searchBudgetMs || evaluator.evaluations >= maxEvals) {
        post({
          type: 'island-done',
          runId: msg.runId,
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
          branch: m.branch,
        }));
        post({
          type: 'migration-export',
          runId: msg.runId,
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
        islandIndex: msg.islandIndex,
        generation: island.generation,
        evaluations: evaluator.evaluations,
        bestRmsMm: best.fitness.feasible ? best.fitness.rmsMm : null,
        bestFeasible: best.fitness.feasible,
        topRaw: serializeTopRaw(island, resampled.diagonal, 4),
      });
    }

    setTimeout(tickChunk, 0);
  }

  tickChunk();
}

function handlePolishBatch(msg: Extract<WorkerInMessage, { type: 'polish-batch' }>): void {
  const resampled = preprocessTarget(msg.target);
  const bounds = deriveSearchBounds(resampled, msg.constraints);
  const evaluator = new FourBarEvaluator(resampled, msg.target.placement, msg.constraints, 256);

  const polished: RawCandidate[] = [];
  for (const item of msg.rawList) {
    const vec = Float64Array.from(item.x);
    polished.push(
      polishFourBarLM(vec, item.branch, bounds, evaluator, {
        maxIterations: 28,
      }),
    );
  }

  const ranked = rankAndDedupeRaw(polished, resampled.diagonal, 10, 0.02);
  const candidates = ranked.map((r, idx) =>
    finalizeCandidate(r, idx, resampled, msg.target.placement, msg.constraints, evaluator, true),
  );

  post({
    type: 'polish-done',
    runId: msg.runId,
    candidates,
    evaluations: evaluator.evaluations,
  });
}

self.onmessage = (event: MessageEvent<WorkerInMessage>) => {
  const msg = event.data;
  try {
    if (msg.type === 'load-atlas') {
      void handleLoadAtlas(msg.url);
    } else if (msg.type === 'start-island') {
      runIslandAsync(msg);
    } else if (msg.type === 'migrants') {
      if (msg.runId === activeRunId) {
        for (const m of msg.migrants) {
          pendingMigrants.push({ x: Float64Array.from(m.x), branch: m.branch });
        }
      }
    } else if (msg.type === 'cancel') {
      cancelledRunId = msg.runId;
    } else if (msg.type === 'polish-batch') {
      handlePolishBatch(msg);
    } else if (msg.type === 'refine-current') {
      const res = refineFourBarCurrent(msg.params, msg.target, msg.constraints);
      post({
        type: 'refine-done',
        runId: msg.runId,
        candidate: res.candidate,
        evaluations: res.evaluations,
        elapsedMs: res.elapsedMs,
      });
    }
  } catch (err) {
    post({
      type: 'error',
      runId: 'runId' in msg ? msg.runId : undefined,
      message: err instanceof Error ? err.message : 'Worker error',
    });
  }
};
