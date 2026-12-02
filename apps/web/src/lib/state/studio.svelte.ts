import {
  MECHANISM_PRESETS,
  analyzeMechanism,
  analyzePhysicalCycle,
  autoAssignLayers,
  checkPoseInterference,
  defaultSessionLoads,
  defaultSessionPhysical,
  degToRad,
  estimateLinkMassProperties,
  evaluateKineticsSweep,
  getMechanismPresetById,
  getPresetsByType,
  normalizeAngleRad,
  normalizePhysicalForMechanism,
  serializeSession,
  sessionToMechanism,
  solveMechanismOtherAssemblies,
  solveMechanismPose,
  solvePoseDerivatives,
  sweepKinematics,
  sweepMechanism,
  type AnalysisSeriesId,
  type AssemblyModeInfo,
  type Branch,
  type FourBarParams,
  type KinematicsSweepResult,
  type KineticsSweepResult,
  type MechanismConfig,
  type MechanismDiagnostics,
  type MechanismGraph,
  type MechanismJointId,
  type MechanismPose,
  type MechanismSweepResult,
  type MechanismType,
  type MovingLinkId,
  type PhysicalCycleReport,
  type PoseDerivatives,
  type PosePhysicalCheck,
  type SessionDocument,
  type SessionLoads,
  type SessionPhysical,
  type SweepMode,
  type Unit,
  type Vec2,
} from '@linkage-studio/core';
import { inverse } from './inverse.svelte.js';

export type JointId = MechanismJointId;
export type LockKey = 'O2' | 'O4' | 'O6' | 'a' | 'b' | 'c' | 'E' | 'C' | 'e' | 'd2' | 'f' | 'P';

export interface ParamLocks {
  O2: boolean;
  O4: boolean;
  O6: boolean;
  a: boolean;
  b: boolean;
  c: boolean;
  E: boolean;
  C: boolean;
  e: boolean;
  d2: boolean;
  f: boolean;
  P: boolean;
}

export interface Notice {
  id: number;
  message: string;
  kind: 'info' | 'success' | 'warning' | 'error';
}

const MAX_HISTORY = 150;
const MIN_LINK_MM = 2;

const TYPE_DISPLAY_NAMES: Record<MechanismType, string> = {
  fourbar: '4-bar',
  watt1: 'Watt I (Binary)',
  watt1Ternary: 'Watt I (Ternary)',
  watt2: 'Watt II (Binary)',
  watt2Ternary: 'Watt II (Ternary)',
  stephenson1: 'Stephenson I',
  stephenson2A: 'Stephenson II (Ternary)',
  stephenson2B: 'Stephenson II (Binary)',
  stephenson3: 'Stephenson III (Crank)',
  stephenson3B: 'Stephenson III (Triad)',
  sliderCrank: 'Slider-Crank',
  invertedSliderCrank: 'Inverted Slider-Crank',
  sixbarSlider: '6-Bar Slider',
  actuatorFourBar: 'Actuator 4-Bar',
  custom: 'Custom Graph',
};

function cloneMechanism(m: MechanismConfig): MechanismConfig {
  switch (m.type) {
    case 'fourbar': {
      const p = m.params;
      return {
        type: 'fourbar',
        params: {
          O2: [p.O2[0], p.O2[1]],
          O4: [p.O4[0], p.O4[1]],
          a: p.a,
          b: p.b,
          c: p.c,
          P: [p.P[0], p.P[1]],
          branch: p.branch,
          theta0: p.theta0,
        },
      };
    }
    case 'watt1': {
      const p = m.params;
      return {
        type: 'watt1',
        params: {
          O2: [p.O2[0], p.O2[1]],
          O4: [p.O4[0], p.O4[1]],
          a: p.a,
          b: p.b,
          c: p.c,
          C: [p.C[0], p.C[1]],
          E: [p.E[0], p.E[1]],
          e: p.e,
          f: p.f,
          P: [p.P[0], p.P[1]],
          branches: [p.branches[0], p.branches[1]],
          theta0: p.theta0,
        },
      };
    }
    case 'watt2': {
      const p = m.params;
      return {
        type: 'watt2',
        params: {
          O2: [p.O2[0], p.O2[1]],
          O4: [p.O4[0], p.O4[1]],
          O6: [p.O6[0], p.O6[1]],
          a: p.a,
          b: p.b,
          c: p.c,
          E: [p.E[0], p.E[1]],
          e: p.e,
          f: p.f,
          P: [p.P[0], p.P[1]],
          branches: [p.branches[0], p.branches[1]],
          theta0: p.theta0,
        },
      };
    }
    case 'stephenson3': {
      const p = m.params;
      return {
        type: 'stephenson3',
        params: {
          O2: [p.O2[0], p.O2[1]],
          O4: [p.O4[0], p.O4[1]],
          O6: [p.O6[0], p.O6[1]],
          a: p.a,
          b: p.b,
          c: p.c,
          C: [p.C[0], p.C[1]],
          d2: p.d2,
          f: p.f,
          P: [p.P[0], p.P[1]],
          branches: [p.branches[0], p.branches[1]],
          theta0: p.theta0,
        },
      };
    }
    case 'sliderCrank': {
      const p = m.params;
      return {
        type: 'sliderCrank',
        params: {
          O2: [p.O2[0], p.O2[1]],
          a: p.a,
          b: p.b,
          guideOrigin: [p.guideOrigin[0], p.guideOrigin[1]],
          guideAngleRad: p.guideAngleRad,
          P: [p.P[0], p.P[1]],
          branch: p.branch,
          theta0: p.theta0,
        },
      };
    }
    case 'invertedSliderCrank': {
      const p = m.params;
      return {
        type: 'invertedSliderCrank',
        params: {
          O2: [p.O2[0], p.O2[1]],
          O4: [p.O4[0], p.O4[1]],
          a: p.a,
          slotLength: p.slotLength,
          P: [p.P[0], p.P[1]],
          theta0: p.theta0,
        },
      };
    }
    case 'sixbarSlider': {
      const p = m.params;
      return {
        type: 'sixbarSlider',
        params: {
          O2: [p.O2[0], p.O2[1]],
          O4: [p.O4[0], p.O4[1]],
          a: p.a,
          b: p.b,
          c: p.c,
          E: [p.E[0], p.E[1]],
          e: p.e,
          guideOrigin: [p.guideOrigin[0], p.guideOrigin[1]],
          guideAngleRad: p.guideAngleRad,
          P: [p.P[0], p.P[1]],
          branches: [p.branches[0], p.branches[1]],
          theta0: p.theta0,
        },
      };
    }
    case 'actuatorFourBar': {
      const p = m.params;
      return {
        type: 'actuatorFourBar',
        params: {
          O2: [p.O2[0], p.O2[1]],
          O4: [p.O4[0], p.O4[1]],
          O6: [p.O6[0], p.O6[1]],
          a: p.a,
          b: p.b,
          c: p.c,
          P: [p.P[0], p.P[1]],
          minLength: p.minLength,
          maxLength: p.maxLength,
          branches: [p.branches[0], p.branches[1]],
        },
      };
    }
    default:
      return JSON.parse(JSON.stringify(m)) as MechanismConfig;
  }
}

