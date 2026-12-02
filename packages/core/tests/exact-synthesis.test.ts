import { describe, expect, it } from 'vitest';
import {
  checkFourBarDefects,
  degToRad,
  dyadPairToFourBar,
  FOURBAR_PRESETS,
  parseSession,
  pickNearestBurmesterSample,
  serializeSession,
  solveBurmester4PointAtParam,
  solveBurmester4PointCurve,
  solveBurmester5PointDyads,
  solveDyad2Point,
  solveFourBarPose,
  synthesizeFourBar3PointGuidance,
  synthesizeFourBar3PointTimed,
  synthesizeFourBar5PointGuidance,
  synthesizeFourBar5PointTimed,
  type FourBarParams,
  type PrecisionPoseInput,
  type Vec2,
} from '../src/index.js';

/**
 * Sample N poses (point P, crank angle theta, coupler angle phi) from a known 4-bar linkage.
 */
function sampleKnownFourBarPoses(
  params: FourBarParams,
  thetasDeg: readonly number[],
): Array<{ point: Vec2; thetaRad: number; phiRad: number }> {
  return thetasDeg.map((deg) => {
    const th = degToRad(deg);
    const pose = solveFourBarPose(params, th, params.branch);
    if (!pose.assembled) {
      throw new Error(`Reference 4-bar failed to assemble at ${deg} deg`);
    }
    const phiRad = Math.atan2(pose.B[1] - pose.A[1], pose.B[0] - pose.A[0]);
    return {
      point: [pose.P[0], pose.P[1]] as Vec2,
      thetaRad: th,
      phiRad,
    };
  });
}

