import {
  preprocessTarget,
  type Branch,
  type FourBarParams,
  type TargetPath,
} from '@linkage-studio/core';
import { createEmptyFitness, FourBarEvaluator } from './fitness.js';
import { finalizeCandidate, rankAndDedupeRaw, type RawCandidate } from './rank.js';
import {
  EFFORT_BUDGET_MS,
  type SynthesisCandidate,
  type SynthesisConstraints,
  type SynthesisOptions,
  type SynthesisProgress,
} from './types.js';
import type { WorkerInMessage, WorkerOutMessage } from './worker.js';

export interface PoolAtlasStatus {
  loaded: boolean;
  count: number;
  error?: string;
}

/**
 * Browser multi-worker island coordinator for 4-bar synthesis.
 * Spawns parallel Web Workers (up to 4), migrates best individuals every 50 generations,
 * streams progress + best-error updates, supports cooperative Cancel keeping partial results,
 * and runs Stage 3 LM polish on the merged top 10.
 */
export class SynthesisWorkerPool {
  private workers: Worker[] = [];
  private runCounter = 0;
  private activeRunId = 0;
  private atlasUrl: string | null = null;
  private atlasStatus: PoolAtlasStatus = { loaded: false, count: 0 };

  private ensureWorkers(count: number): Worker[] {
    const targetCount = Math.max(1, Math.min(4, count));
    while (this.workers.length < targetCount) {
      const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      this.workers.push(w);
      if (this.atlasUrl) {
        const msg: WorkerInMessage = { type: 'load-atlas', url: this.atlasUrl };
        w.postMessage(msg);
      }
    }
    return this.workers.slice(0, targetCount);
  }

  /**
   * Lazy-load the 4-bar atlas binary into worker memory.
   */
  async loadAtlas(url: string): Promise<PoolAtlasStatus> {
    this.atlasUrl = url;
    const workers = this.ensureWorkers(this.defaultWorkerCount());
    return new Promise((resolve) => {
      let resolved = false;
      for (const w of workers) {
        const onMsg = (ev: MessageEvent<WorkerOutMessage>) => {
          if (ev.data.type === 'atlas-status') {
            w.removeEventListener('message', onMsg);
            this.atlasStatus = {
              loaded: ev.data.loaded,
              count: ev.data.count,
              error: ev.data.error,
            };
            if (!resolved) {
              resolved = true;
              resolve(this.atlasStatus);
            }
          }
        };
        w.addEventListener('message', onMsg);
        const msg: WorkerInMessage = { type: 'load-atlas', url };
        w.postMessage(msg);
      }
    });
  }

  getAtlasStatus(): PoolAtlasStatus {
    return this.atlasStatus;
  }

  private defaultWorkerCount(): number {
    const hc = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 2 : 2;
    return Math.max(1, Math.min(4, hc));
  }

  cancel(): void {
    const id = this.activeRunId;
    if (id <= 0) return;
    for (const w of this.workers) {
      const msg: WorkerInMessage = { type: 'cancel', runId: id };
      w.postMessage(msg);
    }
  }

  dispose(): void {
    for (const w of this.workers) {
      w.terminate();
    }
    this.workers = [];
  }

