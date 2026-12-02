import {
  defaultTargetPlacement,
  evaluateCatmullRom,
  evaluateFourBarAgainstTarget,
  FOURBAR_PRESETS,
  freehandToSplineControlPoints,
  preprocessTarget,
  sweepMechanism,
  transformTargetPoints,
  type Bounds2D,
  type FourBarParams,
  type PlacementFreedom,
  type ResampledTarget,
  type SessionConstraints,
  type SessionTarget,
  type TargetPath,
  type TargetPlacement,
  type Vec2,
} from '@linkage-studio/core';
import {
  boundsToTuple,
  defaultSynthesisConstraints,
  EFFORT_BUDGET_MS,
  SynthesisWorkerPool,
  tupleToBounds,
  validateConstraintsAgainstTarget,
  type ConstraintWarning,
  type EffortPreset,
  type SynthesisCandidate,
  type SynthesisConstraints,
} from '@linkage-studio/synth';

export type InverseTab = 'target' | 'constraints' | 'run' | 'results';
export type CanvasTargetTool = 'select' | 'spline' | 'freehand' | 'box';

export interface ErrorHistoryPoint {
  elapsedMs: number;
  rmsMm: number;
}

function defaultOvalControlPoints(): Vec2[] {
  return [
    [25, 65],
    [60, 82],
    [95, 62],
    [82, 34],
    [40, 32],
    [18, 46],
  ];
}

function makeSplineTarget(controlPoints: Vec2[], closed: boolean, placement?: TargetPlacement): TargetPath {
  const pts =
    controlPoints.length >= 2 ? evaluateCatmullRom(controlPoints, closed, 16) : [...controlPoints];
  return {
    closed,
    source: 'spline',
    controlPoints: controlPoints.map((p) => [p[0], p[1]]),
    points: pts,
    timing: [],
    precision: [],
    placement: placement ? { ...placement } : defaultTargetPlacement(),
  };
}

class InverseStore {
  activeTab = $state<InverseTab>('target');
  targetTool = $state<CanvasTargetTool>('spline');
  target = $state<TargetPath | null>(makeSplineTarget(defaultOvalControlPoints(), true));
  freehandDraft = $state<Vec2[]>([]);
  constraints = $state<SynthesisConstraints>(defaultSynthesisConstraints());

  effort = $state<EffortPreset>('quick');
  customBudgetSec = $state<number | null>(null);
  seed = $state<number>(2026);

  running = $state<boolean>(false);
  stage = $state<'idle' | 'atlas' | 'search' | 'polish' | 'done'>('idle');
  progress = $state<number>(0);
  elapsedMs = $state<number>(0);
  evaluations = $state<number>(0);
  errorHistory = $state<ErrorHistoryPoint[]>([]);
  candidates = $state<SynthesisCandidate[]>([]);
  selectedCandidateId = $state<string | null>(null);
  selectedCognateIndex = $state<number | null>(null);
  showDeviationOverlay = $state<boolean>(true);
  lastError = $state<string | null>(null);

  atlasStatus = $state<{
    state: 'idle' | 'loading' | 'ready' | 'unavailable';
    count: number;
    error?: string;
  }>({ state: 'idle', count: 0 });

  private pool: SynthesisWorkerPool | null = null;

  readonly resampledTarget = $derived.by<ResampledTarget | null>(() => {
    if (!this.target || this.target.points.length < 2) return null;
    return preprocessTarget(this.target);
  });

  readonly constraintWarnings = $derived.by<ConstraintWarning[]>(() => {
    return validateConstraintsAgainstTarget(this.resampledTarget, this.constraints);
  });

  readonly selectedCandidate = $derived.by<SynthesisCandidate | null>(() => {
    if (!this.selectedCandidateId) return this.candidates[0] ?? null;
    return this.candidates.find((c) => c.id === this.selectedCandidateId) ?? this.candidates[0] ?? null;
  });

  readonly activePreviewParams = $derived.by<FourBarParams | null>(() => {
    const cand = this.selectedCandidate;
    if (!cand) return null;
    if (
      this.selectedCognateIndex !== null &&
      cand.cognates &&
      cand.cognates[this.selectedCognateIndex]
    ) {
      return cand.cognates[this.selectedCognateIndex]!.params;
    }
    return cand.params;
  });