describe('Milestone v2.5 — Exact Precision-Point Synthesis & Burmester Theory', () => {
  it('solves 2-point and 3-point standard-form dyads to machine precision (< 1e-6 mm)', () => {
    const P1: Vec2 = [10, 20];
    const P2: Vec2 = [35, 48];
    const P3: Vec2 = [62, 30];

    // 2-point dyad
    const d2 = solveDyad2Point(P1, P2, degToRad(45), degToRad(20), [25, 10]);
    expect(d2).not.toBeNull();
    // Verify loop closure W*(e^{i*beta}-1) + Z*(e^{i*alpha}-1) = P2 - P1
    const cosB = Math.cos(degToRad(45)) - 1;
    const sinB = Math.sin(degToRad(45));
    const cosA = Math.cos(degToRad(20)) - 1;
    const sinA = Math.sin(degToRad(20));
    const rx = d2!.W[0] * cosB - d2!.W[1] * sinB + d2!.Z[0] * cosA - d2!.Z[1] * sinA;
    const ry = d2!.W[0] * sinB + d2!.W[1] * cosB + d2!.Z[0] * sinA + d2!.Z[1] * cosA;
    expect(Math.hypot(rx - (P2[0] - P1[0]), ry - (P2[1] - P1[1]))).toBeLessThan(1e-9);

    // 3-point timed 4-bar synthesis (Erdman & Sandor style problem)
    const sol = synthesizeFourBar3PointTimed(
      [P1, P2, P3],
      [degToRad(0), degToRad(60), degToRad(130)],
      [degToRad(15), degToRad(-25), degToRad(30), degToRad(70)],
    );
    expect(sol).not.toBeNull();
    expect(sol!.defects.maxPositionErrorMm).toBeLessThan(1e-6);
  });

  it('reproduces a textbook 3-point rigid-body guidance problem (Erdman & Sandor)', () => {
    // Classic 3-position rigid-body guidance: move a part along an arc with rotation
    const points: [Vec2, Vec2, Vec2] = [
      [0, 0],
      [25, 30],
      [60, 25],
    ];
    const phis: [number, number, number] = [degToRad(0), degToRad(35), degToRad(75)];
    const freeAngles: [number, number, number, number] = [
      degToRad(45),
      degToRad(95),
      degToRad(25),
      degToRad(60),
    ];

    const sol = synthesizeFourBar3PointGuidance(points, phis, freeAngles);
    expect(sol).not.toBeNull();
    expect(sol!.defects.maxPositionErrorMm).toBeLessThan(1e-6);
    expect(sol!.defects.maxAngleErrorDeg).toBeLessThan(1e-3);
  });

  it('generates 4-point Burmester curves that contain the exact ground pivots of a known 4-bar', () => {
    const ref = FOURBAR_PRESETS[0]!.params; // Classic Grashof crank-rocker
    const sampled = sampleKnownFourBarPoses(ref, [20, 95, 185, 275]);
    const pts: [Vec2, Vec2, Vec2, Vec2] = [
      sampled[0]!.point,
      sampled[1]!.point,
      sampled[2]!.point,
      sampled[3]!.point,
    ];
    const alphas: [number, number, number] = [
      sampled[1]!.phiRad - sampled[0]!.phiRad,
      sampled[2]!.phiRad - sampled[0]!.phiRad,
      sampled[3]!.phiRad - sampled[0]!.phiRad,
    ];

    const curve = solveBurmester4PointCurve(pts, alphas, 'alpha', 360);
    expect(curve.samples.length).toBeGreaterThan(100);
    expect(curve.centrePolylines.length).toBeGreaterThan(0);
    expect(curve.circlePolylines.length).toBeGreaterThan(0);

    // Both O2 and O4 of the reference 4-bar must lie on the Burmester centre-point curve
    const nearO2 = pickNearestBurmesterSample(curve, ref.O2);
    const nearO4 = pickNearestBurmesterSample(curve, ref.O4);
    expect(nearO2).not.toBeNull();
    expect(nearO4).not.toBeNull();
    expect(nearO2!.distanceMm).toBeLessThan(2.5);

    // Exact evaluation at the reference crank & rocker angles must hit O2 and O4 to < 1e-6 mm
    const exactCrankBeta2 = sampled[1]!.thetaRad - sampled[0]!.thetaRad;
    const d0 = solveBurmester4PointAtParam(pts, alphas, 'alpha', exactCrankBeta2, 0);
    const d1 = solveBurmester4PointAtParam(pts, alphas, 'alpha', exactCrankBeta2, 1);
    const err0 = d0 ? Math.hypot(d0.groundPivot[0] - ref.O2[0], d0.groundPivot[1] - ref.O2[1]) : Infinity;
    const err1 = d1 ? Math.hypot(d1.groundPivot[0] - ref.O2[0], d1.groundPivot[1] - ref.O2[1]) : Infinity;
    expect(Math.min(err0, err1)).toBeLessThan(1e-6);

    const p1Pose = solveFourBarPose(ref, sampled[0]!.thetaRad, ref.branch);
    const p2Pose = solveFourBarPose(ref, sampled[1]!.thetaRad, ref.branch);
    const gamma1 = Math.atan2(p1Pose.B[1] - ref.O4[1], p1Pose.B[0] - ref.O4[0]);
    const gamma2 = Math.atan2(p2Pose.B[1] - ref.O4[1], p2Pose.B[0] - ref.O4[0]);
    const exactRockerGamma2 = gamma2 - gamma1;
    const r0 = solveBurmester4PointAtParam(pts, alphas, 'alpha', exactRockerGamma2, 0);
    const r1 = solveBurmester4PointAtParam(pts, alphas, 'alpha', exactRockerGamma2, 1);
    const rErr0 = r0 ? Math.hypot(r0.groundPivot[0] - ref.O4[0], r0.groundPivot[1] - ref.O4[1]) : Infinity;
    const rErr1 = r1 ? Math.hypot(r1.groundPivot[0] - ref.O4[0], r1.groundPivot[1] - ref.O4[1]) : Infinity;
    expect(Math.min(rErr0, rErr1)).toBeLessThan(1e-6);

    // Combining the two Burmester dyads yields a 4-bar hitting all 4 guidance poses to < 1e-6 mm
    const exactCrank = err0 < err1 ? d0! : d1!;
    const exactRocker = rErr0 < rErr1 ? r0! : r1!;
    const built = dyadPairToFourBar(pts[0], exactCrank, exactRocker, 0);
    expect(built).not.toBeNull();
    const defects = checkFourBarDefects(built!, sampled, { mode: 'exact-guidance' });
    expect(defects.maxPositionErrorMm).toBeLessThan(1e-6);
    expect(defects.maxAngleErrorDeg).toBeLessThan(1e-3);
  });

  it('recovers a known 4-bar from 5 timed precision points and 5 rigid-body guidance poses to < 1e-6 mm', () => {
    const ref = FOURBAR_PRESETS[0]!.params;
    const sampled = sampleKnownFourBarPoses(ref, [15, 85, 160, 235, 310]);
    const pts: [Vec2, Vec2, Vec2, Vec2, Vec2] = [
      sampled[0]!.point,
      sampled[1]!.point,
      sampled[2]!.point,
      sampled[3]!.point,
      sampled[4]!.point,
    ];
    const thetas: [number, number, number, number, number] = [
      sampled[0]!.thetaRad,
      sampled[1]!.thetaRad,
      sampled[2]!.thetaRad,
      sampled[3]!.thetaRad,
      sampled[4]!.thetaRad,
    ];
    const phis: [number, number, number, number, number] = [
      sampled[0]!.phiRad,
      sampled[1]!.phiRad,
      sampled[2]!.phiRad,
      sampled[3]!.phiRad,
      sampled[4]!.phiRad,
    ];

    // 5-point rigid-body guidance
    const guidanceDyads = solveBurmester5PointDyads(
      pts,
      [phis[1] - phis[0], phis[2] - phis[0], phis[3] - phis[0], phis[4] - phis[0]],
      'alpha',
    );
    expect(guidanceDyads.length).toBeGreaterThanOrEqual(2);
    expect(guidanceDyads.length).toBeLessThanOrEqual(4);

    const guidanceSols = synthesizeFourBar5PointGuidance(pts, phis, true);
    expect(guidanceSols.length).toBeGreaterThanOrEqual(1);
    const matchingGuidance = guidanceSols.find(
      (s) =>
        s.defects.defectFree &&
        s.defects.maxPositionErrorMm < 1e-6 &&
        s.defects.maxAngleErrorDeg < 1e-3,
    );
    expect(matchingGuidance).toBeDefined();

    // 5-point timed path generation
    const timedSols = synthesizeFourBar5PointTimed(pts, thetas, true);
    expect(timedSols.length).toBeGreaterThanOrEqual(1);
    const matchingTimed = timedSols.find(
      (s) =>
        s.defects.defectFree &&
        s.defects.maxPositionErrorMm < 1e-6 &&
        Math.abs(s.params.a - ref.a) < 1e-3 &&
        Math.abs(s.params.b - ref.b) < 1e-3 &&
        Math.abs(s.params.c - ref.c) < 1e-3,
    );
    expect(matchingTimed).toBeDefined();
  });

  it('catches seeded branch defects, order defects, and rotation defects', () => {
    const ref = FOURBAR_PRESETS[0]!.params; // Full-rotation crank-rocker

    // 1. Seeded branch defect: pose 3 taken from opposite branch (-ref.branch)
    const p1 = solveFourBarPose(ref, degToRad(20), ref.branch);
    const p2 = solveFourBarPose(ref, degToRad(90), ref.branch);
    const p3Other = solveFourBarPose(ref, degToRad(160), (ref.branch === 1 ? -1 : 1) as 1 | -1);
    const branchPoses: PrecisionPoseInput[] = [
      { point: p1.P, thetaRad: degToRad(20) },
      { point: p2.P, thetaRad: degToRad(90) },
      { point: p3Other.P, thetaRad: degToRad(160) },
    ];
    const branchCheck = checkFourBarDefects({ ...ref, theta0: 0 }, branchPoses, {
      mode: 'exact-path',
      requireFullRotation: true,
    });
    expect(branchCheck.branchDefect).toBe(true);
    expect(branchCheck.defectFree).toBe(false);
    expect(branchCheck.reasons).toContain('Branch defect');

    // 2. Seeded order defect: positions given out of sequence (20 -> 180 -> 90 -> 260)
    const sampled = sampleKnownFourBarPoses(ref, [20, 180, 90, 260]);
    const orderCheck = checkFourBarDefects({ ...ref, theta0: 0 }, sampled, {
      mode: 'exact-path',
      requireFullRotation: true,
    });
    expect(orderCheck.orderDefect).toBe(true);
    expect(orderCheck.defectFree).toBe(false);
    expect(orderCheck.reasons).toContain('Order defect');

    // 3. Seeded rotation defect: non-Grashof 4-bar cannot turn 360°
    const nonGrashof: FourBarParams = {
      O2: [0, 0],
      O4: [100, 0],
      a: 55,
      b: 60,
      c: 50,
      P: [30, 15],
      branch: 1,
      theta0: 0,
    };
    const ngPoses = sampleKnownFourBarPoses(nonGrashof, [10, 40, 70]);
    const rotCheck = checkFourBarDefects(nonGrashof, ngPoses, {
      mode: 'exact-path',
      requireFullRotation: true,
    });
    expect(rotCheck.rotationDefect).toBe(true);
    expect(rotCheck.defectFree).toBe(false);
    expect(rotCheck.reasons).toContain('Rotation defect');
  });

  it('round-trips precisionMode and coupler orientation phi through session serialization', () => {
    const doc = serializeSession(
      { type: 'fourbar', params: FOURBAR_PRESETS[0]!.params },
      'mm',
      undefined,
      {
        closed: false,
        points: [
          [0, 0],
          [20, 30],
          [50, 25],
        ],
        precisionMode: 'exact-guidance',
        precision: [
          { point: [0, 0], theta: 0, phi: 10 },
          { point: [20, 30], theta: 60, phi: 35 },
          { point: [50, 25], theta: 120, phi: 70 },
        ],
      },
    );
    const parsed = parseSession(JSON.parse(JSON.stringify(doc)));
    expect(parsed.target?.precisionMode).toBe('exact-guidance');
    expect(parsed.target?.precision).toHaveLength(3);
    expect(parsed.target?.precision?.[1]?.phi).toBe(35);
    expect(parsed.target?.precision?.[2]?.theta).toBe(120);
  });
});
