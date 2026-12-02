import { describe, expect, it } from 'vitest';
import {
  analyzeMechanism,
  compileSolvePlan,
  defaultSessionLoads,
  evaluateKineticsSweep,
  executeSolvePlan,
  getMechanismPresetById,
  radToDeg,
  solveMechanismPose,
  solvePoseDerivatives,
  solvePRRDyad,
  sweepKinematics,
  sweepMechanism,
  TWO_PI,
  type MechanismConfig,
  type MechanismGraph,
} from '../src/index.js';

describe('Slider joints, actuators, derivatives, and virtual-work force', () => {
  it('matches exact textbook closed-form formula for centred and offset slider-cranks', () => {
    const cases = [
      { a: 30, b: 90, e: 0 },
      { a: 30, b: 95, e: 20 },
      { a: 25, b: 80, e: -15 },
    ];

    for (const { a, b, e } of cases) {
      const mech: MechanismConfig = {
        type: 'sliderCrank',
        params: {
          O2: [0, 0],
          a,
          b,
          guideOrigin: [0, e],
          guideAngleRad: 0,
          P: [b, 0],
          branch: 1,
          theta0: 0,
        },
      };

      for (let i = 0; i < 72; i++) {
        const theta = (i / 72) * TWO_PI;
        const pose = solveMechanismPose(mech, theta);
        expect(pose.assembled).toBe(true);
        const expectedX = a * Math.cos(theta) + Math.sqrt(b * b - Math.pow(a * Math.sin(theta) - e, 2));
        expect(pose.joints['B']![0]).toBeCloseTo(expectedX, 10);
        expect(pose.joints['B']![1]).toBeCloseTo(e, 10);
      }

      const sw = sweepMechanism(mech, { numSamples: 720 });
      const diag = analyzeMechanism(mech, sw);
      expect(diag.fullRotation).toBe(true);
      const sd = diag.sliderDiagnostics![0]!;

      // Analytic stroke for offset slider-crank: sqrt((b+a)^2 - e^2) - sqrt((b-a)^2 - e^2)
      const expectedStroke =
        Math.sqrt((b + a) * (b + a) - e * e) - Math.sqrt((b - a) * (b - a) - e * e);
      expect(sd.strokeMm).toBeCloseTo(expectedStroke, 2);

      // Analytic quick-return time ratio for offset slider-crank
      if (e === 0) {
        expect(sd.timeRatio!).toBeCloseTo(1.0, 3);
      } else {
        const thetaExt = Math.asin(e / (b + a));
        const thetaRet = Math.PI + Math.asin(e / (b - a));
        const dt1 = thetaRet - thetaExt;
        const dt2 = TWO_PI - dt1;
        const expectedQ = Math.max(dt1, dt2) / Math.min(dt1, dt2);
        expect(sd.timeRatio!).toBeCloseTo(expectedQ, 3);
      }
    }
  });

  it('matches textbook Whitworth quick-return time ratio', () => {
    const preset = getMechanismPresetById('whitworth-quick-return')!;
    const mech = preset.mechanism;
    if (mech.type !== 'invertedSliderCrank') throw new Error('Expected invertedSliderCrank');

    const sw = sweepMechanism(mech, { numSamples: 720 });
    const diag = analyzeMechanism(mech, sw);
    expect(diag.fullRotation).toBe(true);
    const d = Math.hypot(mech.params.O4[0] - mech.params.O2[0], mech.params.O4[1] - mech.params.O2[1]);
    const a = mech.params.a;
    const expectedQ = (Math.PI + 2 * Math.asin(d / a)) / (Math.PI - 2 * Math.asin(d / a));
    expect(diag.sliderDiagnostics![0]!.timeRatio!).toBeCloseTo(expectedQ, 6);
  });

  it('computes slider pressure angle and triggers warning above threshold', () => {
    const centered = getMechanismPresetById('slider-crank-centered')!.mechanism;
    const sw = sweepMechanism(centered, { numSamples: 720 });
    const diagDefault = analyzeMechanism(centered, sw, { pressureWarningDeg: 30 });
    // asin(30/90) = 19.47 deg < 30 deg
    const expectedMaxDeg = radToDeg(Math.asin(30 / 90));
    expect(radToDeg(diagDefault.sliderDiagnostics![0]!.maxPressureAngleRad)).toBeCloseTo(
      expectedMaxDeg,
      2,
    );
    expect(diagDefault.sliderDiagnostics![0]!.warning).toBe(false);

    const diagStrict = analyzeMechanism(centered, sw, { pressureWarningDeg: 15 });
    expect(diagStrict.sliderDiagnostics![0]!.warning).toBe(true);
  });

  it('solves PRR dyad (moving guide line) accurately', () => {
    // Carrier link from (0,0) to (100,0) rotated by 30 deg; guide along carrier (u=0,v=0,angle=0)
    const phi = Math.PI / 6;
    const gj1: [number, number] = [0, 0];
    const gj2: [number, number] = [100 * Math.cos(phi), 100 * Math.sin(phi)];
    const p1: [number, number] = [20, 40];
    const L1 = 60;
    const res = solvePRRDyad(p1[0], p1[1], gj1[0], gj1[1], gj2[0], gj2[1], 0, 0, 0, L1, 1);
    expect(res.assembled).toBe(true);
    // Distance |J - P1| == L1
    expect(Math.hypot(res.x - p1[0], res.y - p1[1])).toBeCloseTo(L1, 10);
    // Point J lies on carrier line: cross product with (cos phi, sin phi) == 0
    expect(Math.abs(res.x * Math.sin(phi) - res.y * Math.cos(phi))).toBeLessThan(1e-10);

    // Also test compiling a graph with a PRR joint
    const prrGraph: MechanismGraph = {
      joints: [
        { id: 'O2', kind: 'R', ground: true, pos: [0, 0] },
        { id: 'O4', kind: 'R', ground: true, pos: [70, 0] },
        { id: 'A', kind: 'R' },
        {
          id: 'B',
          kind: 'P',
          sliderAxis: { origin: [0, 0], angleRad: 0, carrierJoints: ['O2', 'A'] },
        },
      ],
      links: [
        { id: 'g', label: 'Ground', group: 'ground', jointIds: ['O2', 'O4'] },
        { id: 'crank', label: 'Crank', group: 'crank', jointIds: ['O2', 'A'], lengths: [['O2', 'A', 40]] },
        { id: 'rocker', label: 'Rocker', group: 'rocker1', jointIds: ['O4', 'B'], lengths: [['O4', 'B', 50]] },
        { id: 'slider', label: 'Slider', group: 'slider', jointIds: ['B'] },
      ],
      input: { kind: 'rotary', pivot: 'O2', out: 'A', length: 40, theta0: 0 },
      branches: [1],
      traceJoint: 'B',
    };
    const plan = compileSolvePlan(prrGraph, 'sliderCrank');
    expect(plan.steps.some((s) => s.kind === 'prr')).toBe(true);
    const pose = executeSolvePlan(plan, 0.3);
    expect(pose.assembled).toBe(true);
    expect(Math.hypot(pose.joints['B']![0] - 70, pose.joints['B']![1])).toBeCloseTo(50, 9);
  });

  it('matches analytic 1st and 2nd derivatives against central finite differences to < 1e-6 for all v2.2 types', () => {
    const presetIds = [
      'watt1-general',
      'slider-crank-centered',
      'slider-crank-offset',
      'whitworth-quick-return',
      'sixbar-slider-press',
      'actuator-fourbar-lift',
    ];

    for (const id of presetIds) {
      const mech = getMechanismPresetById(id)!.mechanism;
      const isAct = mech.type === 'actuatorFourBar';
      const qTest = isAct ? 75 : 1.1;
      const h = isAct ? 1e-3 : 1e-4;

      const pMinus = solveMechanismPose(mech, qTest - h);
      const p0 = solveMechanismPose(mech, qTest);
      const pPlus = solveMechanismPose(mech, qTest + h);
      expect(p0.assembled, `${id} should assemble at q=${qTest}`).toBe(true);

      const deriv = solvePoseDerivatives(mech, qTest, p0);
      expect(deriv.singular).toBe(false);

      const ptMinus = pMinus.joints['P']!;
      const pt0 = p0.joints['P']!;
      const ptPlus = pPlus.joints['P']!;

      const fdVx = (ptPlus[0] - ptMinus[0]) / (2 * h);
      const fdVy = (ptPlus[1] - ptMinus[1]) / (2 * h);
      const fdAx = (ptPlus[0] - 2 * pt0[0] + ptMinus[0]) / (h * h);
      const fdAy = (ptPlus[1] - 2 * pt0[1] + ptMinus[1]) / (h * h);

      const anV = deriv.joints['P']!.vel;
      const anA = deriv.joints['P']!.acc;

      const vScale = Math.max(1, Math.hypot(fdVx, fdVy));
      const aScale = Math.max(1, Math.hypot(fdAx, fdAy));

      expect(Math.hypot(anV[0] - fdVx, anV[1] - fdVy) / vScale, `${id} vel`).toBeLessThan(1e-6);
      expect(Math.hypot(anA[0] - fdAx, anA[1] - fdAy) / aScale, `${id} acc`).toBeLessThan(1e-6);
    }
  });

  it('satisfies energy balance for actuator virtual-work force (constant force + spring)', () => {
    const mech = getMechanismPresetById('actuator-fourbar-lift')!.mechanism;
    const sw = sweepMechanism(mech, { numSamples: 720 });
    const kin = sweepKinematics(mech, sw);

    const loads = defaultSessionLoads();
    // Constant downward load of 50 N at trace point P
    loads.forces.push({
      id: 'f1',
      name: 'Payload',
      enabled: true,
      anchor: { kind: 'joint', jointId: 'P' },
      mode: 'fixed',
      vector: [0, -50],
      angleWindowDeg: null,
    });
    // Linear spring between O6 and P
    loads.springs.push({
      id: 's1',
      name: 'Return Spring',
      enabled: true,
      anchorA: { kind: 'joint', jointId: 'O6' },
      anchorB: { kind: 'joint', jointId: 'P' },
      stiffnessNPerMm: 0.5,
      freeLengthMm: 60,
      preloadN: 0,
    });

    const kinetics = evaluateKineticsSweep(mech, sw, kin, loads, 10);
    expect(kinetics.inputKind).toBe('actuator');

    // Trapezoidal integral of F_in(l) dl over [l_min, l_max] (in N*mm -> divide by 1000 for J)
    let workActuatorNmm = 0;
    for (let i = 0; i < sw.sampleCount - 1; i++) {
      const dl = sw.thetas[i + 1]! - sw.thetas[i]!;
      workActuatorNmm += 0.5 * (kinetics.torqueTotal[i]! + kinetics.torqueTotal[i + 1]!) * dl;
    }

    // Exact potential energy change:
    // Load work done BY actuator against F = (0, -50): -(F . (P_end - P_start)) = +50 * (Py_end - Py_start)
    const pyStart = sw.py[0]!;
    const pyEnd = sw.py[sw.sampleCount - 1]!;
    const loadWorkNmm = 50 * (pyEnd - pyStart);

    // Spring energy change: 0.5 * k * ((L_end - L0)^2 - (L_start - L0)^2)
    if (mech.type !== 'actuatorFourBar') throw new Error('Expected actuatorFourBar');
    const o6 = mech.params.O6;
    const lStart = Math.hypot(sw.px[0]! - o6[0], sw.py[0]! - o6[1]);
    const lEnd = Math.hypot(sw.px[sw.sampleCount - 1]! - o6[0], sw.py[sw.sampleCount - 1]! - o6[1]);
    const springWorkNmm = 0.5 * 0.5 * (Math.pow(lEnd - 60, 2) - Math.pow(lStart - 60, 2));

    const expectedTotalNmm = loadWorkNmm + springWorkNmm;
    expect(Math.abs(workActuatorNmm - expectedTotalNmm) / Math.max(1, Math.abs(expectedTotalNmm))).toBeLessThan(1e-3);
  });
});
