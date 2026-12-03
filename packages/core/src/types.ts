export type Vec2 = [number, number];
export type Branch = 1 | -1;
export type Unit = 'mm' | 'in';
export type MechanismType =
  | 'fourbar'
  | 'watt1'
  | 'watt1Ternary'
  | 'watt2'
  | 'watt2Ternary'
  | 'stephenson1'
  | 'stephenson2A'
  | 'stephenson2B'
  | 'stephenson3'
  | 'stephenson3B'
  | 'sliderCrank'
  | 'invertedSliderCrank'
  | 'sixbarSlider'
  | 'actuatorFourBar'
  | 'custom';
export type MechanismJointId = 'O2' | 'O4' | 'O6' | 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'S' | 'P' | (string & {});
export type InputKind = 'rotary' | 'actuator';
export type SolveClass = 'closed-form' | 'iterative';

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

export interface Watt1Params {
  O2: Vec2;
  O4: Vec2;
  /** Loop 1 crank length |O2A| in mm */
  a: number;
  /** Loop 1 coupler length |AB| in mm */
  b: number;
  /** Loop 1 rocker length |O4B| in mm */
  c: number;
  /** Ternary coupler pivot C in local frame A->B (u along A->B, v perp CCW) in mm */
  C: Vec2;
  /** Ternary rocker pivot E in local frame O4->B (u along O4->B, v perp CCW) in mm */
  E: Vec2;
  /** Loop 2 link length |CF| in mm */
  e: number;
  /** Loop 2 link length |EF| in mm */
  f: number;
  /** Trace point P in second coupler local frame C->F (u along C->F, v perp CCW) in mm */
  P: Vec2;
  /** Assembly mode branches [dyad1 (B), dyad2 (F)] */
  branches: [Branch, Branch];
  /** Crank phase offset theta0 in radians */
  theta0: number;
}