function mechanismsEqual(a: MechanismConfig, b: MechanismConfig): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function defaultLocks(): ParamLocks {
  return {
    O2: false,
    O4: false,
    O6: false,
    a: false,
    b: false,
    c: false,
    E: false,
    C: false,
    e: false,
    d2: false,
    f: false,
    P: false,
  };
}

class StudioStore {
  mode = $state<'forward' | 'inverse'>('forward');
  showTargetReference = $state<boolean>(true);
  mechanism = $state<MechanismConfig>(cloneMechanism(MECHANISM_PRESETS[0]!.mechanism));
  presetId = $state<string | null>(MECHANISM_PRESETS[0]!.id);
  unit = $state<Unit>('mm');
  theme = $state<'light' | 'dark'>('light');
  activeTab = $state<'parameters' | 'diagnostics' | 'analysis' | 'physical'>('parameters');

  // Animation & input state (theta in rad for rotary, actuator length in mm for actuator)
  theta = $state<number>(degToRad(40));
  actuatorDirection = $state<1 | -1>(1);
  playing = $state<boolean>(false);
  rpm = $state<number>(30);

  // v2.1 Analysis & Loads state
  loads = $state<SessionLoads>(defaultSessionLoads());
  showVelocityVectors = $state<boolean>(false);
  velocityScale = $state<number>(1.0);
  showPlotPanel = $state<boolean>(false);
  selectedPlotSeries = $state<AnalysisSeriesId[]>(['torqueTotal', 'traceSpeed']);

  // v2.3 Physical Geometry & Interference state (disabled by default; Option A: all moving links on layer 1)
  physical = $state<SessionPhysical>(defaultSessionPhysical(MECHANISM_PRESETS[0]!.mechanism.type));
  editingGroundPlate = $state<boolean>(false);

  // Locks (FR-3)
  locks = $state<ParamLocks>(defaultLocks());

  // Display & snapping options
  gridSnap = $state<boolean>(false);
  gridPitchMm = $state<number>(5);
  integerLengthSnap = $state<boolean>(false);
  sampleCount = $state<number>(720);
  tickIntervalDeg = $state<number>(15);
  showJointPaths = $state<boolean>(false);
  ghostCount = $state<number>(0);
  showFootprint = $state<boolean>(true);
  sweepMode = $state<SweepMode>('crank');
  transmissionWarningDeg = $state<number>(40);
  pressureWarningDeg = $state<number>(30);

  // Accessibility / selection / camera sync
  selectedJoint = $state<JointId | null>(null);
  fitViewCounter = $state<number>(0);
  pendingView = $state<{ center: Vec2; zoom: number } | null>(null);
  currentView: { center: Vec2; zoom: number } = { center: [45, 15], zoom: 3.4 };
  canvasSnapshotFn: (() => Promise<Blob | null>) | null = null;

  // v2.4 Catalogue, Custom Builder & Newton Assembly Finder
  catalogueOpen = $state<boolean>(false);
  customBuilderOpen = $state<boolean>(false);
  otherAssemblies = $state<AssemblyModeInfo[]>([]);

  // User-facing transient notice / toast
  notice = $state<Notice | null>(null);
  private noticeTimer: ReturnType<typeof setTimeout> | null = null;
  private noticeSeq = 0;