  private getPool(): SynthesisWorkerPool {
    if (!this.pool) {
      this.pool = new SynthesisWorkerPool();
    }
    return this.pool;
  }

  async ensureAtlasLoaded(): Promise<void> {
    if (this.atlasStatus.state === 'loading' || this.atlasStatus.state === 'ready') return;
    this.atlasStatus = { state: 'loading', count: 0 };
    try {
      const base = import.meta.env.BASE_URL || '/';
      const url = `${base.endsWith('/') ? base : `${base}/`}atlas/fourbar.atlas.bin`;
      const res = await this.getPool().loadAtlas(url);
      if (res.loaded) {
        this.atlasStatus = { state: 'ready', count: res.count };
      } else {
        this.atlasStatus = { state: 'unavailable', count: 0, error: res.error };
      }
    } catch (err) {
      this.atlasStatus = {
        state: 'unavailable',
        count: 0,
        error: err instanceof Error ? err.message : 'Atlas unavailable',
      };
    }
  }

  // ---- Target editing ----

  setTarget(target: TargetPath | null): void {
    this.target = target;
    this.candidates = [];
    this.selectedCandidateId = null;
    this.selectedCognateIndex = null;
    this.errorHistory = [];
    this.stage = 'idle';
  }

  clearTarget(): void {
    this.setTarget(null);
    this.freehandDraft = [];
  }

  loadSampleTarget(kind: 'oval' | 'crank-rocker' | 'hoeken'): void {
    if (kind === 'oval') {
      this.setTarget(makeSplineTarget(defaultOvalControlPoints(), true));
      return;
    }
    const preset =
      kind === 'hoeken'
        ? (FOURBAR_PRESETS.find((p) => p.id === 'hoeken') ?? FOURBAR_PRESETS[0]!)
        : FOURBAR_PRESETS[0]!;
    const sweep = sweepMechanism({ type: 'fourbar', params: preset.params }, { numSamples: 240 });
    const pts: Vec2[] = [];
    for (let i = 0; i < sweep.sampleCount; i++) {
      if (sweep.assembled[i] === 1) pts.push([sweep.px[i]!, sweep.py[i]!]);
    }
    this.setTarget({
      closed: true,
      source: 'preset',
      points: pts,
      timing: [],
      precision: [],
      placement: defaultTargetPlacement(),
    });
  }

  addSplineControlPoint(pt: Vec2): void {
    const existing = this.target?.controlPoints ? [...this.target.controlPoints] : [];
    const closed = this.target?.closed ?? true;
    const placement = this.target?.placement ?? defaultTargetPlacement();
    existing.push([pt[0], pt[1]]);
    this.target = makeSplineTarget(existing, closed, placement);
  }

  moveSplineControlPoint(index: number, pt: Vec2): void {
    if (!this.target?.controlPoints || index < 0 || index >= this.target.controlPoints.length) return;
    const next = this.target.controlPoints.map((p, i) =>
      i === index ? ([pt[0], pt[1]] as Vec2) : ([p[0], p[1]] as Vec2),
    );
    this.target = makeSplineTarget(next, this.target.closed, this.target.placement);
  }

  removeSplineControlPoint(index: number): void {
    if (!this.target?.controlPoints || this.target.controlPoints.length <= 2) return;
    const next = this.target.controlPoints.filter((_, i) => i !== index);
    this.target = makeSplineTarget(next, this.target.closed, this.target.placement);
  }

  commitFreehandStroke(rawPoints: Vec2[]): void {
    this.freehandDraft = [];
    if (rawPoints.length < 3) return;
    const { controlPoints, closed } = freehandToSplineControlPoints(rawPoints);
    if (controlPoints.length < 2) return;
    const placement = this.target?.placement ?? defaultTargetPlacement();
    this.target = {
      ...makeSplineTarget(controlPoints, closed, placement),
      source: 'freehand',
    };
    this.targetTool = 'spline';
  }

  setTargetClosed(closed: boolean): void {
    if (!this.target) return;
    if (this.target.controlPoints && this.target.controlPoints.length >= 2) {
      this.target = makeSplineTarget(this.target.controlPoints, closed, this.target.placement);
    } else {
      this.target = { ...this.target, closed };
    }
  }

  setPlacementField(key: keyof TargetPlacement, val: PlacementFreedom): void {
    if (!this.target) return;
    this.target = {
      ...this.target,
      placement: {
        ...this.target.placement,
        [key]: val,
      },
    };
  }