/** Watt I 6-bar driven at the ground-adjacent ternary link (O4->B->E) */
export interface Watt1TernaryParams {
  O2: Vec2;
  O4: Vec2;
  /** Binary ground-adjacent link |O2A| in mm */
  a: number;
  /** Coupler length |AB| in mm */
  b: number;
  /** Driven ternary crank length |O4B| in mm */
  c: number;
  /** Ternary coupler pivot C in local frame A->B in mm */
  C: Vec2;
  /** Driven ternary pivot E in local frame O4->B in mm */
  E: Vec2;
  /** Loop 2 link length |CF| in mm */
  e: number;
  /** Loop 2 link length |EF| in mm */
  f: number;
  /** Trace point P in second coupler local frame C->F in mm */
  P: Vec2;
  /** Assembly mode branches [dyad1 (A), dyad2 (F)] */
  branches: [Branch, Branch];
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

/** Watt II 6-bar driven at the central ground-adjacent ternary link (O4->B->E) */
export interface Watt2TernaryParams {
  O2: Vec2;
  O4: Vec2;
  O6: Vec2;
  /** Loop 1 binary rocker |O2A| in mm */
  a: number;
  /** Loop 1 coupler |AB| in mm */
  b: number;
  /** Driven ternary crank |O4B| in mm */
  c: number;
  /** Driven ternary pivot E in local frame O4->B in mm */
  E: Vec2;
  /** Loop 2 coupler |EF| in mm */
  e: number;
  /** Loop 2 binary rocker |O6F| in mm */
  f: number;
  /** Trace point P in second coupler local frame E->F in mm */
  P: Vec2;
  /** Assembly mode branches [dyad1 (A), dyad2 (F)] */
  branches: [Branch, Branch];
  /** Crank phase offset theta0 in radians */
  theta0: number;
}

/** Stephenson I 6-bar (binary ground in 4-bar loop, ternary input at O2) */
export interface Stephenson1Params {
  O2: Vec2;
  O4: Vec2;
  /** Driven ternary crank |O2A| in mm */
  a: number;
  /** Coupler |AB| in mm */
  b: number;
  /** Output ternary rocker |O4B| in mm */
  c: number;
  /** Driven ternary pivot C in local frame O2->A in mm */
  C: Vec2;
  /** Output ternary pivot E in local frame O4->B in mm */
  E: Vec2;
  /** Two-link path |CF| in mm */
  e: number;
  /** Two-link path |EF| in mm */
  f: number;
  /** Trace point P in coupler2 local frame C->F in mm */
  P: Vec2;
  /** Assembly mode branches [dyad1 (B), dyad2 (F)] */
  branches: [Branch, Branch];
  /** Crank phase offset theta0 in radians */
  theta0: number;
}

/** Stephenson II 6-bar driven at ternary link (O2->A->C), floating ternary (B,D,E) solved by Newton triad */
export interface Stephenson2AParams {
  O2: Vec2;
  O4: Vec2;
  /** Driven ternary crank |O2A| in mm */
  a: number;
  /** Driven ternary pivot C in local frame O2->A in mm */
  C: Vec2;
  /** Binary link |AB| in mm */
  b: number;
  /** Binary link |CD| in mm */
  c: number;
  /** Floating ternary base length |BD| in mm */
  d2: number;
  /** Floating ternary pivot E in local frame B->D in mm */
  E: Vec2;
  /** Binary rocker |O4E| in mm */
  f: number;
  /** Trace point P in floating ternary local frame B->D in mm */
  P: Vec2;
  /** Crank phase offset theta0 in radians */
  theta0: number;
  /** Optional initial assembly seed for Newton branch selection */
  assemblySeed?: Record<string, Vec2>;
}

/** Stephenson II 6-bar driven at binary link (O4->A), coupled ternaries solved by Newton triad */
export interface Stephenson2BParams {
  O2: Vec2;
  O4: Vec2;
  /** Driven binary crank |O4A| in mm */
  a: number;
  /** Grounded ternary (O2,B,C) base length |O2B| in mm */
  b: number;
  /** Grounded ternary pivot C in local frame O2->B in mm */
  C: Vec2;
  /** Floating ternary (A,D,E) base length |AD| in mm */
  d2: number;
  /** Floating ternary pivot E in local frame A->D in mm */
  E: Vec2;
  /** Connecting binary link |BD| in mm */
  c: number;
  /** Connecting binary link |CE| in mm */
  e: number;
  /** Trace point P in floating ternary local frame A->D in mm */
  P: Vec2;
  /** Crank phase offset theta0 in radians */
  theta0: number;
  /** Optional initial assembly seed for Newton branch selection */
  assemblySeed?: Record<string, Vec2>;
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

/** Stephenson III 6-bar driven at the 2-link path binary (O6->D), floating ternary (A,B,C) solved by Newton triad */
export interface Stephenson3BParams {
  O2: Vec2;
  O4: Vec2;
  O6: Vec2;
  /** Binary rocker |O2A| in mm */
  a: number;
  /** Floating ternary base length |AB| in mm */
  b: number;
  /** Binary rocker |O4B| in mm */
  c: number;
  /** Floating ternary pivot C in local frame A->B in mm */
  C: Vec2;
  /** Path binary coupler |CD| in mm */
  d2: number;
  /** Driven path binary crank |O6D| in mm */
  f: number;
  /** Trace point P in path coupler local frame C->D in mm */
  P: Vec2;
  /** Crank phase offset theta0 in radians */
  theta0: number;
  /** Optional initial assembly seed for Newton branch selection */
  assemblySeed?: Record<string, Vec2>;
}

export interface SliderCrankParams {
  O2: Vec2;
  /** Crank length |O2A| in mm */
  a: number;
  /** Connecting rod length |AB| in mm */
  b: number;
  /** Point Q on the slider guide line in mm */
  guideOrigin: Vec2;
  /** Slider guide direction angle in radians */
  guideAngleRad: number;
  /** Trace point P in coupler local frame A->B (u along A->B, v perp CCW) in mm */
  P: Vec2;
  /** Assembly mode branch (+1 or -1) for RRP dyad */
  branch: Branch;
  /** Crank phase offset theta0 in radians */
  theta0: number;
}

export interface InvertedSliderCrankParams {
  O2: Vec2;
  O4: Vec2;
  /** Crank length |O2A| in mm */
  a: number;
  /** Slotted rocker length |O4B| in mm */
  slotLength: number;
  /** Trace point P in slotted rocker local frame O4->B in mm */
  P: Vec2;
  /** Crank phase offset theta0 in radians */
  theta0: number;
}

export interface SixBarSliderParams {
  O2: Vec2;
  O4: Vec2;
  /** Loop 1 crank length |O2A| in mm */
  a: number;
  /** Loop 1 coupler length |AB| in mm */
  b: number;
  /** Loop 1 rocker length |O4B| in mm */
  c: number;
  /** Ternary rocker pivot E in local frame O4->B in mm */
  E: Vec2;
  /** Connecting rod length |EF| to slider in mm */
  e: number;
  /** Point Q on the slider guide line in mm */
  guideOrigin: Vec2;
  /** Slider guide direction angle in radians */
  guideAngleRad: number;
  /** Trace point P in connecting rod local frame E->F in mm */
  P: Vec2;
  /** Assembly mode branches [dyad1 (B), RRP dyad2 (F)] */
  branches: [Branch, Branch];
  /** Crank phase offset theta0 in radians */
  theta0: number;
}

export interface ActuatorFourBarParams {
  /** Actuator cylinder base pivot O2 */
  O2: Vec2;
  /** Driven arm pivot O4 */
  O4: Vec2;
  /** Output rocker pivot O6 */
  O6: Vec2;
  /** Driven arm length |O4A| in mm */
  a: number;
  /** Coupler length |AB| in mm */
  b: number;
  /** Output rocker length |O6B| in mm */
  c: number;
  /** Trace point P in coupler local frame A->B in mm */
  P: Vec2;
  /** Retracted actuator length l_min in mm */
  minLength: number;
  /** Extended actuator length l_max in mm */
  maxLength: number;
  /** Assembly mode branches [actuator dyad (A), loop2 dyad (B)] */
  branches: [Branch, Branch];
}

export interface CustomMechanismParams {
  name: string;
  graph: MechanismGraph;
  /** Initial valid pose for Newton branch seeding (and builder display) */
  assemblySeed?: Record<string, Vec2>;
}

export type MechanismConfig =
  | { type: 'fourbar'; params: FourBarParams }
  | { type: 'watt1'; params: Watt1Params }
  | { type: 'watt1Ternary'; params: Watt1TernaryParams }
  | { type: 'watt2'; params: Watt2Params }
  | { type: 'watt2Ternary'; params: Watt2TernaryParams }
  | { type: 'stephenson1'; params: Stephenson1Params }
  | { type: 'stephenson2A'; params: Stephenson2AParams }
  | { type: 'stephenson2B'; params: Stephenson2BParams }
  | { type: 'stephenson3'; params: Stephenson3Params }
  | { type: 'stephenson3B'; params: Stephenson3BParams }
  | { type: 'sliderCrank'; params: SliderCrankParams }
  | { type: 'invertedSliderCrank'; params: InvertedSliderCrankParams }
  | { type: 'sixbarSlider'; params: SixBarSliderParams }
  | { type: 'actuatorFourBar'; params: ActuatorFourBarParams }
  | { type: 'custom'; params: CustomMechanismParams };

export type LinkGroup =
  | 'ground'
  | 'crank'
  | 'coupler1'
  | 'rocker1'
  | 'coupler2'
  | 'rocker2'
  | 'slider'
  | 'actuator';

export interface GraphSliderAxis {
  /** Point Q on the slider axis (global if ground-fixed, or local (u, v) on carrier link) */
  origin: Vec2;
  /** Axis angle in radians (global if ground-fixed, or local angle relative to carrier link) */
  angleRad: number;
  /** Optional carrier link joint pair [j1, j2] if the guide line moves with a link (PRR/RPR) */
  carrierJoints?: [string, string];
}

export interface GraphJoint {
  id: string;
  kind: 'R' | 'P';
  ground?: boolean;
  pos?: Vec2;
  sliderAxis?: GraphSliderAxis;
}

export interface GraphRigidPoint {
  id: string;
  refJ1: string;
  refJ2: string;
  u: number;
  v: number;
}

export interface GraphLink {
  id: string;
  label: string;
  group: LinkGroup;
  /** Ordered joint IDs belonging to this rigid link */
  jointIds: string[];
  /** Distances between pairs of joints on this link: [j1, j2, lengthMm] */
  lengths?: Array<[string, string, number]>;
  /** Rigidly attached points (e.g. coupler point P, ternary pivots C/E) */
  rigidPoints?: GraphRigidPoint[];
  /** Optional RPR slotted link length from pivot j1 through sliding pin j2 */
  rprSlot?: { pivot: string; pin: string; out: string; length: number };
  /** Optional v2.3 physical geometry fields */
  layer?: number;
  widthMm?: number;
  thicknessMm?: number;
  massKg?: number;
}

export type MechanismInput =
  | {
      kind: 'rotary';
      pivot: string;
      out: string;
      length: number;
      theta0: number;
    }
  | {
      kind: 'actuator';
      /** Cylinder base ground pivot (e.g. O2) */
      basePivot: string;
      /** Driven arm ground pivot (e.g. O4) */
      armPivot: string;
      /** Driven joint (e.g. A) */
      out: string;
      /** Driven arm length |armPivot -> out| in mm */
      armLength: number;
      minLength: number;
      maxLength: number;
      branch: Branch;
    };

export interface MechanismGraph {
  joints: GraphJoint[];
  links: GraphLink[];
  input: MechanismInput;
  branches: Branch[];
  traceJoint: string;
}

export interface MobilityValidation {
  valid: boolean;
  dof: number;
  linkCount: number;
  jointCount: number;
  reason?: string;
}

export type SolveStep =
  | {
      kind: 'crank';
      pivot: string;
      out: string;
      length: number;
    }
  | {
      kind: 'actuator';
      basePivot: string;
      armPivot: string;
      armLength: number;
      minLength: number;
      maxLength: number;
      branch: Branch;
      out: string;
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
      kind: 'rrp';
      /** Known revolute joint connected by link L1 to the slider */
      j1: string;
      L1: number;
      /** Point Q on the ground-fixed slider guide line */
      guideOrigin: Vec2;
      /** Unit direction vector of the slider guide line */
      guideDir: Vec2;
      branch: Branch;
      out: string;
    }
  | {
      kind: 'rpr';
      /** Pivoting link anchor (e.g. O4) */
      j1: string;
      /** Sliding pin position (e.g. A) through which the slotted link passes */
      j2: string;
      /** Distance along j1->j2 to the output point */
      offset: number;
      out: string;
    }
  | {
      kind: 'prr';
      /** Known fixed/moving pin P1 at distance L1 from the slider joint */
      j1: string;
      L1: number;
      /** Carrier link joints defining the moving guide line frame */
      guideJ1: string;
      guideJ2: string;
      /** Guide origin in carrier local frame (u, v) */
      localOrigin: Vec2;
      /** Guide direction angle in carrier local frame (radians) */
      localAngleRad: number;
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
    }
  | NewtonGroupStep;

export interface NewtonSubstitutedRigid {
  id: string;
  refJ1: string;
  refJ2: string;
  refLength: number;
  u: number;
  v: number;
}

export interface NewtonDistanceConstraint {
  j1: string;
  j2: string;
  length: number;
}

export interface NewtonSliderConstraint {
  joint: string;
  origin: Vec2;
  dir: Vec2;
}

export interface NewtonGroupStep {
  kind: 'newton';
  /** Independent unresolved joints in this coupled Assur group */
  unknownJoints: string[];
  /** Rigidly attached joints linearly substituted from (refJ1, refJ2) to preserve link chirality */
  substitutedRigidPoints: NewtonSubstitutedRigid[];
  /** Loop-closure link-length equations touching this group */
  distanceConstraints: NewtonDistanceConstraint[];
  /** Optional prismatic guide-line constraints for slider joints in this group */
  sliderConstraints?: NewtonSliderConstraint[];
  /** Optional initial assembly coordinates for seeding sample 0 */
  initialGuess?: Record<string, Vec2>;
}

export interface AssemblyModeInfo {
  id: number;
  joints: Record<string, Vec2>;
  maxResidualMm: number;
  detJ: number;
  detJSign: 1 | -1 | 0;
}

export type MechanismSpeedTier = 'fast' | 'medium' | 'slow';

export interface MechanismCatalogueEntry {
  type: MechanismType;
  name: string;
  shortName: string;
  category: '4-bar' | 'watt' | 'stephenson' | 'slider' | 'actuator' | 'custom';
  solveClass: SolveClass;
  speedTier: MechanismSpeedTier;
  inputKind: InputKind;
  description: string;
  bestFor: string[];
  limitations: string[];
  synthesisSupported: boolean;
  namingNote?: string;
  defaultPresetId?: string;
}

export interface SolvePlan {
  mechanismType: MechanismType;
  solveClass: SolveClass;
  inputKind: InputKind;
  groundJoints: Record<string, Vec2>;
  steps: SolveStep[];
  traceJoint: string;
  /** Actuator bounds when inputKind === 'actuator' */
  actuatorBounds?: [number, number];
  /** Unresolved joints if compilation could not form a valid Newton group */
  unresolvedJoints?: string[];
}

export interface MechanismTopology {
  type: MechanismType;
  inputKind: InputKind;
  groundJoints: MechanismJointId[];
  movingJoints: MechanismJointId[];
  allJoints: MechanismJointId[];
  /** Prismatic slider joint IDs (if any) */
  sliderJoints?: MechanismJointId[];
  /** Primary bar links [j1, j2, linkId, label, group] */
  links: Array<{
    id: string;
    label: string;
    j1: MechanismJointId;
    j2: MechanismJointId;
    group: LinkGroup;
  }>;
  /** Rigid ternary/coupler triangles [j1, j2, j3, group] */
  triangles: Array<{
    j1: MechanismJointId;
    j2: MechanismJointId;
    j3: MechanismJointId;
    group: 'crank' | 'coupler1' | 'rocker1' | 'coupler2';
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
  /** Input coordinate: crank angle in radians (rotary) or actuator length in mm (actuator) */
  theta: number;
  inputKind?: InputKind;
  assembled: boolean;
  /** -1 if fully assembled, 0 if dyad 1 failed, 1 if dyad 2 failed */
  failedDyad: -1 | 0 | 1;
  joints: Record<string, Vec2>;
  /** Transmission angle per dyad in radians (length 1 for 4-bar, 2 for 6-bar) */
  mu: number[];
  /** Dyad altitude h per dyad in mm */
  h: number[];
  /** Pressure angle per prismatic slider step in radians (if any) */
  pressureAngles?: number[];
  /** Slide position s along guide axis per prismatic slider step in mm (if any) */
  sliderPositions?: number[];
  /** Max loop-closure residual in mm for Newton triad steps */
  maxResidualMm?: number;
  /** Converged Jacobian determinant for Newton triad steps (for singularity tracking) */
  detJ?: number;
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
  inputKind?: InputKind;
  sampleCount: number;
  mode: SweepMode;
  /** Input coordinates: crank angles in radians (rotary) or actuator lengths in mm (actuator) */
  thetas: Float64Array;
  px: Float64Array;
  py: Float64Array;
  /** Trajectories of all moving joints keyed by joint ID */
  jointTracks: Record<string, { x: Float64Array; y: Float64Array }>;
  /** Per-dyad transmission angles in radians */
  mu: Float64Array[];
  /** Per-slider pressure angles in radians (for prismatic joints) */
  pressureAngles?: Float64Array[];
  /** Per-slider slide positions along guide axis in mm */
  sliderPositions?: Float64Array[];
  /** 1 if fully assembled, 0 if unassembled */
  assembled: Uint8Array;
  /** 0 if assembled, 1 if dyad 1 failed, 2 if dyad 2 failed */
  failedDyad: Uint8Array;
  /** Per-dyad branch used at each sample */
  branches: Int8Array[];
  isClosedCircuit: boolean;
  /** Maximum loop-closure residual (mm) across all assembled Newton triad samples */
  maxResidualMm?: number;
  /** Input coordinates (rad or mm) where Newton Jacobian det(J) changed sign or approached 0 */
  singularityAngles?: number[];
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
  /** Crank angle in radians in [0, 2*pi) or actuator length in mm */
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

export interface SliderJointDiagnostics {
  jointId: string;
  /** Total slider travel s_max - s_min in mm */
  strokeMm: number;
  /** Endpoint coordinates at min and max slide positions */
  minPos: Vec2;
  maxPos: Vec2;
  /** Input coordinates (crank angle rad) at min and max stroke endpoints */
  minInput: number;
  maxInput: number;
  /** Quick-return time ratio Q = theta_advance / theta_return >= 1 (null if not full-rotation rotary) */
  timeRatio: number | null;
  /** Maximum pressure angle in radians */
  maxPressureAngleRad: number;
  /** Input coordinate where max pressure angle occurs */
  maxPressureAngleInput: number;
  /** Configurable warning threshold in radians (default 30 deg) */
  thresholdRad: number;
  /** True when maxPressureAngleRad > thresholdRad */
  warning: boolean;
}

export interface ActuatorDiagnostics {
  minLengthMm: number;
  maxLengthMm: number;
  strokeMm: number;
  assembledFraction: number;
}

export interface MechanismDiagnostics {
  type: MechanismType;
  inputKind?: InputKind;
  solveClass?: SolveClass;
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
  sliderDiagnostics?: SliderJointDiagnostics[];
  actuatorDiagnostics?: ActuatorDiagnostics;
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
  /** Max loop-closure residual (mm) across assembled samples for iterative mechanisms */
  maxLoopResidualMm?: number;
  /** Input coordinates where Newton Jacobian determinant changed sign */
  singularityAngles?: number[];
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

export type SessionMechanismV1 =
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

export type SessionMechanism =
  | SessionMechanismV1
  | {
      type: 'watt1';
      params: Omit<Watt1Params, 'branches' | 'theta0'>;
      branches: [Branch, Branch];
      theta0: number;
      graph?: MechanismGraph;
    }
  | {
      type: 'sliderCrank';
      params: Omit<SliderCrankParams, 'branch' | 'theta0'>;
      branches: [Branch];
      theta0: number;
      graph?: MechanismGraph;
    }
  | {
      type: 'invertedSliderCrank';
      params: Omit<InvertedSliderCrankParams, 'theta0'>;
      branches: [];
      theta0: number;
      graph?: MechanismGraph;
    }
  | {
      type: 'sixbarSlider';
      params: Omit<SixBarSliderParams, 'branches' | 'theta0'>;
      branches: [Branch, Branch];
      theta0: number;
      graph?: MechanismGraph;
    }
  | {
      type: 'actuatorFourBar';
      params: Omit<ActuatorFourBarParams, 'branches'>;
      branches: [Branch, Branch];
      theta0: number;
      graph?: MechanismGraph;
    }
  | {
      type: 'watt1Ternary';
      params: Omit<Watt1TernaryParams, 'branches' | 'theta0'>;
      branches: [Branch, Branch];
      theta0: number;
      graph?: MechanismGraph;
    }
  | {
      type: 'watt2Ternary';
      params: Omit<Watt2TernaryParams, 'branches' | 'theta0'>;
      branches: [Branch, Branch];
      theta0: number;
      graph?: MechanismGraph;
    }
  | {
      type: 'stephenson1';
      params: Omit<Stephenson1Params, 'branches' | 'theta0'>;
      branches: [Branch, Branch];
      theta0: number;
      graph?: MechanismGraph;
    }
  | {
      type: 'stephenson2A';
      params: Omit<Stephenson2AParams, 'theta0'>;
      branches: [];
      theta0: number;
      graph?: MechanismGraph;
    }
  | {
      type: 'stephenson2B';
      params: Omit<Stephenson2BParams, 'theta0'>;
      branches: [];
      theta0: number;
      graph?: MechanismGraph;
    }
  | {
      type: 'stephenson3B';
      params: Omit<Stephenson3BParams, 'theta0'>;
      branches: [];
      theta0: number;
      graph?: MechanismGraph;
    }
  | {
      type: 'custom';
      params: CustomMechanismParams;
      branches: Branch[];
      theta0: number;
      graph?: MechanismGraph;
    };

export interface SessionMechanismV2 {
  type: MechanismType;
  params: Record<string, unknown>;
  branches: Branch[];
  theta0: number;
  graph: MechanismGraph;
}

export interface PhysicalJointOverride {
  pinDiameterMm?: number;
  bossDiameterMm?: number;
}

export interface PhysicalLinkConfig {
  /** Integer depth layer (0 = ground plane by default, 1+ = stacked plates) */
  layer: number;
  /** Bar width in mm (defaults to SessionPhysical.defaultBarWidthMm or 12) */
  barWidthMm?: number;
  /** Corner fillet / boss rounding radius for ternary links in mm (defaults to bossDiameterMm / 2) */
  filletRadiusMm?: number;
  /** Link plate thickness in mm (for mass/inertia estimation) */
  thicknessMm?: number;
  /** Material density in kg/m³ (for mass/inertia estimation) */
  densityKgM3?: number;
}

export interface SessionPhysical {
  enabled?: boolean;
  pinDiameterMm: number;
  bossDiameterMm: number;
  defaultBarWidthMm?: number;
  defaultThicknessMm?: number;
  defaultDensityKgM3?: number;
  minClearanceMm: number;
  groundLayer?: number;
  /** Optional user-drawn mounting-plate polygon on groundLayer (world mm) */
  groundPlate?: Vec2[] | null;
  jointOverrides?: Partial<Record<MechanismJointId, PhysicalJointOverride>>;
  links?: Partial<Record<MovingLinkId, PhysicalLinkConfig>>;
}

export type PhysicalShapeKind = 'stadium' | 'roundedPolygon' | 'orientedBox';

export interface PhysicalBossCircle {
  jointId: MechanismJointId;
  center: Vec2;
  pinRadiusMm: number;
  bossRadiusMm: number;
}

export interface PhysicalLinkOutline {
  linkId: MovingLinkId | 'groundPlate';
  label: string;
  layer: number;
  kind: PhysicalShapeKind;
  /** Primary joint IDs belonging to this link */
  jointIds: MechanismJointId[];
  /** For 'stadium': segment endpoints [p1, p2] and half-width radius */
  segA?: Vec2;
  segB?: Vec2;
  /** Half-width for stadium, or rounding radius for roundedPolygon */
  radiusMm: number;
  /** For 'roundedPolygon' or 'orientedBox': CCW convex polygon vertices (core before rounding) */
  vertices?: Vec2[];
  /** Endpoint/pivot bosses belonging to this link */
  bosses: PhysicalBossCircle[];
  /** Tight axis-aligned bounding box of the full outline (including bosses & rounding) */
  aabb: Bounds2D;
}

export type InterferenceKind = 'link-link' | 'pin-link' | 'ground-plate';

export interface PoseInterferenceItem {
  kind: InterferenceKind;
  entityA: string;
  entityB: string;
  layer: number;
  /** Positive penetration depth in mm (0 if just touching) */
  penetrationMm: number;
  /** Representative contact point in world mm */
  contactPoint: Vec2;
}

export interface PoseClearanceInfo {
  /** Minimum signed clearance in mm (< 0 means penetration) */
  minClearanceMm: number;
  entityA: string;
  entityB: string;
  layer: number;
  pointA: Vec2;
  pointB: Vec2;
  belowThreshold: boolean;
}

export interface PosePhysicalCheck {
  hasInterference: boolean;
  items: PoseInterferenceItem[];
  clearance: PoseClearanceInfo | null;
  outlines: PhysicalLinkOutline[];
  pinSpans: Record<string, [number, number]>;
}

export interface CycleInterferenceEvent {
  kind: InterferenceKind;
  entityA: string;
  entityB: string;
  layer: number;
  maxPenetrationMm: number;
  /** Crank angle (rad) or actuator stroke (mm) ranges where contact occurs */
  ranges: AngleRange[];
}

export interface PhysicalCycleReport {
  hasInterference: boolean;
  events: CycleInterferenceEvent[];
  minClearanceMm: number;
  minClearanceTheta: number;
  minClearancePair: [string, string] | null;
  clearanceWarning: boolean;
  /** Swept bounding box of all physical outlines over the assembled cycle */
  envelope: Bounds2D | null;
  pinSpans: Record<string, [number, number]>;
  /** 1 if any interference occurs at sample i, 0 otherwise */
  collidingSamples: Uint8Array;
  sampleCount: number;
  thetas: Float64Array;
  elapsedMs: number;
}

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
  maxPressureAngleDeg?: number;
  actuatorBoundsMm?: [number, number] | null;
  boundingBox?: [Vec2, Vec2] | null;
  timingHard?: boolean;
  timingToleranceMm?: number;
  lockTheta0?: boolean;
  theta0Deg?: number;
  precisionToleranceMm?: number;
  pivotConstraints?: Partial<Record<GroundPivotId, SessionPivotConstraint>>;
  /** Soft constraint: peak input torque limit in N·m (null = disabled) */
  maxPeakTorqueNm?: number | null;
  /** Soft constraint: peak trace-point acceleration limit in mm/s² (null = disabled) */
  maxPeakAccelMmS2?: number | null;
  /** Hard constraint: require no same-layer interference / pin pass-through */
  noInterference?: boolean;
  /** Hard constraint: minimum clearance between same-layer outlines in mm (null = disabled) */
  minClearanceMm?: number | null;
}

export type MovingLinkId =
  | 'crank'
  | 'coupler1'
  | 'rocker1'
  | 'coupler2'
  | 'rocker2'
  | 'slider'
  | 'actuator';

export type LoadAnchor =
  | { kind: 'joint'; jointId: MechanismJointId }
  | { kind: 'linkPoint'; linkId: MovingLinkId; local: Vec2 }
  | { kind: 'world'; point: Vec2 };

export interface PointForceLoad {
  id: string;
  name: string;
  enabled: boolean;
  anchor: LoadAnchor;
  /** 'fixed' = global [Fx, Fy] in N; 'path' = [Ft, Fn] (tangent/normal) in N */
  mode: 'fixed' | 'path';
  vector: Vec2;
  /** Optional active crank-angle window [startDeg, endDeg] in [0, 360]; null = full cycle */
  angleWindowDeg?: [number, number] | null;
}

export interface LinkTorqueLoad {
  id: string;
  name: string;
  enabled: boolean;
  linkId: MovingLinkId;
  /** Applied torque in N·m (CCW positive) */
  torqueNm: number;
  /** Optional active crank-angle window [startDeg, endDeg] in [0, 360]; null = full cycle */
  angleWindowDeg?: [number, number] | null;
}

export interface SpringLoad {
  id: string;
  name: string;
  enabled: boolean;
  anchorA: LoadAnchor;
  anchorB: LoadAnchor;
  /** Spring stiffness k in N/mm */
  stiffnessNPerMm: number;
  /** Unstretched free length L0 in mm */
  freeLengthMm: number;
  /** Optional preload force in N (positive = tension pulling anchors together) */
  preloadN?: number;
}

export interface LinkInertiaProps {
  /** Mass in kg */
  massKg: number;
  /** Centroidal moment of inertia I_G in kg·m² */
  inertiaKgM2: number;
  /** CG placement mode: 'centroid' uses link midpoint/triangle centroid, 'custom' uses cgLocal */
  cgMode: 'centroid' | 'custom';
  /** Custom CG in link local frame (u along j1->j2, v perp CCW) in mm */
  cgLocal?: Vec2;
}

export interface SessionLoads {
  forces: PointForceLoad[];
  torques: LinkTorqueLoad[];
  springs: SpringLoad[];
  gravityEnabled: boolean;
  /** Gravity acceleration vector in m/s² (default [0, -9.80665]) */
  gravityVec: Vec2;
  inertiaEnabled: boolean;
  linkInertias: Partial<Record<MovingLinkId, LinkInertiaProps>>;
}

export type AnalysisSeriesId =
  | 'traceSpeed'
  | 'traceAccel'
  | 'linkOmega'
  | 'linkAlpha'
  | 'torqueTotal'
  | 'torqueLoad'
  | 'torqueSpring'
  | 'torqueGravity'
  | 'torqueInertia'
  | 'mechanicalAdvantage';

export interface SessionAnalysis {
  rpm: number;
  showVelocityVectors?: boolean;
  velocityScale?: number;
  selectedSeries?: AnalysisSeriesId[];
}

export interface JointDerivative {
  /** First derivative dP/dq (mm/rad for rotary, mm/mm for actuator) */
  vel: Vec2;
  /** Second derivative d²P/dq² (mm/rad² for rotary, mm/mm² for actuator) */
  acc: Vec2;
}

export interface LinkDerivative {
  /** Angular velocity per unit input dphi/dq (rad/rad or rad/mm) */
  omega: number;
  /** Angular acceleration per unit input d²phi/dq² (1/rad or rad/mm²) */
  alpha: number;
}

export interface PoseDerivatives {
  theta: number;
  inputKind?: InputKind;
  assembled: boolean;
  /** True if any dyad is at a limit/toggle singularity (h ≈ 0) */
  singular: boolean;
  joints: Record<string, JointDerivative>;
  links: Partial<Record<MovingLinkId, LinkDerivative>>;
}

export interface JointKinematicTrack {
  /** dX/dq */
  vx: Float64Array;
  /** dY/dq */
  vy: Float64Array;
  /** d²X/dq² */
  ax: Float64Array;
  /** d²Y/dq² */
  ay: Float64Array;
}

export interface LinkKinematicTrack {
  /** dphi/dq */
  omega: Float64Array;
  /** d²phi/dq² */
  alpha: Float64Array;
}

export interface KinematicsSweepResult {
  type: MechanismType;
  inputKind?: InputKind;
  sampleCount: number;
  thetas: Float64Array;
  assembled: Uint8Array;
  /** 1 if singular (det ≈ 0 / h ≈ 0), 0 otherwise */
  singular: Uint8Array;
  jointTracks: Record<string, JointKinematicTrack>;
  linkTracks: Partial<Record<MovingLinkId, LinkKinematicTrack>>;
  /** Trace point |dP/dq| (mm/rad for rotary, mm/mm for actuator) */
  traceSpeedPerRad: Float64Array;
  /** Trace point |d²P/dq²| (mm/rad² for rotary, mm/mm² for actuator) */
  traceAccelPerRad2: Float64Array;
}

export interface AnalysisSummary {
  inputKind?: InputKind;
  /** Peak input effort magnitude: N·m for rotary, N for actuator */
  peakTorqueNm: number;
  peakTorqueTheta: number;
  /** RMS input effort: N·m for rotary, N for actuator */
  rmsTorqueNm: number;
  peakSpeedMmS: number;
  peakSpeedTheta: number;
  peakAccelMmS2: number;
  peakAccelTheta: number;
  singularCount: number;
  assembledCount: number;
}

export interface KineticsSweepResult {
  inputKind?: InputKind;
  sampleCount: number;
  rpm: number;
  /** Input rate dq/dt: rad/s for rotary, mm/s for actuator */
  omegaCrank: number;
  /** Input effort components: N·m for rotary, N for actuator */
  torqueLoad: Float64Array;
  torqueSpring: Float64Array;
  torqueGravity: Float64Array;
  torqueInertia: Float64Array;
  torqueTotal: Float64Array;
  /** Kinematic mechanical advantage */
  mechanicalAdvantage: Float64Array;
  /** Scaled trace-point speed in mm/s */
  traceSpeedMmS: Float64Array;
  /** Scaled trace-point acceleration magnitude in mm/s² */
  traceAccelMmS2: Float64Array;
  summary: AnalysisSummary;
}

export interface SessionTarget {
  closed: boolean;
  source?: string;
  controlPoints?: Vec2[];
  points: Vec2[];
  timing?: Array<{ index: number; theta: number }>;
  precision?: Array<{ point: Vec2; theta?: number; phi?: number }>;
  precisionMode?: 'tolerance' | 'exact-path' | 'exact-guidance';
  placement?: {
    position: 'fixed' | 'free';
    rotation: 'fixed' | 'free';
    scale: 'fixed' | 'free';
  };
}

export interface SessionDocumentV1 {
  schema: 'linkage-studio/1';
  units: Unit;
  mechanism: SessionMechanismV1;
  target?: SessionTarget;
  constraints?: SessionConstraints;
  loads?: SessionLoads;
  analysis?: SessionAnalysis;
  view?: {
    center: Vec2;
    zoom: number;
  };
}

export interface SessionDocument {
  schema: 'linkage-studio/2';
  units: Unit;
  mechanism: SessionMechanism & { graph?: MechanismGraph };
  target?: SessionTarget;
  constraints?: SessionConstraints;
  loads?: SessionLoads;
  analysis?: SessionAnalysis;
  physical?: SessionPhysical;
  view?: {
    center: Vec2;
    zoom: number;
  };
}
