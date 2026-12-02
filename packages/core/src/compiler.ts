import type {
  Branch,
  GraphJoint,
  GraphLink,
  MechanismConfig,
  MechanismGraph,
  MechanismType,
  MobilityValidation,
  NewtonDistanceConstraint,
  NewtonSliderConstraint,
  NewtonSubstitutedRigid,
  SolvePlan,
  SolveStep,
  Vec2,
} from './types.js';

/**
 * Validate planar mechanism mobility using Grübler's equation:
 *   M = 3 * (n - 1) - 2 * j
 * where n is the number of rigid links (including ground) and j is the number of
 * 1-DOF kinematic pairs (revolute R and prismatic P; compound joints where k links
 * meet at one pin contribute k - 1 joints).
 */
export function validateMobility(graph: MechanismGraph): MobilityValidation {
  const n = graph.links.length;
  if (n < 2) {
    return {
      valid: false,
      dof: 0,
      linkCount: n,
      jointCount: 0,
      reason: `Mechanism needs at least 2 links (found ${n}).`,
    };
  }

  // Count how many links meet at each joint ID
  const incidence = new Map<string, number>();
  for (const link of graph.links) {
    const uniqueJoints = new Set(link.jointIds);
    for (const jid of uniqueJoints) {
      incidence.set(jid, (incidence.get(jid) ?? 0) + 1);
    }
  }

  let j = 0;
  for (const joint of graph.joints) {
    const k = incidence.get(joint.id) ?? 0;
    if (k >= 2) {
      j += k - 1;
    }
    // Prismatic joint adds 1 P-pair between the slider block and its guide carrier (ground or moving link)
    if (joint.kind === 'P' && joint.sliderAxis) {
      j += 1;
    }
  }

  // RPR slotted links add 1 prismatic pair between the sliding block and slotted link
  for (const link of graph.links) {
    if (link.rprSlot) {
      j += 1;
    }
  }

  // Linear actuator input adds 1 prismatic pair between barrel and rod
  if (graph.input.kind === 'actuator') {
    j += 1;
  }

  const dof = 3 * (n - 1) - 2 * j;
  if (dof !== 1) {
    const reason =
      dof < 1
        ? `Overconstrained or rigid structure: M = 3(${n} - 1) - 2(${j}) = ${dof} DOF (expected 1 DOF).`
        : `Underconstrained mechanism: M = 3(${n} - 1) - 2(${j}) = ${dof} DOF (expected 1 DOF).`;
    return { valid: false, dof, linkCount: n, jointCount: j, reason };
  }

  return { valid: true, dof, linkCount: n, jointCount: j };
}

/**
 * Convert any typed MechanismConfig into its canonical MechanismGraph representation.
 */
