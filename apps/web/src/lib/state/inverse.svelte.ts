import {
  checkFourBarDefects,
  defaultTargetPlacement,
  degToRad,
  dyadPairToFourBar,
  evaluateCatmullRom,
  evaluateMechanismAgainstTarget,
  FOURBAR_PRESETS,
  freehandToSplineControlPoints,
  getMechanismPresetById,
  pickNearestBurmesterSample,
  precisionPointsToPoses,
  preprocessTarget,
  radToDeg,
  solveBurmester4PointCurve,
  solveFourBarPose,
  sweepMechanism,
  transformTargetPoints,
  wrapSignedAngleRad,
  type Bounds2D,
  type BurmesterCurveResult,
  type BurmesterCurveSample,
  type ExactSynthesisDefects,
  type FourBarParams,
  type GroundPivotId,
  type MechanismConfig,
  type MechanismType,
  type PivotConstraint,
  type PlacementFreedom,
  type PrecisionSynthesisMode,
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
  isExactFourBarTarget,
  runExact5PointSynthesis,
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

export interface ImageUnderlayState {
  source: HTMLCanvasElement | HTMLImageElement | ImageBitmap;
  widthPx: number;
  heightPx: number;
  originPx: Vec2;
  originWorld: Vec2;
  mmPerPx: number;
  rotationRad: number;
  opacity: number;
  visible: boolean;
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
  existingPrecisionMode?: PrecisionSynthesisMode,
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
    precision: existingPrecision
      ? existingPrecision.map((p) => ({
          point: [p.point[0], p.point[1]] as Vec2,
          ...(p.theta !== undefined ? { theta: p.theta } : {}),
          ...(p.phi !== undefined ? { phi: p.phi } : {}),
        }))
      : [],
    ...(existingPrecisionMode ? { precisionMode: existingPrecisionMode } : {}),
    placement: placement ? { ...placement } : defaultTargetPlacement(),
  };
}

const MAX_INVERSE_HISTORY = 150;

interface InverseHistorySnapshot {
  target: TargetPath | null;
  boundingBox: Bounds2D | null;
  pivotConstraints: Partial<Record<GroundPivotId, PivotConstraint>>;
}

function cloneHistorySnapshot(
  target: TargetPath | null,
  boundingBox: Bounds2D | null,
  pivotConstraints: Partial<Record<GroundPivotId, PivotConstraint>>,
): InverseHistorySnapshot {
  return JSON.parse(
    JSON.stringify({ target, boundingBox, pivotConstraints }),
  ) as InverseHistorySnapshot;
}

class InverseStore {
  activeTab = $state<InverseTab>('target');
  targetTool = $state<CanvasTargetTool>('spline');
  sessionLoadsProvider: (() => SessionLoads) | null = null;
  sessionRpmProvider: (() => number) | null = null;
  sessionPhysicalProvider: (() => SessionPhysical | null) | null = null;
  target = $state<TargetPath | null>(makeSplineTarget(defaultOvalControlPoints(), true));
  freehandDraft = $state<Vec2[]>([]);
  imageUnderlay = $state<ImageUnderlayState | null>(null);
  constraints = $state<SynthesisConstraints>(defaultSynthesisConstraints());

  // Undo / Redo history for target drawing & spatial constraints
  private undoStack = $state<InverseHistorySnapshot[]>([]);
  private redoStack = $state<InverseHistorySnapshot[]>([]);
  private txStartSnapshot: InverseHistorySnapshot | null = null;

  readonly canUndo = $derived(this.undoStack.length > 0);
  readonly canRedo = $derived(this.redoStack.length > 0);

  selectedMechanismTypes = $state<MechanismType[]>(['fourbar']);
  effort = $state<EffortPreset>('quick');
  customBudgetSec = $state<number | null>(null);
  seed = $state<number>(2026);

  running = $state<boolean>(false);
  stage = $state<'idle' | 'atlas' | 'search' | 'polish' | 'done'>('idle');
  stageDetail = $state<string | null>(null);
  progress = $state<number>(0);
  elapsedMs = $state<number>(0);
  evaluations = $state<number>(0);
  errorHistory = $state<ErrorHistoryPoint[]>([]);
  candidates = $state<SynthesisCandidate[]>([]);
  selectedCandidateId = $state<string | null>(null);
  selectedCognateIndex = $state<number | null>(null);
  showDeviationOverlay = $state<boolean>(true);
  lastError = $state<string | null>(null);
  lastRefineSummary = $state<string | null>(null);