  translateTarget(dx: number, dy: number): void {
    if (!this.target) return;
    if (this.target.controlPoints && this.target.controlPoints.length >= 2) {
      const nextCtrl = transformTargetPoints(this.target.controlPoints, dx, dy, 0, 1);
      this.target = makeSplineTarget(nextCtrl, this.target.closed, this.target.placement);
    } else {
      this.target = {
        ...this.target,
        points: transformTargetPoints(this.target.points, dx, dy, 0, 1),
      };
    }
  }

  transformTarget(dx: number, dy: number, rotRad: number, scale: number): void {
    if (!this.target) return;
    const res = this.resampledTarget;
    const pivot: Vec2 | undefined = res ? [res.cx, res.cy] : undefined;
    if (this.target.controlPoints && this.target.controlPoints.length >= 2) {
      const nextCtrl = transformTargetPoints(this.target.controlPoints, dx, dy, rotRad, scale, pivot);
      this.target = makeSplineTarget(nextCtrl, this.target.closed, this.target.placement);
    } else {
      this.target = {
        ...this.target,
        points: transformTargetPoints(this.target.points, dx, dy, rotRad, scale, pivot),
      };
    }
  }

  // ---- Constraints ----

  setBoundingBox(box: Bounds2D | null): void {
    this.constraints = { ...this.constraints, boundingBox: box };
  }

  enableDefaultBoundingBox(): void {
    const tb = this.resampledTarget?.bounds;
    const minX = tb ? Math.round(tb.minX - 60) : -50;
    const maxX = tb ? Math.round(tb.maxX + 60) : 160;
    const minY = tb ? Math.round(tb.minY - 80) : -60;
    const maxY = tb ? Math.round(tb.maxY + 40) : 140;
    this.setBoundingBox({
      minX,
      maxX,
      minY,
      maxY,
      width: maxX - minX,
      height: maxY - minY,
    });
  }

  // ---- Synthesis execution ----

  async startSynthesis(): Promise<void> {
    if (this.running || !this.target || this.target.points.length < 3) return;
    this.lastError = null;
    this.running = true;
    this.stage = 'atlas';
    this.progress = 0.01;
    this.elapsedMs = 0;
    this.evaluations = 0;
    this.errorHistory = [];
    this.candidates = [];
    this.selectedCandidateId = null;
    this.selectedCognateIndex = null;

    // Make sure atlas load has been attempted (non-fatal if absent)
    if (this.atlasStatus.state === 'idle') {
      await this.ensureAtlasLoaded();
    }

    const budgetMs =
      this.customBudgetSec !== null && this.customBudgetSec > 0
        ? this.customBudgetSec * 1000
        : EFFORT_BUDGET_MS[this.effort];

    try {
      const snapshotTarget: TargetPath = JSON.parse(JSON.stringify(this.target));
      const snapshotConstraints: SynthesisConstraints = JSON.parse(JSON.stringify(this.constraints));

      const result = await this.getPool().runFourBar(
        snapshotTarget,
        snapshotConstraints,
        {
          effort: this.effort,
          timeBudgetMs: budgetMs,
          seed: this.seed,
        },
        (prog) => {
          this.stage = prog.stage;
          this.progress = prog.progress;
          this.elapsedMs = prog.elapsedMs;
          this.evaluations = prog.evaluations;
          if (prog.bestRmsMm !== null && Number.isFinite(prog.bestRmsMm)) {
            this.errorHistory = [
              ...this.errorHistory,
              { elapsedMs: prog.elapsedMs, rmsMm: prog.bestRmsMm },
            ];
          }
          if (prog.candidates.length > 0) {
            this.candidates = prog.candidates;
            if (!this.selectedCandidateId) {
              this.selectedCandidateId = prog.candidates[0]!.id;
            }
          }
        },
      );

      this.candidates = result.candidates;
      this.evaluations = result.evaluations;
      this.elapsedMs = result.elapsedMs;
      this.progress = 1;
      this.stage = 'done';
      if (result.candidates.length > 0) {
        this.selectedCandidateId = result.candidates[0]!.id;
        this.selectedCognateIndex = null;
        this.activeTab = 'results';
      }
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : 'Synthesis failed';
      this.stage = 'idle';
    } finally {
      this.running = false;
    }
  }