  async runFourBar(
    target: TargetPath,
    constraints: SynthesisConstraints,
    options: SynthesisOptions,
    onProgress?: (p: SynthesisProgress) => void,
  ): Promise<{ candidates: SynthesisCandidate[]; evaluations: number; elapsedMs: number }> {
    const runId = ++this.runCounter;
    this.activeRunId = runId;
    const startTime = performance.now();

    const workerCount = options.workerCount ?? this.defaultWorkerCount();
    const workers = this.ensureWorkers(workerCount);

    const totalBudgetMs = options.timeBudgetMs ?? EFFORT_BUDGET_MS[options.effort];
    const searchBudgetMs = Math.max(400, totalBudgetMs * 0.88);
    const resampled = preprocessTarget(target);

    onProgress?.({
      stage: 'atlas',
      progress: 0.02,
      elapsedMs: 0,
      evaluations: 0,
      bestRmsMm: null,
      bestFeasible: false,
      candidates: [],
    });

    const evalsByIsland = new Array<number>(workers.length).fill(0);
    const topRawByIsland: Array<
      Array<{ x: number[]; branch: Branch; feasible: boolean; violation: number; rmsMm: number; minMuRad: number }>
    > = workers.map(() => []);

    const islandResults = await new Promise<
      Array<{ x: number[]; branch: Branch; feasible: boolean; violation: number; rmsMm: number; minMuRad: number }>
    >((resolve, reject) => {
      let finishedCount = 0;
      const listeners: Array<(ev: MessageEvent<WorkerOutMessage>) => void> = [];

      const cleanup = () => {
        for (let i = 0; i < workers.length; i++) {
          workers[i]!.removeEventListener('message', listeners[i]!);
        }
      };

      const emitProgress = () => {
        if (!onProgress) return;
        const totalEvals = evalsByIsland.reduce((a, b) => a + b, 0);
        const allRaw = topRawByIsland.flat();
        let bestFeas = false;
        let bestRms: number | null = null;
        for (const r of allRaw) {
          if (r.feasible) {
            bestFeas = true;
            if (bestRms === null || r.rmsMm < bestRms) bestRms = r.rmsMm;
          }
        }
        const elapsed = performance.now() - startTime;
        const prog = Math.min(0.88, elapsed / Math.max(1, totalBudgetMs));

        // Build lightweight preview of top 3
        const previewEvaluator = new FourBarEvaluator(resampled, target.placement, constraints, 256);
        const rawCands: RawCandidate[] = allRaw.map((r) => {
          const fit = createEmptyFitness();
          fit.feasible = r.feasible;
          fit.violation = r.violation;
          fit.rmsMm = r.rmsMm;
          fit.objective = r.rmsMm;
          fit.minMuRad = r.minMuRad;
          return { vector: Float64Array.from(r.x), branch: r.branch, fitness: fit };
        });
        const deduped = rankAndDedupeRaw(rawCands, resampled.diagonal, 3, 0.02);
        const previewCands = deduped.map((r, idx) =>
          finalizeCandidate(r, idx, resampled, target.placement, constraints, previewEvaluator, false),
        );

        onProgress({
          stage: 'search',
          progress: prog,
          elapsedMs: elapsed,
          evaluations: totalEvals,
          bestRmsMm: bestRms,
          bestFeasible: bestFeas,
          candidates: previewCands,
        });
      };

      let lastEmit = 0;

      for (let i = 0; i < workers.length; i++) {
        const w = workers[i]!;
        const handler = (ev: MessageEvent<WorkerOutMessage>) => {
          const data = ev.data;
          if ('runId' in data && data.runId !== undefined && data.runId !== runId) return;

          if (data.type === 'island-progress') {
            evalsByIsland[data.islandIndex] = data.evaluations;
            topRawByIsland[data.islandIndex] = data.topRaw;
            const now = performance.now();
            if (now - lastEmit >= 200) {
              lastEmit = now;
              emitProgress();
            }
          } else if (data.type === 'migration-export') {
            // Ring topology migration: send to next island
            if (workers.length > 1) {
              const targetIdx = (data.islandIndex + 1) % workers.length;
              const migMsg: WorkerInMessage = {
                type: 'migrants',
                runId,
                migrants: data.migrants,
              };
              workers[targetIdx]!.postMessage(migMsg);
            }
          } else if (data.type === 'island-done') {
            evalsByIsland[data.islandIndex] = data.evaluations;
            topRawByIsland[data.islandIndex] = data.topRaw;
            finishedCount++;
            if (finishedCount === workers.length) {
              cleanup();
              resolve(topRawByIsland.flat());
            }
          } else if (data.type === 'error') {
            cleanup();
            reject(new Error(data.message));
          }
        };
        listeners.push(handler);
        w.addEventListener('message', handler);

        const startMsg: WorkerInMessage = {
          type: 'start-island',
          runId,
          islandIndex: i,
          target,
          constraints,
          seed: (options.seed + i * 1013904223) >>> 0,
          searchBudgetMs,
          maxEvaluations: options.maxEvaluations,
          useAtlas: this.atlasStatus.loaded,
        };
        w.postMessage(startMsg);
      }
    });

    // Deduplicate merged island candidates before Stage 3 LM polish
    const mergedRaw: RawCandidate[] = islandResults.map((r) => {
      const fit = createEmptyFitness();
      fit.feasible = r.feasible;
      fit.violation = r.violation;
      fit.rmsMm = r.rmsMm;
      fit.objective = r.rmsMm;
      fit.minMuRad = r.minMuRad;
      return { vector: Float64Array.from(r.x), branch: r.branch, fitness: fit };
    });

    const topForPolish = rankAndDedupeRaw(mergedRaw, resampled.diagonal, 10, 0.02);
    const searchEvals = evalsByIsland.reduce((a, b) => a + b, 0);

    onProgress?.({
      stage: 'polish',
      progress: 0.92,
      elapsedMs: performance.now() - startTime,
      evaluations: searchEvals,
      bestRmsMm: topForPolish[0]?.fitness.feasible ? topForPolish[0].fitness.rmsMm : null,
      bestFeasible: topForPolish[0]?.fitness.feasible ?? false,
      candidates: [],
    });

    // Run Stage 3 LM polish on worker 0 so UI remains 60 fps
    const polishRes = await new Promise<{ candidates: SynthesisCandidate[]; evaluations: number }>(
      (resolve, reject) => {
        const w = workers[0]!;
        const onMsg = (ev: MessageEvent<WorkerOutMessage>) => {
          const data = ev.data;
          if ('runId' in data && data.runId !== undefined && data.runId !== runId) return;
          if (data.type === 'polish-done') {
            w.removeEventListener('message', onMsg);
            resolve({ candidates: data.candidates, evaluations: data.evaluations });
          } else if (data.type === 'error') {
            w.removeEventListener('message', onMsg);
            reject(new Error(data.message));
          }
        };
        w.addEventListener('message', onMsg);
        const msg: WorkerInMessage = {
          type: 'polish-batch',
          runId,
          target,
          constraints,
          rawList: topForPolish.map((r) => ({ x: Array.from(r.vector), branch: r.branch })),
        };
        w.postMessage(msg);
      },
    );

    const totalEvals = searchEvals + polishRes.evaluations;
    const elapsedMs = performance.now() - startTime;

    onProgress?.({
      stage: 'done',
      progress: 1,
      elapsedMs,
      evaluations: totalEvals,
      bestRmsMm: polishRes.candidates[0]?.feasible ? polishRes.candidates[0].rmsMm : null,
      bestFeasible: polishRes.candidates[0]?.feasible ?? false,
      candidates: polishRes.candidates,
    });

    return {
      candidates: polishRes.candidates,
      evaluations: totalEvals,
      elapsedMs,
    };
  }

  async refineCurrent(
    params: FourBarParams,
    target: TargetPath,
    constraints: SynthesisConstraints,
  ): Promise<{ candidate: SynthesisCandidate; evaluations: number; elapsedMs: number }> {
    const runId = ++this.runCounter;
    const w = this.ensureWorkers(1)[0]!;
    return new Promise((resolve, reject) => {
      const onMsg = (ev: MessageEvent<WorkerOutMessage>) => {
        const data = ev.data;
        if ('runId' in data && data.runId !== undefined && data.runId !== runId) return;
        if (data.type === 'refine-done') {
          w.removeEventListener('message', onMsg);
          resolve({
            candidate: data.candidate,
            evaluations: data.evaluations,
            elapsedMs: data.elapsedMs,
          });
        } else if (data.type === 'error') {
          w.removeEventListener('message', onMsg);
          reject(new Error(data.message));
        }
      };
      w.addEventListener('message', onMsg);
      const msg: WorkerInMessage = {
        type: 'refine-current',
        runId,
        params,
        target,
        constraints,
      };
      w.postMessage(msg);
    });
  }
}