  // Interactive 4-point Burmester curve picking state
  burmesterCrankSample = $state<BurmesterCurveSample | null>(null);
  burmesterRockerSample = $state<BurmesterCurveSample | null>(null);
  burmesterPickTarget = $state<'crank' | 'rocker'>('crank');
  showBurmesterCurves = $state<boolean>(true);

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

  openAtlasStatuses = $state<Partial<Record<MechanismType, AtlasStatusState>>>({});

  private pool: SynthesisWorkerPool | null = null;

  readonly atlasStatus = $derived(this.atlasStatuses.fourbar);

  readonly precisionMode = $derived<PrecisionSynthesisMode>(
    this.target?.precisionMode ?? 'tolerance',
  );

  readonly isExactActive = $derived.by<boolean>(() => {
    if (!this.target) return false;
    return (
      this.selectedMechanismTypes.includes('fourbar') &&
      isExactFourBarTarget('fourbar', this.target)
    );
  });

  readonly burmesterCrankCurve = $derived.by<BurmesterCurveResult | null>(() => {
    const t = this.target;
    if (!t || !this.showBurmesterCurves) return null;
    if (t.precisionMode !== 'exact-path' && t.precisionMode !== 'exact-guidance') return null;
    if (!t.precision || t.precision.length !== 4) return null;
    const poses = precisionPointsToPoses(t.precision);
    const pts: [Vec2, Vec2, Vec2, Vec2] = [
      poses[0]!.point,
      poses[1]!.point,
      poses[2]!.point,
      poses[3]!.point,
    ];
    if (t.precisionMode === 'exact-guidance') {
      const alphas: [number, number, number] = [
        wrapSignedAngleRad((poses[1]!.phiRad ?? 0) - (poses[0]!.phiRad ?? 0)),
        wrapSignedAngleRad((poses[2]!.phiRad ?? 0) - (poses[0]!.phiRad ?? 0)),
        wrapSignedAngleRad((poses[3]!.phiRad ?? 0) - (poses[0]!.phiRad ?? 0)),
      ];
      return solveBurmester4PointCurve(pts, alphas, 'alpha', 240);
    }
    const betas: [number, number, number] = [
      wrapSignedAngleRad((poses[1]!.thetaRad ?? 0) - (poses[0]!.thetaRad ?? 0)),
      wrapSignedAngleRad((poses[2]!.thetaRad ?? 0) - (poses[0]!.thetaRad ?? 0)),
      wrapSignedAngleRad((poses[3]!.thetaRad ?? 0) - (poses[0]!.thetaRad ?? 0)),
    ];
    return solveBurmester4PointCurve(pts, betas, 'beta', 240);
  });

  readonly burmesterRockerCurve = $derived.by<BurmesterCurveResult | null>(() => {
    const t = this.target;
    const crankCurve = this.burmesterCrankCurve;
    if (!t || !crankCurve || !t.precision || t.precision.length !== 4) return null;
    if (t.precisionMode === 'exact-guidance') {
      // In rigid-body guidance both crank and rocker pivots come from the same Burmester curve
      return crankCurve;
    }
    const crankSample = this.burmesterCrankSample ?? crankCurve.samples[0] ?? null;
    if (!crankSample) return null;
    const poses = precisionPointsToPoses(t.precision);
    const pts: [Vec2, Vec2, Vec2, Vec2] = [
      poses[0]!.point,
      poses[1]!.point,
      poses[2]!.point,
      poses[3]!.point,
    ];
    const alphas: [number, number, number] = [
      crankSample.dyad.alphas[0]!,
      crankSample.dyad.alphas[1]!,
      crankSample.dyad.alphas[2]!,
    ];
    return solveBurmester4PointCurve(pts, alphas, 'alpha', 240);
  });