  cancelSynthesis(): void {
    if (!this.running) return;
    this.getPool().cancel();
  }

  async refineCurrentFourBar(params: FourBarParams): Promise<SynthesisCandidate | null> {
    if (this.running || !this.target || this.target.points.length < 3) return null;
    this.lastError = null;
    this.running = true;
    this.stage = 'polish';
    this.progress = 0.5;

    try {
      const snapshotTarget: TargetPath = JSON.parse(JSON.stringify(this.target));
      const snapshotConstraints: SynthesisConstraints = JSON.parse(JSON.stringify(this.constraints));
      const snapshotParams: FourBarParams = JSON.parse(JSON.stringify(params));

      const res = await this.getPool().refineCurrent(
        snapshotParams,
        snapshotTarget,
        snapshotConstraints,
      );
      this.candidates = [res.candidate, ...this.candidates.filter((c) => c.id !== res.candidate.id)].slice(0, 10);
      this.selectedCandidateId = res.candidate.id;
      this.selectedCognateIndex = null;
      this.evaluations = res.evaluations;
      this.elapsedMs = res.elapsedMs;
      this.stage = 'done';
      this.progress = 1;
      this.activeTab = 'results';
      return res.candidate;
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : 'Refinement failed';
      this.stage = 'idle';
      return null;
    } finally {
      this.running = false;
    }
  }

  selectCandidate(id: string, cognateIndex: number | null = null): void {
    this.selectedCandidateId = id;
    this.selectedCognateIndex = cognateIndex;
  }

  /**
   * Live error readout for Forward mode when a target reference is present.
   */
  evaluateForwardReference(params: FourBarParams): { rmsMm: number; maxMm: number; rmsPercent: number } | null {
    const res = this.resampledTarget;
    if (!res || !this.target) return null;
    const ev = evaluateFourBarAgainstTarget(params, res, this.target.placement);
    if (!ev.assembled || !ev.error) return null;
    return {
      rmsMm: ev.error.rmsMm,
      maxMm: ev.error.maxMm,
      rmsPercent: ev.error.rmsPercent,
    };
  }

  // ---- Session serialization helpers ----

  toSessionTarget(): SessionTarget | undefined {
    if (!this.target || this.target.points.length < 2) return undefined;
    return {
      closed: this.target.closed,
      source: this.target.source,
      ...(this.target.controlPoints ? { controlPoints: this.target.controlPoints } : {}),
      points: this.target.points,
      placement: { ...this.target.placement },
    };
  }

  toSessionConstraints(): SessionConstraints {
    return {
      fullRotation: this.constraints.fullRotation,
      minLinkLength: this.constraints.minLinkLength,
      maxLinkLength: this.constraints.maxLinkLength,
      maxLengthRatio: this.constraints.maxLengthRatio,
      minTransmissionAngleDeg: this.constraints.minTransmissionAngleDeg,
      boundingBox: boundsToTuple(this.constraints.boundingBox),
    };
  }

  loadFromSession(target?: SessionTarget, constraints?: SessionConstraints): void {
    if (target && target.points.length >= 2) {
      const placement: TargetPlacement = {
        position: target.placement?.position ?? 'fixed',
        rotation: target.placement?.rotation ?? 'fixed',
        scale: target.placement?.scale ?? 'fixed',
      };
      if (target.controlPoints && target.controlPoints.length >= 2) {
        this.target = makeSplineTarget(target.controlPoints, target.closed, placement);
      } else {
        this.target = {
          closed: target.closed,
          source: (target.source as TargetPath['source']) ?? 'preset',
          points: target.points.map((p) => [p[0], p[1]]),
          timing: target.timing ?? [],
          precision: target.precision ?? [],
          placement,
        };
      }
    }
    if (constraints) {
      this.constraints = {
        fullRotation: constraints.fullRotation ?? true,
        minLinkLength: constraints.minLinkLength ?? 2,
        maxLinkLength: constraints.maxLinkLength ?? null,
        maxLengthRatio: constraints.maxLengthRatio ?? 20,
        minTransmissionAngleDeg: constraints.minTransmissionAngleDeg ?? 30,
        boundingBox: tupleToBounds(constraints.boundingBox),
      };
    }
  }
}

export const inverse = new InverseStore();
