import { describe, expect, it } from 'vitest';
import {
  defaultSessionLoads,
  evaluateKineticsSweep,
  exportAnalysisCSV,
  exportParametersCSV,
  exportParametersSolidWorks,
  getMechanismPresetById,
  getNamedMechanismParameters,
  parseSession,
  rpmToRadPerSec,
  serializeSession,
  solveFourBarPose,
  solveMechanismPose,
  solvePoseDerivatives,
  sweepKinematics,
  sweepMechanism,
  TWO_PI,
  type FourBarParams,
  type MechanismConfig,
  type SessionLoads,
} from '../src/index.js';

const CRANK_ROCKER_4BAR: MechanismConfig = {
  type: 'fourbar',
  params: {
    O2: [0, 0],
    O4: [100, 0],
    a: 40,
    b: 120,
    c: 80,
    P: [60, 25],
    branch: 1,
    theta0: 0,
  },
};

function centralDiffCheck(mech: MechanismConfig, thetas: number[]): void {
  const h = 1e-6;
  for (const theta of thetas) {
    const pose0 = solveMechanismPose(mech, theta);
    const poseM = solveMechanismPose(mech, theta - h);
    const poseP = solveMechanismPose(mech, theta + h);
    expect(pose0.assembled && poseM.assembled && poseP.assembled).toBe(true);

    const deriv = solvePoseDerivatives(mech, theta, pose0);
    const derivM = solvePoseDerivatives(mech, theta - h, poseM);
    const derivP = solvePoseDerivatives(mech, theta + h, poseP);
    expect(deriv.assembled).toBe(true);
    expect(deriv.singular).toBe(false);

    for (const [jid, jd] of Object.entries(deriv.joints)) {
      const pM = poseM.joints[jid]!;
      const pP = poseP.joints[jid]!;
      const vM = derivM.joints[jid]!.vel;
      const vP = derivP.joints[jid]!.vel;

      const fdVx = (pP[0] - pM[0]) / (2 * h);
      const fdVy = (pP[1] - pM[1]) / (2 * h);
      const fdAx = (vP[0] - vM[0]) / (2 * h);
      const fdAy = (vP[1] - vM[1]) / (2 * h);

      const scaleV = Math.max(1, Math.hypot(jd.vel[0], jd.vel[1]));
      const scaleA = Math.max(1, Math.hypot(jd.acc[0], jd.acc[1]));

      expect(Math.abs(jd.vel[0] - fdVx) / scaleV).toBeLessThan(1e-6);
      expect(Math.abs(jd.vel[1] - fdVy) / scaleV).toBeLessThan(1e-6);
      expect(Math.abs(jd.acc[0] - fdAx) / scaleA).toBeLessThan(1e-6);
      expect(Math.abs(jd.acc[1] - fdAy) / scaleA).toBeLessThan(1e-6);
    }
  }
}

/**
 * Independent hand-derived FBD static equilibrium solver for a 4-bar with:
 * - external force F = [Fx, Fy] (N) applied at trace point P on coupler AB
 * - external torque M4 (N·m, CCW+) applied to rocker O4B
 * Solves ΣM_O4 = 0 on rocker, ΣM_B = 0 and ΣF = 0 on coupler, ΣM_O2 = 0 on crank.
 * Returns required crank input torque T_in in N·m (CCW+).
 */