  // Undo / Redo (FR-5)
  private undoStack = $state<MechanismConfig[]>([]);
  private redoStack = $state<MechanismConfig[]>([]);
  private txStartSnapshot: MechanismConfig | null = null;

  isActuator: boolean = $derived(this.mechanism.type === 'actuatorFourBar');

  actuatorBounds: [number, number] | null = $derived(
    this.mechanism.type === 'actuatorFourBar'
      ? [this.mechanism.params.minLength, this.mechanism.params.maxLength]
      : null,
  );

  // Derived kinematics
  sweep: MechanismSweepResult = $derived(
    sweepMechanism(this.mechanism, {
      numSamples: this.sampleCount,
      mode: this.sweepMode,
    }),
  );

  pose: MechanismPose = $derived(solveMechanismPose(this.mechanism, this.theta));

  poseDerivatives: PoseDerivatives = $derived(
    solvePoseDerivatives(this.mechanism, this.theta, this.pose),
  );

  physicalNormalized: SessionPhysical = $derived(
    normalizePhysicalForMechanism(this.physical, this.mechanism.type),
  );

  posePhysical: PosePhysicalCheck | null = $derived(
    this.physical.enabled
      ? checkPoseInterference(this.mechanism, this.pose, this.physicalNormalized)
      : null,
  );

  physicalReport: PhysicalCycleReport | null = $derived(
    this.physical.enabled
      ? analyzePhysicalCycle(this.mechanism, this.physicalNormalized, { numSamples: 360 })
      : null,
  );

  kinematics: KinematicsSweepResult = $derived(sweepKinematics(this.mechanism, this.sweep));

  kinetics: KineticsSweepResult = $derived(
    evaluateKineticsSweep(this.mechanism, this.sweep, this.kinematics, this.loads, this.rpm),
  );

  diagnostics: MechanismDiagnostics = $derived(
    analyzeMechanism(this.mechanism, this.sweep, {
      transmissionWarningDeg: this.transmissionWarningDeg,
      pressureWarningDeg: this.pressureWarningDeg,
    }),
  );

  groundLength: number = $derived.by(() => {
    const m = this.mechanism;
    if (m.type === 'sliderCrank' || m.type === 'custom') return 0;
    return Math.hypot(m.params.O4[0] - m.params.O2[0], m.params.O4[1] - m.params.O2[1]);
  });

  canUndo: boolean = $derived(this.undoStack.length > 0);
  canRedo: boolean = $derived(this.redoStack.length > 0);

  showNotice(message: string, kind: Notice['kind'] = 'info', durationMs = 3500): void {
    if (this.noticeTimer) clearTimeout(this.noticeTimer);
    this.notice = { id: ++this.noticeSeq, message, kind };
    this.noticeTimer = setTimeout(() => {
      this.notice = null;
      this.noticeTimer = null;
    }, durationMs);
  }

  private pushUndo(snapshot: MechanismConfig): void {
    this.undoStack = [...this.undoStack.slice(-(MAX_HISTORY - 1)), snapshot];
    this.redoStack = [];
  }

  beginTransaction(): void {
    if (!this.txStartSnapshot) {
      this.txStartSnapshot = cloneMechanism(this.mechanism);
    }
  }

  commitTransaction(): void {
    if (this.txStartSnapshot) {
      if (!mechanismsEqual(this.txStartSnapshot, this.mechanism)) {
        this.pushUndo(this.txStartSnapshot);
      }
      this.txStartSnapshot = null;
    }
  }

  private clampLinkLengths(m: MechanismConfig): void {
    if (m.type === 'custom') return;
    m.params.a = Math.max(MIN_LINK_MM, m.params.a);
    if (m.type === 'fourbar') {
      m.params.b = Math.max(MIN_LINK_MM, m.params.b);
      m.params.c = Math.max(MIN_LINK_MM, m.params.c);
    } else if (m.type === 'watt1' || m.type === 'watt2') {
      m.params.b = Math.max(MIN_LINK_MM, m.params.b);
      m.params.c = Math.max(MIN_LINK_MM, m.params.c);
      m.params.e = Math.max(MIN_LINK_MM, m.params.e);
      m.params.f = Math.max(MIN_LINK_MM, m.params.f);
    } else if (m.type === 'stephenson3') {
      m.params.b = Math.max(MIN_LINK_MM, m.params.b);
      m.params.c = Math.max(MIN_LINK_MM, m.params.c);
      m.params.d2 = Math.max(MIN_LINK_MM, m.params.d2);
      m.params.f = Math.max(MIN_LINK_MM, m.params.f);
    } else if (m.type === 'sliderCrank') {
      m.params.b = Math.max(MIN_LINK_MM, m.params.b);
    } else if (m.type === 'invertedSliderCrank') {
      m.params.slotLength = Math.max(MIN_LINK_MM, m.params.slotLength);
    } else if (m.type === 'sixbarSlider') {
      m.params.b = Math.max(MIN_LINK_MM, m.params.b);
      m.params.c = Math.max(MIN_LINK_MM, m.params.c);
      m.params.e = Math.max(MIN_LINK_MM, m.params.e);
    } else if (m.type === 'actuatorFourBar') {
      m.params.b = Math.max(MIN_LINK_MM, m.params.b);
      m.params.c = Math.max(MIN_LINK_MM, m.params.c);
      m.params.minLength = Math.max(MIN_LINK_MM, m.params.minLength);
      m.params.maxLength = Math.max(m.params.minLength + 1, m.params.maxLength);
    }
  }

