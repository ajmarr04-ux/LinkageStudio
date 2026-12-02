import { describe, expect, it } from 'vitest';
import {
  compileSolvePlan,
  createFourBarPlan,
  createSolvePlan,
  createStephenson3Plan,
  createWatt2Plan,
  executeSolvePlan,
  getMechanismPresetById,
  MECHANISM_PRESETS,
  mechanismToGraph,
  solveMechanismPose,
  sweepMechanism,
  TWO_PI,
  validateMobility,
  type MechanismGraph,
} from '../src/index.js';

describe('Plan Compiler & Grübler mobility validation', () => {
  it('validates M = 1 DOF for every built-in preset graph', () => {
    for (const preset of MECHANISM_PRESETS) {
      const graph = mechanismToGraph(preset.mechanism);
      const mob = validateMobility(graph);
      expect(mob.valid, `Preset ${preset.id}: ${mob.reason ?? ''}`).toBe(true);
      expect(mob.dof).toBe(1);

      const plan = compileSolvePlan(graph, preset.mechanism.type);
      const isTriad =
        preset.mechanism.type === 'stephenson2A' ||
        preset.mechanism.type === 'stephenson2B' ||
        preset.mechanism.type === 'stephenson3B';
      expect(plan.solveClass).toBe(isTriad ? 'iterative' : 'closed-form');
      expect(plan.steps.length).toBeGreaterThanOrEqual(2);
    }
  });

  it('rejects 0-DOF rigid truss and 2-DOF underconstrained 5-bar graphs', () => {
    // 0-DOF triangle: n = 3 links, j = 3 revolute joints -> M = 3(2) - 2(3) = 0
    const truss: MechanismGraph = {
      joints: [
        { id: 'O2', kind: 'R', ground: true, pos: [0, 0] },
        { id: 'O4', kind: 'R', ground: true, pos: [50, 0] },
        { id: 'A', kind: 'R' },
      ],
      links: [
        { id: 'g', label: 'Ground', group: 'ground', jointIds: ['O2', 'O4'] },
        { id: 'l1', label: 'L1', group: 'crank', jointIds: ['O2', 'A'], lengths: [['O2', 'A', 40]] },
        { id: 'l2', label: 'L2', group: 'rocker1', jointIds: ['O4', 'A'], lengths: [['O4', 'A', 40]] },
      ],
      input: { kind: 'rotary', pivot: 'O2', out: 'A', length: 40, theta0: 0 },
      branches: [1],
      traceJoint: 'A',
    };
    const mob0 = validateMobility(truss);
    expect(mob0.valid).toBe(false);
    expect(mob0.dof).toBe(0);
    expect(() => compileSolvePlan(truss)).toThrow(/0 DOF/);

    // 2-DOF 5-bar: n = 5 links, j = 5 revolute joints -> M = 3(4) - 2(5) = 2
    const fiveBar: MechanismGraph = {
      joints: [
        { id: 'O2', kind: 'R', ground: true, pos: [0, 0] },
        { id: 'O4', kind: 'R', ground: true, pos: [80, 0] },
        { id: 'A', kind: 'R' },
        { id: 'B', kind: 'R' },
        { id: 'C', kind: 'R' },
      ],
      links: [
        { id: 'g', label: 'Ground', group: 'ground', jointIds: ['O2', 'O4'] },
        { id: 'l1', label: 'L1', group: 'crank', jointIds: ['O2', 'A'], lengths: [['O2', 'A', 30]] },
        { id: 'l2', label: 'L2', group: 'coupler1', jointIds: ['A', 'B'], lengths: [['A', 'B', 50]] },
        { id: 'l3', label: 'L3', group: 'coupler2', jointIds: ['B', 'C'], lengths: [['B', 'C', 50]] },
        { id: 'l4', label: 'L4', group: 'rocker1', jointIds: ['O4', 'C'], lengths: [['O4', 'C', 40]] },
      ],
      input: { kind: 'rotary', pivot: 'O2', out: 'A', length: 30, theta0: 0 },
      branches: [1],
      traceJoint: 'B',
    };
    const mob2 = validateMobility(fiveBar);
    expect(mob2.valid).toBe(false);
    expect(mob2.dof).toBe(2);
    expect(() => compileSolvePlan(fiveBar)).toThrow(/2 DOF/);
  });

  it('compiles plans identical to hand-written v1 plans for 4-bar, Watt II, and Stephenson III', () => {
    const fourbar = getMechanismPresetById('crank-rocker')!.mechanism;
    const watt2 = getMechanismPresetById('watt2-series')!.mechanism;
    const steph3 = getMechanismPresetById('stephenson3-path')!.mechanism;

    if (fourbar.type !== 'fourbar' || watt2.type !== 'watt2' || steph3.type !== 'stephenson3') {
      throw new Error('Unexpected preset types');
    }

    const pairs = [
      { compiled: createSolvePlan(fourbar), hand: createFourBarPlan(fourbar.params) },
      { compiled: createSolvePlan(watt2), hand: createWatt2Plan(watt2.params) },
      { compiled: createSolvePlan(steph3), hand: createStephenson3Plan(steph3.params) },
    ];

    for (const { compiled, hand } of pairs) {
      expect(compiled.steps).toEqual(hand.steps);
      expect(compiled.groundJoints).toEqual(hand.groundJoints);
      expect(compiled.traceJoint).toBe(hand.traceJoint);

      for (let i = 0; i < 36; i++) {
        const theta = (i / 36) * TWO_PI;
        const r1 = executeSolvePlan(compiled, theta);
        const r2 = executeSolvePlan(hand, theta);
        expect(r1.assembled).toBe(r2.assembled);
        if (r1.assembled) {
          for (const [jid, pt] of Object.entries(r2.joints)) {
            expect(Math.hypot(r1.joints[jid]![0] - pt[0], r1.joints[jid]![1] - pt[1])).toBeLessThan(1e-12);
          }
        }
      }
    }
  });

  it('compiles Watt I to closed-form sequential dyads and closes all link lengths to < 1e-9 mm', () => {
    const preset = getMechanismPresetById('watt1-general')!;
    const mech = preset.mechanism;
    if (mech.type !== 'watt1') throw new Error('Expected watt1');
    const p = mech.params;

    const plan = createSolvePlan(mech);
    expect(plan.solveClass).toBe('closed-form');

    const sw = sweepMechanism(mech, { numSamples: 360 });
    expect(sw.isClosedCircuit).toBe(true);

    for (let i = 0; i < 36; i++) {
      const theta = (i / 36) * TWO_PI;
      const pose = solveMechanismPose(mech, theta);
      expect(pose.assembled).toBe(true);
      const { O2, O4, A, B, C, E, F } = pose.joints;
      expect(Math.abs(Math.hypot(A![0] - O2![0], A![1] - O2![1]) - p.a)).toBeLessThan(1e-9);
      expect(Math.abs(Math.hypot(B![0] - A![0], B![1] - A![1]) - p.b)).toBeLessThan(1e-9);
      expect(Math.abs(Math.hypot(B![0] - O4![0], B![1] - O4![1]) - p.c)).toBeLessThan(1e-9);
      expect(Math.abs(Math.hypot(F![0] - C![0], F![1] - C![1]) - p.e)).toBeLessThan(1e-9);
      expect(Math.abs(Math.hypot(F![0] - E![0], F![1] - E![1]) - p.f)).toBeLessThan(1e-9);
    }
  });

  it('classifies a 1-DOF graph containing an unreduced triad as iterative', () => {
    // 6-bar Stephenson I / II triad layout: 6 links, 7 R joints -> 1 DOF, but floating ternary has no dyad
    const triadGraph: MechanismGraph = {
      joints: [
        { id: 'O2', kind: 'R', ground: true, pos: [0, 0] },
        { id: 'O4', kind: 'R', ground: true, pos: [100, 0] },
        { id: 'A', kind: 'R' },
        { id: 'B', kind: 'R' },
        { id: 'C', kind: 'R' },
        { id: 'D', kind: 'R' },
        { id: 'E', kind: 'R' },
      ],
      links: [
        { id: 'g', label: 'Ground', group: 'ground', jointIds: ['O2', 'O4'] },
        { id: 'l2', label: 'Crank', group: 'crank', jointIds: ['O2', 'A'], lengths: [['O2', 'A', 25]] },
        { id: 'l3', label: 'Bin1', group: 'coupler1', jointIds: ['A', 'B'], lengths: [['A', 'B', 50]] },
        { id: 'l4', label: 'Bin2', group: 'rocker1', jointIds: ['O4', 'C'], lengths: [['O4', 'C', 55]] },
        {
          id: 'l5',
          label: 'Ternary',
          group: 'coupler2',
          jointIds: ['B', 'D', 'E'],
          lengths: [
            ['B', 'D', 45],
            ['D', 'E', 40],
            ['B', 'E', 50],
          ],
        },
        { id: 'l6', label: 'Bin3', group: 'rocker2', jointIds: ['C', 'D', 'E'], lengths: [['C', 'D', 60]] },
      ],
      input: { kind: 'rotary', pivot: 'O2', out: 'A', length: 25, theta0: 0 },
      branches: [1, 1],
      traceJoint: 'E',
    };
    // Verify mobility is 1 DOF (n=6, j=7: O2,O4,A,B,C,D,E each degree 2 -> 7 joints -> M=15-14=1)
    expect(validateMobility(triadGraph).valid).toBe(true);
    const plan = compileSolvePlan(triadGraph);
    expect(plan.solveClass).toBe('iterative');
    expect(plan.unresolvedJoints?.length).toBeGreaterThan(0);
  });
});
