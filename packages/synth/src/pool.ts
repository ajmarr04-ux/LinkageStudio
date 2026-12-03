import {
  preprocessTarget,
  type FourBarParams,
  type MechanismConfig,
  type MechanismType,
  type TargetPath,
} from '@linkage-studio/core';
import { isExactFourBarTarget } from './hybridExact.js';
import {
  EFFORT_BUDGET_MS,
  isIterativeMechanismType,
  type SynthesisCandidate,
  type SynthesisConstraints,
  type SynthesisOptions,
  type SynthesisProgress,
} from './types.js';
import type { SerializedRawCandidate, WorkerInMessage, WorkerOutMessage } from './worker.js';

function dedupeSerializedRaw(
  rawList: SerializedRawCandidate[],
  targetDiagonal: number,
  maxKeep: number,
  minNormDist: number,
): SerializedRawCandidate[] {
  const sorted = [...rawList].sort((a, b) => {
    if (a.feasible !== b.feasible) return a.feasible ? -1 : 1;
    if (!a.feasible) return a.violation - b.violation;
    return a.rmsMm - b.rmsMm;
  });
  const scale = Math.max(1, targetDiagonal);
  const kept: SerializedRawCandidate[] = [];
  for (const cand of sorted) {
    if (kept.length >= maxKeep) break;
    let dup = false;
    for (const k of kept) {
      if (cand.x.length !== k.x.length) continue;
      let sameBranch = cand.branches.length === k.branches.length;
      for (let i = 0; sameBranch && i < cand.branches.length; i++) {
        if (cand.branches[i] !== k.branches[i]) sameBranch = false;
      }
      if (!sameBranch) continue;
      let sumSq = 0;
      for (let i = 0; i < cand.x.length; i++) {
        const d = (cand.x[i]! - k.x[i]!) / scale;
        sumSq += d * d;
      }
      if (Math.sqrt(sumSq / Math.max(1, cand.x.length)) < minNormDist) {
        dup = true;
        break;
      }
    }
    if (!dup) kept.push(cand);
  }
  return kept;
}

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
  private cancelledRunId = 0;
  private atlasUrls = new Map<MechanismType, string>();
  private atlasStatuses = new Map<MechanismType, PoolAtlasStatus>();
  private openAtlasUrls = new Map<MechanismType, string>();
  private openAtlasStatuses = new Map<MechanismType, PoolAtlasStatus>();

  constructor(private readonly workerFactory: () => Worker) {}

  private ensureWorkers(count: number): Worker[] {
    const targetCount = Math.max(1, Math.min(12, count));
    while (this.workers.length < targetCount) {
      const w = this.workerFactory();
      this.workers.push(w);
      for (const [mechType, url] of this.atlasUrls.entries()) {
        const msg: WorkerInMessage = { type: 'load-atlas', mechanismType: mechType, url };
        w.postMessage(msg);
      }
      for (const [mechType, url] of this.openAtlasUrls.entries()) {
        const msg: WorkerInMessage = { type: 'load-open-atlas', mechanismType: mechType, url };
        w.postMessage(msg);
      }
    }
    return this.workers.slice(0, targetCount);
  }

  /**
   * Lazy-load a mechanism atlas binary into worker memory.
   */
  async loadAtlas(mechanismType: MechanismType, url: string, timeoutMs = 6000): Promise<PoolAtlasStatus> {
    const workers = this.ensureWorkers(this.defaultWorkerCount());
    this.atlasUrls.set(mechanismType, url);
    return new Promise((resolve) => {
      let resolved = false;
      const cleanups: Array<() => void> = [];
      const finish = (status: PoolAtlasStatus) => {
        if (resolved) return;
        resolved = true;
        clearTimeout(timer);
        for (const fn of cleanups) fn();
        this.atlasStatuses.set(mechanismType, status);
        resolve(status);
      };
      const timer = setTimeout(() => {
        finish({ loaded: false, count: 0, error: 'Atlas load timed out' });
      }, timeoutMs);

      for (const w of workers) {
        const onMsg = (ev: MessageEvent<WorkerOutMessage>) => {
          if (ev.data.type === 'atlas-status' && ev.data.mechanismType === mechanismType) {
            w.removeEventListener('message', onMsg);
            w.removeEventListener('error', onErr);
            const status: PoolAtlasStatus = {
              loaded: ev.data.loaded,
              count: ev.data.count,
              error: ev.data.error,
            };
            this.atlasStatuses.set(mechanismType, status);
            finish(status);
          }
        };
        const onErr = () => {
          finish({ loaded: false, count: 0, error: 'Worker error loading atlas' });
        };
        cleanups.push(() => {
          w.removeEventListener('message', onMsg);
          w.removeEventListener('error', onErr);
        });
        w.addEventListener('message', onMsg);
        w.addEventListener('error', onErr);
        const msg: WorkerInMessage = { type: 'load-atlas', mechanismType, url };
        w.postMessage(msg);
      }
    });
  }

  /**
   * Lazy-load an open-target curvature-budget atlas binary (.open.bin) into worker memory.
   */
  async loadOpenAtlas(
    mechanismType: MechanismType,
    url: string,
    timeoutMs = 6000,
  ): Promise<PoolAtlasStatus> {
    const workers = this.ensureWorkers(this.defaultWorkerCount());
    this.openAtlasUrls.set(mechanismType, url);
    return new Promise((resolve) => {
      let resolved = false;
      const cleanups: Array<() => void> = [];
      const finish = (status: PoolAtlasStatus) => {
        if (resolved) return;
        resolved = true;
        clearTimeout(timer);
        for (const fn of cleanups) fn();
        this.openAtlasStatuses.set(mechanismType, status);
        resolve(status);
      };
      const timer = setTimeout(() => {
        finish({ loaded: false, count: 0, error: 'Open atlas load timed out' });
      }, timeoutMs);

      for (const w of workers) {
        const onMsg = (ev: MessageEvent<WorkerOutMessage>) => {
          if (ev.data.type === 'open-atlas-status' && ev.data.mechanismType === mechanismType) {
            w.removeEventListener('message', onMsg);
            w.removeEventListener('error', onErr);
            const status: PoolAtlasStatus = {
              loaded: ev.data.loaded,
              count: ev.data.count,
              error: ev.data.error,
            };
            this.openAtlasStatuses.set(mechanismType, status);
            finish(status);
          }
        };
        const onErr = () => {
          finish({ loaded: false, count: 0, error: 'Worker error loading open atlas' });
        };
        cleanups.push(() => {
          w.removeEventListener('message', onMsg);
          w.removeEventListener('error', onErr);
        });
        w.addEventListener('message', onMsg);
        w.addEventListener('error', onErr);
        const msg: WorkerInMessage = { type: 'load-open-atlas', mechanismType, url };
        w.postMessage(msg);
      }
    });
  }

  getAtlasStatus(mechanismType: MechanismType = 'fourbar'): PoolAtlasStatus {
    return this.atlasStatuses.get(mechanismType) ?? { loaded: false, count: 0 };
  }

  getOpenAtlasStatus(mechanismType: MechanismType = 'fourbar'): PoolAtlasStatus {
    return this.openAtlasStatuses.get(mechanismType) ?? { loaded: false, count: 0 };
  }

  private defaultWorkerCount(): number {
    const hc = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 2 : 2;
    return Math.max(1, Math.min(4, hc));
  }

  cancel(): void {
    const id = this.activeRunId;
    if (id <= 0) return;
    this.cancelledRunId = id;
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

    if (types.length === 1 && isExactFourBarTarget(types[0]!, target)) {
      const worker = this.ensureWorkers(1)[0]!;
      return new Promise((resolve, reject) => {
        const onMsg = (ev: MessageEvent<WorkerOutMessage>) => {
          const msg = ev.data;
          if (msg.type === 'exact-progress' && msg.runId === runId) {
            onProgress?.(msg.progress);
          } else if (msg.type === 'exact-done' && msg.runId === runId) {
            worker.removeEventListener('message', onMsg);
            resolve({
              candidates: msg.candidates,
              evaluations: msg.evaluations,
              elapsedMs: msg.elapsedMs,
            });
          } else if (msg.type === 'error' && msg.runId === runId) {
            worker.removeEventListener('message', onMsg);
            reject(new Error(msg.message));
          }
        };
        worker.addEventListener('message', onMsg);
        const req: WorkerInMessage = {
          type: 'run-exact',
          runId,
          target,
          constraints,
          loads: options.loads,
          rpm: options.rpm,
          physical: options.physical,
          seed: options.seed,
          effort: options.effort,
          timeBudgetMs: options.timeBudgetMs,
          maxEvaluations: options.maxEvaluations,
        };
        worker.postMessage(req);
      });
    }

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
    const resampled = preprocessTarget(
      target.points.length >= 2
        ? target
        : {
            ...target,
            closed: false,
            points: (target.precision ?? []).map((p) => p.point),
          },
    );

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
    const previewByWorker: Array<SynthesisCandidate | null> = workers.map(() => null);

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
          for (const wi of wIndices) {
            const pc = previewByWorker[wi];
            if (pc) previewCands.push(pc);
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
          candidates: previewCands.slice(0, 6),
        });
      };

      let lastEmit = 0;

      for (const assign of assignments) {
        const w = workers[assign.workerIdx]!;
        const peerList = workersByType.get(assign.mechanismType)!;

        const handler = (ev: MessageEvent<WorkerOutMessage>) => {
          const data = ev.data;
          if ('runId' in data && data.runId !== undefined && data.runId !== runId) return;

          if (data.type === 'atlas-progress') {
            onProgress?.({
              stage: 'atlas',
              stageDetail: data.stageDetail,
              progress: data.progress,
              elapsedMs: performance.now() - startTime,
              evaluations: evalsByWorker.reduce((a, b) => a + b, 0),
              bestRmsMm: null,
              bestFeasible: false,
              candidates: [],
            });
          } else if (data.type === 'island-progress') {
            evalsByWorker[assign.workerIdx] = data.evaluations;
            topRawByWorker[assign.workerIdx] = data.topRaw;
            if (data.previewCandidate) {
              previewByWorker[assign.workerIdx] = data.previewCandidate;
            }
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
        const openAtlasLoaded = this.getOpenAtlasStatus(assign.mechanismType).loaded;
        const startMsg: WorkerInMessage = {
          type: 'start-island',
          runId,
          mechanismType: assign.mechanismType,
          islandIndex: assign.localIslandIdx,
          target,
          constraints,
          loads: options.loads,
          rpm: options.rpm,
          physical: options.physical,
          seed: (options.seed + assign.workerIdx * 1013904223) >>> 0,
          searchBudgetMs,
          maxEvaluations: options.maxEvaluations,
          useAtlas: atlasLoaded,
          useOpenAtlas: openAtlasLoaded,
        };
        w.postMessage(startMsg);
      }
    });

    const searchEvals = evalsByWorker.reduce((a, b) => a + b, 0);

    const wasCancelled = this.cancelledRunId === runId;

    onProgress?.({
      stage: 'polish',
      stageDetail: wasCancelled ? 'Finalizing partial results…' : 'LM local polish…',
      progress: 0.92,
      elapsedMs: performance.now() - startTime,
      evaluations: searchEvals,
      bestRmsMm: null,
      bestFeasible: false,
      candidates: [],
    });

    // Polish top distinct candidates PER mechanism type in parallel across workers
    const polishPromises = types.map((t, typeIdx) => {
      const wIndices = workersByType.get(t) ?? [];
      const rawForType = wIndices.flatMap((wi) => topRawByWorker[wi]!);
      const maxKeep = wasCancelled ? 3 : isIterativeMechanismType(t) ? 3 : 10;
      const topForPolish = dedupeSerializedRaw(rawForType, resampled.diagonal, maxKeep, 0.02);
      if (topForPolish.length === 0) {
        return Promise.resolve({ candidates: [] as SynthesisCandidate[], evaluations: 0 });
      }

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
            physical: options.physical,
            rawList: topForPolish.map((r) => ({ x: r.x, branches: [...r.branches] })),
            ...(wasCancelled ? { maxIterations: 0 } : {}),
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
    physical?: SynthesisOptions['physical'],
    refineOptions?: {
      effort?: SynthesisOptions['effort'];
      timeBudgetMs?: number;
      seed?: number;
      onProgress?: (progress: SynthesisProgress) => void;
    },
  ): Promise<{
    candidate: SynthesisCandidate;
    candidates: SynthesisCandidate[];
    startingRmsMm: number | null;
    evaluations: number;
    elapsedMs: number;
  }> {
    const runId = ++this.runCounter;
    this.activeRunId = runId;
    const w = this.ensureWorkers(1)[0]!;
    return new Promise((resolve, reject) => {
      const onMsg = (ev: MessageEvent<WorkerOutMessage>) => {
        const data = ev.data;
        if ('runId' in data && data.runId !== undefined && data.runId !== runId) return;
        if (data.type === 'refine-progress') {
          refineOptions?.onProgress?.(data.progress);
        } else if (data.type === 'refine-done') {
          w.removeEventListener('message', onMsg);
          resolve({
            candidate: data.candidate,
            candidates: data.candidates,
            startingRmsMm: data.startingRmsMm,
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
        physical,
        effort: refineOptions?.effort,
        timeBudgetMs: refineOptions?.timeBudgetMs,
        seed: refineOptions?.seed,
      };
      w.postMessage(msg);
    });
  }

  async refineCurrent(
    params: FourBarParams,
    target: TargetPath,
    constraints: SynthesisConstraints,
  ): Promise<{
    candidate: SynthesisCandidate;
    candidates: SynthesisCandidate[];
    startingRmsMm: number | null;
    evaluations: number;
    elapsedMs: number;
  }> {
    return this.refineCurrentMechanism({ type: 'fourbar', params }, target, constraints);
  }
}
