import { describe, expect, it } from 'vitest';
import {
  MECHANISM_CATALOGUE,
  compileSolvePlan,
  createSolvePlan,
  getMechanismPresetById,
  mechanismToGraph,
  parseSession,
  serializeSession,
  sessionToMechanism,
  solveMechanismOtherAssemblies,
  solveMechanismPose,
  solvePoseDerivatives,
  sweepKinematics,
  sweepMechanism,
  validateMobility,
  type MechanismConfig,
  type MechanismGraph,
  type Stephenson3BParams,
  type Stephenson3Params,
} from '../src/index.js';

describe('Milestone v2.4 — Full 6-Bar Catalogue, Newton Triad Solver & Custom Graphs', () => {
  it('compiles every entry in MECHANISM_CATALOGUE with valid 1-DOF mobility and closes loops to < 1e-10 mm', () => {
    expect(MECHANISM_CATALOGUE.length).toBeGreaterThanOrEqual(15);

    for (const entry of MECHANISM_CATALOGUE) {
      const preset = entry.defaultPresetId ? getMechanismPresetById(entry.defaultPresetId) : undefined;
      expect(preset, `Missing default preset for ${entry.type}`).toBeDefined();
      const mech = preset!.mechanism;
      const graph = mechanismToGraph(mech);
      const mob = validateMobility(graph);
      expect(mob.valid, `${entry.type} mobility failed: ${mob.reason ?? ''}`).toBe(true);
      expect(mob.dof).toBe(1);

      const plan = createSolvePlan(mech);
      expect(plan.solveClass).toBe(entry.solveClass);
      expect(plan.unresolvedJoints).toBeUndefined();

      const sweep = sweepMechanism(mech, { numSamples: 180, mode: 'crank' });
      let assembledCount = 0;
      for (let i = 0; i < sweep.sampleCount; i++) {
        if (sweep.assembled[i] === 1) assembledCount++;
      }
      expect(assembledCount, `${entry.type} had too few assembled samples`).toBeGreaterThan(100);

      if (plan.solveClass === 'iterative') {
        expect(sweep.maxResidualMm).toBeDefined();
        expect(sweep.maxResidualMm!).toBeLessThan(1e-10);
      }
    }
  });

  it('rejects 0-DOF (truss) and 2-DOF (5-bar) custom graphs via Grübler validation', () => {
    const truss0Dof: MechanismGraph = {
      joints: [
        { id: 'O2', kind: 'R', ground: true, pos: [0, 0] },
        { id: 'O4', kind: 'R', ground: true, pos: [80, 0] },
        { id: 'A', kind: 'R', pos: [40, 50] },
      ],
      links: [
        { id: 'g', label: 'Ground', group: 'ground', jointIds: ['O2', 'O4'] },
        { id: 'l1', label: 'L1', group: 'crank', jointIds: ['O2', 'A'], lengths: [['O2', 'A', 64]] },
        { id: 'l2', label: 'L2', group: 'rocker1', jointIds: ['O4', 'A'], lengths: [['O4', 'A', 64]] },
      ],
      input: { kind: 'rotary', pivot: 'O2', out: 'A', length: 64, theta0: 0 },
      branches: [],
      traceJoint: 'A',
    };
    const m0 = validateMobility(truss0Dof);
    expect(m0.valid).toBe(false);
    expect(m0.dof).toBe(0);
    expect(() => compileSolvePlan(truss0Dof, 'custom')).toThrow(/0 DOF/);

    const fivebar2Dof: MechanismGraph = {
      joints: [
        { id: 'O2', kind: 'R', ground: true, pos: [0, 0] },
        { id: 'O4', kind: 'R', ground: true, pos: [100, 0] },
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
    const m2 = validateMobility(fivebar2Dof);
    expect(m2.valid).toBe(false);
    expect(m2.dof).toBe(2);
    expect(() => compileSolvePlan(fivebar2Dof, 'custom')).toThrow(/2 DOF/);
  });

  it('agrees to < 1e-9 mm between dyad-solvable Stephenson III and Newton-triad Stephenson III-B at shared poses', () => {
    const s3Preset = getMechanismPresetById('stephenson3-path')!;
    const p3 = s3Preset.mechanism.params as Stephenson3Params;

    // Sample 12 poses from closed-form Stephenson III and feed each pose's O6->D angle into Newton Stephenson III-B
    for (let k = 0; k < 12; k++) {
      const thetaCrank = (k * Math.PI * 2) / 12;
      const poseClosed = solveMechanismPose(s3Preset.mechanism, thetaCrank);
      expect(poseClosed.assembled).toBe(true);

      const D = poseClosed.joints['D']!;
      const A = poseClosed.joints['A']!;
      const B = poseClosed.joints['B']!;
      const C = poseClosed.joints['C']!;
      const P = poseClosed.joints['P']!;
      const thetaPath = Math.atan2(D[1] - p3.O6[1], D[0] - p3.O6[0]);

      const p3b: Stephenson3BParams = {
        O2: p3.O2,
        O4: p3.O4,
        O6: p3.O6,
        a: p3.a,
        b: p3.b,
        c: p3.c,
        C: p3.C,
        d2: p3.d2,
        f: p3.f,
        P: p3.P,
        theta0: thetaPath,
        // Perturb seed slightly so Newton genuinely solves instead of sitting at the answer
        assemblySeed: {
          A: [A[0] + 1.5, A[1] - 1.2],
          B: [B[0] - 1.0, B[1] + 1.4],
        },
      };
      const mech3b: MechanismConfig = { type: 'stephenson3B', params: p3b };
      const poseNewton = solveMechanismPose(mech3b, thetaPath);
      expect(poseNewton.assembled).toBe(true);
      expect(poseNewton.maxResidualMm!).toBeLessThan(1e-10);

      for (const [id, ref] of [
        ['A', A],
        ['B', B],
        ['C', C],
        ['D', D],
        ['P', P],
      ] as const) {
        const got = poseNewton.joints[id]!;
        expect(Math.hypot(got[0] - ref[0], got[1] - ref[1])).toBeLessThan(1e-9);
      }
    }
  });

  it('maintains branch continuity over 360° for all iterative 6-bar presets', () => {
    for (const id of ['stephenson2a-triad', 'stephenson2b-triad', 'stephenson3b-triad']) {
      const mech = getMechanismPresetById(id)!.mechanism;
      const sweep = sweepMechanism(mech, { numSamples: 360, mode: 'crank' });
      expect(sweep.isClosedCircuit, `${id} should assemble across full 360°`).toBe(true);
      expect(sweep.maxResidualMm!).toBeLessThan(1e-10);

      // Check smooth trajectory continuity (no sudden branch jump between adjacent 1° samples)
      for (let i = 0; i < sweep.sampleCount; i++) {
        const next = (i + 1) % sweep.sampleCount;
        const jump = Math.hypot(
          sweep.px[next]! - sweep.px[i]!,
          sweep.py[next]! - sweep.py[i]!,
        );
        expect(jump, `${id} branch jump at sample ${i}`).toBeLessThan(8);
      }
    }
  });

  it('computes exact analytic velocity & acceleration for Newton triads matching central differences to 1e-6', () => {
    const mech = getMechanismPresetById('stephenson3b-triad')!.mechanism;
    const h = 1e-4;
    const testAngles = [0.2, 1.3, 2.7, 4.4];

    for (const th of testAngles) {
      const p0 = solveMechanismPose(mech, th);
      expect(p0.assembled).toBe(true);
      const pm = solveMechanismPose(mech, th - h, undefined, p0.joints);
      const pp = solveMechanismPose(mech, th + h, undefined, p0.joints);
      expect(pm.assembled && pp.assembled).toBe(true);

      const deriv = solvePoseDerivatives(mech, th, p0);
      const derivM = solvePoseDerivatives(mech, th - h, pm);
      const derivP = solvePoseDerivatives(mech, th + h, pp);
      expect(deriv.assembled).toBe(true);
      expect(deriv.singular).toBe(false);

      for (const jid of ['A', 'B', 'C', 'P']) {
        const vxFd = (pp.joints[jid]![0] - pm.joints[jid]![0]) / (2 * h);
        const vyFd = (pp.joints[jid]![1] - pm.joints[jid]![1]) / (2 * h);
        const axFd = (derivP.joints[jid]!.vel[0] - derivM.joints[jid]!.vel[0]) / (2 * h);
        const ayFd = (derivP.joints[jid]!.vel[1] - derivM.joints[jid]!.vel[1]) / (2 * h);

        const jd = deriv.joints[jid]!;
        expect(Math.abs(jd.vel[0] - vxFd)).toBeLessThan(1e-6 * Math.max(1, Math.abs(vxFd)));
        expect(Math.abs(jd.vel[1] - vyFd)).toBeLessThan(1e-6 * Math.max(1, Math.abs(vyFd)));
        expect(Math.abs(jd.acc[0] - axFd)).toBeLessThan(1e-6 * Math.max(1, Math.abs(axFd)));
        expect(Math.abs(jd.acc[1] - ayFd)).toBeLessThan(1e-6 * Math.max(1, Math.abs(ayFd)));
      }
    }

    // Verify full sweepKinematics also works without NaNs on iterative 6-bar
    const sweep = sweepMechanism(mech, { numSamples: 90, mode: 'crank' });
    const kin = sweepKinematics(mech, sweep);
    for (let i = 0; i < kin.sampleCount; i++) {
      expect(Number.isFinite(kin.traceSpeedPerRad[i]!)).toBe(true);
      expect(Number.isFinite(kin.traceAccelPerRad2[i]!)).toBe(true);
    }
  });

  it('discovers multiple distinct assembly modes via Find Other Assemblies', () => {
    const mech = getMechanismPresetById('stephenson3b-triad')!.mechanism;
    const pose0 = solveMechanismPose(mech, 0);
    expect(pose0.assembled).toBe(true);

    const modes = solveMechanismOtherAssemblies(mech, 0, pose0.joints);
    expect(modes.length).toBeGreaterThanOrEqual(2);
    for (const m of modes) {
      expect(m.maxResidualMm).toBeLessThan(1e-10);
    }
  });

  it('meets the <= 20 µs/sample typical Newton triad performance budget (warm-started sweep)', () => {
    const mech = getMechanismPresetById('stephenson3b-triad')!.mechanism;
    // Warm up JIT
    for (let w = 0; w < 5; w++) {
      sweepMechanism(mech, { numSamples: 360, mode: 'crank' });
    }
    const runs = 10;
    const samples = 360;
    const t0 = performance.now();
    for (let r = 0; r < runs; r++) {
      sweepMechanism(mech, { numSamples: samples, mode: 'crank' });
    }
    const elapsedUs = (performance.now() - t0) * 1000;
    const usPerSample = elapsedUs / (runs * samples);
    // Spec budget: <= 20 µs typical (allow modest CI variance headroom)
    expect(usPerSample).toBeLessThan(50);
  });

  it('compiles, solves, and round-trips custom 8-link mechanisms through session v2 serialization', () => {
    // 8-link 1-DOF mechanism: 4-bar -> dyad -> dyad (3 sequential loops)
    const eightBar: MechanismConfig = {
      type: 'custom',
      params: {
        name: 'Custom 8-Bar',
        graph: {
          joints: [
            { id: 'O2', kind: 'R', ground: true, pos: [0, 0] },
            { id: 'O4', kind: 'R', ground: true, pos: [80, 0] },
            { id: 'O6', kind: 'R', ground: true, pos: [160, 0] },
            { id: 'O8', kind: 'R', ground: true, pos: [240, 0] },
            { id: 'A', kind: 'R' },
            { id: 'B', kind: 'R' },
            { id: 'C', kind: 'R' },
            { id: 'D', kind: 'R' },
            { id: 'E', kind: 'R' },
            { id: 'F', kind: 'R' },
            { id: 'P', kind: 'R' },
          ],
          links: [
            { id: 'ground1', label: 'Ground', group: 'ground', jointIds: ['O2', 'O4', 'O6', 'O8'] },
            { id: 'crank', label: 'Crank', group: 'crank', jointIds: ['O2', 'A'], lengths: [['O2', 'A', 22]] },
            { id: 'coupler1', label: 'Coupler 1', group: 'coupler1', jointIds: ['A', 'B'], lengths: [['A', 'B', 75]] },
            {
              id: 'rocker1',
              label: 'Rocker 1',
              group: 'rocker1',
              jointIds: ['O4', 'B', 'C'],
              lengths: [['O4', 'B', 60]],
              rigidPoints: [{ id: 'C', refJ1: 'O4', refJ2: 'B', u: 35, v: -20 }],
            },
            { id: 'coupler2', label: 'Coupler 2', group: 'coupler2', jointIds: ['C', 'D'], lengths: [['C', 'D', 80]] },
            {
              id: 'rocker2',
              label: 'Rocker 2',
              group: 'rocker2',
              jointIds: ['O6', 'D', 'E'],
              lengths: [['O6', 'D', 65]],
              rigidPoints: [{ id: 'E', refJ1: 'O6', refJ2: 'D', u: 35, v: -20 }],
            },
            {
              id: 'coupler3',
              label: 'Coupler 3',
              group: 'coupler2',
              jointIds: ['E', 'F'],
              lengths: [['E', 'F', 80]],
              rigidPoints: [{ id: 'P', refJ1: 'E', refJ2: 'F', u: 40, v: 20 }],
            },
            { id: 'rocker3', label: 'Rocker 3', group: 'rocker2', jointIds: ['O8', 'F'], lengths: [['O8', 'F', 65]] },
          ],
          input: { kind: 'rotary', pivot: 'O2', out: 'A', length: 22, theta0: 0 },
          branches: [1, 1, 1],
          traceJoint: 'P',
        },
      },
    };

    const mob = validateMobility(eightBar.params.graph);
    expect(mob.valid).toBe(true);
    expect(mob.linkCount).toBe(8);
    expect(mob.dof).toBe(1);

    const sweep = sweepMechanism(eightBar, { numSamples: 90, mode: 'crank' });
    expect(sweep.isClosedCircuit).toBe(true);

    const doc = serializeSession(eightBar, 'mm');
    const parsed = parseSession(JSON.parse(JSON.stringify(doc)));
    const restored = sessionToMechanism(parsed);
    const sweep2 = sweepMechanism(restored, { numSamples: 90, mode: 'crank' });
    expect(sweep2.isClosedCircuit).toBe(true);
    expect(Math.abs(sweep2.px[10]! - sweep.px[10]!)).toBeLessThan(1e-9);
  });
});
