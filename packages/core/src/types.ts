export type Vec2 = [number, number];
export type Branch = 1 | -1;
export type Unit = 'mm' | 'in';
export type MechanismType = 'fourbar' | 'watt2' | 'stephenson3';
export type MechanismJointId = 'O2' | 'O4' | 'O6' | 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'P';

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

export interface Watt2Params {
  O2: Vec2;
  O4: Vec2;
  O6: Vec2;
  /** Loop 1 crank length |O2A| in mm */
  a: number;
  /** Loop 1 coupler length |AB| in mm */
  b: number;
  /** Loop 1 rocker length |O4B| in mm */
  c: number;
  /** Ternary rocker pivot E in local frame O4->B (u along O4->B, v perp CCW) in mm */
  E: Vec2;
  /** Loop 2 coupler length |EF| in mm */
  e: number;
  /** Loop 2 rocker length |FO6| in mm */
  f: number;
  /** Trace point P in second coupler local frame E->F (u along E->F, v perp CCW) in mm */
  P: Vec2;
  /** Assembly mode branches [dyad1 (B), dyad2 (F)] */
  branches: [Branch, Branch];
  /** Crank phase offset theta0 in radians */
  theta0: number;
}

export interface Stephenson3Params {
  O2: Vec2;
  O4: Vec2;
  O6: Vec2;
  /** Loop 1 crank length |O2A| in mm */
  a: number;
  /** Loop 1 coupler length |AB| in mm */
  b: number;
  /** Loop 1 rocker length |O4B| in mm */
  c: number;
  /** Coupler drive point C in local frame A->B (u along A->B, v perp CCW) in mm */
  C: Vec2;
  /** Loop 2 coupler length |CD| in mm */
  d2: number;
  /** Loop 2 rocker length |DO6| in mm */
  f: number;
  /** Trace point P in second coupler local frame C->D (u along C->D, v perp CCW) in mm */
  P: Vec2;
  /** Assembly mode branches [dyad1 (B), dyad2 (D)] */
  branches: [Branch, Branch];
  /** Crank phase offset theta0 in radians */
  theta0: number;
}

export type MechanismConfig =
  | { type: 'fourbar'; params: FourBarParams }
  | { type: 'watt2'; params: Watt2Params }
  | { type: 'stephenson3'; params: Stephenson3Params };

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

