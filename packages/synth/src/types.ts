import type {
  Bounds2D,
  CrankDirection,
  ExactSynthesisDefects,
  FourBarParams,
  GroundPivotId,
  MechanismConfig,
  MechanismType,
  MovingLinkId,
  PivotConstraint,
  SessionLoads,
  SessionPhysical,
  TargetPath,
  Vec2,
} from '@linkage-studio/core';

export type EffortPreset = 'quick' | 'normal' | 'thorough';

export const EFFORT_BUDGET_MS: Record<EffortPreset, number> = {
  quick: 5_000,
  normal: 30_000,
  thorough: 120_000,
};

/** Iterative Newton-triad types cost ~5x more per evaluation than closed-form dyads. */
export const ITERATIVE_EFFORT_MULTIPLIER = 5;

export function isIterativeMechanismType(type: MechanismType): boolean {
  return type === 'stephenson2A' || type === 'stephenson2B' || type === 'stephenson3B';
}

/**
 * Estimate expected synthesis run time (ms) for a set of mechanism types and effort preset,
 * accounting for iterative Newton-triad evaluation overhead.
 */
export function estimateSynthesisDurationMs(
  types: readonly MechanismType[],
  effort: EffortPreset,
): number {
  const base = EFFORT_BUDGET_MS[effort];
  if (types.length === 0) return base;
  const hasIterative = types.some((t) => isIterativeMechanismType(t));
  return hasIterative ? base * ITERATIVE_EFFORT_MULTIPLIER : base;
}

export interface SynthesisConstraints {
  /** Hard: crank rotates 360° continuously on one branch (default true) */
  fullRotation: boolean;
  /** Hard: required crank rotation direction ('either' | 'ccw' | 'cw') */
  crankDirection: CrankDirection;
  /** Hard: minimum link length in mm (default 2) */
  minLinkLength: number;
  /** Hard: optional maximum link length & rigid offsets in mm */
  maxLinkLength: number | null;
  /** Soft: maximum ratio longest/shortest link (default 20) */
  maxLengthRatio: number;
  /** Minimum transmission angle in degrees (default 30) */
  minTransmissionAngleDeg: number;
  /** If true, minTransmissionAngleDeg is enforced as a hard constraint across all loops */
  minTransmissionAngleHard: boolean;
  /** Optional max pressure angle for prismatic sliders in degrees (default 30) */
  maxPressureAngleDeg?: number;
  /** Optional catalogue actuator stroke bounds [lMin, lMax] in mm */
  actuatorBoundsMm?: [number, number] | null;
  /** Hard: optional mechanism bounding box (all joints over full cycle) */
  boundingBox: Bounds2D | null;
  /** If true, timing pins are enforced as hard tolerance constraints; otherwise soft penalty */
  timingHard: boolean;
  /** Tolerance for timing pin match in mm (default 0.5) */
  timingToleranceMm: number;
  /** If true, crank phase offset theta0 is locked to theta0Deg */
  lockTheta0: boolean;
  /** Locked crank phase offset in degrees (used when lockTheta0 = true) */
  theta0Deg: number;
  /** Hard tolerance for ordered precision points in mm (default 0.05) */
  precisionToleranceMm: number;
  /** Hard: optional per-ground-pivot region or exact fixed point (O2, O4, O6) */
  pivotConstraints: Partial<Record<GroundPivotId, PivotConstraint>>;
  /** Soft: optional maximum peak input torque magnitude in N·m (null = disabled) */
  maxPeakTorqueNm?: number | null;
  /** Soft: optional maximum peak trace-point acceleration in mm/s² (null = disabled) */
  maxPeakAccelMmS2?: number | null;
  /** Hard: require no same-layer interference / pin pass-through (with auto-layered stack) */
  noInterference?: boolean;
  /** Hard: minimum clearance between same-layer outlines in mm (null = disabled) */
  minClearanceMm?: number | null;
}

export interface ConstraintWarning {
  code: string;
  message: string;
}

export interface CandidateCognate {
  params: FourBarParams;
  feasible: boolean;
  violations: string[];
  minTransmissionAngleDeg: number;
  footprint: Bounds2D;
}