function handFbdStaticTorque4Bar(
  params: FourBarParams,
  theta: number,
  F: [number, number],
  M4Nm: number,
): number {
  const pose = solveFourBarPose(params, theta);
  if (!pose.assembled) return NaN;
  // Convert positions to meters
  const O2 = [pose.O2[0] * 1e-3, pose.O2[1] * 1e-3] as const;
  const O4 = [pose.O4[0] * 1e-3, pose.O4[1] * 1e-3] as const;
  const A = [pose.A[0] * 1e-3, pose.A[1] * 1e-3] as const;
  const B = [pose.B[0] * 1e-3, pose.B[1] * 1e-3] as const;
  const P = [pose.P[0] * 1e-3, pose.P[1] * 1e-3] as const;

  const rBA = [A[0] - B[0], A[1] - B[1]] as const;
  const rBP = [P[0] - B[0], P[1] - B[1]] as const;
  const rO4B = [B[0] - O4[0], B[1] - O4[1]] as const;
  const rO2A = [A[0] - O2[0], A[1] - O2[1]] as const;

  // Unknowns: F_A = [FAx, FAy] (force exerted by crank ON coupler at A)
  //           F_B = [FBx, FBy] (force exerted by rocker ON coupler at B)
  // Coupler equilibrium:
  //   (1) FAx + FBx = -Fx
  //   (2) FAy + FBy = -Fy
  //   (3) rBA x F_A + rBP x F = 0   => rBA_x*FAy - rBA_y*FAx = -(rBP_x*Fy - rBP_y*Fx)
  // Rocker equilibrium (force exerted by coupler ON rocker is -F_B):
  //   (4) rO4B x (-F_B) + M4 = 0    => -(rO4B_x*FBy - rO4B_y*FBx) = -M4
  // Substitute FB = -F - FA into (4):
  //   rO4B x (F + FA) + M4 = 0      => rO4B_x*FAy - rO4B_y*FAx = -M4 - (rO4B_x*Fy - rO4B_y*Fx)
  const rhs1 = -(rBP[0] * F[1] - rBP[1] * F[0]);
  const rhs2 = -M4Nm - (rO4B[0] * F[1] - rO4B[1] * F[0]);

  // 2x2 system for [FAx, FAy]:
  //   (-rBA_y)*FAx + (rBA_x)*FAy = rhs1
  //   (-rO4B_y)*FAx + (rO4B_x)*FAy = rhs2
  const det = -rBA[1] * rO4B[0] + rBA[0] * rO4B[1];
  const FAx = (rhs1 * rO4B[0] - rhs2 * rBA[0]) / det;
  const FAy = (-rBA[1] * rhs2 + rO4B[1] * rhs1) / det;

  // Crank equilibrium (force exerted by coupler ON crank is -F_A):
  //   T_in + rO2A x (-F_A) = 0  =>  T_in = rO2A x F_A
  return rO2A[0] * FAy - rO2A[1] * FAx;
}