export function mechanismToGraph(mechanism: MechanismConfig): MechanismGraph {
  switch (mechanism.type) {
    case 'fourbar': {
      const p = mechanism.params;
      const joints: GraphJoint[] = [
        { id: 'O2', kind: 'R', ground: true, pos: [p.O2[0], p.O2[1]] },
        { id: 'O4', kind: 'R', ground: true, pos: [p.O4[0], p.O4[1]] },
        { id: 'A', kind: 'R' },
        { id: 'B', kind: 'R' },
        { id: 'P', kind: 'R' },
      ];
      const links: GraphLink[] = [
        { id: 'ground1', label: 'Ground d (O₂O₄)', group: 'ground', jointIds: ['O2', 'O4'] },
        {
          id: 'crank',
          label: 'Crank a (O₂A)',
          group: 'crank',
          jointIds: ['O2', 'A'],
          lengths: [['O2', 'A', p.a]],
        },
        {
          id: 'coupler1',
          label: 'Coupler b (AB)',
          group: 'coupler1',
          jointIds: ['A', 'B'],
          lengths: [['A', 'B', p.b]],
          rigidPoints: [{ id: 'P', refJ1: 'A', refJ2: 'B', u: p.P[0], v: p.P[1] }],
        },
        {
          id: 'rocker1',
          label: 'Rocker c (O₄B)',
          group: 'rocker1',
          jointIds: ['O4', 'B'],
          lengths: [['O4', 'B', p.c]],
        },
      ];
      return {
        joints,
        links,
        input: { kind: 'rotary', pivot: 'O2', out: 'A', length: p.a, theta0: p.theta0 },
        branches: [p.branch],
        traceJoint: 'P',
      };
    }

    case 'watt1': {
      const p = mechanism.params;
      const joints: GraphJoint[] = [
        { id: 'O2', kind: 'R', ground: true, pos: [p.O2[0], p.O2[1]] },
        { id: 'O4', kind: 'R', ground: true, pos: [p.O4[0], p.O4[1]] },
        { id: 'A', kind: 'R' },
        { id: 'B', kind: 'R' },
        { id: 'C', kind: 'R' },
        { id: 'E', kind: 'R' },
        { id: 'F', kind: 'R' },
        { id: 'P', kind: 'R' },
      ];
      const links: GraphLink[] = [
        { id: 'ground1', label: 'Ground d (O₂O₄)', group: 'ground', jointIds: ['O2', 'O4'] },
        {
          id: 'crank',
          label: 'Crank a (O₂A)',
          group: 'crank',
          jointIds: ['O2', 'A'],
          lengths: [['O2', 'A', p.a]],
        },
        {
          id: 'coupler1',
          label: 'Coupler b (ABC)',
          group: 'coupler1',
          jointIds: ['A', 'B', 'C'],
          lengths: [['A', 'B', p.b]],
          rigidPoints: [{ id: 'C', refJ1: 'A', refJ2: 'B', u: p.C[0], v: p.C[1] }],
        },
        {
          id: 'rocker1',
          label: 'Rocker c (O₄BE)',
          group: 'rocker1',
          jointIds: ['O4', 'B', 'E'],
          lengths: [['O4', 'B', p.c]],
          rigidPoints: [{ id: 'E', refJ1: 'O4', refJ2: 'B', u: p.E[0], v: p.E[1] }],
        },
        {
          id: 'coupler2',
          label: 'Coupler e (CF)',
          group: 'coupler2',
          jointIds: ['C', 'F'],
          lengths: [['C', 'F', p.e]],
          rigidPoints: [{ id: 'P', refJ1: 'C', refJ2: 'F', u: p.P[0], v: p.P[1] }],
        },
        {
          id: 'rocker2',
          label: 'Link f (EF)',
          group: 'rocker2',
          jointIds: ['E', 'F'],
          lengths: [['E', 'F', p.f]],
        },
      ];
      return {
        joints,
        links,
        input: { kind: 'rotary', pivot: 'O2', out: 'A', length: p.a, theta0: p.theta0 },
        branches: [p.branches[0], p.branches[1]],
        traceJoint: 'P',
      };
    }

    case 'watt2': {
      const p = mechanism.params;
      const joints: GraphJoint[] = [
        { id: 'O2', kind: 'R', ground: true, pos: [p.O2[0], p.O2[1]] },
        { id: 'O4', kind: 'R', ground: true, pos: [p.O4[0], p.O4[1]] },
        { id: 'O6', kind: 'R', ground: true, pos: [p.O6[0], p.O6[1]] },
        { id: 'A', kind: 'R' },
        { id: 'B', kind: 'R' },
        { id: 'E', kind: 'R' },
        { id: 'F', kind: 'R' },
        { id: 'P', kind: 'R' },
      ];
      const links: GraphLink[] = [
        { id: 'ground1', label: 'Ground (O₂O₄O₆)', group: 'ground', jointIds: ['O2', 'O4', 'O6'] },
        {
          id: 'crank',
          label: 'Crank a (O₂A)',
          group: 'crank',
          jointIds: ['O2', 'A'],
          lengths: [['O2', 'A', p.a]],
        },
        {
          id: 'coupler1',
          label: 'Coupler b (AB)',
          group: 'coupler1',
          jointIds: ['A', 'B'],
          lengths: [['A', 'B', p.b]],
        },
        {
          id: 'rocker1',
          label: 'Rocker c (O₄BE)',
          group: 'rocker1',
          jointIds: ['O4', 'B', 'E'],
          lengths: [['O4', 'B', p.c]],
          rigidPoints: [{ id: 'E', refJ1: 'O4', refJ2: 'B', u: p.E[0], v: p.E[1] }],
        },
        {
          id: 'coupler2',
          label: 'Coupler e (EF)',
          group: 'coupler2',
          jointIds: ['E', 'F'],
          lengths: [['E', 'F', p.e]],
          rigidPoints: [{ id: 'P', refJ1: 'E', refJ2: 'F', u: p.P[0], v: p.P[1] }],
        },
        {
          id: 'rocker2',
          label: 'Rocker f (O₆F)',
          group: 'rocker2',
          jointIds: ['O6', 'F'],
          lengths: [['O6', 'F', p.f]],
        },
      ];
      return {
        joints,
        links,
        input: { kind: 'rotary', pivot: 'O2', out: 'A', length: p.a, theta0: p.theta0 },
        branches: [p.branches[0], p.branches[1]],
        traceJoint: 'P',
      };
    }

    case 'stephenson3': {
      const p = mechanism.params;
      const joints: GraphJoint[] = [
        { id: 'O2', kind: 'R', ground: true, pos: [p.O2[0], p.O2[1]] },
        { id: 'O4', kind: 'R', ground: true, pos: [p.O4[0], p.O4[1]] },
        { id: 'O6', kind: 'R', ground: true, pos: [p.O6[0], p.O6[1]] },
        { id: 'A', kind: 'R' },
        { id: 'B', kind: 'R' },
        { id: 'C', kind: 'R' },
        { id: 'D', kind: 'R' },
        { id: 'P', kind: 'R' },
      ];
      const links: GraphLink[] = [
        { id: 'ground1', label: 'Ground (O₂O₄O₆)', group: 'ground', jointIds: ['O2', 'O4', 'O6'] },
        {
          id: 'crank',
          label: 'Crank a (O₂A)',
          group: 'crank',
          jointIds: ['O2', 'A'],
          lengths: [['O2', 'A', p.a]],
        },
        {
          id: 'coupler1',
          label: 'Coupler b (ABC)',
          group: 'coupler1',
          jointIds: ['A', 'B', 'C'],
          lengths: [['A', 'B', p.b]],
          rigidPoints: [{ id: 'C', refJ1: 'A', refJ2: 'B', u: p.C[0], v: p.C[1] }],
        },
        {
          id: 'rocker1',
          label: 'Rocker c (O₄B)',
          group: 'rocker1',
          jointIds: ['O4', 'B'],
          lengths: [['O4', 'B', p.c]],
        },
        {
          id: 'coupler2',
          label: 'Coupler d₂ (CD)',
          group: 'coupler2',
          jointIds: ['C', 'D'],
          lengths: [['C', 'D', p.d2]],
          rigidPoints: [{ id: 'P', refJ1: 'C', refJ2: 'D', u: p.P[0], v: p.P[1] }],
        },
        {
          id: 'rocker2',
          label: 'Rocker f (O₆D)',
          group: 'rocker2',
          jointIds: ['O6', 'D'],
          lengths: [['O6', 'D', p.f]],
        },
      ];
      return {
        joints,
        links,
        input: { kind: 'rotary', pivot: 'O2', out: 'A', length: p.a, theta0: p.theta0 },
        branches: [p.branches[0], p.branches[1]],
        traceJoint: 'P',
      };
    }

    case 'sliderCrank': {
      const p = mechanism.params;
      const joints: GraphJoint[] = [
        { id: 'O2', kind: 'R', ground: true, pos: [p.O2[0], p.O2[1]] },
        { id: 'A', kind: 'R' },
        {
          id: 'B',
          kind: 'P',
          sliderAxis: {
            origin: [p.guideOrigin[0], p.guideOrigin[1]],
            angleRad: p.guideAngleRad,
          },
        },
        { id: 'P', kind: 'R' },
      ];
      const links: GraphLink[] = [
        { id: 'ground1', label: 'Ground (O₂ + Guide)', group: 'ground', jointIds: ['O2'] },
        {
          id: 'crank',
          label: 'Crank a (O₂A)',
          group: 'crank',
          jointIds: ['O2', 'A'],
          lengths: [['O2', 'A', p.a]],
        },
        {
          id: 'coupler1',
          label: 'Conrod b (AB)',
          group: 'coupler1',
          jointIds: ['A', 'B'],
          lengths: [['A', 'B', p.b]],
          rigidPoints: [{ id: 'P', refJ1: 'A', refJ2: 'B', u: p.P[0], v: p.P[1] }],
        },
        {
          id: 'slider',
          label: 'Slider Block (B)',
          group: 'slider',
          jointIds: ['B'],
        },
      ];
      return {
        joints,
        links,
        input: { kind: 'rotary', pivot: 'O2', out: 'A', length: p.a, theta0: p.theta0 },
        branches: [p.branch],
        traceJoint: 'P',
      };
    }

    case 'invertedSliderCrank': {
      const p = mechanism.params;
      const joints: GraphJoint[] = [
        { id: 'O2', kind: 'R', ground: true, pos: [p.O2[0], p.O2[1]] },
        { id: 'O4', kind: 'R', ground: true, pos: [p.O4[0], p.O4[1]] },
        { id: 'A', kind: 'R' },
        { id: 'B', kind: 'R' },
        { id: 'P', kind: 'R' },
      ];
      const links: GraphLink[] = [
        { id: 'ground1', label: 'Ground (O₂O₄)', group: 'ground', jointIds: ['O2', 'O4'] },
        {
          id: 'crank',
          label: 'Crank a (O₂A)',
          group: 'crank',
          jointIds: ['O2', 'A'],
          lengths: [['O2', 'A', p.a]],
        },
        {
          id: 'slider',
          label: 'Slider Block (A)',
          group: 'slider',
          jointIds: ['A'],
        },
        {
          id: 'rocker1',
          label: 'Slotted Link (O₄B)',
          group: 'rocker1',
          jointIds: ['O4'],
          rprSlot: { pivot: 'O4', pin: 'A', out: 'B', length: p.slotLength },
          rigidPoints: [{ id: 'P', refJ1: 'O4', refJ2: 'B', u: p.P[0], v: p.P[1] }],
        },
      ];
      return {
        joints,
        links,
        input: { kind: 'rotary', pivot: 'O2', out: 'A', length: p.a, theta0: p.theta0 },
        branches: [],
        traceJoint: 'P',
      };
    }

    case 'sixbarSlider': {
      const p = mechanism.params;
      const joints: GraphJoint[] = [
        { id: 'O2', kind: 'R', ground: true, pos: [p.O2[0], p.O2[1]] },
        { id: 'O4', kind: 'R', ground: true, pos: [p.O4[0], p.O4[1]] },
        { id: 'A', kind: 'R' },
        { id: 'B', kind: 'R' },
        { id: 'E', kind: 'R' },
        {
          id: 'F',
          kind: 'P',
          sliderAxis: {
            origin: [p.guideOrigin[0], p.guideOrigin[1]],
            angleRad: p.guideAngleRad,
          },
        },
        { id: 'P', kind: 'R' },
      ];
      const links: GraphLink[] = [
        { id: 'ground1', label: 'Ground (O₂O₄ + Guide)', group: 'ground', jointIds: ['O2', 'O4'] },
        {
          id: 'crank',
          label: 'Crank a (O₂A)',
          group: 'crank',
          jointIds: ['O2', 'A'],
          lengths: [['O2', 'A', p.a]],
        },
        {
          id: 'coupler1',
          label: 'Coupler b (AB)',
          group: 'coupler1',
          jointIds: ['A', 'B'],
          lengths: [['A', 'B', p.b]],
        },
        {
          id: 'rocker1',
          label: 'Rocker c (O₄BE)',
          group: 'rocker1',
          jointIds: ['O4', 'B', 'E'],
          lengths: [['O4', 'B', p.c]],
          rigidPoints: [{ id: 'E', refJ1: 'O4', refJ2: 'B', u: p.E[0], v: p.E[1] }],
        },
        {
          id: 'coupler2',
          label: 'Conrod e (EF)',
          group: 'coupler2',
          jointIds: ['E', 'F'],
          lengths: [['E', 'F', p.e]],
          rigidPoints: [{ id: 'P', refJ1: 'E', refJ2: 'F', u: p.P[0], v: p.P[1] }],
        },
        {
          id: 'slider',
          label: 'Slider Block (F)',
          group: 'slider',
          jointIds: ['F'],
        },
      ];
      return {
        joints,
        links,
        input: { kind: 'rotary', pivot: 'O2', out: 'A', length: p.a, theta0: p.theta0 },
        branches: [p.branches[0], p.branches[1]],
        traceJoint: 'P',
      };
    }

    case 'actuatorFourBar': {
      const p = mechanism.params;
      const joints: GraphJoint[] = [
        { id: 'O2', kind: 'R', ground: true, pos: [p.O2[0], p.O2[1]] },
        { id: 'O4', kind: 'R', ground: true, pos: [p.O4[0], p.O4[1]] },
        { id: 'O6', kind: 'R', ground: true, pos: [p.O6[0], p.O6[1]] },
        { id: 'A', kind: 'R' },
        { id: 'B', kind: 'R' },
        { id: 'P', kind: 'R' },
      ];
      const links: GraphLink[] = [
        { id: 'ground1', label: 'Ground (O₂O₄O₆)', group: 'ground', jointIds: ['O2', 'O4', 'O6'] },
        { id: 'actuator_barrel', label: 'Actuator Barrel', group: 'actuator', jointIds: ['O2'] },
        { id: 'actuator_rod', label: 'Actuator Rod', group: 'actuator', jointIds: ['A'] },
        {
          id: 'crank',
          label: 'Driven Arm a (O₄A)',
          group: 'crank',
          jointIds: ['O4', 'A'],
          lengths: [['O4', 'A', p.a]],
        },
        {
          id: 'coupler1',
          label: 'Coupler b (AB)',
          group: 'coupler1',
          jointIds: ['A', 'B'],
          lengths: [['A', 'B', p.b]],
          rigidPoints: [{ id: 'P', refJ1: 'A', refJ2: 'B', u: p.P[0], v: p.P[1] }],
        },
        {
          id: 'rocker1',
          label: 'Rocker c (O₆B)',
          group: 'rocker1',
          jointIds: ['O6', 'B'],
          lengths: [['O6', 'B', p.c]],
        },
      ];
      return {
        joints,
        links,
        input: {
          kind: 'actuator',
          basePivot: 'O2',
          armPivot: 'O4',
          out: 'A',
          armLength: p.a,
          minLength: p.minLength,
          maxLength: p.maxLength,
          branch: p.branches[0],
        },
        branches: [p.branches[1]],
        traceJoint: 'P',
      };
    }

    case 'watt1Ternary': {
      const p = mechanism.params;
      const joints: GraphJoint[] = [
        { id: 'O2', kind: 'R', ground: true, pos: [p.O2[0], p.O2[1]] },
        { id: 'O4', kind: 'R', ground: true, pos: [p.O4[0], p.O4[1]] },
        { id: 'A', kind: 'R' },
        { id: 'B', kind: 'R' },
        { id: 'C', kind: 'R' },
        { id: 'E', kind: 'R' },
        { id: 'F', kind: 'R' },
        { id: 'P', kind: 'R' },
      ];
      const links: GraphLink[] = [
        { id: 'ground1', label: 'Ground d (O₂O₄)', group: 'ground', jointIds: ['O2', 'O4'] },
        {
          id: 'crank',
          label: 'Driven Ternary c (O₄BE)',
          group: 'crank',
          jointIds: ['O4', 'B', 'E'],
          lengths: [['O4', 'B', p.c]],
          rigidPoints: [{ id: 'E', refJ1: 'O4', refJ2: 'B', u: p.E[0], v: p.E[1] }],
        },
        {
          id: 'rocker1',
          label: 'Binary Rocker a (O₂A)',
          group: 'rocker1',
          jointIds: ['O2', 'A'],
          lengths: [['O2', 'A', p.a]],
        },
        {
          id: 'coupler1',
          label: 'Coupler b (ABC)',
          group: 'coupler1',
          jointIds: ['A', 'B', 'C'],
          lengths: [['A', 'B', p.b]],
          rigidPoints: [{ id: 'C', refJ1: 'A', refJ2: 'B', u: p.C[0], v: p.C[1] }],
        },
        {
          id: 'coupler2',
          label: 'Coupler e (CF)',
          group: 'coupler2',
          jointIds: ['C', 'F'],
          lengths: [['C', 'F', p.e]],
          rigidPoints: [{ id: 'P', refJ1: 'C', refJ2: 'F', u: p.P[0], v: p.P[1] }],
        },
        {
          id: 'rocker2',
          label: 'Link f (EF)',
          group: 'rocker2',
          jointIds: ['E', 'F'],
          lengths: [['E', 'F', p.f]],
        },
      ];
      return {
        joints,
        links,
        input: { kind: 'rotary', pivot: 'O4', out: 'B', length: p.c, theta0: p.theta0 },
        branches: [p.branches[0], p.branches[1]],
        traceJoint: 'P',
      };
    }

    case 'watt2Ternary': {
      const p = mechanism.params;
      const joints: GraphJoint[] = [
        { id: 'O2', kind: 'R', ground: true, pos: [p.O2[0], p.O2[1]] },
        { id: 'O4', kind: 'R', ground: true, pos: [p.O4[0], p.O4[1]] },
        { id: 'O6', kind: 'R', ground: true, pos: [p.O6[0], p.O6[1]] },
        { id: 'A', kind: 'R' },
        { id: 'B', kind: 'R' },
        { id: 'E', kind: 'R' },
        { id: 'F', kind: 'R' },
        { id: 'P', kind: 'R' },
      ];
      const links: GraphLink[] = [
        { id: 'ground1', label: 'Ground (O₂O₄O₆)', group: 'ground', jointIds: ['O2', 'O4', 'O6'] },
        {
          id: 'crank',
          label: 'Driven Ternary c (O₄BE)',
          group: 'crank',
          jointIds: ['O4', 'B', 'E'],
          lengths: [['O4', 'B', p.c]],
          rigidPoints: [{ id: 'E', refJ1: 'O4', refJ2: 'B', u: p.E[0], v: p.E[1] }],
        },
        {
          id: 'rocker1',
          label: 'Rocker a (O₂A)',
          group: 'rocker1',
          jointIds: ['O2', 'A'],
          lengths: [['O2', 'A', p.a]],
        },
        {
          id: 'coupler1',
          label: 'Coupler b (AB)',
          group: 'coupler1',
          jointIds: ['A', 'B'],
          lengths: [['A', 'B', p.b]],
        },
        {
          id: 'coupler2',
          label: 'Coupler e (EF)',
          group: 'coupler2',
          jointIds: ['E', 'F'],
          lengths: [['E', 'F', p.e]],
          rigidPoints: [{ id: 'P', refJ1: 'E', refJ2: 'F', u: p.P[0], v: p.P[1] }],
        },
        {
          id: 'rocker2',
          label: 'Rocker f (O₆F)',
          group: 'rocker2',
          jointIds: ['O6', 'F'],
          lengths: [['O6', 'F', p.f]],
        },
      ];
      return {
        joints,
        links,
        input: { kind: 'rotary', pivot: 'O4', out: 'B', length: p.c, theta0: p.theta0 },
        branches: [p.branches[0], p.branches[1]],
        traceJoint: 'P',
      };
    }

    case 'stephenson1': {
      const p = mechanism.params;
      const joints: GraphJoint[] = [
        { id: 'O2', kind: 'R', ground: true, pos: [p.O2[0], p.O2[1]] },
        { id: 'O4', kind: 'R', ground: true, pos: [p.O4[0], p.O4[1]] },
        { id: 'A', kind: 'R' },
        { id: 'B', kind: 'R' },
        { id: 'C', kind: 'R' },
        { id: 'E', kind: 'R' },
        { id: 'F', kind: 'R' },
        { id: 'P', kind: 'R' },
      ];
      const links: GraphLink[] = [
        { id: 'ground1', label: 'Ground d (O₂O₄)', group: 'ground', jointIds: ['O2', 'O4'] },
        {
          id: 'crank',
          label: 'Driven Ternary a (O₂AC)',
          group: 'crank',
          jointIds: ['O2', 'A', 'C'],
          lengths: [['O2', 'A', p.a]],
          rigidPoints: [{ id: 'C', refJ1: 'O2', refJ2: 'A', u: p.C[0], v: p.C[1] }],
        },
        {
          id: 'coupler1',
          label: 'Coupler b (AB)',
          group: 'coupler1',
          jointIds: ['A', 'B'],
          lengths: [['A', 'B', p.b]],
        },
        {
          id: 'rocker1',
          label: 'Ternary Rocker c (O₄BE)',
          group: 'rocker1',
          jointIds: ['O4', 'B', 'E'],
          lengths: [['O4', 'B', p.c]],
          rigidPoints: [{ id: 'E', refJ1: 'O4', refJ2: 'B', u: p.E[0], v: p.E[1] }],
        },
        {
          id: 'coupler2',
          label: 'Path Link e (CF)',
          group: 'coupler2',
          jointIds: ['C', 'F'],
          lengths: [['C', 'F', p.e]],
          rigidPoints: [{ id: 'P', refJ1: 'C', refJ2: 'F', u: p.P[0], v: p.P[1] }],
        },
        {
          id: 'rocker2',
          label: 'Path Link f (EF)',
          group: 'rocker2',
          jointIds: ['E', 'F'],
          lengths: [['E', 'F', p.f]],
        },
      ];
      return {
        joints,
        links,
        input: { kind: 'rotary', pivot: 'O2', out: 'A', length: p.a, theta0: p.theta0 },
        branches: [p.branches[0], p.branches[1]],
        traceJoint: 'P',
      };
    }

    case 'stephenson2A': {
      const p = mechanism.params;
      const joints: GraphJoint[] = [
        { id: 'O2', kind: 'R', ground: true, pos: [p.O2[0], p.O2[1]] },
        { id: 'O4', kind: 'R', ground: true, pos: [p.O4[0], p.O4[1]] },
        { id: 'A', kind: 'R' },
        { id: 'C', kind: 'R' },
        { id: 'B', kind: 'R' },
        { id: 'D', kind: 'R' },
        { id: 'E', kind: 'R' },
        { id: 'P', kind: 'R' },
      ];
      const links: GraphLink[] = [
        { id: 'ground1', label: 'Ground d (O₂O₄)', group: 'ground', jointIds: ['O2', 'O4'] },
        {
          id: 'crank',
          label: 'Driven Ternary a (O₂AC)',
          group: 'crank',
          jointIds: ['O2', 'A', 'C'],
          lengths: [['O2', 'A', p.a]],
          rigidPoints: [{ id: 'C', refJ1: 'O2', refJ2: 'A', u: p.C[0], v: p.C[1] }],
        },
        {
          id: 'coupler1',
          label: 'Binary Link b (AB)',
          group: 'coupler1',
          jointIds: ['A', 'B'],
          lengths: [['A', 'B', p.b]],
        },
        {
          id: 'rocker1',
          label: 'Binary Link c (CD)',
          group: 'rocker1',
          jointIds: ['C', 'D'],
          lengths: [['C', 'D', p.c]],
        },
        {
          id: 'coupler2',
          label: 'Floating Ternary d₂ (BDE)',
          group: 'coupler2',
          jointIds: ['B', 'D', 'E'],
          lengths: [['B', 'D', p.d2]],
          rigidPoints: [
            { id: 'E', refJ1: 'B', refJ2: 'D', u: p.E[0], v: p.E[1] },
            { id: 'P', refJ1: 'B', refJ2: 'D', u: p.P[0], v: p.P[1] },
          ],
        },
        {
          id: 'rocker2',
          label: 'Rocker f (O₄E)',
          group: 'rocker2',
          jointIds: ['O4', 'E'],
          lengths: [['O4', 'E', p.f]],
        },
      ];
      return {
        joints,
        links,
        input: { kind: 'rotary', pivot: 'O2', out: 'A', length: p.a, theta0: p.theta0 },
        branches: [],
        traceJoint: 'P',
      };
    }

    case 'stephenson2B': {
      const p = mechanism.params;
      const joints: GraphJoint[] = [
        { id: 'O2', kind: 'R', ground: true, pos: [p.O2[0], p.O2[1]] },
        { id: 'O4', kind: 'R', ground: true, pos: [p.O4[0], p.O4[1]] },
        { id: 'A', kind: 'R' },
        { id: 'B', kind: 'R' },
        { id: 'C', kind: 'R' },
        { id: 'D', kind: 'R' },
        { id: 'E', kind: 'R' },
        { id: 'P', kind: 'R' },
      ];
      const links: GraphLink[] = [
        { id: 'ground1', label: 'Ground d (O₂O₄)', group: 'ground', jointIds: ['O2', 'O4'] },
        {
          id: 'crank',
          label: 'Driven Crank a (O₄A)',
          group: 'crank',
          jointIds: ['O4', 'A'],
          lengths: [['O4', 'A', p.a]],
        },
        {
          id: 'rocker1',
          label: 'Grounded Ternary b (O₂BC)',
          group: 'rocker1',
          jointIds: ['O2', 'B', 'C'],
          lengths: [['O2', 'B', p.b]],
          rigidPoints: [{ id: 'C', refJ1: 'O2', refJ2: 'B', u: p.C[0], v: p.C[1] }],
        },
        {
          id: 'coupler1',
          label: 'Floating Ternary d₂ (ADE)',
          group: 'coupler1',
          jointIds: ['A', 'D', 'E'],
          lengths: [['A', 'D', p.d2]],
          rigidPoints: [
            { id: 'E', refJ1: 'A', refJ2: 'D', u: p.E[0], v: p.E[1] },
            { id: 'P', refJ1: 'A', refJ2: 'D', u: p.P[0], v: p.P[1] },
          ],
        },
        {
          id: 'coupler2',
          label: 'Binary Link c (BD)',
          group: 'coupler2',
          jointIds: ['B', 'D'],
          lengths: [['B', 'D', p.c]],
        },
        {
          id: 'rocker2',
          label: 'Binary Link e (CE)',
          group: 'rocker2',
          jointIds: ['C', 'E'],
          lengths: [['C', 'E', p.e]],
        },
      ];
      return {
        joints,
        links,
        input: { kind: 'rotary', pivot: 'O4', out: 'A', length: p.a, theta0: p.theta0 },
        branches: [],
        traceJoint: 'P',
      };
    }

    case 'stephenson3B': {
      const p = mechanism.params;
      const joints: GraphJoint[] = [
        { id: 'O2', kind: 'R', ground: true, pos: [p.O2[0], p.O2[1]] },
        { id: 'O4', kind: 'R', ground: true, pos: [p.O4[0], p.O4[1]] },
        { id: 'O6', kind: 'R', ground: true, pos: [p.O6[0], p.O6[1]] },
        { id: 'D', kind: 'R' },
        { id: 'A', kind: 'R' },
        { id: 'B', kind: 'R' },
        { id: 'C', kind: 'R' },
        { id: 'P', kind: 'R' },
      ];
      const links: GraphLink[] = [
        { id: 'ground1', label: 'Ground (O₂O₄O₆)', group: 'ground', jointIds: ['O2', 'O4', 'O6'] },
        {
          id: 'crank',
          label: 'Driven Path Crank f (O₆D)',
          group: 'crank',
          jointIds: ['O6', 'D'],
          lengths: [['O6', 'D', p.f]],
        },
        {
          id: 'rocker1',
          label: 'Rocker a (O₂A)',
          group: 'rocker1',
          jointIds: ['O2', 'A'],
          lengths: [['O2', 'A', p.a]],
        },
        {
          id: 'coupler1',
          label: 'Floating Ternary b (ABC)',
          group: 'coupler1',
          jointIds: ['A', 'B', 'C'],
          lengths: [['A', 'B', p.b]],
          rigidPoints: [{ id: 'C', refJ1: 'A', refJ2: 'B', u: p.C[0], v: p.C[1] }],
        },
        {
          id: 'rocker2',
          label: 'Rocker c (O₄B)',
          group: 'rocker2',
          jointIds: ['O4', 'B'],
          lengths: [['O4', 'B', p.c]],
        },
        {
          id: 'coupler2',
          label: 'Path Coupler d₂ (CD)',
          group: 'coupler2',
          jointIds: ['C', 'D'],
          lengths: [['C', 'D', p.d2]],
          rigidPoints: [{ id: 'P', refJ1: 'C', refJ2: 'D', u: p.P[0], v: p.P[1] }],
        },
      ];
      return {
        joints,
        links,
        input: { kind: 'rotary', pivot: 'O6', out: 'D', length: p.f, theta0: p.theta0 },
        branches: [],
        traceJoint: 'P',
      };
    }

    case 'custom': {
      return mechanism.params.graph;
    }
  }
}