export interface SynthesisCandidate {
  id: string;
  mechanismType: MechanismType;
  mechanism: MechanismConfig;
  params: MechanismConfig['params'];
  feasible: boolean;
  totalViolation: number;
  rmsMm: number;
  maxMm: number;
  rmsPercent: number;
  minTransmissionAngleDeg: number;
  lengthRatio: number;
  footprint: Bounds2D;
  softViolations: string[];
  /** Per-target-point deviations (mm) for canvas error coloring */
  deviations: number[];
  /** Applied target scale if placement.scale === 'free' */
  matchedScale: number;
  /** Recovered or locked crank phase offset theta0 in radians */
  theta0Rad: number;
  /** Max timing pin deviation in mm (when timing pins are active) */
  timingMaxMm?: number;
  /** Max precision point deviation in mm (when precision points are active) */
  precisionMaxMm?: number;
  /** Peak |T_in| in N·m (when dynamic constraints are active) */
  peakTorqueNm?: number;
  /** Peak trace-point acceleration in mm/s² (when dynamic constraints are active) */
  peakAccelMmS2?: number;
  /** Minimum stacking layers required by graph colouring (when physical geometry / constraints active) */
  layersRequired?: number;
  /** Auto-assigned moving link layers */
  assignedLayers?: Partial<Record<MovingLinkId, number>>;
  /** Minimum physical clearance over the cycle in mm */
  minClearanceMm?: number;
  /** Exact synthesis defect report (for 2-5 point exact/hybrid synthesis) */
  exactDefects?: ExactSynthesisDefects;
  /** Which synthesis method produced this candidate */
  synthesisMethod?: 'global' | 'exact' | 'hybrid-exact';
  cognates?: CandidateCognate[];
}

export interface SynthesisOptions {
  effort: EffortPreset;
  /** Optional override time budget in ms */
  timeBudgetMs?: number;
  /** Optional evaluation cap per island */
  maxEvaluations?: number;
  /** Deterministic RNG seed */
  seed: number;
  /** Number of parallel islands (browser workers) */
  workerCount?: number;
  /** Selected mechanism types to synthesize */
  mechanismTypes?: MechanismType[];
  /** Session loads used when dynamic soft constraints are active */
  loads?: SessionLoads;
  /** Crank speed in rpm used when dynamic soft constraints are active */
  rpm?: number;
  /** Physical geometry settings used when physical constraints or envelope checks are active */
  physical?: SessionPhysical | null;
}

export interface SynthesisProgress {
  stage: 'atlas' | 'search' | 'polish' | 'done';
  /** Optional human-readable sub-stage detail (e.g. open-atlas Tier 1 / Tier 2) */
  stageDetail?: string;
  progress: number; // 0..1
  elapsedMs: number;
  evaluations: number;
  bestRmsMm: number | null;
  bestFeasible: boolean;
  candidates: SynthesisCandidate[];
}

export interface SearchBounds {
  /** Lower bounds for D-dimensional vector (9 for 4-bar, 15 for Watt II / Stephenson III) */
  min: Float64Array;
  /** Upper bounds for D-dimensional vector */
  max: Float64Array;
}

export function defaultSynthesisConstraints(): SynthesisConstraints {
  return {
    fullRotation: true,
    crankDirection: 'either',
    minLinkLength: 2,
    maxLinkLength: null,
    maxLengthRatio: 20,
    minTransmissionAngleDeg: 30,
    minTransmissionAngleHard: false,
    boundingBox: null,
    timingHard: true,
    timingToleranceMm: 0.5,
    lockTheta0: false,
    theta0Deg: 0,
    precisionToleranceMm: 0.05,
    pivotConstraints: {},
    maxPeakTorqueNm: null,
    maxPeakAccelMmS2: null,
    noInterference: false,
    minClearanceMm: null,
  };
}

export function boundsToTuple(b: Bounds2D | null): [Vec2, Vec2] | null {
  if (!b) return null;
  return [
    [b.minX, b.minY],
    [b.maxX, b.maxY],
  ];
}

export function tupleToBounds(t: [Vec2, Vec2] | null | undefined): Bounds2D | null {
  if (!t) return null;
  const minX = Math.min(t[0][0], t[1][0]);
  const maxX = Math.max(t[0][0], t[1][0]);
  const minY = Math.min(t[0][1], t[1][1]);
  const maxY = Math.max(t[0][1], t[1][1]);
  return {
    minX,
    maxX,
    minY,
    maxY,
    width: maxX - minX,
    height: maxY - minY,
  };
}

export type SynthesisTargetInput = TargetPath;
