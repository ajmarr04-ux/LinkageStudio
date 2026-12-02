import type {
  FourBarParams,
  MechanismConfig,
  MechanismTopology,
  MechanismType,
  SolvePlan,
  Stephenson3Params,
  Vec2,
  Watt2Params,
} from './types.js';
import { solveCrank, solveRRDyad, solveRigidPoint } from './solver.js';

/**
 * Create a generic solve plan for a 4-bar mechanism.
 */
export function createFourBarPlan(params: FourBarParams): SolvePlan {
  return {
    mechanismType: 'fourbar',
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
 * Create a solve plan for a Watt II 6-bar mechanism:
 * crank O2->A; dyad(A, O4; b, c) -> B; rigid(O4->B; E) -> E;
 * dyad(E, O6; e, f) -> F; rigid(E->F; P) -> P.
 */
export function createWatt2Plan(params: Watt2Params): SolvePlan {
  return {
    mechanismType: 'watt2',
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
 * Create a solve plan for a Stephenson III 6-bar mechanism:
 * crank O2->A; dyad(A, O4; b, c) -> B; rigid(A->B; C) -> C;
 * dyad(C, O6; d2, f) -> D; rigid(C->D; P) -> P.
 */
export function createStephenson3Plan(params: Stephenson3Params): SolvePlan {
  return {
    mechanismType: 'stephenson3',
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

export function createSolvePlan(mechanism: MechanismConfig): SolvePlan {
  switch (mechanism.type) {
    case 'fourbar':
      return createFourBarPlan(mechanism.params);
    case 'watt2':
      return createWatt2Plan(mechanism.params);
    case 'stephenson3':
      return createStephenson3Plan(mechanism.params);
  }
}

const TOPOLOGIES: Record<MechanismType, MechanismTopology> = {
  fourbar: {
    type: 'fourbar',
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
  watt2: {
    type: 'watt2',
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
}

/**
 * Execute any dyad-decomposable SolvePlan at crank angle theta (radians).
 */
export function executeSolvePlan(plan: SolvePlan, theta: number): PlanPoseResult {
  const joints: Record<string, Vec2> = {};
  for (const [id, pt] of Object.entries(plan.groundJoints)) {
    joints[id] = [pt[0], pt[1]];
  }
  const transmissionAngles: number[] = [];
  const dyadAltitudes: number[] = [];
  let dyadIdx = 0;

  for (const step of plan.steps) {
    if (step.kind === 'crank') {
      const pivot = joints[step.pivot];
      if (!pivot) {
        return { assembled: false, failedDyad: 0, joints, transmissionAngles, dyadAltitudes };
      }
      joints[step.out] = solveCrank(pivot, step.length, theta);
    } else if (step.kind === 'dyad') {
      const p1 = joints[step.j1];
      const p2 = joints[step.j2];
      if (!p1 || !p2) {
        return {
          assembled: false,
          failedDyad: (dyadIdx === 0 ? 0 : 1) as 0 | 1,
          joints,
          transmissionAngles,
          dyadAltitudes,
        };
      }
      const res = solveRRDyad(p1[0], p1[1], p2[0], p2[1], step.L1, step.L2, step.branch);
      if (!res.assembled) {
        return {
          assembled: false,
          failedDyad: (dyadIdx === 0 ? 0 : 1) as 0 | 1,
          joints,
          transmissionAngles,
          dyadAltitudes,
        };
      }
      joints[step.out] = [res.x, res.y];
      transmissionAngles.push(res.mu);
      dyadAltitudes.push(res.h);
      dyadIdx++;
    } else {
      const j1 = joints[step.j1];
      const j2 = joints[step.j2];
      if (!j1 || !j2) {
        return {
          assembled: false,
          failedDyad: (dyadIdx === 0 ? 0 : 1) as 0 | 1,
          joints,
          transmissionAngles,
          dyadAltitudes,
        };
      }
      joints[step.out] = solveRigidPoint(j1[0], j1[1], j2[0], j2[1], step.u, step.v);
    }
  }

  return { assembled: true, failedDyad: -1, joints, transmissionAngles, dyadAltitudes };
}