  updateMechanism(updater: (draft: MechanismConfig) => void, recordHistory = true): void {
    const before = recordHistory && !this.txStartSnapshot ? cloneMechanism(this.mechanism) : null;
    const next = cloneMechanism(this.mechanism);
    updater(next);
    this.clampLinkLengths(next);

    if (mechanismsEqual(this.mechanism, next)) return;

    if (before) {
      this.pushUndo(before);
    }
    this.mechanism = next;
    this.presetId = null;
    if (next.type === 'actuatorFourBar') {
      this.theta = Math.max(next.params.minLength, Math.min(next.params.maxLength, this.theta));
    }
  }

  private ensureAssembledAngle(): void {
    if (this.mechanism.type === 'actuatorFourBar') {
      const { minLength, maxLength } = this.mechanism.params;
      if (this.theta < minLength || this.theta > maxLength) {
        this.theta = 0.5 * (minLength + maxLength);
      }
      const testPose = solveMechanismPose(this.mechanism, this.theta);
      if (!testPose.assembled) {
        const sw = sweepMechanism(this.mechanism, { numSamples: 180, mode: 'crank' });
        for (let i = 0; i < sw.sampleCount; i++) {
          if (sw.assembled[i] === 1) {
            this.theta = sw.thetas[i]!;
            break;
          }
        }
      }
      return;
    }

    if (this.theta > Math.PI * 2 || this.theta < 0) {
      this.theta = degToRad(40);
    }
    const testPose = solveMechanismPose(this.mechanism, this.theta);
    if (!testPose.assembled) {
      const sw = sweepMechanism(this.mechanism, { numSamples: 360, mode: 'crank' });
      for (let i = 0; i < sw.sampleCount; i++) {
        if (sw.assembled[i] === 1) {
          this.theta = sw.thetas[i]!;
          break;
        }
      }
    }
  }

  setMechanismType(type: MechanismType): void {
    if (this.mechanism.type === type) return;
    const presets = getPresetsByType(type);
    const first = presets[0];
    if (!first) return;
    this.commitTransaction();
    this.pushUndo(cloneMechanism(this.mechanism));
    this.mechanism = cloneMechanism(first.mechanism);
    this.presetId = first.id;
    this.selectedJoint = null;
    this.otherAssemblies = [];
    this.ensureAssembledAngle();
    this.requestFitView();
  }

  loadPreset(id: string): void {
    const preset = getMechanismPresetById(id);
    if (!preset) return;
    this.commitTransaction();
    this.pushUndo(cloneMechanism(this.mechanism));
    this.mechanism = cloneMechanism(preset.mechanism);
    this.presetId = preset.id;
    this.selectedJoint = null;
    this.otherAssemblies = [];
    this.ensureAssembledAngle();
    this.requestFitView();
  }

  findOtherAssemblies(): AssemblyModeInfo[] {
    const curJoints = this.pose.assembled ? this.pose.joints : undefined;
    const modes = solveMechanismOtherAssemblies(this.mechanism, this.theta, curJoints);
    this.otherAssemblies = modes;
    if (modes.length === 0) {
      this.showNotice('No assembled modes found at this crank angle', 'warning');
    } else {
      this.showNotice(`Found ${modes.length} distinct assembly mode${modes.length === 1 ? '' : 's'}`, 'info');
    }
    return modes;
  }

  applyAssemblyMode(mode: AssemblyModeInfo): void {
    const m = this.mechanism;
    if (
      m.type !== 'stephenson2A' &&
      m.type !== 'stephenson2B' &&
      m.type !== 'stephenson3B' &&
      m.type !== 'custom'
    ) {
      return;
    }
    const seed: Record<string, Vec2> = {};
    for (const [k, v] of Object.entries(mode.joints)) {
      seed[k] = [v[0], v[1]];
    }
    this.commitTransaction();
    this.updateMechanism((d) => {
      if (
        d.type === 'stephenson2A' ||
        d.type === 'stephenson2B' ||
        d.type === 'stephenson3B' ||
        d.type === 'custom'
      ) {
        d.params.assemblySeed = seed;
        if (d.type !== 'custom') {
          d.params.theta0 = this.theta;
        }
      }
    });
    this.showNotice(`Switched to assembly mode #${mode.id + 1}`, 'success');
  }

  applyCustomMechanism(
    name: string,
    graph: MechanismGraph,
    assemblySeed?: Record<string, Vec2>,
  ): void {
    this.commitTransaction();
    this.pushUndo(cloneMechanism(this.mechanism));
    this.mechanism = {
      type: 'custom',
      params: {
        name,
        graph: JSON.parse(JSON.stringify(graph)) as MechanismGraph,
        ...(assemblySeed
          ? { assemblySeed: JSON.parse(JSON.stringify(assemblySeed)) as Record<string, Vec2> }
          : {}),
      },
    };
    this.presetId = null;
    this.selectedJoint = null;
    this.otherAssemblies = [];
    this.customBuilderOpen = false;
    this.mode = 'forward';
    this.ensureAssembledAngle();
    this.requestFitView();
    this.showNotice(`Compiled and loaded "${name}"`, 'success');
  }

