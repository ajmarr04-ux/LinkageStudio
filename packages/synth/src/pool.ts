import type {
  FourBarParams,
  MechanismConfig,
  MechanismType,
  TargetPath,
} from '@linkage-studio/core';
import { createEmptyFitness, MechanismEvaluator } from './fitness.js';
import { preprocessTargetForSynthesis } from './pipeline.js';
import { finalizeCandidate, rankAndDedupeRaw, type RawCandidate } from './rank.js';
import {
  EFFORT_BUDGET_MS,
  type SynthesisCandidate,
  type SynthesisConstraints,
  type SynthesisOptions,
  type SynthesisProgress,
} from './types.js';
import type { SerializedRawCandidate, WorkerInMessage, WorkerOutMessage } from './worker.js';

export interface PoolAtlasStatus {
  loaded: boolean;
  count: number;
  error?: string;
}

/**
 * Browser multi-worker island coordinator for 4-bar, Watt II, and Stephenson III synthesis.
 * Supports running one or more mechanism types in parallel (IR-1), ring migration between
 * same-type islands every 50 generations, live progress streaming, cooperative Cancel,
 * and Stage 3 LM polish on top 10 distinct candidates per mechanism type.
 */
export class SynthesisWorkerPool {
  private workers: Worker[] = [];
  private runCounter = 0;
  private activeRunId = 0;
  private atlasUrls = new Map<MechanismType, string>();
  private atlasStatuses = new Map<MechanismType, PoolAtlasStatus>();

  private ensureWorkers(count: number): Worker[] {
    const targetCount = Math.max(1, Math.min(6, count));
    while (this.workers.length < targetCount) {
      const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      this.workers.push(w);
      for (const [mechType, url] of this.atlasUrls.entries()) {
        const msg: WorkerInMessage = { type: 'load-atlas', mechanismType: mechType, url };
        w.postMessage(msg);
      }
    }
    return this.workers.slice(0, targetCount);
  }

  /**
   * Lazy-load a mechanism atlas binary into worker memory.
   */
  async loadAtlas(mechanismType: MechanismType, url: string): Promise<PoolAtlasStatus> {
    this.atlasUrls.set(mechanismType, url);
    const workers = this.ensureWorkers(this.defaultWorkerCount());
    return new Promise((resolve) => {
      let resolved = false;
      for (const w of workers) {
        const onMsg = (ev: MessageEvent<WorkerOutMessage>) => {
          if (ev.data.type === 'atlas-status' && ev.data.mechanismType === mechanismType) {
            w.removeEventListener('message', onMsg);
            const status: PoolAtlasStatus = {
              loaded: ev.data.loaded,
              count: ev.data.count,
              error: ev.data.error,
            };
            this.atlasStatuses.set(mechanismType, status);
            if (!resolved) {
              resolved = true;
              resolve(status);
            }
          }
        };
        w.addEventListener('message', onMsg);
        const msg: WorkerInMessage = { type: 'load-atlas', mechanismType, url };
        w.postMessage(msg);
      }
    });
  }