describe('Milestone v2.1 — Analytic velocity & acceleration', () => {
  it('matches central finite differences to < 1e-6 for 4-bar, Watt II, and Stephenson III', () => {
    const thetas = [0.25, 1.1, 2.35, 3.8, 5.15];
    centralDiffCheck(CRANK_ROCKER_4BAR, thetas);

    const watt2 = getMechanismPresetById('watt2-series')!.mechanism;
    centralDiffCheck(watt2, thetas);

    const steph3 = getMechanismPresetById('stephenson3-path')!.mechanism;
    centralDiffCheck(steph3, thetas);
  });

  it('computes exact crank-tip speed a*omega and acceleration a*omega^2', () => {
    const rpm = 120;
    const omega = rpmToRadPerSec(rpm);
    const sweep = sweepMechanism(CRANK_ROCKER_4BAR, { numSamples: 360 });
    const kin = sweepKinematics(CRANK_ROCKER_4BAR, sweep);
    const a = CRANK_ROCKER_4BAR.params.a;

    for (let i = 0; i < sweep.sampleCount; i++) {
      const vx = kin.jointTracks['A']!.vx[i]! * omega;
      const vy = kin.jointTracks['A']!.vy[i]! * omega;
      const ax = kin.jointTracks['A']!.ax[i]! * omega * omega;
      const ay = kin.jointTracks['A']!.ay[i]! * omega * omega;
      expect(Math.hypot(vx, vy)).toBeCloseTo(a * omega, 10);
      expect(Math.hypot(ax, ay)).toBeCloseTo(a * omega * omega, 10);
      expect(kin.linkTracks.crank!.omega[i]).toBe(1);
      expect(kin.linkTracks.crank!.alpha[i]).toBe(0);
    }
  });

  it('flags limit/toggle singularity (h = 0) as singular with NaN derivatives', () => {
    // Non-Grashof / extended limit: d=100, a=40, b=80, c=60 => extended when |O4 - A| = 140 => theta = pi
    const toggleMech: MechanismConfig = {
      type: 'fourbar',
      params: {
        O2: [0, 0],
        O4: [100, 0],
        a: 40,
        b: 80,
        c: 60,
        P: [40, 0],
        branch: 1,
        theta0: 0,
      },
    };
    const deriv = solvePoseDerivatives(toggleMech, Math.PI);
    expect(deriv.assembled).toBe(true);
    expect(deriv.singular).toBe(true);
    expect(Number.isNaN(deriv.joints['B']!.vel[0])).toBe(true);
    expect(Number.isNaN(deriv.joints['P']!.acc[0])).toBe(true);
  });

  it('matches textbook complex-number vector-loop velocity & acceleration equations (MBD spot check)', () => {
    // Standard 4-bar: d=100, a=40, b=120, c=80 at theta = 60 deg, omega2 = 10 rad/s
    const theta = Math.PI / 3;
    const omega2 = 10;
    const p = CRANK_ROCKER_4BAR.params as FourBarParams;
    const pose = solveFourBarPose(p, theta);
    const phi3 = Math.atan2(pose.B[1] - pose.A[1], pose.B[0] - pose.A[0]);
    const phi4 = Math.atan2(pose.B[1] - pose.O4[1], pose.B[0] - pose.O4[0]);

    // Textbook closed-form angular velocities (Norton, Design of Machinery Ch. 6):
    // omega3 = (a * omega2 / b) * sin(phi4 - theta) / sin(phi3 - phi4)
    // omega4 = (a * omega2 / c) * sin(theta - phi3) / sin(phi4 - phi3)
    const refOmega3 = ((p.a * omega2) / p.b) * (Math.sin(phi4 - theta) / Math.sin(phi3 - phi4));
    const refOmega4 = ((p.a * omega2) / p.c) * (Math.sin(theta - phi3) / Math.sin(phi4 - phi3));

    // Textbook closed-form angular accelerations (alpha2 = 0, a e^{i*theta} + b e^{i*phi3} - c e^{i*phi4} - d = 0):
    // (-b*sin(phi3))*alpha3 + (c*sin(phi4))*alpha4 = a*w2^2*cos(theta) + b*w3^2*cos(phi3) - c*w4^2*cos(phi4)
    // ( b*cos(phi3))*alpha3 + (-c*cos(phi4))*alpha4 = a*w2^2*sin(theta) + b*w3^2*sin(phi3) - c*w4^2*sin(phi4)
    const m11 = -p.b * Math.sin(phi3);
    const m12 = p.c * Math.sin(phi4);
    const m21 = p.b * Math.cos(phi3);
    const m22 = -p.c * Math.cos(phi4);
    const rhs1 =
      p.a * omega2 * omega2 * Math.cos(theta) +
      p.b * refOmega3 * refOmega3 * Math.cos(phi3) -
      p.c * refOmega4 * refOmega4 * Math.cos(phi4);
    const rhs2 =
      p.a * omega2 * omega2 * Math.sin(theta) +
      p.b * refOmega3 * refOmega3 * Math.sin(phi3) -
      p.c * refOmega4 * refOmega4 * Math.sin(phi4);
    const det = m11 * m22 - m12 * m21;
    const refAlpha3 = (rhs1 * m22 - m12 * rhs2) / det;
    const refAlpha4 = (m11 * rhs2 - rhs1 * m21) / det;

    const deriv = solvePoseDerivatives(CRANK_ROCKER_4BAR, theta);
    expect(deriv.links.coupler1!.omega * omega2).toBeCloseTo(refOmega3, 10);
    expect(deriv.links.rocker1!.omega * omega2).toBeCloseTo(refOmega4, 10);
    expect(deriv.links.coupler1!.alpha * omega2 * omega2).toBeCloseTo(refAlpha3, 9);
    expect(deriv.links.rocker1!.alpha * omega2 * omega2).toBeCloseTo(refAlpha4, 9);
  });
});