export interface MechanismTopology {
  type: MechanismType;
  groundJoints: MechanismJointId[];
  movingJoints: MechanismJointId[];
  allJoints: MechanismJointId[];
  /** Primary bar links [j1, j2, linkId, label, group] */
  links: Array<{
    id: string;
    label: string;
    j1: MechanismJointId;
    j2: MechanismJointId;
    group: 'ground' | 'crank' | 'coupler1' | 'rocker1' | 'coupler2' | 'rocker2';
  }>;
  /** Rigid ternary/coupler triangles [j1, j2, j3, group] */
  triangles: Array<{
    j1: MechanismJointId;
    j2: MechanismJointId;
    j3: MechanismJointId;
    group: 'coupler1' | 'rocker1' | 'coupler2';
  }>;
  dyadLabels: string[];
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

export interface MechanismPose {
  type: MechanismType;
  theta: number;
  assembled: boolean;
  /** -1 if fully assembled, 0 if dyad 1 failed, 1 if dyad 2 failed */
  failedDyad: -1 | 0 | 1;
  joints: Record<string, Vec2>;
  /** Transmission angle per dyad in radians (length 1 for 4-bar, 2 for 6-bar) */
  mu: number[];
  /** Dyad altitude h per dyad in mm */
  h: number[];
  branches: Branch[];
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

export interface MechanismSweepResult {
  type: MechanismType;
  sampleCount: number;
  mode: SweepMode;
  thetas: Float64Array;
  px: Float64Array;
  py: Float64Array;
  /** Trajectories of all moving joints keyed by joint ID */
  jointTracks: Record<string, { x: Float64Array; y: Float64Array }>;
  /** Per-dyad transmission angles in radians */
  mu: Float64Array[];
  /** 1 if fully assembled, 0 if unassembled */
  assembled: Uint8Array;
  /** 0 if assembled, 1 if dyad 1 failed, 2 if dyad 2 failed */
  failedDyad: Uint8Array;
  /** Per-dyad branch used at each sample */
  branches: Int8Array[];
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
  /** 'extended' when d = L1 + L2, 'folded' when d = |L1 - L2| */
  kind: 'extended' | 'folded';
}

export interface MechanismDeadPoint extends DeadPoint {
  /** 0 for Loop 1 dyad, 1 for Loop 2 dyad */
  dyadIndex: number;
}

export interface AngleRange {
  start: number;
  end: number;
}

export interface MechanismUnassembledRange extends AngleRange {
  /** 1 if Loop 1 dyad failed, 2 if Loop 2 dyad failed */
  failedDyad: 1 | 2;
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

export interface DyadTransmissionDiagnostics {
  dyadIndex: number;
  label: string;
  min: number;
  max: number;
  minTheta: number;
  maxTheta: number;
  thresholdRad: number;
  warning: boolean;
}

export interface MechanismDiagnostics {
  type: MechanismType;
  grashofLoops: Array<{ label: string; info: GrashofInfo }>;
  grashof: GrashofInfo;
  fullRotation: boolean;
  transmissionAngles: DyadTransmissionDiagnostics[];
  transmissionAngle: {
    min: number;
    max: number;
    minTheta: number;
    maxTheta: number;
    thresholdRad: number;
    warning: boolean;
  };
  deadPoints: MechanismDeadPoint[];
  unassembledRanges: MechanismUnassembledRange[];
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

export interface MechanismPreset {
  id: string;
  name: string;
  description: string;
  mechanism: MechanismConfig;
}

export type SessionMechanism =
  | {
      type: 'fourbar';
      params: {
        O2: Vec2;
        O4: Vec2;
        a: number;
        b: number;
        c: number;
        P: Vec2;
      };
      branches: [Branch];
      theta0: number;
    }
  | {
      type: 'watt2';
      params: {
        O2: Vec2;
        O4: Vec2;
        O6: Vec2;
        a: number;
        b: number;
        c: number;
        E: Vec2;
        e: number;
        f: number;
        P: Vec2;
      };
      branches: [Branch, Branch];
      theta0: number;
    }
  | {
      type: 'stephenson3';
      params: {
        O2: Vec2;
        O4: Vec2;
        O6: Vec2;
        a: number;
        b: number;
        c: number;
        C: Vec2;
        d2: number;
        f: number;
        P: Vec2;
      };
      branches: [Branch, Branch];
      theta0: number;
    };

export type CrankDirection = 'either' | 'ccw' | 'cw';
export type GroundPivotId = 'O2' | 'O4' | 'O6';

export type PivotConstraint =
  | { kind: 'region'; box: Bounds2D }
  | { kind: 'fixed'; point: Vec2 };

export type SessionPivotConstraint =
  | { kind: 'region'; box: [Vec2, Vec2] }
  | { kind: 'fixed'; point: Vec2 };

export interface SessionConstraints {
  fullRotation?: boolean;
  crankDirection?: CrankDirection;
  minLinkLength?: number;
  maxLinkLength?: number | null;
  maxLengthRatio?: number;
  minTransmissionAngleDeg?: number;
  minTransmissionAngleHard?: boolean;
  boundingBox?: [Vec2, Vec2] | null;
  timingHard?: boolean;
  timingToleranceMm?: number;
  lockTheta0?: boolean;
  theta0Deg?: number;
  precisionToleranceMm?: number;
  pivotConstraints?: Partial<Record<GroundPivotId, SessionPivotConstraint>>;
}

export interface SessionTarget {
  closed: boolean;
  source?: string;
  controlPoints?: Vec2[];
  points: Vec2[];
  timing?: Array<{ index: number; theta: number }>;
  precision?: Array<{ point: Vec2; theta?: number }>;
  placement?: {
    position: 'fixed' | 'free';
    rotation: 'fixed' | 'free';
    scale: 'fixed' | 'free';
  };
}

export interface SessionDocument {
  schema: 'linkage-studio/1';
  units: Unit;
  mechanism: SessionMechanism;
  target?: SessionTarget;
  constraints?: SessionConstraints;
  view?: {
    center: Vec2;
    zoom: number;
  };
}