  setMode(nextMode: 'forward' | 'inverse'): void {
    this.mode = nextMode;
    if (nextMode === 'inverse') {
      void inverse.ensureAtlasLoaded();
    }
  }

  loadMechanismFromSynthesis(mech: MechanismConfig): void {
    this.commitTransaction();
    this.pushUndo(cloneMechanism(this.mechanism));
    this.mechanism = cloneMechanism(mech);
    this.presetId = null;
    this.selectedJoint = null;
    this.showTargetReference = true;
    this.mode = 'forward';
    this.ensureAssembledAngle();
    this.requestFitView();
    const label = TYPE_DISPLAY_NAMES[mech.type];
    this.showNotice(`Loaded synthesized ${label} into Forward mode`, 'success');
  }

  loadFourBarFromSynthesis(params: FourBarParams): void {
    this.loadMechanismFromSynthesis({ type: 'fourbar', params });
  }

  toSessionDocument(): SessionDocument {
    return serializeSession(
      this.mechanism,
      this.unit,
      this.currentView,
      inverse.toSessionTarget(),
      inverse.toSessionConstraints(),
      this.loads,
      {
        rpm: this.rpm,
        showVelocityVectors: this.showVelocityVectors,
        velocityScale: this.velocityScale,
        selectedSeries: this.selectedPlotSeries,
      },
      this.physical.enabled ? this.physicalNormalized : undefined,
    );
  }

  loadSession(doc: SessionDocument, recordUndo = true): void {
    this.commitTransaction();
    if (recordUndo) {
      this.pushUndo(cloneMechanism(this.mechanism));
    }
    this.mechanism = cloneMechanism(sessionToMechanism(doc));
    this.unit = doc.units;
    this.presetId = null;
    this.selectedJoint = null;
    this.editingGroundPlate = false;
    this.loads = doc.loads ? JSON.parse(JSON.stringify(doc.loads)) : defaultSessionLoads();
    this.physical = doc.physical
      ? normalizePhysicalForMechanism(JSON.parse(JSON.stringify(doc.physical)), this.mechanism.type)
      : defaultSessionPhysical(this.mechanism.type);
    if (doc.analysis) {
      this.rpm = doc.analysis.rpm;
      if (doc.analysis.showVelocityVectors !== undefined) {
        this.showVelocityVectors = doc.analysis.showVelocityVectors;
      }
      if (doc.analysis.velocityScale !== undefined) {
        this.velocityScale = doc.analysis.velocityScale;
      }
      if (doc.analysis.selectedSeries && doc.analysis.selectedSeries.length > 0) {
        this.selectedPlotSeries = [...doc.analysis.selectedSeries];
      }
    }
    inverse.loadFromSession(doc.target, doc.constraints);
    this.ensureAssembledAngle();
    if (doc.view) {
      this.pendingView = { center: [doc.view.center[0], doc.view.center[1]], zoom: doc.view.zoom };
    } else {
      this.requestFitView();
    }
  }

  setPhysicalEnabled(enabled: boolean): void {
    this.physical = normalizePhysicalForMechanism(
      { ...this.physical, enabled },
      this.mechanism.type,
    );
    if (!enabled) this.editingGroundPlate = false;
  }

  updatePhysical(mutator: (p: SessionPhysical) => void): void {
    const next: SessionPhysical = JSON.parse(JSON.stringify(this.physicalNormalized));
    mutator(next);
    this.physical = next;
  }

  applyAssignedLayers(layers: Partial<Record<MovingLinkId, number>>, enablePhysical = true): void {
    this.updatePhysical((p) => {
      if (enablePhysical) p.enabled = true;
      p.links = p.links ?? {};
      for (const [k, layer] of Object.entries(layers)) {
        if (layer === undefined) continue;
        const lid = k as MovingLinkId;
        p.links[lid] = { ...(p.links[lid] ?? { layer: 1 }), layer };
      }
    });
  }

  autoAssignPhysicalLayers(): void {
    const res = autoAssignLayers(this.mechanism, this.physicalNormalized);
    this.applyAssignedLayers(res.layers, true);
    this.showNotice(
      `Auto-assigned links across ${res.layerCount} layer${res.layerCount === 1 ? '' : 's'}`,
      'success',
    );
  }

  applyEstimatedInertias(): void {
    const estimated = estimateLinkMassProperties(this.mechanism, this.physicalNormalized);
    this.loads = {
      ...this.loads,
      inertiaEnabled: true,
      linkInertias: {
        ...this.loads.linkInertias,
        ...estimated,
      },
    };
    this.showNotice(
      `Estimated mass & inertia for ${Object.keys(estimated).length} links from physical outlines`,
      'success',
    );
  }

  addGroundPlateVertex(pt: Vec2): void {
    this.updatePhysical((p) => {
      p.enabled = true;
      const cur = p.groundPlate ? [...p.groundPlate] : [];
      cur.push([pt[0], pt[1]]);
      p.groundPlate = cur;
    });
  }