  getAtlasStatus(mechanismType: MechanismType = 'fourbar'): PoolAtlasStatus {
    return this.atlasStatuses.get(mechanismType) ?? { loaded: false, count: 0 };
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

  async runSynthesis(
    mechanismTypes: readonly MechanismType[],
    target: TargetPath,
    constraints: SynthesisConstraints,
    options: SynthesisOptions,
    onProgress?: (p: SynthesisProgress) => void,
  ): Promise<{ candidates: SynthesisCandidate[]; evaluations: number; elapsedMs: number }> {
    const types: MechanismType[] =
      mechanismTypes.length > 0 ? Array.from(new Set(mechanismTypes)) : ['fourbar'];
    const runId = ++this.runCounter;
    this.activeRunId = runId;
    const startTime = performance.now();

    const desiredWorkers = Math.max(types.length, options.workerCount ?? this.defaultWorkerCount());
    const workers = this.ensureWorkers(desiredWorkers);

    // Assign workers round-robin across selected mechanism types
    const assignments: Array<{
      workerIdx: number;
      mechanismType: MechanismType;
      localIslandIdx: number;
    }> = [];
    const workersByType = new Map<MechanismType, number[]>();
    for (const t of types) workersByType.set(t, []);

    for (let i = 0; i < workers.length; i++) {
      const t = types[i % types.length]!;
      const list = workersByType.get(t)!;
      assignments.push({ workerIdx: i, mechanismType: t, localIslandIdx: list.length });
      list.push(i);
    }

    const totalBudgetMs = options.timeBudgetMs ?? EFFORT_BUDGET_MS[options.effort];
    const searchBudgetMs = Math.max(400, totalBudgetMs * 0.88);
    const resampled = preprocessTargetForSynthesis(target);

    onProgress?.({
      stage: 'atlas',
      progress: 0.02,
      elapsedMs: 0,
      evaluations: 0,
      bestRmsMm: null,
      bestFeasible: false,
      candidates: [],
    });

    const evalsByWorker = new Array<number>(workers.length).fill(0);
    const topRawByWorker: SerializedRawCandidate[][] = workers.map(() => []);

    await new Promise<void>((resolve, reject) => {
      let finishedCount = 0;
      const listeners: Array<(ev: MessageEvent<WorkerOutMessage>) => void> = [];

      const cleanup = () => {
        for (let i = 0; i < workers.length; i++) {
          workers[i]!.removeEventListener('message', listeners[i]!);
        }
      };

      const emitProgress = () => {
        if (!onProgress) return;
        const totalEvals = evalsByWorker.reduce((a, b) => a + b, 0);
        let bestFeas = false;
        let bestRms: number | null = null;
        const previewCands: SynthesisCandidate[] = [];

        for (const t of types) {
          const wIndices = workersByType.get(t) ?? [];
          const rawForType = wIndices.flatMap((wi) => topRawByWorker[wi]!);
          for (const r of rawForType) {
            if (r.feasible) {
              bestFeas = true;
              if (bestRms === null || r.rmsMm < bestRms) bestRms = r.rmsMm;
            }
          }
          if (rawForType.length === 0) continue;
          const previewEval = new MechanismEvaluator(
            t, resampled, target.placement, constraints, 256, target,
          );
          const rawCands: RawCandidate[] = rawForType.map((r) => {
            const fit = createEmptyFitness();
            fit.feasible = r.feasible;
            fit.violation = r.violation;
            fit.rmsMm = r.rmsMm;
            fit.objective = r.rmsMm;
            fit.minMuRad = r.minMuRad;
            fit.theta0Rad = r.theta0Rad;
            return { vector: Float64Array.from(r.x), branches: [...r.branches], fitness: fit };
          });
          const deduped = rankAndDedupeRaw(rawCands, resampled.diagonal, 2, 0.02);
          for (let idx = 0; idx < deduped.length; idx++) {
            previewCands.push(
              finalizeCandidate(deduped[idx]!, idx, resampled, target.placement, constraints, previewEval, false),
            );
          }
        }

        previewCands.sort((a, b) => {
          if (a.feasible !== b.feasible) return a.feasible ? -1 : 1;
          return a.rmsMm - b.rmsMm;
        });

        const elapsed = performance.now() - startTime;
        const prog = Math.min(0.88, elapsed / Math.max(1, totalBudgetMs));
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

      for (const assign of assignments) {
        const w = workers[assign.workerIdx]!;
        const peerList = workersByType.get(assign.mechanismType)!;

        const handler = (ev: MessageEvent<WorkerOutMessage>) => {
          const data = ev.data;
          if ('runId' in data && data.runId !== undefined && data.runId !== runId) return;

          if (data.type === 'island-progress') {
            evalsByWorker[assign.workerIdx] = data.evaluations;
            topRawByWorker[assign.workerIdx] = data.topRaw;
            const now = performance.now();
            if (now - lastEmit >= 200) {
              lastEmit = now;
              emitProgress();
            }
          } else if (data.type === 'migration-export') {
            if (peerList.length > 1) {
              const nextPeerIdx = peerList[(assign.localIslandIdx + 1) % peerList.length]!;
              const migMsg: WorkerInMessage = {
                type: 'migrants',
                runId,
                migrants: data.migrants,
              };
              workers[nextPeerIdx]!.postMessage(migMsg);
            }
          } else if (data.type === 'island-done') {
            evalsByWorker[assign.workerIdx] = data.evaluations;
            topRawByWorker[assign.workerIdx] = data.topRaw;
            finishedCount++;
            if (finishedCount === assignments.length) {
              cleanup();
              resolve();
            }
          } else if (data.type === 'error') {
            cleanup();
            reject(new Error(data.message));
          }
        };
        listeners.push(handler);
        w.addEventListener('message', handler);

        const atlasLoaded = this.getAtlasStatus(assign.mechanismType).loaded;
        const startMsg: WorkerInMessage = {
          type: 'start-island',
          runId,
          mechanismType: assign.mechanismType,
          islandIndex: assign.localIslandIdx,
          target,
          constraints,
          loads: options.loads,
          rpm: options.rpm,
          seed: (options.seed + assign.workerIdx * 1013904223) >>> 0,
          searchBudgetMs,
          maxEvaluations: options.maxEvaluations,
          useAtlas: atlasLoaded,
        };
        w.postMessage(startMsg);
      }
    });

    const searchEvals = evalsByWorker.reduce((a, b) => a + b, 0);

    onProgress?.({
      stage: 'polish',
      progress: 0.92,
      elapsedMs: performance.now() - startTime,
      evaluations: searchEvals,
      bestRmsMm: null,
      bestFeasible: false,
      candidates: [],
    });

    // Polish top 10 distinct candidates PER mechanism type in parallel across workers
    const polishPromises = types.map((t, typeIdx) => {
      const wIndices = workersByType.get(t) ?? [];
      const rawForType = wIndices.flatMap((wi) => topRawByWorker[wi]!);
      const mergedRaw: RawCandidate[] = rawForType.map((r) => {
        const fit = createEmptyFitness();
        fit.feasible = r.feasible;
        fit.violation = r.violation;
        fit.rmsMm = r.rmsMm;
        fit.objective = r.rmsMm;
        fit.minMuRad = r.minMuRad;
        fit.theta0Rad = r.theta0Rad;
        return { vector: Float64Array.from(r.x), branches: [...r.branches], fitness: fit };
      });
      const topForPolish = rankAndDedupeRaw(mergedRaw, resampled.diagonal, 10, 0.02);

      return new Promise<{ candidates: SynthesisCandidate[]; evaluations: number }>(
        (resolve, reject) => {
          const w = workers[typeIdx % workers.length]!;
          const onMsg = (ev: MessageEvent<WorkerOutMessage>) => {
            const data = ev.data;
            if ('runId' in data && data.runId !== undefined && data.runId !== runId) return;
            if (data.type === 'polish-done' && data.mechanismType === t) {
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
            mechanismType: t,
            target,
            constraints,
            loads: options.loads,
            rpm: options.rpm,
            rawList: topForPolish.map((r) => ({ x: Array.from(r.vector), branches: [...r.branches] })),
          };
          w.postMessage(msg);
        },
      );
    });

    const polishResults = await Promise.all(polishPromises);
    const allCandidates = polishResults.flatMap((r) => r.candidates);
    allCandidates.sort((a, b) => {
      if (a.feasible !== b.feasible) return a.feasible ? -1 : 1;
      if (!a.feasible) return a.totalViolation - b.totalViolation;
      return a.rmsMm - b.rmsMm;
    });

    const polishEvals = polishResults.reduce((acc, r) => acc + r.evaluations, 0);
    const totalEvals = searchEvals + polishEvals;
    const elapsedMs = performance.now() - startTime;

    onProgress?.({
      stage: 'done',
      progress: 1,
      elapsedMs,
      evaluations: totalEvals,
      bestRmsMm: allCandidates[0]?.feasible ? allCandidates[0].rmsMm : null,
      bestFeasible: allCandidates[0]?.feasible ?? false,
      candidates: allCandidates,
    });

    return {
      candidates: allCandidates,
      evaluations: totalEvals,
      elapsedMs,
    };
  }

  async runFourBar(
    target: TargetPath,
    constraints: SynthesisConstraints,
    options: SynthesisOptions,
    onProgress?: (p: SynthesisProgress) => void,
  ): Promise<{ candidates: SynthesisCandidate[]; evaluations: number; elapsedMs: number }> {
    return this.runSynthesis(['fourbar'], target, constraints, options, onProgress);
  }

  async refineCurrentMechanism(
    mechanism: MechanismConfig,
    target: TargetPath,
    constraints: SynthesisConstraints,
    loads?: SynthesisOptions['loads'],
    rpm?: number,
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
        mechanism,
        target,
        constraints,
        loads,
        rpm,
      };
      w.postMessage(msg);
    });
  }

  async refineCurrent(
    params: FourBarParams,
    target: TargetPath,
    constraints: SynthesisConstraints,
  ): Promise<{ candidate: SynthesisCandidate; evaluations: number; elapsedMs: number }> {
    return this.refineCurrentMechanism({ type: 'fourbar', params }, target, constraints);
  }
}