/**
 * Compile a SolvePlan from any valid 1-DOF MechanismGraph.
 * Emits closed-form steps (crank, actuator, RRR dyad, RRP, RPR, PRR, rigid) in topological order.
 * If unknowns remain after dyad reduction (a higher-class Assur group such as a triad),
 * emits a damped Newton-Raphson step (`kind: 'newton'`) for just that coupled group's loop-closure
 * equations, marks its joints known, and resumes closed-form reduction for any downstream points.
 */
export function compileSolvePlan(
  graph: MechanismGraph,
  mechanismType: MechanismType = 'fourbar',
  initialGuess?: Record<string, Vec2>,
): SolvePlan {
  const mobility = validateMobility(graph);
  if (!mobility.valid) {
    throw new Error(mobility.reason ?? `Invalid mechanism mobility (DOF = ${mobility.dof})`);
  }

  const groundJoints: Record<string, Vec2> = {};
  const known = new Set<string>();
  const jointById = new Map<string, GraphJoint>();

  for (const joint of graph.joints) {
    jointById.set(joint.id, joint);
    if (joint.ground) {
      if (!joint.pos) {
        throw new Error(`Ground joint "${joint.id}" is missing coordinates.`);
      }
      groundJoints[joint.id] = [joint.pos[0], joint.pos[1]];
      known.add(joint.id);
    }
  }

  const steps: SolveStep[] = [];
  let actuatorBounds: [number, number] | undefined;

  // Step 1: Input step
  if (graph.input.kind === 'rotary') {
    if (!known.has(graph.input.pivot)) {
      throw new Error(`Rotary input pivot "${graph.input.pivot}" must be a ground joint.`);
    }
    steps.push({
      kind: 'crank',
      pivot: graph.input.pivot,
      out: graph.input.out,
      length: graph.input.length,
    });
    known.add(graph.input.out);
  } else {
    if (!known.has(graph.input.basePivot) || !known.has(graph.input.armPivot)) {
      throw new Error(
        `Actuator input pivots "${graph.input.basePivot}" and "${graph.input.armPivot}" must be ground joints.`,
      );
    }
    steps.push({
      kind: 'actuator',
      basePivot: graph.input.basePivot,
      armPivot: graph.input.armPivot,
      armLength: graph.input.armLength,
      minLength: graph.input.minLength,
      maxLength: graph.input.maxLength,
      branch: graph.input.branch,
      out: graph.input.out,
    });
    actuatorBounds = [graph.input.minLength, graph.input.maxLength];
    known.add(graph.input.out);
  }

  // Build adjacency of length constraints: jointId -> Array<{ neighbor: string; length: number }>
  const lengthConstraints = new Map<string, Array<{ neighbor: string; length: number }>>();
  const addLen = (a: string, b: string, L: number) => {
    let listA = lengthConstraints.get(a);
    if (!listA) {
      listA = [];
      lengthConstraints.set(a, listA);
    }
    if (!listA.some((c) => c.neighbor === b)) {
      listA.push({ neighbor: b, length: L });
    }
    let listB = lengthConstraints.get(b);
    if (!listB) {
      listB = [];
      lengthConstraints.set(b, listB);
    }
    if (!listB.some((c) => c.neighbor === a)) {
      listB.push({ neighbor: a, length: L });
    }
  };

  for (const link of graph.links) {
    if (link.lengths) {
      for (const [a, b, L] of link.lengths) {
        addLen(a, b, L);
      }
    }
  }

  const getPairLength = (a: string, b: string): number | null => {
    const list = lengthConstraints.get(a);
    if (list) {
      const hit = list.find((c) => c.neighbor === b);
      if (hit) return hit.length;
    }
    const ga = groundJoints[a];
    const gb = groundJoints[b];
    if (ga && gb) return Math.hypot(gb[0] - ga[0], gb[1] - ga[1]);
    return null;
  };

  let branchCursor = 0;
  const nextBranch = (): Branch => {
    const b = graph.branches[branchCursor];
    branchCursor++;
    return b === -1 ? -1 : 1;
  };

  const reduceClosedForm = () => {
    let progress = true;
    while (progress) {
      progress = false;

      // 1. Emit rigid points whose reference pair is known
      for (const link of graph.links) {
        if (!link.rigidPoints) continue;
        for (const rp of link.rigidPoints) {
          if (!known.has(rp.id) && known.has(rp.refJ1) && known.has(rp.refJ2)) {
            steps.push({
              kind: 'rigid',
              j1: rp.refJ1,
              j2: rp.refJ2,
              u: rp.u,
              v: rp.v,
              out: rp.id,
            });
            known.add(rp.id);
            progress = true;
          }
        }
      }

      // 2. Emit RPR inverted-slider steps
      for (const link of graph.links) {
        const slot = link.rprSlot;
        if (!slot) continue;
        if (!known.has(slot.out) && known.has(slot.pivot) && known.has(slot.pin)) {
          steps.push({
            kind: 'rpr',
            j1: slot.pivot,
            j2: slot.pin,
            offset: slot.length,
            out: slot.out,
          });
          known.add(slot.out);
          progress = true;
        }
      }

      // 3. Emit RRR / RRP / PRR dyads for unknown joints
      for (const joint of graph.joints) {
        if (known.has(joint.id)) continue;

        const constraints = lengthConstraints.get(joint.id) ?? [];
        const knownNeighbors = constraints.filter((c) => known.has(c.neighbor));

        if (joint.kind === 'P' && joint.sliderAxis && knownNeighbors.length >= 1) {
          const c1 = knownNeighbors[0]!;
          const axis = joint.sliderAxis;
          if (!axis.carrierJoints) {
            steps.push({
              kind: 'rrp',
              j1: c1.neighbor,
              L1: c1.length,
              guideOrigin: [axis.origin[0], axis.origin[1]],
              guideDir: [Math.cos(axis.angleRad), Math.sin(axis.angleRad)],
              branch: nextBranch(),
              out: joint.id,
            });
            known.add(joint.id);
            progress = true;
            break;
          } else if (known.has(axis.carrierJoints[0]) && known.has(axis.carrierJoints[1])) {
            steps.push({
              kind: 'prr',
              j1: c1.neighbor,
              L1: c1.length,
              guideJ1: axis.carrierJoints[0],
              guideJ2: axis.carrierJoints[1],
              localOrigin: [axis.origin[0], axis.origin[1]],
              localAngleRad: axis.angleRad,
              branch: nextBranch(),
              out: joint.id,
            });
            known.add(joint.id);
            progress = true;
            break;
          }
        } else if (joint.kind === 'R' && knownNeighbors.length >= 2) {
          const c1 = knownNeighbors[0]!;
          const c2 = knownNeighbors[1]!;
          steps.push({
            kind: 'dyad',
            j1: c1.neighbor,
            j2: c2.neighbor,
            L1: c1.length,
            L2: c2.length,
            branch: nextBranch(),
            out: joint.id,
          });
          known.add(joint.id);
          progress = true;
          break;
        }
      }
    }
  };

  reduceClosedForm();

  // Check for higher-class Assur groups (triads / coupled loops) requiring Newton iteration
  let hasNewtonStep = false;
  const remainingIds = graph.joints.filter((j) => !known.has(j.id)).map((j) => j.id);
  if (remainingIds.length > 0) {
    // Map rigid point definitions for unresolved joints
    const rigidDefById = new Map<string, { refJ1: string; refJ2: string; u: number; v: number }>();
    for (const link of graph.links) {
      if (!link.rigidPoints) continue;
      for (const rp of link.rigidPoints) {
        if (!known.has(rp.id)) {
          rigidDefById.set(rp.id, { refJ1: rp.refJ1, refJ2: rp.refJ2, u: rp.u, v: rp.v });
        }
      }
    }

    const substitutedRigidPoints: NewtonSubstitutedRigid[] = [];
    const subSet = new Set<string>();
    const unknownJoints: string[] = [];

    for (const id of remainingIds) {
      const rp = rigidDefById.get(id);
      const hasConstraint = (lengthConstraints.get(id)?.length ?? 0) > 0;
      if (rp) {
        if (hasConstraint) {
          const refLen = getPairLength(rp.refJ1, rp.refJ2);
          if (refLen !== null && refLen > 1e-12) {
            substitutedRigidPoints.push({
              id,
              refJ1: rp.refJ1,
              refJ2: rp.refJ2,
              refLength: refLen,
              u: rp.u,
              v: rp.v,
            });
            subSet.add(id);
            continue;
          }
        } else {
          // Pure trailing rigid point (e.g. trace point P): resolve after Newton step
          continue;
        }
      }
      if (hasConstraint || jointById.get(id)?.kind === 'P') {
        unknownJoints.push(id);
      }
    }

    const groupSet = new Set<string>([...unknownJoints, ...subSet]);
    const distanceConstraints: NewtonDistanceConstraint[] = [];
    const seenPairs = new Set<string>();
    for (const link of graph.links) {
      if (!link.lengths) continue;
      for (const [a, b, L] of link.lengths) {
        if (!groupSet.has(a) && !groupSet.has(b)) continue;
        const key = a < b ? `${a}|${b}` : `${b}|${a}`;
        if (seenPairs.has(key)) continue;
        seenPairs.add(key);
        distanceConstraints.push({ j1: a, j2: b, length: L });
      }
    }

    const sliderConstraints: NewtonSliderConstraint[] = [];
    for (const id of unknownJoints) {
      const j = jointById.get(id);
      if (j?.kind === 'P' && j.sliderAxis && !j.sliderAxis.carrierJoints) {
        sliderConstraints.push({
          joint: id,
          origin: [j.sliderAxis.origin[0], j.sliderAxis.origin[1]],
          dir: [Math.cos(j.sliderAxis.angleRad), Math.sin(j.sliderAxis.angleRad)],
        });
      }
    }

    const numUnknowns = 2 * unknownJoints.length;
    const numEquations = distanceConstraints.length + sliderConstraints.length;
    if (numUnknowns > 0 && numEquations === numUnknowns) {
      steps.push({
        kind: 'newton',
        unknownJoints,
        substitutedRigidPoints,
        distanceConstraints,
        ...(sliderConstraints.length > 0 ? { sliderConstraints } : {}),
        ...(initialGuess ? { initialGuess } : {}),
      });
      for (const id of groupSet) known.add(id);
      hasNewtonStep = true;
      // Resolve any downstream rigid points (e.g. trace point P) or trailing dyads
      reduceClosedForm();
    }
  }

  const unresolvedJoints: string[] = [];
  for (const joint of graph.joints) {
    if (!known.has(joint.id)) {
      unresolvedJoints.push(joint.id);
    }
  }

  return {
    mechanismType,
    solveClass: hasNewtonStep || unresolvedJoints.length > 0 ? 'iterative' : 'closed-form',
    inputKind: graph.input.kind,
    groundJoints,
    steps,
    traceJoint: graph.traceJoint,
    ...(actuatorBounds ? { actuatorBounds } : {}),
    ...(unresolvedJoints.length > 0 ? { unresolvedJoints } : {}),
  };
}