  readonly burmesterPreview = $derived.by<{
    params: FourBarParams;
    defects: ExactSynthesisDefects;
  } | null>(() => {
    const t = this.target;
    if (!t || !t.precision || t.precision.length !== 4) return null;
    if (t.precisionMode !== 'exact-path' && t.precisionMode !== 'exact-guidance') return null;
    const cSample = this.burmesterCrankSample;
    const rSample = this.burmesterRockerSample;
    if (!cSample || !rSample) return null;
    const poses = precisionPointsToPoses(t.precision);
    const theta1 = t.precisionMode === 'exact-path' ? (poses[0]!.thetaRad ?? 0) : 0;
    const params = dyadPairToFourBar(poses[0]!.point, cSample.dyad, rSample.dyad, theta1);
    if (!params) return null;
    const defects = checkFourBarDefects(params, poses, {
      mode: t.precisionMode,
      requireFullRotation: this.constraints.fullRotation,
    });
    return { params, defects };
  });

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
    if (cand) {
      if (
        cand.mechanismType === 'fourbar' &&
        this.selectedCognateIndex !== null &&
        cand.cognates &&
        cand.cognates[this.selectedCognateIndex]
      ) {
        return { type: 'fourbar', params: cand.cognates[this.selectedCognateIndex]!.params };
      }
      return cand.mechanism;
    }
    if (this.burmesterPreview) {
      return { type: 'fourbar', params: this.burmesterPreview.params };
    }
    return null;
  });

  readonly activePreviewParams = $derived.by<FourBarParams | null>(() => {
    const m = this.activePreviewMechanism;
    return m && m.type === 'fourbar' ? m.params : null;
  });

  readonly canRunSynthesis = $derived.by<boolean>(() => {
    if (this.running || !this.target || this.selectedMechanismTypes.length === 0) return false;
    const mode = this.target.precisionMode ?? 'tolerance';
    if (mode === 'exact-path' || mode === 'exact-guidance') {
      const pCount = this.target.precision?.length ?? 0;
      return pCount >= 2 && pCount <= 5;
    }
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

  async ensureOpenAtlasLoaded(type?: MechanismType): Promise<void> {
    const typesToLoad: MechanismType[] = type ? [type] : this.selectedMechanismTypes;
    const base = import.meta.env.BASE_URL || '/';
    const prefix = base.endsWith('/') ? base : `${base}/`;

    await Promise.all(
      typesToLoad.map(async (mechType) => {
        const cur = this.openAtlasStatuses[mechType];
        if (cur && (cur.state === 'loading' || cur.state === 'ready')) return;
        this.openAtlasStatuses = {
          ...this.openAtlasStatuses,
          [mechType]: { state: 'loading', count: 0 },
        };
        try {
          const url = `${prefix}atlas/${mechType}.open.bin`;
          const res = await this.getPool().loadOpenAtlas(mechType, url);
          this.openAtlasStatuses = {
            ...this.openAtlasStatuses,
            [mechType]: res.loaded
              ? { state: 'ready', count: res.count }
              : { state: 'unavailable', count: 0, error: res.error },
          };
        } catch (err) {
          this.openAtlasStatuses = {
            ...this.openAtlasStatuses,
            [mechType]: {
              state: 'unavailable',
              count: 0,
              error: err instanceof Error ? err.message : 'Open atlas unavailable',
            },
          };
        }
      }),
    );
  }

  setImageUnderlay(underlay: ImageUnderlayState | null): void {
    this.imageUnderlay = underlay;
  }

  setImageUnderlayOpacity(opacity: number): void {
    if (!this.imageUnderlay) return;
    this.imageUnderlay = {
      ...this.imageUnderlay,
      opacity: Math.max(0, Math.min(1, opacity)),
    };
  }

  toggleImageUnderlayVisible(): void {
    if (!this.imageUnderlay) return;
    this.imageUnderlay = {
      ...this.imageUnderlay,
      visible: !this.imageUnderlay.visible,
    };
  }

  clearImageUnderlay(): void {
    this.imageUnderlay = null;
  }

  // ---- Undo / Redo for Inverse target & spatial constraints ----

  private currentSnapshot(): InverseHistorySnapshot {
    return cloneHistorySnapshot(
      this.target,
      this.constraints.boundingBox,
      this.constraints.pivotConstraints,
    );
  }

  private applySnapshot(snap: InverseHistorySnapshot): void {
    this.target = snap.target;
    this.constraints = {
      ...this.constraints,
      boundingBox: snap.boundingBox,
      pivotConstraints: snap.pivotConstraints,
    };
    this.burmesterCrankSample = null;
    this.burmesterRockerSample = null;
  }

  private pushUndoSnapshot(snap: InverseHistorySnapshot): void {
    this.undoStack = [...this.undoStack.slice(-(MAX_INVERSE_HISTORY - 1)), snap];
    this.redoStack = [];
  }

  private recordUndo(): void {
    if (this.txStartSnapshot) return;
    this.pushUndoSnapshot(this.currentSnapshot());
  }

  beginTransaction(): void {
    if (!this.txStartSnapshot) {
      this.txStartSnapshot = this.currentSnapshot();
    }
  }

  commitTransaction(): void {
    if (!this.txStartSnapshot) return;
    const start = this.txStartSnapshot;
    this.txStartSnapshot = null;
    if (JSON.stringify(start) !== JSON.stringify(this.currentSnapshot())) {
      this.pushUndoSnapshot(start);
    }
  }

  undo(): void {
    if (this.undoStack.length === 0) return;
    const prev = this.undoStack[this.undoStack.length - 1]!;
    this.undoStack = this.undoStack.slice(0, -1);
    this.redoStack = [...this.redoStack.slice(-(MAX_INVERSE_HISTORY - 1)), this.currentSnapshot()];
    this.applySnapshot(prev);
  }

  redo(): void {
    if (this.redoStack.length === 0) return;
    const next = this.redoStack[this.redoStack.length - 1]!;
    this.redoStack = this.redoStack.slice(0, -1);
    this.undoStack = [...this.undoStack.slice(-(MAX_INVERSE_HISTORY - 1)), this.currentSnapshot()];
    this.applySnapshot(next);
  }

  // ---- Target editing ----

  setTarget(target: TargetPath | null, recordHistory = true): void {
    if (recordHistory) this.recordUndo();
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
    this.recordUndo();
    const existing = this.target?.controlPoints ? [...this.target.controlPoints] : [];
    // New paths started from scratch default to open so the user can draw point-to-point and snap-close like CAD
    const closed = existing.length === 0 ? false : (this.target?.closed ?? false);
    const placement = this.target?.placement ?? defaultTargetPlacement();
    existing.push([pt[0], pt[1]]);
    this.target = makeSplineTarget(
      existing,
      closed,
      placement,
      this.target?.timing,
      this.target?.precision,
      this.target?.precisionMode,
    );
  }

  closeSplineLoop(): void {
    if (!this.target?.controlPoints || this.target.controlPoints.length < 3 || this.target.closed) {
      return;
    }
    this.recordUndo();
    this.target = makeSplineTarget(
      this.target.controlPoints,
      true,
      this.target.placement,
      this.target.timing,
      this.target.precision,
      this.target.precisionMode,
    );
  }

  /**
   * CAD-like coincident mate: merge a dragged control point onto a target control point.
   * If merging the two endpoints of an open path (with >= 3 points), closes the loop cleanly.
   */
  mergeSplineControlPoints(dragIdx: number, targetIdx: number): 'closed' | 'merged' | null {
    if (!this.target?.controlPoints) return null;
    const ctrl = this.target.controlPoints;
    if (
      dragIdx === targetIdx ||
      dragIdx < 0 ||
      dragIdx >= ctrl.length ||
      targetIdx < 0 ||
      targetIdx >= ctrl.length ||
      ctrl.length < 3
    ) {
      return null;
    }
    this.recordUndo();
    const isEndpointJoin =
      !this.target.closed &&
      ((dragIdx === 0 && targetIdx === ctrl.length - 1) ||
        (dragIdx === ctrl.length - 1 && targetIdx === 0));
    const next = ctrl.filter((_, i) => i !== dragIdx);
    const nextClosed = isEndpointJoin ? true : this.target.closed;
    this.target = makeSplineTarget(
      next,
      nextClosed,
      this.target.placement,
      this.target.timing,
      this.target.precision,
      this.target.precisionMode,
    );
    return isEndpointJoin ? 'closed' : 'merged';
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
      this.target.precisionMode,
    );
  }

  removeSplineControlPoint(index: number): void {
    if (!this.target?.controlPoints || this.target.controlPoints.length <= 2) return;
    this.recordUndo();
    const next = this.target.controlPoints.filter((_, i) => i !== index);
    this.target = makeSplineTarget(
      next,
      this.target.closed,
      this.target.placement,
      this.target.timing,
      this.target.precision,
      this.target.precisionMode,
    );
  }

  commitFreehandStroke(
    rawPoints: Vec2[],
    opts?: { forceClosed?: boolean; connectTo?: 'start' | 'end' },
  ): void {
    this.freehandDraft = [];
    if (rawPoints.length < 3) return;
    const { controlPoints, closed } = freehandToSplineControlPoints(rawPoints);
    if (controlPoints.length < 2) return;
    this.recordUndo();
    const placement = this.target?.placement ?? defaultTargetPlacement();

    // If starting near an existing open path's start or end point, stitch the stroke onto it
    if (
      opts?.connectTo &&
      this.target &&
      !this.target.closed &&
      this.target.controlPoints &&
      this.target.controlPoints.length >= 2
    ) {
      const existing = this.target.controlPoints;
      const tail = controlPoints.slice(1); // skip duplicate coincident join point
      const combined =
        opts.connectTo === 'end'
          ? [...existing, ...tail]
          : [...tail.slice().reverse(), ...existing];
      const nextClosed = Boolean(opts.forceClosed);
      this.target = {
        ...makeSplineTarget(
          combined,
          nextClosed,
          placement,
          this.target.timing,
          this.target.precision,
          this.target.precisionMode,
        ),
        source: 'freehand',
      };
      this.targetTool = 'spline';
      return;
    }

    const finalClosed = opts?.forceClosed !== undefined ? opts.forceClosed : closed;
    this.target = {
      ...makeSplineTarget(
        controlPoints,
        finalClosed,
        placement,
        [],
        this.target?.precision,
        this.target?.precisionMode,
      ),
      source: 'freehand',
    };
    this.targetTool = 'spline';
  }

  setTargetClosed(closed: boolean): void {
    if (!this.target) return;
    this.recordUndo();
    if (this.target.controlPoints && this.target.controlPoints.length >= 2) {
      this.target = makeSplineTarget(
        this.target.controlPoints,
        closed,
        this.target.placement,
        this.target.timing,
        this.target.precision,
        this.target.precisionMode,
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
        this.target.precisionMode,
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
    this.recordUndo();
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
        this.target.precisionMode,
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
    this.recordUndo();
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
    this.recordUndo();
    const next = this.target.timing.map((t, i) =>
      i === pinIdx ? { ...t, theta: thetaDeg } : t,
    );
    this.target = { ...this.target, timing: next };
  }

  removeTimingPin(pinIdx: number): void {
    if (!this.target?.timing) return;
    this.recordUndo();
    this.target = {
      ...this.target,
      timing: this.target.timing.filter((_, i) => i !== pinIdx),
    };
  }

  applyUniformSpeedTiming(pinCount = 12): void {
    if (!this.target || this.target.points.length < 2) return;
    this.recordUndo();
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
    this.recordUndo();
    this.target = { ...this.target, timing: [] };
  }

  // ---- Precision points & Exact Synthesis ----

  setPrecisionMode(mode: PrecisionSynthesisMode): void {
    const base: TargetPath = this.target ?? {
      closed: true,
      source: 'spline',
      points: [],
      timing: [],
      precision: [],
      placement: defaultTargetPlacement(),
    };
    const precision = (base.precision ?? []).map((p, idx) => ({
      point: [p.point[0], p.point[1]] as Vec2,
      ...(mode === 'exact-path'
        ? { theta: p.theta ?? idx * 60 }
        : p.theta !== undefined
          ? { theta: p.theta }
          : {}),
      ...(mode === 'exact-guidance'
        ? { phi: p.phi ?? idx * 25 }
        : p.phi !== undefined
          ? { phi: p.phi }
          : {}),
    }));
    this.target = { ...base, precisionMode: mode, precision };
    this.burmesterCrankSample = null;
    this.burmesterRockerSample = null;
    this.burmesterPickTarget = 'crank';
    if (mode !== 'tolerance' && !this.selectedMechanismTypes.includes('fourbar')) {
      this.selectedMechanismTypes = ['fourbar'];
    }
  }

  addPrecisionPoint(pt: Vec2, thetaDeg?: number, phiDeg?: number): void {
    this.recordUndo();
    const base: TargetPath = this.target ?? {
      closed: true,
      source: 'spline',
      points: [],
      timing: [],
      precision: [],
      placement: defaultTargetPlacement(),
    };
    const existing = base.precision ?? [];
    const mode = base.precisionMode ?? 'tolerance';
    const autoTheta =
      thetaDeg !== undefined
        ? thetaDeg
        : mode === 'exact-path'
          ? existing.length * 60
          : undefined;
    const autoPhi =
      phiDeg !== undefined
        ? phiDeg
        : mode === 'exact-guidance'
          ? existing.length * 25
          : undefined;
    const next = [
      ...existing,
      {
        point: [pt[0], pt[1]] as Vec2,
        ...(autoTheta !== undefined ? { theta: autoTheta } : {}),
        ...(autoPhi !== undefined ? { phi: autoPhi } : {}),
      },
    ];
    this.target = { ...base, precision: next };
    this.burmesterCrankSample = null;
    this.burmesterRockerSample = null;
  }

  movePrecisionPoint(idx: number, pt: Vec2): void {
    if (!this.target?.precision || idx < 0 || idx >= this.target.precision.length) return;
    const next = this.target.precision.map((p, i) =>
      i === idx ? { ...p, point: [pt[0], pt[1]] as Vec2 } : p,
    );
    this.target = { ...this.target, precision: next };
    this.burmesterCrankSample = null;
    this.burmesterRockerSample = null;
  }

  updatePrecisionPointTheta(idx: number, thetaDeg: number | undefined): void {
    if (!this.target?.precision || idx < 0 || idx >= this.target.precision.length) return;
    this.recordUndo();
    const next = this.target.precision.map((p, i) => {
      if (i !== idx) return p;
      const updated: { point: Vec2; theta?: number; phi?: number } = { point: p.point };
      if (thetaDeg !== undefined && Number.isFinite(thetaDeg)) updated.theta = thetaDeg;
      if (p.phi !== undefined) updated.phi = p.phi;
      return updated;
    });
    this.target = { ...this.target, precision: next };
    this.burmesterCrankSample = null;
    this.burmesterRockerSample = null;
  }

  updatePrecisionPointPhi(idx: number, phiDeg: number | undefined): void {
    if (!this.target?.precision || idx < 0 || idx >= this.target.precision.length) return;
    this.recordUndo();
    const next = this.target.precision.map((p, i) => {
      if (i !== idx) return p;
      const updated: { point: Vec2; theta?: number; phi?: number } = { point: p.point };
      if (p.theta !== undefined) updated.theta = p.theta;
      if (phiDeg !== undefined && Number.isFinite(phiDeg)) updated.phi = phiDeg;
      return updated;
    });
    this.target = { ...this.target, precision: next };
    this.burmesterCrankSample = null;
    this.burmesterRockerSample = null;
  }

  removePrecisionPoint(idx: number): void {
    if (!this.target?.precision) return;
    this.recordUndo();
    this.target = {
      ...this.target,
      precision: this.target.precision.filter((_, i) => i !== idx),
    };
    this.burmesterCrankSample = null;
    this.burmesterRockerSample = null;
  }

  /**
   * Pick a ground pivot along the active 4-point Burmester centre-point curve from a canvas click.
   * Returns true if a curve point was within maxDistMm and selected.
   */
  pickBurmesterPivotAtWorld(worldPt: Vec2, maxDistMm: number): boolean {
    const crankCurve = this.burmesterCrankCurve;
    const rockerCurve = this.burmesterRockerCurve;
    if (!crankCurve) return false;

    const targetSide = this.burmesterPickTarget;
    const activeCurve = targetSide === 'crank' ? crankCurve : (rockerCurve ?? crankCurve);
    const hit = pickNearestBurmesterSample(activeCurve, worldPt, maxDistMm);
    if (!hit) return false;

    if (targetSide === 'crank') {
      this.burmesterCrankSample = hit.sample;
      if (this.precisionMode === 'exact-path') {
        // Rocker curve depends on crank dyad's alphas; reset rocker pick so user picks on updated curve
        this.burmesterRockerSample = null;
      }
      this.burmesterPickTarget = 'rocker';
      // Clear selected synthesis candidate so the live Burmester preview is visible on canvas
      this.candidates = [];
      this.selectedCandidateId = null;
    } else {
      this.burmesterRockerSample = hit.sample;
      this.burmesterPickTarget = 'crank';
      this.candidates = [];
      this.selectedCandidateId = null;
    }
    return true;
  }

  clearBurmesterPicks(): void {
    this.burmesterCrankSample = null;
    this.burmesterRockerSample = null;
    this.burmesterPickTarget = 'crank';
  }

  /**
   * Load a verified textbook-style exact precision-point example (4-pt or 5-pt timed / guidance).
   */
  loadExactExample(kind: 'timed-4' | 'timed-5' | 'guidance-4' | 'guidance-5'): void {
    const ref = FOURBAR_PRESETS[0]!.params;
    const angles =
      kind === 'timed-4' || kind === 'guidance-4'
        ? [20, 105, 195, 285]
        : [15, 85, 160, 235, 310];
    const mode: PrecisionSynthesisMode =
      kind === 'guidance-4' || kind === 'guidance-5' ? 'exact-guidance' : 'exact-path';

    const precision = angles.map((deg) => {
      const p = solveFourBarPose(ref, degToRad(deg), ref.branch);
      const phiDeg = Math.round(radToDeg(Math.atan2(p.B[1] - p.A[1], p.B[0] - p.A[0])) * 10) / 10;
      return {
        point: [Math.round(p.P[0] * 100) / 100, Math.round(p.P[1] * 100) / 100] as Vec2,
        ...(mode === 'exact-path' ? { theta: deg } : { phi: phiDeg }),
      };
    });

    const sweep = sweepMechanism({ type: 'fourbar', params: ref }, { numSamples: 96 });
    const curvePts: Vec2[] = [];
    for (let i = 0; i < sweep.sampleCount; i++) {
      if (sweep.assembled[i] === 1) {
        curvePts.push([sweep.px[i]!, sweep.py[i]!]);
      }
    }

    this.target = {
      closed: mode === 'exact-path',
      source: 'preset',
      points: mode === 'exact-path' ? curvePts : [],
      timing: [],
      precision,
      precisionMode: mode,
      placement: defaultTargetPlacement(),
    };
    this.selectedMechanismTypes = ['fourbar'];
    this.candidates = [];
    this.selectedCandidateId = null;
    this.selectedCognateIndex = null;
    this.burmesterCrankSample = null;
    this.burmesterRockerSample = null;
    this.burmesterPickTarget = 'crank';
    this.stage = 'idle';
  }

  /**
   * Immediately solve the finite 5-point Burmester problem and populate ResultsTab.
   */
  solveExact5PointNow(): void {
    if (!this.target || this.target.precision?.length !== 5) return;
    if (this.precisionMode === 'tolerance') return;
    this.lastError = null;
    this.selectedMechanismTypes = ['fourbar'];
    const res = runExact5PointSynthesis(this.target, this.constraints, {
      effort: this.effort,
      seed: this.seed,
      ...(this.sessionLoadsProvider ? { loads: this.sessionLoadsProvider() } : {}),
      ...(this.sessionRpmProvider ? { rpm: this.sessionRpmProvider() } : {}),
      ...(this.sessionPhysicalProvider ? { physical: this.sessionPhysicalProvider() } : {}),
    });
    this.candidates = res.candidates;
    this.evaluations = res.evaluations;
    this.elapsedMs = res.elapsedMs;
    this.stage = 'done';
    this.progress = 1;
    this.selectedCandidateId = res.candidates[0]?.id ?? null;
    this.selectedCognateIndex = null;
    if (res.candidates.length > 0) {
      this.activeTab = 'results';
    }
  }

  // ---- Constraints & Pivot Regions ----

  setBoundingBox(box: Bounds2D | null): void {
    this.recordUndo();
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
    this.recordUndo();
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

  private cancelRequested = false;

  async startSynthesis(): Promise<void> {
    if (this.running || !this.canRunSynthesis || !this.target) return;
    this.lastError = null;
    this.cancelRequested = false;
    this.running = true;
    this.stage = 'atlas';
    this.stageDetail = !this.target.closed ? 'Loading open-target atlas…' : 'Loading shape atlas…';
    this.progress = 0.01;
    this.elapsedMs = 0;
    this.evaluations = 0;
    this.errorHistory = [];
    this.candidates = [];
    this.selectedCandidateId = null;
    this.selectedCognateIndex = null;

    try {
      if (!this.target.closed) {
        await Promise.all([this.ensureAtlasLoaded(), this.ensureOpenAtlasLoaded()]);
      } else {
        await this.ensureAtlasLoaded();
      }
      if (this.cancelRequested) {
        this.stage = 'idle';
        this.stageDetail = null;
        return;
      }

      const budgetMs =
        this.customBudgetSec !== null && this.customBudgetSec > 0
          ? this.customBudgetSec * 1000
          : EFFORT_BUDGET_MS[this.effort];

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
          this.stageDetail = prog.stageDetail ?? null;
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
      this.stageDetail = null;
      if (result.candidates.length > 0) {
        this.selectedCandidateId = result.candidates[0]!.id;
        this.selectedCognateIndex = null;
        this.activeTab = 'results';
      }
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : 'Synthesis failed';
      this.stage = 'idle';
      this.stageDetail = null;
    } finally {
      this.running = false;
    }
  }

  cancelSynthesis(): void {
    if (!this.running) return;
    this.cancelRequested = true;
    this.getPool().cancel();
  }

  async refineCurrentMechanism(mech: MechanismConfig): Promise<SynthesisCandidate | null> {
    if (this.running || !this.canRunSynthesis || !this.target) return null;
    if (mech.type === 'custom') {
      this.lastError = 'Custom Graph mechanisms are not yet supported by Refine Current.';
      return null;
    }
    this.lastError = null;
    this.lastRefineSummary = null;
    this.cancelRequested = false;
    this.running = true;
    this.stage = 'search';
    this.stageDetail = 'Refining around current design…';
    this.progress = 0.02;
    this.elapsedMs = 0;
    this.evaluations = 0;
    this.errorHistory = [];

    const budgetMs =
      this.customBudgetSec !== null && this.customBudgetSec > 0
        ? this.customBudgetSec * 1000
        : undefined;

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
        {
          effort: this.effort,
          timeBudgetMs: budgetMs,
          seed: this.seed,
          onProgress: (prog) => {
            this.stage = prog.stage;
            this.stageDetail = prog.stageDetail ?? null;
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
              const live = prog.candidates[0]!;
              this.candidates = [
                live,
                ...this.candidates.filter((c) => c.id !== live.id),
              ].slice(0, 30);
              this.selectedCandidateId = live.id;
            }
          },
        },
      );

      const refinedList = res.candidates.length > 0 ? res.candidates : [res.candidate];
      const refinedIds = new Set(refinedList.map((c) => c.id));
      this.candidates = [
        ...refinedList,
        ...this.candidates.filter((c) => !refinedIds.has(c.id)),
      ].slice(0, 30);
      this.selectedCandidateId = res.candidate.id;
      this.selectedCognateIndex = null;
      this.evaluations = res.evaluations;
      this.elapsedMs = res.elapsedMs;
      this.stage = 'done';
      this.stageDetail = null;
      this.progress = 1;
      const beforeStr =
        res.startingRmsMm !== null && Number.isFinite(res.startingRmsMm)
          ? `${res.startingRmsMm.toFixed(2)} mm`
          : 'infeasible';
      const afterStr = Number.isFinite(res.candidate.rmsMm)
        ? `${res.candidate.rmsMm.toFixed(2)} mm`
        : 'infeasible';
      this.lastRefineSummary = `Refined ${mech.type}: ${beforeStr} → ${afterStr} RMS (${res.evaluations.toLocaleString()} evals)`;
      this.activeTab = 'results';
      return res.candidate;
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : 'Refinement failed';
      this.stage = 'idle';
      this.stageDetail = null;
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
      ...(this.target.precisionMode && this.target.precisionMode !== 'tolerance'
        ? { precisionMode: this.target.precisionMode }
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
          target.precisionMode,
        );
      } else {
        this.target = {
          closed: target.closed,
          source: (target.source as TargetPath['source']) ?? 'preset',
          points: target.points.map((p) => [p[0], p[1]]),
          timing: target.timing ?? [],
          precision: target.precision ?? [],
          ...(target.precisionMode ? { precisionMode: target.precisionMode } : {}),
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