  clearGroundPlate(): void {
    this.updatePhysical((p) => {
      p.groundPlate = null;
    });
    this.editingGroundPlate = false;
  }

  undo(): void {
    this.commitTransaction();
    if (this.undoStack.length === 0) return;
    const prev = this.undoStack[this.undoStack.length - 1]!;
    this.redoStack = [...this.redoStack, cloneMechanism(this.mechanism)];
    this.undoStack = this.undoStack.slice(0, -1);
    this.mechanism = cloneMechanism(prev);
    this.presetId = null;
    this.ensureAssembledAngle();
  }

  redo(): void {
    this.commitTransaction();
    if (this.redoStack.length === 0) return;
    const next = this.redoStack[this.redoStack.length - 1]!;
    this.undoStack = [...this.undoStack, cloneMechanism(this.mechanism)];
    this.redoStack = this.redoStack.slice(0, -1);
    this.mechanism = cloneMechanism(next);
    this.presetId = null;
    this.ensureAssembledAngle();
  }

  toggleLock(key: LockKey): void {
    this.locks = { ...this.locks, [key]: !this.locks[key] };
  }

  setBranch(dyadIndex: 0 | 1, val: Branch): void {
    this.updateMechanism((m) => {
      if (m.type === 'fourbar' || m.type === 'sliderCrank') {
        if (dyadIndex === 0) m.params.branch = val;
      } else if (
        m.type !== 'invertedSliderCrank' &&
        m.type !== 'stephenson2A' &&
        m.type !== 'stephenson2B' &&
        m.type !== 'stephenson3B' &&
        m.type !== 'custom'
      ) {
        m.params.branches[dyadIndex] = val;
      }
    });
  }

  setThetaRad(rad: number): void {
    if (this.mechanism.type === 'actuatorFourBar') {
      this.setStrokeMm(rad);
      return;
    }
    this.theta = normalizeAngleRad(rad);
  }

  setStrokeMm(mm: number): void {
    if (this.mechanism.type === 'actuatorFourBar') {
      const { minLength, maxLength } = this.mechanism.params;
      this.theta = Math.max(minLength, Math.min(maxLength, mm));
    }
  }

  stepCrankDeg(deltaDeg: number): void {
    this.playing = false;
    if (this.mechanism.type === 'actuatorFourBar') {
      this.setStrokeMm(this.theta + deltaDeg);
      return;
    }
    this.theta = normalizeAngleRad(this.theta + degToRad(deltaDeg));
  }

  advancePlayback(dtSec: number): void {
    if (this.mechanism.type === 'actuatorFourBar') {
      const { minLength, maxLength } = this.mechanism.params;
      const stroke = Math.max(1, maxLength - minLength);
      const speedMmS = (Math.abs(this.rpm) / 60) * 2 * stroke;
      let next = this.theta + this.actuatorDirection * speedMmS * dtSec;
      if (next >= maxLength) {
        next = maxLength;
        this.actuatorDirection = -1;
      } else if (next <= minLength) {
        next = minLength;
        this.actuatorDirection = 1;
      }
      this.theta = next;
      return;
    }
    const omega = (this.rpm * Math.PI * 2) / 60;
    this.theta = normalizeAngleRad(this.theta + omega * dtSec);
  }

  togglePlay(): void {
    this.playing = !this.playing;
  }

  toggleTheme(): void {
    this.theme = this.theme === 'light' ? 'dark' : 'light';
  }

  requestFitView(): void {
    this.fitViewCounter += 1;
  }

  private snapCoord(v: number): number {
    if (!this.gridSnap) return v;
    const pitch = Math.max(0.5, this.gridPitchMm);
    return Math.round(v / pitch) * pitch;
  }

  private snapLen(v: number): number {
    if (!this.integerLengthSnap) return v;
    return Math.max(MIN_LINK_MM, Math.round(v));
  }

  private projectLocal(j1: Vec2, j2: Vec2, x: number, y: number): Vec2 | null {
    const len = Math.hypot(j2[0] - j1[0], j2[1] - j1[1]);
    if (len < 1e-6) return null;
    const ex = (j2[0] - j1[0]) / len;
    const ey = (j2[1] - j1[1]) / len;
    const rx = x - j1[0];
    const ry = y - j1[1];
    let u = rx * ex + ry * ey;
    let v = -rx * ey + ry * ex;
    if (this.integerLengthSnap) {
      u = Math.round(u);
      v = Math.round(v);
    }
    return [u, v];
  }

