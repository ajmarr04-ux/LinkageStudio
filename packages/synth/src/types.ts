import type {
  Bounds2D,
  FourBarParams,
  MechanismType,
  TargetPath,
  Vec2,
} from '@linkage-studio/core';

export type EffortPreset = 'quick' | 'normal' | 'thorough';

export const EFFORT_BUDGET_MS: Record<EffortPreset, number> = {
  quick: 5_000,
  normal: 30_000,
  thorough: 120_000,
};

export interface SynthesisConstraints {
  /** Hard: crank rotates 360° continuously on one branch (default true) */
  fullRotation: boolean;
  /** Hard: minimum link length in mm (default 2) */
  minLinkLength: number;
  /** Hard: optional maximum link length & coupler offset |P| in mm */
  maxLinkLength: number | null;
  /** Soft: maximum ratio longest/shortest link (default 20) */
  maxLengthRatio: number;
  /** Soft: minimum transmission angle in degrees (default 30) */
  minTransmissionAngleDeg: number;
  /** Hard: optional mechanism bounding box (all joints over full cycle) */
  boundingBox: Bounds2D | null;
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
  params: FourBarParams;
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
}

export interface SynthesisProgress {
  stage: 'atlas' | 'search' | 'polish' | 'done';
  progress: number; // 0..1
  elapsedMs: number;
  evaluations: number;
  bestRmsMm: number | null;
  bestFeasible: boolean;
  candidates: SynthesisCandidate[];
}

export interface SearchBounds {
  /** Lower bounds for 9D vector [O2x, O2y, O4x, O4y, a, b, c, Pu, Pv] */
  min: Float64Array;
  /** Upper bounds for 9D vector */
  max: Float64Array;
}

export function defaultSynthesisConstraints(): SynthesisConstraints {
  return {
    fullRotation: true,
    minLinkLength: 2,
    maxLinkLength: null,
    maxLengthRatio: 20,
    minTransmissionAngleDeg: 30,
    boundingBox: null,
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
