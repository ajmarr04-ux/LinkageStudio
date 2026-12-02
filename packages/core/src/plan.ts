import type {
  Branch,
  FourBarParams,
  MechanismConfig,
  MechanismTopology,
  MechanismType,
  SolvePlan,
  Stephenson3Params,
  Vec2,
  Watt2Params,
} from './types.js';
import {
  solveCrank,
  solvePRRDyad,
  solveRPRDyad,
  solveRRDyad,
  solveRRPDyad,
  solveRigidPoint,
} from './solver.js';
import { compileSolvePlan, mechanismToGraph } from './compiler.js';

/**
 * Create a generic solve plan for a 4-bar mechanism (hand-written v1 reference).
 */
export function createFourBarPlan(params: FourBarParams): SolvePlan {
  return {
    mechanismType: 'fourbar',
    solveClass: 'closed-form',
    inputKind: 'rotary',
    groundJoints: {
      O2: params.O2,
      O4: params.O4,
    },
    steps: [
      { kind: 'crank', pivot: 'O2', out: 'A', length: params.a },
      {
        kind: 'dyad',
        j1: 'A',
        j2: 'O4',
        L1: params.b,
        L2: params.c,
        branch: params.branch,
        out: 'B',
      },
      {
        kind: 'rigid',
        j1: 'A',
        j2: 'B',
        u: params.P[0],
        v: params.P[1],
        out: 'P',
      },
    ],
    traceJoint: 'P',
  };
}

/**
 * Create a solve plan for a Watt II 6-bar mechanism (hand-written v1 reference).
 */
export function createWatt2Plan(params: Watt2Params): SolvePlan {
  return {
    mechanismType: 'watt2',
    solveClass: 'closed-form',
    inputKind: 'rotary',
    groundJoints: {
      O2: params.O2,
      O4: params.O4,
      O6: params.O6,
    },
    steps: [
      { kind: 'crank', pivot: 'O2', out: 'A', length: params.a },
      {
        kind: 'dyad',
        j1: 'A',
        j2: 'O4',
        L1: params.b,
        L2: params.c,
        branch: params.branches[0],
        out: 'B',
      },
      {
        kind: 'rigid',
        j1: 'O4',
        j2: 'B',
        u: params.E[0],
        v: params.E[1],
        out: 'E',
      },
      {
        kind: 'dyad',
        j1: 'E',
        j2: 'O6',
        L1: params.e,
        L2: params.f,
        branch: params.branches[1],
        out: 'F',
      },
      {
        kind: 'rigid',
        j1: 'E',
        j2: 'F',
        u: params.P[0],
        v: params.P[1],
        out: 'P',
      },
    ],
    traceJoint: 'P',
  };
}

/**
 * Create a solve plan for a Stephenson III 6-bar mechanism (hand-written v1 reference).
 */
export function createStephenson3Plan(params: Stephenson3Params): SolvePlan {
  return {
    mechanismType: 'stephenson3',
    solveClass: 'closed-form',
    inputKind: 'rotary',
    groundJoints: {
      O2: params.O2,
      O4: params.O4,
      O6: params.O6,
    },
    steps: [
      { kind: 'crank', pivot: 'O2', out: 'A', length: params.a },
      {
        kind: 'dyad',
        j1: 'A',
        j2: 'O4',
        L1: params.b,
        L2: params.c,
        branch: params.branches[0],
        out: 'B',
      },
      {
        kind: 'rigid',
        j1: 'A',
        j2: 'B',
        u: params.C[0],
        v: params.C[1],
        out: 'C',
      },
      {
        kind: 'dyad',
        j1: 'C',
        j2: 'O6',
        L1: params.d2,
        L2: params.f,
        branch: params.branches[1],
        out: 'D',
      },
      {
        kind: 'rigid',
        j1: 'C',
        j2: 'D',
        u: params.P[0],
        v: params.P[1],
        out: 'P',
      },
    ],
    traceJoint: 'P',
  };
}