  /**
   * FR-1: Drag any joint or trace point on the canvas across all supported mechanisms.
   */
  dragJointTo(joint: JointId, worldX: number, worldY: number): void {
    const x = this.snapCoord(worldX);
    const y = this.snapCoord(worldY);
    const curPose = this.pose;
    const m = this.mechanism;

    if (m.type === 'custom') {
      this.updateMechanism((d) => {
        if (d.type !== 'custom') return;
        const gj = d.params.graph.joints.find((j) => j.id === joint && j.ground);
        if (gj) {
          gj.pos = [x, y];
        }
      });
      return;
    }

    if (joint === 'O2') {
      if (this.locks.O2) return;
      this.updateMechanism((d) => {
        if (d.type !== 'custom') d.params.O2 = [x, y];
      });
      return;
    }

    if (joint === 'O4') {
      if (m.type === 'sliderCrank' || this.locks.O4) return;
      this.updateMechanism((d) => {
        if (d.type !== 'sliderCrank' && d.type !== 'custom') d.params.O4 = [x, y];
      });
      return;
    }

    if (joint === 'O6') {
      if (
        (m.type !== 'watt2' &&
          m.type !== 'watt2Ternary' &&
          m.type !== 'stephenson3' &&
          m.type !== 'stephenson3B' &&
          m.type !== 'actuatorFourBar') ||
        this.locks.O6
      ) {
        return;
      }
      this.updateMechanism((d) => {
        if (
          d.type === 'watt2' ||
          d.type === 'watt2Ternary' ||
          d.type === 'stephenson3' ||
          d.type === 'stephenson3B' ||
          d.type === 'actuatorFourBar'
        ) {
          d.params.O6 = [x, y];
        }
      });
      return;
    }

    if (joint === 'A') {
      if (m.type === 'actuatorFourBar') {
        const len = Math.hypot(x - m.params.O2[0], y - m.params.O2[1]);
        this.setStrokeMm(len);
        return;
      }
      if (
        m.type === 'watt1Ternary' ||
        m.type === 'watt2Ternary' ||
        m.type === 'stephenson2B' ||
        m.type === 'stephenson3B'
      ) {
        return;
      }
      const dx = x - m.params.O2[0];
      const dy = y - m.params.O2[1];
      const dist = Math.hypot(dx, dy);
      if (dist < MIN_LINK_MM) return;

      const newTheta = normalizeAngleRad(Math.atan2(dy, dx));
      this.theta = newTheta;

      if (!this.locks.a) {
        const newA = this.snapLen(dist);
        const newAx = m.params.O2[0] + newA * Math.cos(newTheta);
        const newAy = m.params.O2[1] + newA * Math.sin(newTheta);
        const bPt = curPose.joints['B'];
        this.updateMechanism((d) => {
          if (d.type === 'custom') return;
          d.params.a = newA;
          if (
            d.type !== 'invertedSliderCrank' &&
            bPt &&
            Number.isFinite(bPt[0]) &&
            !this.locks.b
          ) {
            d.params.b = this.snapLen(Math.hypot(bPt[0] - newAx, bPt[1] - newAy));
          }
        });
      }
      return;
    }

    if (joint === 'B') {
      if (m.type === 'sliderCrank') {
        // Dragging slider B moves the guide line origin perpendicularly
        this.updateMechanism((d) => {
          if (d.type === 'sliderCrank') {
            d.params.guideOrigin = [x, y];
          }
        });
        return;
      }
      if (m.type === 'invertedSliderCrank') {
        const len = this.snapLen(Math.hypot(x - m.params.O4[0], y - m.params.O4[1]));
        this.updateMechanism((d) => {
          if (d.type === 'invertedSliderCrank') d.params.slotLength = len;
        });
        return;
      }
      const aPt = curPose.joints['A'];
      const bPt = curPose.joints['B'];
      if (!aPt || !bPt || !Number.isFinite(bPt[0])) return;
      if (this.locks.b && this.locks.c) return;

      const ax = aPt[0];
      const ay = aPt[1];
      const rPivot = m.type === 'actuatorFourBar' ? m.params.O6 : m.params.O4;
      const o4x = rPivot[0];
      const o4y = rPivot[1];

      let targetX = x;
      let targetY = y;
      if (this.locks.b && !this.locks.c) {
        const ang = Math.atan2(y - ay, x - ax);
        targetX = ax + m.params.b * Math.cos(ang);
        targetY = ay + m.params.b * Math.sin(ang);
      } else if (this.locks.c && !this.locks.b) {
        const ang = Math.atan2(y - o4y, x - o4x);
        targetX = o4x + m.params.c * Math.cos(ang);
        targetY = o4y + m.params.c * Math.sin(ang);
      }

      const newB = this.locks.b ? m.params.b : this.snapLen(Math.hypot(targetX - ax, targetY - ay));
      const newC = this.locks.c
        ? m.params.c
        : this.snapLen(Math.hypot(targetX - o4x, targetY - o4y));
      const cross = (o4x - ax) * (targetY - ay) - (o4y - ay) * (targetX - ax);
      const branch: Branch = cross >= 0 ? 1 : -1;

      this.updateMechanism((d) => {
        if (
          d.type === 'sliderCrank' ||
          d.type === 'invertedSliderCrank' ||
          d.type === 'custom'
        ) {
          return;
        }
        d.params.b = newB;
        d.params.c = newC;
        if (d.type === 'fourbar') d.params.branch = branch;
        else if (d.type === 'actuatorFourBar') d.params.branches[1] = branch;
        else if (
          d.type !== 'stephenson2A' &&
          d.type !== 'stephenson2B' &&
          d.type !== 'stephenson3B'
        ) {
          d.params.branches[0] = branch;
        }
      });
      return;
    }

    // Ternary rocker point E (on O4->B for Watt I, Watt II, 6-bar slider)
    if (joint === 'E' && (m.type === 'watt2' || m.type === 'watt1' || m.type === 'sixbarSlider')) {
      if (this.locks.E) return;
      const o4 = curPose.joints['O4'];
      const b = curPose.joints['B'];
      if (!o4 || !b || !Number.isFinite(b[0])) return;
      const local = this.projectLocal(o4, b, x, y);
      if (!local) return;
      this.updateMechanism((d) => {
        if (d.type === 'watt2' || d.type === 'watt1' || d.type === 'sixbarSlider') {
          d.params.E = local;
        }
      });
      return;
    }

    // Coupler drive point C (on A->B for Stephenson III and Watt I)
    if (joint === 'C' && (m.type === 'stephenson3' || m.type === 'watt1')) {
      if (this.locks.C) return;
      const a = curPose.joints['A'];
      const b = curPose.joints['B'];
      if (!a || !b || !Number.isFinite(b[0])) return;
      const local = this.projectLocal(a, b, x, y);
      if (!local) return;
      this.updateMechanism((d) => {
        if (d.type === 'stephenson3' || d.type === 'watt1') d.params.C = local;
      });
      return;
    }

    // 6-bar slider block F
    if (joint === 'F' && m.type === 'sixbarSlider') {
      this.updateMechanism((d) => {
        if (d.type === 'sixbarSlider') d.params.guideOrigin = [x, y];
      });
      return;
    }

    // Loop 2 dyad output joint: F (Watt I / Watt II) or D (Stephenson III)
    if (
      (joint === 'F' && (m.type === 'watt2' || m.type === 'watt1')) ||
      (joint === 'D' && m.type === 'stephenson3')
    ) {
      const isSteph = m.type === 'stephenson3';
      const len1Locked = isSteph ? this.locks.d2 : this.locks.e;
      const len2Locked = this.locks.f;
      if (len1Locked && len2Locked) return;

      const drvPt = curPose.joints[m.type === 'watt2' ? 'E' : 'C'];
      const piv2Pt = curPose.joints[m.type === 'watt1' ? 'E' : 'O6'];
      if (!drvPt || !piv2Pt || !Number.isFinite(drvPt[0]) || !Number.isFinite(piv2Pt[0])) return;

      const curL1 = isSteph ? m.params.d2 : m.params.e;
      const curL2 = m.params.f;

      let targetX = x;
      let targetY = y;
      if (len1Locked && !len2Locked) {
        const ang = Math.atan2(y - drvPt[1], x - drvPt[0]);
        targetX = drvPt[0] + curL1 * Math.cos(ang);
        targetY = drvPt[1] + curL1 * Math.sin(ang);
      } else if (len2Locked && !len1Locked) {
        const ang = Math.atan2(y - piv2Pt[1], x - piv2Pt[0]);
        targetX = piv2Pt[0] + curL2 * Math.cos(ang);
        targetY = piv2Pt[1] + curL2 * Math.sin(ang);
      }

      const newL1 = len1Locked
        ? curL1
        : this.snapLen(Math.hypot(targetX - drvPt[0], targetY - drvPt[1]));
      const newL2 = len2Locked
        ? curL2
        : this.snapLen(Math.hypot(targetX - piv2Pt[0], targetY - piv2Pt[1]));
      const cross =
        (piv2Pt[0] - drvPt[0]) * (targetY - drvPt[1]) -
        (piv2Pt[1] - drvPt[1]) * (targetX - drvPt[0]);
      const branch2: Branch = cross >= 0 ? 1 : -1;

      this.updateMechanism((d) => {
        if (d.type === 'watt2' || d.type === 'watt1') {
          d.params.e = newL1;
          d.params.f = newL2;
          d.params.branches[1] = branch2;
        } else if (d.type === 'stephenson3') {
          d.params.d2 = newL1;
          d.params.f = newL2;
          d.params.branches[1] = branch2;
        }
      });
      return;
    }

    // Trace point P
    if (joint === 'P') {
      if (this.locks.P || !curPose.assembled) return;
      const [f1, f2]: [string, string] =
        m.type === 'fourbar' || m.type === 'sliderCrank' || m.type === 'actuatorFourBar'
          ? ['A', 'B']
          : m.type === 'watt2' || m.type === 'sixbarSlider'
            ? ['E', 'F']
            : m.type === 'watt1'
              ? ['C', 'F']
              : m.type === 'invertedSliderCrank'
                ? ['O4', 'B']
                : ['C', 'D'];
      const p1 = curPose.joints[f1];
      const p2 = curPose.joints[f2];
      if (!p1 || !p2 || !Number.isFinite(p1[0]) || !Number.isFinite(p2[0])) return;
      const local = this.projectLocal(p1, p2, x, y);
      if (!local) return;
      this.updateMechanism((d) => {
        if (d.type !== 'custom') d.params.P = local;
      });
    }
  }
}

export const studio = new StudioStore();
inverse.sessionLoadsProvider = () => JSON.parse(JSON.stringify(studio.loads));
inverse.sessionRpmProvider = () => studio.rpm;
inverse.sessionPhysicalProvider = () =>
  studio.physical.enabled ? JSON.parse(JSON.stringify(studio.physicalNormalized)) : null;
