import type { FourBarParams, SolvePlan, Vec2 } from './types.js';
import { solveCrank, solveRRDyad, solveRigidPoint } from './solver.js';

/**
 * Create a generic solve plan for a 4-bar mechanism.
 * This architecture extends directly to Watt II and Stephenson III in Milestone 2.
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

export interface PlanPoseResult {
  assembled: boolean;
  joints: Record<string, Vec2>;
  transmissionAngles: number[];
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

  for (const step of plan.steps) {
    if (step.kind === 'crank') {
      const pivot = joints[step.pivot];
      if (!pivot) return { assembled: false, joints, transmissionAngles };
      joints[step.out] = solveCrank(pivot, step.length, theta);
    } else if (step.kind === 'dyad') {
      const p1 = joints[step.j1];
      const p2 = joints[step.j2];
      if (!p1 || !p2) return { assembled: false, joints, transmissionAngles };
      const res = solveRRDyad(p1[0], p1[1], p2[0], p2[1], step.L1, step.L2, step.branch);
      if (!res.assembled) {
        return { assembled: false, joints, transmissionAngles };
      }
      joints[step.out] = [res.x, res.y];
      transmissionAngles.push(res.mu);
    } else {
      const j1 = joints[step.j1];
      const j2 = joints[step.j2];
      if (!j1 || !j2) return { assembled: false, joints, transmissionAngles };
      joints[step.out] = solveRigidPoint(j1[0], j1[1], j2[0], j2[1], step.u, step.v);
    }
  }

  return { assembled: true, joints, transmissionAngles };
}