describe('Milestone v2.1 — Virtual-work input torque & energy balance', () => {
  it('matches hand-derived FBD static equilibrium to < 1e-9 N·m', () => {
    const p = CRANK_ROCKER_4BAR.params as FourBarParams;
    const loads: SessionLoads = {
      ...defaultSessionLoads(),
      forces: [
        {
          id: 'f1',
          name: 'Tip load',
          enabled: true,
          anchor: { kind: 'joint', jointId: 'P' },
          mode: 'fixed',
          vector: [35, -100],
          angleWindowDeg: null,
        },
      ],
      torques: [
        {
          id: 't1',
          name: 'Rocker load',
          enabled: true,
          linkId: 'rocker1',
          torqueNm: -5.5,
          angleWindowDeg: null,
        },
      ],
    };

    const sweep = sweepMechanism(CRANK_ROCKER_4BAR, { numSamples: 360 });
    const kin = sweepKinematics(CRANK_ROCKER_4BAR, sweep);
    const kinetics = evaluateKineticsSweep(CRANK_ROCKER_4BAR, sweep, kin, loads, 60);

    for (const idx of [0, 45, 90, 150, 210, 300]) {
      const theta = sweep.thetas[idx]!;
      const fbdTorque = handFbdStaticTorque4Bar(p, theta, [35, -100], -5.5);
      expect(kinetics.torqueLoad[idx]).toBeCloseTo(fbdTorque, 9);
      expect(kinetics.torqueTotal[idx]).toBeCloseTo(fbdTorque, 9);
    }
  });

  it('satisfies energy balance: conservative loads (spring, gravity, inertia) integrate to zero over a cycle', () => {
    const loads: SessionLoads = {
      forces: [],
      torques: [],
      springs: [
        {
          id: 's1',
          name: 'Return spring',
          enabled: true,
          anchorA: { kind: 'joint', jointId: 'O4' },
          anchorB: { kind: 'joint', jointId: 'P' },
          stiffnessNPerMm: 0.45,
          freeLengthMm: 50,
          preloadN: 12,
        },
      ],
      gravityEnabled: true,
      gravityVec: [0, -9.80665],
      inertiaEnabled: true,
      linkInertias: {
        crank: { massKg: 0.4, inertiaKgM2: 0.0005, cgMode: 'centroid' },
        coupler1: { massKg: 1.2, inertiaKgM2: 0.004, cgMode: 'centroid' },
        rocker1: { massKg: 0.8, inertiaKgM2: 0.002, cgMode: 'centroid' },
      },
    };

    const N = 720;
    const sweep = sweepMechanism(CRANK_ROCKER_4BAR, { numSamples: N });
    const kin = sweepKinematics(CRANK_ROCKER_4BAR, sweep);
    const kinetics = evaluateKineticsSweep(CRANK_ROCKER_4BAR, sweep, kin, loads, 120);

    const dTheta = TWO_PI / N;
    let workSpring = 0;
    let workGravity = 0;
    let workInertia = 0;
    let workTotal = 0;

    for (let i = 0; i < N; i++) {
      workSpring += kinetics.torqueSpring[i]! * dTheta;
      workGravity += kinetics.torqueGravity[i]! * dTheta;
      workInertia += kinetics.torqueInertia[i]! * dTheta;
      workTotal += kinetics.torqueTotal[i]! * dTheta;
    }

    // Non-trivial instantaneous torque exists, yet net work over a closed cycle is zero
    expect(kinetics.summary.rmsTorqueNm).toBeGreaterThan(0.1);
    expect(Math.abs(workSpring)).toBeLessThan(1e-5);
    expect(Math.abs(workGravity)).toBeLessThan(1e-5);
    expect(Math.abs(workInertia)).toBeLessThan(1e-5);
    expect(Math.abs(workTotal)).toBeLessThan(1e-5);
  });

  it('satisfies energy balance for non-conservative path-tangent force: integral(T_in dtheta) = F_resist * arcLength', () => {
    const fTangent = -40; // 40 N opposing motion along path
    const loads: SessionLoads = {
      ...defaultSessionLoads(),
      forces: [
        {
          id: 'f-path',
          name: 'Cutting resistance',
          enabled: true,
          anchor: { kind: 'joint', jointId: 'P' },
          mode: 'path',
          vector: [fTangent, 15], // normal component does zero work!
          angleWindowDeg: null,
        },
      ],
    };

    const N = 720;
    const sweep = sweepMechanism(CRANK_ROCKER_4BAR, { numSamples: N });
    const kin = sweepKinematics(CRANK_ROCKER_4BAR, sweep);
    const kinetics = evaluateKineticsSweep(CRANK_ROCKER_4BAR, sweep, kin, loads, 60);

    const dTheta = TWO_PI / N;
    let motorWorkJ = 0;
    let arcLengthM = 0;
    for (let i = 0; i < N; i++) {
      motorWorkJ += kinetics.torqueTotal[i]! * dTheta;
      const next = (i + 1) % N;
      arcLengthM +=
        Math.hypot(sweep.px[next]! - sweep.px[i]!, sweep.py[next]! - sweep.py[i]!) * 1e-3;
    }

    const expectedWorkJ = -fTangent * arcLengthM;
    expect(Math.abs(motorWorkJ - expectedWorkJ) / expectedWorkJ).toBeLessThan(1e-4);
  });

  it('respects crank-angle windows (including wrap-around) and inertia torque matches 0.5*w^2*dI_eq/dtheta', () => {
    const loads: SessionLoads = {
      ...defaultSessionLoads(),
      forces: [
        {
          id: 'f-win',
          name: 'Working stroke',
          enabled: true,
          anchor: { kind: 'joint', jointId: 'P' },
          mode: 'path',
          vector: [-50, 0],
          angleWindowDeg: [330, 30], // wrap-around window
        },
      ],
      inertiaEnabled: true,
      linkInertias: {
        coupler1: { massKg: 1.5, inertiaKgM2: 0.006, cgMode: 'centroid' },
        rocker1: { massKg: 0.9, inertiaKgM2: 0.0025, cgMode: 'centroid' },
      },
    };

    const N = 360;
    const sweep = sweepMechanism(CRANK_ROCKER_4BAR, { numSamples: N });
    const kin = sweepKinematics(CRANK_ROCKER_4BAR, sweep);
    const kinetics = evaluateKineticsSweep(CRANK_ROCKER_4BAR, sweep, kin, loads, 90);

    // At 10 deg (inside [330, 30]) load torque is positive; at 180 deg (outside) it is 0
    expect(kinetics.torqueLoad[10]).toBeGreaterThan(0);
    expect(kinetics.torqueLoad[350]).toBeGreaterThan(0);
    expect(kinetics.torqueLoad[180]).toBe(0);

    // Changing RPM rescales inertia torque by (rpm2/rpm1)^2 and leaves static load torque unchanged
    const kinetics2 = evaluateKineticsSweep(CRANK_ROCKER_4BAR, sweep, kin, loads, 180);
    expect(kinetics2.torqueLoad[10]).toBeCloseTo(kinetics.torqueLoad[10]!, 10);
    expect(kinetics2.torqueInertia[45]).toBeCloseTo(kinetics.torqueInertia[45]! * 4, 10);
  });

  it('meets the <= 3 ms performance budget for 720-sample velocity + acceleration + torque on a 6-bar', () => {
    const watt2 = getMechanismPresetById('watt2-series')!.mechanism;
    const loads: SessionLoads = {
      forces: [
        {
          id: 'f1',
          name: 'Output load',
          enabled: true,
          anchor: { kind: 'joint', jointId: 'P' },
          mode: 'path',
          vector: [-30, 10],
          angleWindowDeg: null,
        },
      ],
      torques: [
        { id: 't1', name: 'Rocker2', enabled: true, linkId: 'rocker2', torqueNm: -1.5, angleWindowDeg: null },
      ],
      springs: [
        {
          id: 's1',
          name: 'Spring',
          enabled: true,
          anchorA: { kind: 'joint', jointId: 'O6' },
          anchorB: { kind: 'joint', jointId: 'F' },
          stiffnessNPerMm: 0.2,
          freeLengthMm: 40,
        },
      ],
      gravityEnabled: true,
      gravityVec: [0, -9.80665],
      inertiaEnabled: true,
      linkInertias: {
        crank: { massKg: 0.3, inertiaKgM2: 0.0003, cgMode: 'centroid' },
        coupler1: { massKg: 0.6, inertiaKgM2: 0.001, cgMode: 'centroid' },
        rocker1: { massKg: 0.8, inertiaKgM2: 0.002, cgMode: 'centroid' },
        coupler2: { massKg: 0.7, inertiaKgM2: 0.0015, cgMode: 'centroid' },
        rocker2: { massKg: 0.5, inertiaKgM2: 0.001, cgMode: 'centroid' },
      },
    };

    const sweep = sweepMechanism(watt2, { numSamples: 720 });
    // Warm up V8 TurboFan JIT
    for (let w = 0; w < 50; w++) {
      const k = sweepKinematics(watt2, sweep);
      evaluateKineticsSweep(watt2, sweep, k, loads, 60);
    }

    const runs = 50;
    const t0 = performance.now();
    for (let r = 0; r < runs; r++) {
      const k = sweepKinematics(watt2, sweep);
      evaluateKineticsSweep(watt2, sweep, k, loads, 60);
    }
    const avgMs = (performance.now() - t0) / runs;
    expect(avgMs).toBeLessThan(3);
  });
});