/**
 * Compile a SolvePlan for any supported MechanismConfig via the graph plan compiler.
 */
export function createSolvePlan(mechanism: MechanismConfig): SolvePlan {
  return compileSolvePlan(mechanismToGraph(mechanism), mechanism.type);
}

const TOPOLOGIES: Record<MechanismType, MechanismTopology> = {
  fourbar: {
    type: 'fourbar',
    inputKind: 'rotary',
    groundJoints: ['O2', 'O4'],
    movingJoints: ['A', 'B', 'P'],
    allJoints: ['O2', 'O4', 'A', 'B', 'P'],
    links: [
      { id: 'ground1', label: 'Ground d (O₂O₄)', j1: 'O2', j2: 'O4', group: 'ground' },
      { id: 'crank', label: 'Crank a (O₂A)', j1: 'O2', j2: 'A', group: 'crank' },
      { id: 'coupler1', label: 'Coupler b (AB)', j1: 'A', j2: 'B', group: 'coupler1' },
      { id: 'rocker1', label: 'Rocker c (O₄B)', j1: 'O4', j2: 'B', group: 'rocker1' },
    ],
    triangles: [{ j1: 'A', j2: 'B', j3: 'P', group: 'coupler1' }],
    dyadLabels: ['Loop 1 (B)'],
  },
  watt1: {
    type: 'watt1',
    inputKind: 'rotary',
    groundJoints: ['O2', 'O4'],
    movingJoints: ['A', 'B', 'C', 'E', 'F', 'P'],
    allJoints: ['O2', 'O4', 'A', 'B', 'C', 'E', 'F', 'P'],
    links: [
      { id: 'ground1', label: 'Ground d (O₂O₄)', j1: 'O2', j2: 'O4', group: 'ground' },
      { id: 'crank', label: 'Crank a (O₂A)', j1: 'O2', j2: 'A', group: 'crank' },
      { id: 'coupler1', label: 'Coupler b (AB)', j1: 'A', j2: 'B', group: 'coupler1' },
      { id: 'rocker1', label: 'Rocker c (O₄B)', j1: 'O4', j2: 'B', group: 'rocker1' },
      { id: 'coupler2', label: 'Coupler e (CF)', j1: 'C', j2: 'F', group: 'coupler2' },
      { id: 'rocker2', label: 'Link f (EF)', j1: 'E', j2: 'F', group: 'rocker2' },
    ],
    triangles: [
      { j1: 'A', j2: 'B', j3: 'C', group: 'coupler1' },
      { j1: 'O4', j2: 'B', j3: 'E', group: 'rocker1' },
      { j1: 'C', j2: 'F', j3: 'P', group: 'coupler2' },
    ],
    dyadLabels: ['Loop 1 (B)', 'Loop 2 (F)'],
  },
  watt2: {
    type: 'watt2',
    inputKind: 'rotary',
    groundJoints: ['O2', 'O4', 'O6'],
    movingJoints: ['A', 'B', 'E', 'F', 'P'],
    allJoints: ['O2', 'O4', 'O6', 'A', 'B', 'E', 'F', 'P'],
    links: [
      { id: 'ground1', label: 'Ground O₂O₄', j1: 'O2', j2: 'O4', group: 'ground' },
      { id: 'ground2', label: 'Ground O₄O₆', j1: 'O4', j2: 'O6', group: 'ground' },
      { id: 'crank', label: 'Crank a (O₂A)', j1: 'O2', j2: 'A', group: 'crank' },
      { id: 'coupler1', label: 'Coupler b (AB)', j1: 'A', j2: 'B', group: 'coupler1' },
      { id: 'rocker1', label: 'Rocker c (O₄B)', j1: 'O4', j2: 'B', group: 'rocker1' },
      { id: 'coupler2', label: 'Coupler e (EF)', j1: 'E', j2: 'F', group: 'coupler2' },
      { id: 'rocker2', label: 'Rocker f (O₆F)', j1: 'O6', j2: 'F', group: 'rocker2' },
    ],
    triangles: [
      { j1: 'O4', j2: 'B', j3: 'E', group: 'rocker1' },
      { j1: 'E', j2: 'F', j3: 'P', group: 'coupler2' },
    ],
    dyadLabels: ['Loop 1 (B)', 'Loop 2 (F)'],
  },
  stephenson3: {
    type: 'stephenson3',
    inputKind: 'rotary',
    groundJoints: ['O2', 'O4', 'O6'],
    movingJoints: ['A', 'B', 'C', 'D', 'P'],
    allJoints: ['O2', 'O4', 'O6', 'A', 'B', 'C', 'D', 'P'],
    links: [
      { id: 'ground1', label: 'Ground O₂O₄', j1: 'O2', j2: 'O4', group: 'ground' },
      { id: 'ground2', label: 'Ground O₄O₆', j1: 'O4', j2: 'O6', group: 'ground' },
      { id: 'crank', label: 'Crank a (O₂A)', j1: 'O2', j2: 'A', group: 'crank' },
      { id: 'coupler1', label: 'Coupler b (AB)', j1: 'A', j2: 'B', group: 'coupler1' },
      { id: 'rocker1', label: 'Rocker c (O₄B)', j1: 'O4', j2: 'B', group: 'rocker1' },
      { id: 'coupler2', label: 'Coupler d₂ (CD)', j1: 'C', j2: 'D', group: 'coupler2' },
      { id: 'rocker2', label: 'Rocker f (O₆D)', j1: 'O6', j2: 'D', group: 'rocker2' },
    ],
    triangles: [
      { j1: 'A', j2: 'B', j3: 'C', group: 'coupler1' },
      { j1: 'C', j2: 'D', j3: 'P', group: 'coupler2' },
    ],
    dyadLabels: ['Loop 1 (B)', 'Loop 2 (D)'],
  },
  sliderCrank: {
    type: 'sliderCrank',
    inputKind: 'rotary',
    groundJoints: ['O2'],
    movingJoints: ['A', 'B', 'P'],
    allJoints: ['O2', 'A', 'B', 'P'],
    sliderJoints: ['B'],
    links: [
      { id: 'crank', label: 'Crank a (O₂A)', j1: 'O2', j2: 'A', group: 'crank' },
      { id: 'coupler1', label: 'Conrod b (AB)', j1: 'A', j2: 'B', group: 'coupler1' },
    ],
    triangles: [{ j1: 'A', j2: 'B', j3: 'P', group: 'coupler1' }],
    dyadLabels: ['Slider (B)'],
  },
  invertedSliderCrank: {
    type: 'invertedSliderCrank',
    inputKind: 'rotary',
    groundJoints: ['O2', 'O4'],
    movingJoints: ['A', 'B', 'P'],
    allJoints: ['O2', 'O4', 'A', 'B', 'P'],
    sliderJoints: ['A'],
    links: [
      { id: 'ground1', label: 'Ground d (O₂O₄)', j1: 'O2', j2: 'O4', group: 'ground' },
      { id: 'crank', label: 'Crank a (O₂A)', j1: 'O2', j2: 'A', group: 'crank' },
      { id: 'rocker1', label: 'Slotted Link (O₄B)', j1: 'O4', j2: 'B', group: 'rocker1' },
    ],
    triangles: [{ j1: 'O4', j2: 'B', j3: 'P', group: 'rocker1' }],
    dyadLabels: ['Slotted Guide (A)'],
  },
  sixbarSlider: {
    type: 'sixbarSlider',
    inputKind: 'rotary',
    groundJoints: ['O2', 'O4'],
    movingJoints: ['A', 'B', 'E', 'F', 'P'],
    allJoints: ['O2', 'O4', 'A', 'B', 'E', 'F', 'P'],
    sliderJoints: ['F'],
    links: [
      { id: 'ground1', label: 'Ground d (O₂O₄)', j1: 'O2', j2: 'O4', group: 'ground' },
      { id: 'crank', label: 'Crank a (O₂A)', j1: 'O2', j2: 'A', group: 'crank' },
      { id: 'coupler1', label: 'Coupler b (AB)', j1: 'A', j2: 'B', group: 'coupler1' },
      { id: 'rocker1', label: 'Rocker c (O₄B)', j1: 'O4', j2: 'B', group: 'rocker1' },
      { id: 'coupler2', label: 'Conrod e (EF)', j1: 'E', j2: 'F', group: 'coupler2' },
    ],
    triangles: [
      { j1: 'O4', j2: 'B', j3: 'E', group: 'rocker1' },
      { j1: 'E', j2: 'F', j3: 'P', group: 'coupler2' },
    ],
    dyadLabels: ['Loop 1 (B)', 'Slider (F)'],
  },
  actuatorFourBar: {
    type: 'actuatorFourBar',
    inputKind: 'actuator',
    groundJoints: ['O2', 'O4', 'O6'],
    movingJoints: ['A', 'B', 'P'],
    allJoints: ['O2', 'O4', 'O6', 'A', 'B', 'P'],
    links: [
      { id: 'ground1', label: 'Ground O₂O₄', j1: 'O2', j2: 'O4', group: 'ground' },
      { id: 'ground2', label: 'Ground O₄O₆', j1: 'O4', j2: 'O6', group: 'ground' },
      { id: 'actuator', label: 'Actuator ℓ (O₂A)', j1: 'O2', j2: 'A', group: 'actuator' },
      { id: 'crank', label: 'Driven Arm a (O₄A)', j1: 'O4', j2: 'A', group: 'crank' },
      { id: 'coupler1', label: 'Coupler b (AB)', j1: 'A', j2: 'B', group: 'coupler1' },
      { id: 'rocker1', label: 'Rocker c (O₆B)', j1: 'O6', j2: 'B', group: 'rocker1' },
    ],
    triangles: [{ j1: 'A', j2: 'B', j3: 'P', group: 'coupler1' }],
    dyadLabels: ['Actuator (A)', 'Loop 2 (B)'],
  },
};

