export type Vec2 = [number, number];
export type Branch = 1 | -1;
export type Unit = 'mm' | 'in';
export type MechanismType = 'fourbar' | 'watt2' | 'stephenson3';

export interface FourBarParams {
  O2: Vec2;
  O4: Vec2;
  /** Crank length |O2A| in mm */
  a: number;
  /** Coupler length |AB| in mm */
  b: number;
  /** Rocker length |O4B| in mm */
  c: number;
  /** Trace point P in coupler local frame (u along A->B, v perpendicular CCW) in mm */
  P: Vec2;
  /** Assembly mode branch (+1 or -1) for dyad (A, O4) -> B */
  branch: Branch;
  /** Crank phase offset theta0 in radians */
  theta0: number;
}

export type SolveStep =
  | {
      kind: 'crank';
      pivot: string;
      out: string;
      length: number;
    }
  | {
      kind: 'dyad';
      j1: string;
      j2: string;
      L1: number;
      L2: number;
      branch: Branch;
      out: string;
    }
  | {
      kind: 'rigid';
      j1: string;
      j2: string;
      u: number;
      v: number;
      out: string;
    };

export interface SolvePlan {
  mechanismType: MechanismType;
  groundJoints: Record<string, Vec2>;
  steps: SolveStep[];
  traceJoint: string;
}

export interface FourBarPose {
  theta: number;
  assembled: boolean;
  O2: Vec2;
  O4: Vec2;
  A: Vec2;
  B: Vec2;
  P: Vec2;
  /** Transmission angle mu in radians (angle at joint B between coupler AB and rocker O4B) */
  mu: number;
  /** Dyad altitude h in mm (0 at limit/toggle positions) */
  h: number;
  branch: Branch;
}

export type SweepMode = 'crank' | 'circuit';

export interface SweepOptions {
  numSamples?: number;
  mode?: SweepMode;
}

export interface SweepResult {
  sampleCount: number;
  mode: SweepMode;
  /** Crank angles in radians */
  thetas: Float64Array;
  /** Trace point P coordinates */
  px: Float64Array;
  py: Float64Array;
  /** Crank tip A coordinates */
  ax: Float64Array;
  ay: Float64Array;
  /** Rocker tip B coordinates */
  bx: Float64Array;
  by: Float64Array;
  /** Transmission angle mu in radians */
  mu: Float64Array;
  /** 1 if assembled, 0 if unassembled */
  assembled: Uint8Array;
  /** Branch (+1 or -1) used at each sample */
  branches: Int8Array;
  /** Whether the sweep represents a single closed continuous circuit */
  isClosedCircuit: boolean;
}

export type GrashofClass =
  | 'crank-rocker'
  | 'double-crank'
  | 'double-rocker'
  | 'change-point'
  | 'non-Grashof';

export interface GrashofInfo {
  classification: GrashofClass;
  /** Ground link length d = |O4 - O2| */
  d: number;
  s: number;
  l: number;
  p: number;
  q: number;
  /** (p + q) - (s + l); >= 0 for Grashof */
  margin: number;
  shortestLink: 'ground' | 'crank' | 'coupler' | 'rocker';
  crankCanRotateFully: boolean;
}

export interface DeadPoint {
  /** Crank angle in radians in [0, 2*pi) */
  theta: number;
  /** 'extended' when d(A, O4) = b + c, 'folded' when d(A, O4) = |b - c| */
  kind: 'extended' | 'folded';
}

export interface AngleRange {
  start: number;
  end: number;
}

export interface Bounds2D {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  width: number;
  height: number;
}

export interface FourBarDiagnostics {
  grashof: GrashofInfo;
  fullRotation: boolean;
  transmissionAngle: {
    min: number;
    max: number;
    minTheta: number;
    maxTheta: number;
    thresholdRad: number;
    warning: boolean;
  };
  deadPoints: DeadPoint[];
  unassembledRanges: AngleRange[];
  curveStats: {
    bounds: Bounds2D | null;
    arcLength: number;
    peakSpeed: number;
    peakSpeedTheta: number;
    assembledFraction: number;
  };
  footprint: Bounds2D | null;
}

export interface FourBarPreset {
  id: string;
  name: string;
  description: string;
  params: FourBarParams;
}

export interface SessionDocument {
  schema: 'linkage-studio/1';
  units: Unit;
  mechanism: {
    type: MechanismType;
    params: {
      O2: Vec2;
      O4: Vec2;
      a: number;
      b: number;
      c: number;
      P: Vec2;
    };
    branches: Branch[];
    theta0: number;
  };
  view?: {
    center: Vec2;
    zoom: number;
  };
}