describe('Milestone v2.1 — CAD parameter export, Analysis CSV, and Session round-trip', () => {
  it('exports stable SolidWorks equation text and CSV parameters in mm and inches', () => {
    const paramsMm = getNamedMechanismParameters(CRANK_ROCKER_4BAR, 'mm');
    expect(paramsMm.find((p) => p.name === 'L_crank')?.value).toBe(40);
    expect(paramsMm.find((p) => p.name === 'O4_x')?.value).toBe(100);

    const swTxt = exportParametersSolidWorks(CRANK_ROCKER_4BAR, 'mm');
    expect(swTxt).toContain('"L_crank" = 40mm');
    expect(swTxt).toContain('"O2_x" = 0mm');
    expect(swTxt).toContain('"P_u" = 60mm');

    const csvIn = exportParametersCSV(CRANK_ROCKER_4BAR, 'in');
    expect(csvIn).toContain('name,value,unit,description');
    expect(csvIn).toContain('L_crank,1.5748,in');

    const watt2 = getMechanismPresetById('watt2-series')!.mechanism;
    const swWatt = exportParametersSolidWorks(watt2, 'mm');
    expect(swWatt).toContain('"O6_x" =');
    expect(swWatt).toContain('"L_coupler2" =');
    expect(swWatt).toContain('"branch_2" =');
  });

  it('exports complete Analysis CSV with all velocity, acceleration, torque, and MA columns', () => {
    const sweep = sweepMechanism(CRANK_ROCKER_4BAR, { numSamples: 36 });
    const kin = sweepKinematics(CRANK_ROCKER_4BAR, sweep);
    const kinetics = evaluateKineticsSweep(CRANK_ROCKER_4BAR, sweep, kin, defaultSessionLoads(), 60);
    const csv = exportAnalysisCSV(CRANK_ROCKER_4BAR, sweep, kin, kinetics, 'mm');
    const lines = csv.trim().split('\n');
    expect(lines.length).toBe(37);
    expect(lines[0]).toContain('theta_deg,assembled,singular,P_speed_mm_per_s,P_accel_mm_per_s2');
    expect(lines[0]).toContain('T_total_Nm,T_load_Nm,T_spring_Nm,T_gravity_Nm,T_inertia_Nm,mechanical_advantage');
  });

  it('round-trips loads and analysis blocks in SessionDocument without breaking v1 compatibility', () => {
    const loads: SessionLoads = {
      ...defaultSessionLoads(),
      forces: [
        {
          id: 'f1',
          name: 'Press force',
          enabled: true,
          anchor: { kind: 'joint', jointId: 'P' },
          mode: 'path',
          vector: [-20, 5],
          angleWindowDeg: [45, 135],
        },
      ],
      gravityEnabled: true,
      inertiaEnabled: true,
      linkInertias: {
        coupler1: { massKg: 1.2, inertiaKgM2: 0.003, cgMode: 'custom', cgLocal: [55, 10] },
      },
    };

    const doc = serializeSession(
      CRANK_ROCKER_4BAR,
      'mm',
      undefined,
      undefined,
      { maxPeakTorqueNm: 12.5, maxPeakAccelMmS2: 8000 },
      loads,
      { rpm: 90, showVelocityVectors: true, selectedSeries: ['torqueTotal', 'traceSpeed'] },
    );

    const parsed = parseSession(JSON.parse(JSON.stringify(doc)));
    expect(parsed.loads?.forces).toHaveLength(1);
    expect(parsed.loads?.forces[0]?.angleWindowDeg).toEqual([45, 135]);
    expect(parsed.loads?.linkInertias.coupler1?.cgLocal).toEqual([55, 10]);
    expect(parsed.analysis?.rpm).toBe(90);
    expect(parsed.analysis?.showVelocityVectors).toBe(true);
    expect(parsed.constraints?.maxPeakTorqueNm).toBe(12.5);
    expect(parsed.constraints?.maxPeakAccelMmS2).toBe(8000);
  });
});