export function getMechanismTopology(type: MechanismType): MechanismTopology {
  return TOPOLOGIES[type];
}

export interface PlanPoseResult {
  assembled: boolean;
  /** -1 if assembled, 0 if dyad 1 failed, 1 if dyad 2 failed */
  failedDyad: -1 | 0 | 1;
  joints: Record<string, Vec2>;
  transmissionAngles: number[];
  dyadAltitudes: number[];
  pressureAngles: number[];
  sliderPositions: number[];
}

/**
 * Execute any dyad-decomposable SolvePlan at input coordinate `inputVal`
 * (crank angle in radians for rotary inputs, or actuator length in mm for actuator inputs).
 */
export function executeSolvePlan(
  plan: SolvePlan,
  inputVal: number,
  branchOverrides?: Branch[],
): PlanPoseResult {
  const joints: Record<string, Vec2> = {};
  for (const [id, pt] of Object.entries(plan.groundJoints)) {
    joints[id] = [pt[0], pt[1]];
  }
  const transmissionAngles: number[] = [];
  const dyadAltitudes: number[] = [];
  const pressureAngles: number[] = [];
  const sliderPositions: number[] = [];
  let dyadIdx = 0;

  const fail = (idx: number): PlanPoseResult => ({
    assembled: false,
    failedDyad: (idx === 0 ? 0 : 1) as 0 | 1,
    joints,
    transmissionAngles,
    dyadAltitudes,
    pressureAngles,
    sliderPositions,
  });

  for (const step of plan.steps) {
    if (step.kind === 'crank') {
      const pivot = joints[step.pivot];
      if (!pivot) return fail(0);
      joints[step.out] = solveCrank(pivot, step.length, inputVal);
    } else if (step.kind === 'actuator') {
      const p1 = joints[step.basePivot];
      const p2 = joints[step.armPivot];
      if (!p1 || !p2) return fail(0);
      const branch = branchOverrides?.[dyadIdx] ?? step.branch;
      const res = solveRRDyad(p1[0], p1[1], p2[0], p2[1], inputVal, step.armLength, branch);
      if (!res.assembled) return fail(dyadIdx);
      joints[step.out] = [res.x, res.y];
      transmissionAngles.push(res.mu);
      dyadAltitudes.push(res.h);
      dyadIdx++;
    } else if (step.kind === 'dyad') {
      const p1 = joints[step.j1];
      const p2 = joints[step.j2];
      if (!p1 || !p2) return fail(dyadIdx);
      const branch = branchOverrides?.[dyadIdx] ?? step.branch;
      const res = solveRRDyad(p1[0], p1[1], p2[0], p2[1], step.L1, step.L2, branch);
      if (!res.assembled) return fail(dyadIdx);
      joints[step.out] = [res.x, res.y];
      transmissionAngles.push(res.mu);
      dyadAltitudes.push(res.h);
      dyadIdx++;
    } else if (step.kind === 'rrp') {
      const p1 = joints[step.j1];
      if (!p1) return fail(dyadIdx);
      const branch = branchOverrides?.[dyadIdx] ?? step.branch;
      const res = solveRRPDyad(
        p1[0],
        p1[1],
        step.guideOrigin[0],
        step.guideOrigin[1],
        step.guideDir[0],
        step.guideDir[1],
        step.L1,
        branch,
      );
      if (!res.assembled) return fail(dyadIdx);
      joints[step.out] = [res.x, res.y];
      transmissionAngles.push(res.mu);
      dyadAltitudes.push(res.h);
      pressureAngles.push(res.pressureAngle);
      sliderPositions.push(res.s);
      dyadIdx++;
    } else if (step.kind === 'rpr') {
      const p1 = joints[step.j1];
      const p2 = joints[step.j2];
      if (!p1 || !p2) return fail(dyadIdx);
      const res = solveRPRDyad(p1[0], p1[1], p2[0], p2[1], step.offset);
      if (!res.assembled) return fail(dyadIdx);
      joints[step.out] = [res.x, res.y];
      transmissionAngles.push(res.mu);
      dyadAltitudes.push(res.h);
      pressureAngles.push(res.pressureAngle);
      sliderPositions.push(res.s);
      dyadIdx++;
    } else if (step.kind === 'prr') {
      const p1 = joints[step.j1];
      const gj1 = joints[step.guideJ1];
      const gj2 = joints[step.guideJ2];
      if (!p1 || !gj1 || !gj2) return fail(dyadIdx);
      const branch = branchOverrides?.[dyadIdx] ?? step.branch;
      const res = solvePRRDyad(
        p1[0],
        p1[1],
        gj1[0],
        gj1[1],
        gj2[0],
        gj2[1],
        step.localOrigin[0],
        step.localOrigin[1],
        step.localAngleRad,
        step.L1,
        branch,
      );
      if (!res.assembled) return fail(dyadIdx);
      joints[step.out] = [res.x, res.y];
      transmissionAngles.push(res.mu);
      dyadAltitudes.push(res.h);
      pressureAngles.push(res.pressureAngle);
      sliderPositions.push(res.s);
      dyadIdx++;
    } else {
      const j1 = joints[step.j1];
      const j2 = joints[step.j2];
      if (!j1 || !j2) return fail(dyadIdx);
      joints[step.out] = solveRigidPoint(j1[0], j1[1], j2[0], j2[1], step.u, step.v);
    }
  }

  return {
    assembled: true,
    failedDyad: -1,
    joints,
    transmissionAngles,
    dyadAltitudes,
    pressureAngles,
    sliderPositions,
  };
}
