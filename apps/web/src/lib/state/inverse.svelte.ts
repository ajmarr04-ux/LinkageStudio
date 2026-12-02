import {
  defaultTargetPlacement,
  evaluateCatmullRom,
  evaluateMechanismAgainstTarget,
  FOURBAR_PRESETS,
  freehandToSplineControlPoints,
  getMechanismPresetById,
  preprocessTarget,
  sweepMechanism,
  transformTargetPoints,
  type Bounds2D,
  type FourBarParams,
  type GroundPivotId,
  type MechanismConfig,
  type MechanismType,
  type PivotConstraint,
  type PlacementFreedom,
  type ResampledTarget,
  type SessionConstraints,
  type SessionLoads,
  type SessionPhysical,
  type SessionPivotConstraint,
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
import { synthWorkerUrl } from 'virtual:synth-worker-url';

export type InverseTab = 'target' | 'constraints' | 'run' | 'results';
export type CanvasTargetTool =
  | 'select'
  | 'spline'
  | 'freehand'
  | 'box'
  | 'precision'
  | 'timing'
  | 'pivot-O2'
  | 'pivot-O4'
  | 'pivot-O6';

export interface ErrorHistoryPoint {
  elapsedMs: number;
  rmsMm: number;
}

export interface AtlasStatusState {
  state: 'idle' | 'loading' | 'ready' | 'unavailable';
  count: number;
  error?: string;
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

function defaultOpenArcControlPoints(): Vec2[] {
  return [
    [15, 35],
    [40, 62],
    [72, 65],
    [98, 42],
  ];
}

function makeSplineTarget(
  controlPoints: Vec2[],
  closed: boolean,
  placement?: TargetPlacement,
  existingTiming?: TargetPath['timing'],
  existingPrecision?: TargetPath['precision'],
): TargetPath {
  const pts =
    controlPoints.length >= 2 ? evaluateCatmullRom(controlPoints, closed, 16) : [...controlPoints];
  const validTiming = (existingTiming ?? []).filter((t) => t.index >= 0 && t.index < pts.length);
  return {
    closed,
    source: 'spline',
    controlPoints: controlPoints.map((p) => [p[0], p[1]]),
    points: pts,
    timing: validTiming,
    precision: existingPrecision ? existingPrecision.map((p) => ({ point: [p.point[0], p.point[1]], ...(p.theta !== undefined ? { theta: p.theta } : {}) })) : [],
    placement: placement ? { ...placement } : defaultTargetPlacement(),
  };
}

class InverseStore {
  activeTab = $state<InverseTab>('target');
  targetTool = $state<CanvasTargetTool>('spline');
  sessionLoadsProvider: (() => SessionLoads) | null = null;
  sessionRpmProvider: (() => number) | null = null;
  sessionPhysicalProvider: (() => SessionPhysical | null) | null = null;
  target = $state<TargetPath | null>(makeSplineTarget(defaultOvalControlPoints(), true));
  freehandDraft = $state<Vec2[]>([]);
  constraints = $state<SynthesisConstraints>(defaultSynthesisConstraints());

  selectedMechanismTypes = $state<MechanismType[]>(['fourbar']);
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

  atlasStatuses = $state<Record<MechanismType, AtlasStatusState>>({
    fourbar: { state: 'idle', count: 0 },
    watt1: { state: 'idle', count: 0 },
    watt1Ternary: { state: 'idle', count: 0 },
    watt2: { state: 'idle', count: 0 },
    watt2Ternary: { state: 'idle', count: 0 },
    stephenson1: { state: 'idle', count: 0 },
    stephenson2A: { state: 'idle', count: 0 },
    stephenson2B: { state: 'idle', count: 0 },
    stephenson3: { state: 'idle', count: 0 },
    stephenson3B: { state: 'idle', count: 0 },
    sliderCrank: { state: 'idle', count: 0 },
    invertedSliderCrank: { state: 'idle', count: 0 },
    sixbarSlider: { state: 'idle', count: 0 },
    actuatorFourBar: { state: 'idle', count: 0 },
    custom: { state: 'idle', count: 0 },
  });

  private pool: SynthesisWorkerPool | null = null;

  readonly atlasStatus = $derived(this.atlasStatuses.fourbar);

  readonly resampledTarget = $derived.by<ResampledTarget | null>(() => {
    if (!this.target) return null;
    if (this.target.points.length >= 2) return preprocessTarget(this.target);
    if (this.target.precision && this.target.precision.length >= 2) {
      return preprocessTarget({
        ...this.target,
        closed: false,
        points: this.target.precision.map((p) => p.point),
      });
    }
    return null;
  });

  readonly constraintWarnings = $derived.by<ConstraintWarning[]>(() => {
    return validateConstraintsAgainstTarget(
      this.resampledTarget,
      this.constraints,
      this.target,
      this.selectedMechanismTypes,
    );
  });

  readonly selectedCandidate = $derived.by<SynthesisCandidate | null>(() => {
    if (!this.selectedCandidateId) return this.candidates[0] ?? null;
    return this.candidates.find((c) => c.id === this.selectedCandidateId) ?? this.candidates[0] ?? null;
  });

  readonly activePreviewMechanism = $derived.by<MechanismConfig | null>(() => {
    const cand = this.selectedCandidate;
    if (!cand) return null;
    if (
      cand.mechanismType === 'fourbar' &&
      this.selectedCognateIndex !== null &&
      cand.cognates &&
      cand.cognates[this.selectedCognateIndex]
    ) {
      return { type: 'fourbar', params: cand.cognates[this.selectedCognateIndex]!.params };
    }
    return cand.mechanism;
  });

  readonly activePreviewParams = $derived.by<FourBarParams | null>(() => {
    const m = this.activePreviewMechanism;
    return m && m.type === 'fourbar' ? m.params : null;
  });

  readonly canRunSynthesis = $derived.by<boolean>(() => {
    if (this.running || !this.target || this.selectedMechanismTypes.length === 0) return false;
    return (
      this.target.points.length >= 3 ||
      (this.target.precision !== undefined && this.target.precision.length >= 2)
    );
  });

  private getPool(): SynthesisWorkerPool {
    if (!this.pool) {
      this.pool = new SynthesisWorkerPool(
        () => new Worker(synthWorkerUrl, { type: 'module' }),
      );
    }
    return this.pool;
  }

  toggleMechanismType(type: MechanismType): void {
    const exists = this.selectedMechanismTypes.includes(type);
    if (exists) {
      if (this.selectedMechanismTypes.length <= 1) return; // keep at least one selected
      this.selectedMechanismTypes = this.selectedMechanismTypes.filter((t) => t !== type);
    } else {
      this.selectedMechanismTypes = [...this.selectedMechanismTypes, type];
      void this.ensureAtlasLoaded(type);
    }
  }

  async ensureAtlasLoaded(type?: MechanismType): Promise<void> {
    const typesToLoad: MechanismType[] = type ? [type] : this.selectedMechanismTypes;
    const base = import.meta.env.BASE_URL || '/';
    const prefix = base.endsWith('/') ? base : `${base}/`;

    await Promise.all(
      typesToLoad.map(async (mechType) => {
        const cur = this.atlasStatuses[mechType];
        if (cur.state === 'loading' || cur.state === 'ready') return;
        this.atlasStatuses = {
          ...this.atlasStatuses,
          [mechType]: { state: 'loading', count: 0 },
        };
        try {
          const url = `${prefix}atlas/${mechType}.atlas.bin`;
          const res = await this.getPool().loadAtlas(mechType, url);
          this.atlasStatuses = {
            ...this.atlasStatuses,
            [mechType]: res.loaded
              ? { state: 'ready', count: res.count }
              : { state: 'unavailable', count: 0, error: res.error },
          };
        } catch (err) {
          this.atlasStatuses = {
            ...this.atlasStatuses,
            [mechType]: {
              state: 'unavailable',
              count: 0,
              error: err instanceof Error ? err.message : 'Atlas unavailable',
            },
          };
        }
      }),
    );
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

  loadSampleTarget(kind: 'oval' | 'crank-rocker' | 'hoeken' | 'open-arc' | 'watt2' | 'stephenson3'): void {
    if (kind === 'oval') {
      this.setTarget(makeSplineTarget(defaultOvalControlPoints(), true));
      return;
    }
    if (kind === 'open-arc') {
      this.setTarget(makeSplineTarget(defaultOpenArcControlPoints(), false));
      return;
    }
    let mech: MechanismConfig;
    if (kind === 'watt2') {
      mech = getMechanismPresetById('watt2-series')!.mechanism;
    } else if (kind === 'stephenson3') {
      mech = getMechanismPresetById('stephenson3-path')!.mechanism;
    } else {
      const preset =
        kind === 'hoeken'
          ? (FOURBAR_PRESETS.find((p) => p.id === 'hoeken') ?? FOURBAR_PRESETS[0]!)
          : FOURBAR_PRESETS[0]!;
      mech = { type: 'fourbar', params: preset.params };
    }
    const sweep = sweepMechanism(mech, { numSamples: 240 });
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
    this.target = makeSplineTarget(
      existing,
      closed,
      placement,
      this.target?.timing,
      this.target?.precision,
    );
  }

  moveSplineControlPoint(index: number, pt: Vec2): void {
    if (!this.target?.controlPoints || index < 0 || index >= this.target.controlPoints.length) return;
    const next = this.target.controlPoints.map((p, i) =>
      i === index ? ([pt[0], pt[1]] as Vec2) : ([p[0], p[1]] as Vec2),
    );
    this.target = makeSplineTarget(
      next,
      this.target.closed,
      this.target.placement,
      this.target.timing,
      this.target.precision,
    );
  }

  removeSplineControlPoint(index: number): void {
    if (!this.target?.controlPoints || this.target.controlPoints.length <= 2) return;
    const next = this.target.controlPoints.filter((_, i) => i !== index);
    this.target = makeSplineTarget(
      next,
      this.target.closed,
      this.target.placement,
      this.target.timing,
      this.target.precision,
    );
  }

  commitFreehandStroke(rawPoints: Vec2[]): void {
    this.freehandDraft = [];
    if (rawPoints.length < 3) return;
    const { controlPoints, closed } = freehandToSplineControlPoints(rawPoints);
    if (controlPoints.length < 2) return;
    const placement = this.target?.placement ?? defaultTargetPlacement();
    this.target = {
      ...makeSplineTarget(controlPoints, closed, placement, [], this.target?.precision),
      source: 'freehand',
    };
    this.targetTool = 'spline';
  }

  setTargetClosed(closed: boolean): void {
    if (!this.target) return;
    if (this.target.controlPoints && this.target.controlPoints.length >= 2) {
      this.target = makeSplineTarget(
        this.target.controlPoints,
        closed,
        this.target.placement,
        this.target.timing,
        this.target.precision,
      );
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
    const nextPrec = (this.target.precision ?? []).map((p) => ({
      ...p,
      point: [p.point[0] + dx, p.point[1] + dy] as Vec2,
    }));
    if (this.target.controlPoints && this.target.controlPoints.length >= 2) {
      const nextCtrl = transformTargetPoints(this.target.controlPoints, dx, dy, 0, 1);
      this.target = makeSplineTarget(
        nextCtrl,
        this.target.closed,
        this.target.placement,
        this.target.timing,
        nextPrec,
      );
    } else {
      this.target = {
        ...this.target,
        points: transformTargetPoints(this.target.points, dx, dy, 0, 1),
        precision: nextPrec,
      };
    }
  }

  transformTarget(dx: number, dy: number, rotRad: number, scale: number): void {
    if (!this.target) return;
    const res = this.resampledTarget;
    const pivot: Vec2 | undefined = res ? [res.cx, res.cy] : undefined;
    const nextPrec = (this.target.precision ?? []).map((p) => {
      const [np] = transformTargetPoints([p.point], dx, dy, rotRad, scale, pivot);
      return { ...p, point: np! };
    });
    if (this.target.controlPoints && this.target.controlPoints.length >= 2) {
      const nextCtrl = transformTargetPoints(this.target.controlPoints, dx, dy, rotRad, scale, pivot);
      this.target = makeSplineTarget(
        nextCtrl,
        this.target.closed,
        this.target.placement,
        this.target.timing,
        nextPrec,
      );
    } else {
      this.target = {
        ...this.target,
        points: transformTargetPoints(this.target.points, dx, dy, rotRad, scale, pivot),
        precision: nextPrec,
      };
    }
  }

  // ---- Timing pins ----

  addTimingPinAtPoint(worldPt: Vec2, thetaDeg?: number): void {
    if (!this.target || this.target.points.length < 2) return;
    let bestIdx = 0;
    let bestDistSq = Infinity;
    for (let i = 0; i < this.target.points.length; i++) {
      const p = this.target.points[i]!;
      const dx = p[0] - worldPt[0];
      const dy = p[1] - worldPt[1];
      const dSq = dx * dx + dy * dy;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestIdx = i;
      }
    }
    const existing = [...(this.target.timing ?? [])];
    const defaultTheta =
      thetaDeg ?? Math.round((bestIdx / Math.max(1, this.target.points.length)) * 360);
    const dupIdx = existing.findIndex((t) => t.index === bestIdx);
    if (dupIdx >= 0) {
      existing[dupIdx] = { index: bestIdx, theta: defaultTheta };
    } else {
      existing.push({ index: bestIdx, theta: defaultTheta });
      existing.sort((a, b) => a.index - b.index);
    }
    this.target = { ...this.target, timing: existing };
  }

  updateTimingPin(pinIdx: number, thetaDeg: number): void {
    if (!this.target?.timing || pinIdx < 0 || pinIdx >= this.target.timing.length) return;
    const next = this.target.timing.map((t, i) =>
      i === pinIdx ? { ...t, theta: thetaDeg } : t,
    );
    this.target = { ...this.target, timing: next };
  }

  removeTimingPin(pinIdx: number): void {
    if (!this.target?.timing) return;
    this.target = {
      ...this.target,
      timing: this.target.timing.filter((_, i) => i !== pinIdx),
    };
  }

  applyUniformSpeedTiming(pinCount = 12): void {
    if (!this.target || this.target.points.length < 2) return;
    const pts = this.target.points;
    const m = Math.min(pinCount, pts.length);
    const timing: Array<{ index: number; theta: number }> = [];
    for (let k = 0; k < m; k++) {
      const idx = this.target.closed
        ? Math.round((k * pts.length) / m) % pts.length
        : Math.round((k * (pts.length - 1)) / Math.max(1, m - 1));
      const theta = Math.round((k * 360) / m);
      timing.push({ index: idx, theta });
    }
    this.target = { ...this.target, timing };
  }

  clearTimingPins(): void {
    if (!this.target) return;
    this.target = { ...this.target, timing: [] };
  }

  // ---- Precision points ----

  addPrecisionPoint(pt: Vec2, thetaDeg?: number): void {
    const base: TargetPath = this.target ?? {
      closed: true,
      source: 'spline',
      points: [],
      timing: [],
      precision: [],
      placement: defaultTargetPlacement(),
    };
    const next = [
      ...(base.precision ?? []),
      {
        point: [pt[0], pt[1]] as Vec2,
        ...(thetaDeg !== undefined ? { theta: thetaDeg } : {}),
      },
    ];
    this.target = { ...base, precision: next };
  }

  movePrecisionPoint(idx: number, pt: Vec2): void {
    if (!this.target?.precision || idx < 0 || idx >= this.target.precision.length) return;
    const next = this.target.precision.map((p, i) =>
      i === idx ? { ...p, point: [pt[0], pt[1]] as Vec2 } : p,
    );
    this.target = { ...this.target, precision: next };
  }

  updatePrecisionPointTheta(idx: number, thetaDeg: number | undefined): void {
    if (!this.target?.precision || idx < 0 || idx >= this.target.precision.length) return;
    const next = this.target.precision.map((p, i) => {
      if (i !== idx) return p;
      const updated: { point: Vec2; theta?: number } = { point: p.point };
      if (thetaDeg !== undefined && Number.isFinite(thetaDeg)) updated.theta = thetaDeg;
      return updated;
    });
    this.target = { ...this.target, precision: next };
  }

  removePrecisionPoint(idx: number): void {
    if (!this.target?.precision) return;
    this.target = {
      ...this.target,
      precision: this.target.precision.filter((_, i) => i !== idx),
    };
  }

  // ---- Constraints & Pivot Regions ----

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

  setPivotConstraint(pivotId: GroundPivotId, pc: PivotConstraint | null): void {
    const next = { ...this.constraints.pivotConstraints };
    if (pc === null) {
      delete next[pivotId];
    } else {
      next[pivotId] = pc;
    }
    this.constraints = { ...this.constraints, pivotConstraints: next };
  }

  enableDefaultPivotRegion(pivotId: GroundPivotId): void {
    const tb = this.resampledTarget?.bounds;
    const offset = pivotId === 'O2' ? -40 : pivotId === 'O4' ? 40 : 90;
    const cx = tb ? Math.round((tb.minX + tb.maxX) * 0.5 + offset) : offset;
    const cy = tb ? Math.round(tb.minY - 40) : -20;
    const half = 25;
    this.setPivotConstraint(pivotId, {
      kind: 'region',
      box: {
        minX: cx - half,
        maxX: cx + half,
        minY: cy - half,
        maxY: cy + half,
        width: half * 2,
        height: half * 2,
      },
    });
  }

  enableDefaultFixedPivot(pivotId: GroundPivotId): void {
    const tb = this.resampledTarget?.bounds;
    const offset = pivotId === 'O2' ? -40 : pivotId === 'O4' ? 40 : 90;
    const cx = tb ? Math.round((tb.minX + tb.maxX) * 0.5 + offset) : offset;
    const cy = tb ? Math.round(tb.minY - 40) : -20;
    this.setPivotConstraint(pivotId, { kind: 'fixed', point: [cx, cy] });
  }

  // ---- Synthesis execution ----

  async startSynthesis(): Promise<void> {
    if (!this.canRunSynthesis || !this.target) return;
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

    await this.ensureAtlasLoaded();

    const budgetMs =
      this.customBudgetSec !== null && this.customBudgetSec > 0
        ? this.customBudgetSec * 1000
        : EFFORT_BUDGET_MS[this.effort];

    try {
      const snapshotTarget: TargetPath = JSON.parse(JSON.stringify(this.target));
      const snapshotConstraints: SynthesisConstraints = JSON.parse(JSON.stringify(this.constraints));
      const types = [...this.selectedMechanismTypes];

      const result = await this.getPool().runSynthesis(
        types,
        snapshotTarget,
        snapshotConstraints,
        {
          effort: this.effort,
          timeBudgetMs: budgetMs,
          seed: this.seed,
          mechanismTypes: types,
          ...(this.sessionLoadsProvider ? { loads: this.sessionLoadsProvider() } : {}),
          ...(this.sessionRpmProvider ? { rpm: this.sessionRpmProvider() } : {}),
          ...(this.sessionPhysicalProvider ? { physical: this.sessionPhysicalProvider() } : {}),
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

  async refineCurrentMechanism(mech: MechanismConfig): Promise<SynthesisCandidate | null> {
    if (!this.canRunSynthesis || !this.target) return null;
    this.lastError = null;
    this.running = true;
    this.stage = 'polish';
    this.progress = 0.5;

    try {
      const snapshotTarget: TargetPath = JSON.parse(JSON.stringify(this.target));
      const snapshotConstraints: SynthesisConstraints = JSON.parse(JSON.stringify(this.constraints));
      const snapshotMech: MechanismConfig = JSON.parse(JSON.stringify(mech));

      const res = await this.getPool().refineCurrentMechanism(
        snapshotMech,
        snapshotTarget,
        snapshotConstraints,
        this.sessionLoadsProvider ? this.sessionLoadsProvider() : undefined,
        this.sessionRpmProvider ? this.sessionRpmProvider() : undefined,
        this.sessionPhysicalProvider ? this.sessionPhysicalProvider() : undefined,
      );
      this.candidates = [
        res.candidate,
        ...this.candidates.filter((c) => c.id !== res.candidate.id),
      ].slice(0, 30);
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

  async refineCurrentFourBar(params: FourBarParams): Promise<SynthesisCandidate | null> {
    return this.refineCurrentMechanism({ type: 'fourbar', params });
  }

  selectCandidate(id: string, cognateIndex: number | null = null): void {
    this.selectedCandidateId = id;
    this.selectedCognateIndex = cognateIndex;
  }

  /**
   * Live error readout for Forward mode when a target reference is present (4-bar, Watt II, Stephenson III).
   */
  evaluateForwardReferenceMechanism(
    mech: MechanismConfig,
  ): { rmsMm: number; maxMm: number; rmsPercent: number } | null {
    const res = this.resampledTarget;
    if (!res || !this.target) return null;
    const ev = evaluateMechanismAgainstTarget(
      mech,
      res,
      this.target.placement,
      undefined,
      this.constraints.crankDirection,
    );
    if (!ev.assembled || !ev.error) return null;
    return {
      rmsMm: ev.error.rmsMm,
      maxMm: ev.error.maxMm,
      rmsPercent: ev.error.rmsPercent,
    };
  }

  evaluateForwardReference(
    params: FourBarParams,
  ): { rmsMm: number; maxMm: number; rmsPercent: number } | null {
    return this.evaluateForwardReferenceMechanism({ type: 'fourbar', params });
  }

  // ---- Session serialization helpers ----

  toSessionTarget(): SessionTarget | undefined {
    if (!this.target) return undefined;
    if (this.target.points.length < 2 && (!this.target.precision || this.target.precision.length === 0)) {
      return undefined;
    }
    return {
      closed: this.target.closed,
      source: this.target.source,
      ...(this.target.controlPoints ? { controlPoints: this.target.controlPoints } : {}),
      points: this.target.points,
      ...(this.target.timing && this.target.timing.length > 0 ? { timing: this.target.timing } : {}),
      ...(this.target.precision && this.target.precision.length > 0
        ? { precision: this.target.precision }
        : {}),
      placement: { ...this.target.placement },
    };
  }

  toSessionConstraints(): SessionConstraints {
    const pcOut: Partial<Record<GroundPivotId, SessionPivotConstraint>> = {};
    for (const pid of ['O2', 'O4', 'O6'] as const) {
      const c = this.constraints.pivotConstraints[pid];
      if (!c) continue;
      if (c.kind === 'fixed') {
        pcOut[pid] = { kind: 'fixed', point: [c.point[0], c.point[1]] };
      } else {
        const tuple = boundsToTuple(c.box);
        if (tuple) pcOut[pid] = { kind: 'region', box: tuple };
      }
    }
    return {
      fullRotation: this.constraints.fullRotation,
      crankDirection: this.constraints.crankDirection,
      minLinkLength: this.constraints.minLinkLength,
      maxLinkLength: this.constraints.maxLinkLength,
      maxLengthRatio: this.constraints.maxLengthRatio,
      minTransmissionAngleDeg: this.constraints.minTransmissionAngleDeg,
      minTransmissionAngleHard: this.constraints.minTransmissionAngleHard,
      boundingBox: boundsToTuple(this.constraints.boundingBox),
      timingHard: this.constraints.timingHard,
      timingToleranceMm: this.constraints.timingToleranceMm,
      lockTheta0: this.constraints.lockTheta0,
      theta0Deg: this.constraints.theta0Deg,
      precisionToleranceMm: this.constraints.precisionToleranceMm,
      ...(Object.keys(pcOut).length > 0 ? { pivotConstraints: pcOut } : {}),
      ...(this.constraints.maxPeakTorqueNm !== null && this.constraints.maxPeakTorqueNm !== undefined
        ? { maxPeakTorqueNm: this.constraints.maxPeakTorqueNm }
        : {}),
      ...(this.constraints.maxPeakAccelMmS2 !== null && this.constraints.maxPeakAccelMmS2 !== undefined
        ? { maxPeakAccelMmS2: this.constraints.maxPeakAccelMmS2 }
        : {}),
      ...(this.constraints.noInterference ? { noInterference: true } : {}),
      ...(this.constraints.minClearanceMm !== null && this.constraints.minClearanceMm !== undefined
        ? { minClearanceMm: this.constraints.minClearanceMm }
        : {}),
    };
  }

  loadFromSession(target?: SessionTarget, constraints?: SessionConstraints): void {
    if (target && (target.points.length >= 2 || (target.precision && target.precision.length > 0))) {
      const placement: TargetPlacement = {
        position: target.placement?.position ?? 'fixed',
        rotation: target.placement?.rotation ?? 'fixed',
        scale: target.placement?.scale ?? 'fixed',
      };
      if (target.controlPoints && target.controlPoints.length >= 2) {
        this.target = makeSplineTarget(
          target.controlPoints,
          target.closed,
          placement,
          target.timing,
          target.precision,
        );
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
      const pcIn: Partial<Record<GroundPivotId, PivotConstraint>> = {};
      if (constraints.pivotConstraints) {
        for (const pid of ['O2', 'O4', 'O6'] as const) {
          const entry = constraints.pivotConstraints[pid];
          if (!entry) continue;
          if (entry.kind === 'fixed') {
            pcIn[pid] = { kind: 'fixed', point: [entry.point[0], entry.point[1]] };
          } else {
            const b = tupleToBounds(entry.box);
            if (b) pcIn[pid] = { kind: 'region', box: b };
          }
        }
      }
      this.constraints = {
        fullRotation: constraints.fullRotation ?? true,
        crankDirection: constraints.crankDirection ?? 'either',
        minLinkLength: constraints.minLinkLength ?? 2,
        maxLinkLength: constraints.maxLinkLength ?? null,
        maxLengthRatio: constraints.maxLengthRatio ?? 20,
        minTransmissionAngleDeg: constraints.minTransmissionAngleDeg ?? 30,
        minTransmissionAngleHard: constraints.minTransmissionAngleHard ?? false,
        boundingBox: tupleToBounds(constraints.boundingBox),
        timingHard: constraints.timingHard ?? true,
        timingToleranceMm: constraints.timingToleranceMm ?? 0.5,
        lockTheta0: constraints.lockTheta0 ?? false,
        theta0Deg: constraints.theta0Deg ?? 0,
        precisionToleranceMm: constraints.precisionToleranceMm ?? 0.05,
        pivotConstraints: pcIn,
        maxPeakTorqueNm: constraints.maxPeakTorqueNm ?? null,
        maxPeakAccelMmS2: constraints.maxPeakAccelMmS2 ?? null,
        noInterference: constraints.noInterference ?? false,
        minClearanceMm: constraints.minClearanceMm ?? null,
      };
    }
  }
}

export const inverse = new InverseStore();
