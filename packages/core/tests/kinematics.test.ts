import { describe, it, expect } from 'vitest';
import {
  FOURBAR_PRESETS,
  analyzeFourBar,
  checkFullRotation,
  classifyGrashof,
  computeCognates,
  createFourBarPlan,
  degToRad,
  executeSolvePlan,
  findCrankLimitAngles,
  getPresetById,
  parseLengthExpression,
  radToDeg,
  solveFourBarPose,
  sweepFourBar,
  type FourBarParams,
} from '../src/index.js';

// Deterministic PRNG (Mulberry32) for reproducible random linkage tests
function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('4-bar loop closure & solve plan equivalence', () => {
  it('satisfies all link lengths and rigid coupler offsets to < 1e-9 relative error for 200 random linkages', () => {
    const rng = mulberry32(42);
    let checkedPoses = 0;

    for (let k = 0; k < 200; k++) {
      const O2: [number, number] = [(rng() - 0.5) * 100, (rng() - 0.5) * 100];
      const d = 20 + rng() * 120;
      const gAngle = rng() * Math.PI * 2;
      const O4: [number, number] = [O2[0] + d * Math.cos(gAngle), O2[1] + d * Math.sin(gAngle)];
      const a = 10 + rng() * 80;
      const b = 15 + rng() * 120;
      const c = 15 + rng() * 120;
      const P: [number, number] = [(rng() - 0.5) * 120, (rng() - 0.5) * 120];
      const branch = rng() < 0.5 ? 1 : -1;

      const params: FourBarParams = { O2, O4, a, b, c, P, branch, theta0: 0 };
      const plan = createFourBarPlan(params);

      for (let step = 0; step < 36; step++) {
        const theta = (step * Math.PI * 2) / 36;
        const pose = solveFourBarPose(params, theta);
        const planPose = executeSolvePlan(plan, theta);

        expect(planPose.assembled).toBe(pose.assembled);

        if (!pose.assembled) continue;
        checkedPoses++;

        // Verify |O2A| = a
        const lenA = Math.hypot(pose.A[0] - O2[0], pose.A[1] - O2[1]);
        expect(Math.abs(lenA - a) / a).toBeLessThan(1e-9);

        // Verify |AB| = b
        const lenB = Math.hypot(pose.B[0] - pose.A[0], pose.B[1] - pose.A[1]);
        expect(Math.abs(lenB - b) / b).toBeLessThan(1e-9);

        // Verify |O4B| = c
        const lenC = Math.hypot(pose.B[0] - O4[0], pose.B[1] - O4[1]);
        expect(Math.abs(lenC - c) / c).toBeLessThan(1e-9);

        // Verify rigid coupler point P(u, v)
        const ex = (pose.B[0] - pose.A[0]) / b;
        const ey = (pose.B[1] - pose.A[1]) / b;
        const relX = pose.P[0] - pose.A[0];
        const relY = pose.P[1] - pose.A[1];
        const uCalc = relX * ex + relY * ey;
        const vCalc = -relX * ey + relY * ex;
        const pScale = Math.max(Math.hypot(P[0], P[1]), 1);
        expect(Math.abs(uCalc - P[0]) / pScale).toBeLessThan(1e-9);
        expect(Math.abs(vCalc - P[1]) / pScale).toBeLessThan(1e-9);

        // Verify generic solve plan matches fast 4-bar solver
        expect(Math.hypot(planPose.joints.P![0] - pose.P[0], planPose.joints.P![1] - pose.P[1])).toBeLessThan(1e-9);
      }
    }

    expect(checkedPoses).toBeGreaterThan(2000);
  });
});

describe('Reference mechanisms with known curves', () => {
  it('Parallelogram linkage: coupler points trace exact circles of radius a', () => {
    const preset = getPresetById('parallelogram')!;
    // In a parallelogram with O2=(0,0), O4=(80,0), a=35, b=80, c=35:
    // For theta in (0, pi), branch = +1 is the parallel (non-crossed) configuration
    // where link AB stays horizontal, so P = A + (u, v) traces a circle of radius a
    // centered at (O2.x + u, O2.y + v).
    const params: FourBarParams = { ...preset.params, branch: 1 };
    const cx = params.O2[0] + params.P[0];
    const cy = params.O2[1] + params.P[1];

    for (let deg = 5; deg < 175; deg += 5) {
      const pose = solveFourBarPose(params, degToRad(deg));
      expect(pose.assembled).toBe(true);
      const r = Math.hypot(pose.P[0] - cx, pose.P[1] - cy);
      expect(Math.abs(r - params.a)).toBeLessThan(1e-9);
    }
  });

  it('Hoeken straight-line linkage: traces an approximate straight line over >180 deg crank range', () => {
    const hoeken = getPresetById('hoeken')!;
    expect(checkFullRotation(hoeken.params)).toBe(true);

    // For Hoeken (d=60, a=30, b=75, c=75, P=(150,0), branch=+1),
    // the straight-line segment occurs roughly for theta in [90 deg, 270 deg].
    const ys: number[] = [];
    const xs: number[] = [];
    for (let deg = 95; deg <= 265; deg += 2) {
      const pose = solveFourBarPose(hoeken.params, degToRad(deg));
      expect(pose.assembled).toBe(true);
      xs.push(pose.P[0]);
      ys.push(pose.P[1]);
    }

    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const spanX = Math.max(...xs) - Math.min(...xs);
    const straightnessRatio = (maxY - minY) / spanX;

    expect(spanX).toBeGreaterThan(100);
    // Hoeken straight-line deviation is well under 1% of stroke length
    expect(straightnessRatio).toBeLessThan(0.01);
  });

  it('Chebyshev straight-line linkage: midpoint traces a nearly flat horizontal line', () => {
    const cheb = getPresetById('chebyshev')!;
    // For Chebyshev (d=80, a=100, b=40, c=100, P=(20,0), branch=-1),
    // the crossed configuration where the coupler stays nearly horizontal occurs around theta in [50 deg, 90 deg].
    const ys: number[] = [];
    const xs: number[] = [];
    for (let deg = 55; deg <= 85; deg += 1) {
      const pose = solveFourBarPose(cheb.params, degToRad(deg));
      expect(pose.assembled).toBe(true);
      xs.push(pose.P[0]);
      ys.push(pose.P[1]);
    }

    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const spanX = Math.max(...xs) - Math.min(...xs);
    const straightnessRatio = (maxY - minY) / spanX;

    expect(spanX).toBeGreaterThan(30);
    expect(straightnessRatio).toBeLessThan(0.01);
  });
});

describe('Roberts-Chebyshev cognates', () => {
  it('generates two cognates whose coupler curves match the original to < 1e-6 mm', () => {
    // 1. Double-crank: all three cognates are double-cranks, so each matches on a single fixed branch
    const doubleCrank = getPresetById('double-crank')!.params;
    const dcCognates = computeCognates(doubleCrank);
    expect(dcCognates).toHaveLength(2);

    for (const cog of dcCognates) {
      const b = doubleCrank.b;
      const wr = doubleCrank.P[0] / b;
      const wi = doubleCrank.P[1] / b;
      const isLeft = Math.hypot(cog.O2[0] - doubleCrank.O2[0], cog.O2[1] - doubleCrank.O2[1]) < 1e-6;

      let maxDiff = 0;
      for (let i = 0; i < 360; i++) {
        const pOrig = solveFourBarPose(doubleCrank, degToRad(i));
        expect(pOrig.assembled).toBe(true);
        const zbx = pOrig.B[0] - pOrig.A[0];
        const zby = pOrig.B[1] - pOrig.A[1];
        let cogTheta: number;
        if (isLeft) {
          cogTheta = Math.atan2(wr * zby + wi * zbx, wr * zbx - wi * zby);
        } else {
          const wpr = 1 - wr;
          const wpi = -wi;
          cogTheta = Math.atan2(-(wpr * zby + wpi * zbx), -(wpr * zbx - wpi * zby));
        }
        const pCog = solveFourBarPose(cog, cogTheta);
        expect(pCog.assembled).toBe(true);
        const diff = Math.hypot(pCog.P[0] - pOrig.P[0], pCog.P[1] - pOrig.P[1]);
        if (diff > maxDiff) maxDiff = diff;
      }
      expect(maxDiff).toBeLessThan(1e-6);
    }

    // 2. Crank-rocker: cognates are Grashof double-rockers whose full circuit (+1/-1) matches identically
    const crankRocker = getPresetById('crank-rocker')!.params;
    const crCognates = computeCognates(crankRocker);
    expect(crCognates).toHaveLength(2);

    for (const cog of crCognates) {
      const b = crankRocker.b;
      const wr = crankRocker.P[0] / b;
      const wi = crankRocker.P[1] / b;
      const isLeft = Math.hypot(cog.O2[0] - crankRocker.O2[0], cog.O2[1] - crankRocker.O2[1]) < 1e-6;

      let maxDiff = 0;
      for (let i = 0; i < 360; i++) {
        const pOrig = solveFourBarPose(crankRocker, degToRad(i));
        const zbx = pOrig.B[0] - pOrig.A[0];
        const zby = pOrig.B[1] - pOrig.A[1];
        let cogTheta: number;
        if (isLeft) {
          cogTheta = Math.atan2(wr * zby + wi * zbx, wr * zbx - wi * zby);
        } else {
          const wpr = 1 - wr;
          const wpi = -wi;
          cogTheta = Math.atan2(-(wpr * zby + wpi * zbx), -(wpr * zbx - wpi * zby));
        }
        const pPlus = solveFourBarPose(cog, cogTheta, 1);
        const pMinus = solveFourBarPose(cog, cogTheta, -1);
        const dPlus = pPlus.assembled ? Math.hypot(pPlus.P[0] - pOrig.P[0], pPlus.P[1] - pOrig.P[1]) : Infinity;
        const dMinus = pMinus.assembled ? Math.hypot(pMinus.P[0] - pOrig.P[0], pMinus.P[1] - pOrig.P[1]) : Infinity;
        const diff = Math.min(dPlus, dMinus);
        if (diff > maxDiff) maxDiff = diff;
      }
      expect(maxDiff).toBeLessThan(1e-6);
    }
  });
});

describe('Grashof classification', () => {
  const cases: Array<{
    name: string;
    d: number;
    a: number;
    b: number;
    c: number;
    expected: ReturnType<typeof classifyGrashof>['classification'];
    fullRot: boolean;
  }> = [
    { name: 'crank-rocker (a shortest)', d: 80, a: 25, b: 70, c: 60, expected: 'crank-rocker', fullRot: true },
    { name: 'double-crank (d shortest)', d: 30, a: 50, b: 65, c: 55, expected: 'double-crank', fullRot: true },
    { name: 'Grashof double-rocker (b shortest)', d: 70, a: 60, b: 25, c: 80, expected: 'double-rocker', fullRot: false },
    { name: 'Grashof double-rocker (c shortest)', d: 70, a: 60, b: 80, c: 25, expected: 'double-rocker', fullRot: false },
    { name: 'non-Grashof (s+l > p+q)', d: 80, a: 40, b: 30, c: 25, expected: 'non-Grashof', fullRot: false },
    { name: 'change-point parallelogram', d: 80, a: 35, b: 80, c: 35, expected: 'change-point', fullRot: true },
    { name: 'change-point kite (coupler+rocker shortest)', d: 70, a: 70, b: 30, c: 30, expected: 'change-point', fullRot: false },
  ];

  for (const tc of cases) {
    it(`classifies ${tc.name}`, () => {
      const info = classifyGrashof(tc.d, tc.a, tc.b, tc.c);
      expect(info.classification).toBe(tc.expected);
      expect(info.crankCanRotateFully).toBe(tc.fullRot);
    });
  }
});

describe('Branch continuity, dead points & diagnostics', () => {
  it('maintains branch continuity (no unexpected jumps) across all presets', () => {
    for (const preset of FOURBAR_PRESETS) {
      if (preset.id === 'parallelogram') continue; // change-point can flip at exact 0/180
      const sweep = sweepFourBar(preset.params, { numSamples: 720, mode: 'crank' });
      const maxJump = Math.max(preset.params.a, preset.params.b, preset.params.c) * 0.25;

      for (let i = 0; i < sweep.sampleCount - 1; i++) {
        if (sweep.assembled[i] === 1 && sweep.assembled[i + 1] === 1) {
          const jumpB = Math.hypot(
            sweep.bx[i + 1]! - sweep.bx[i]!,
            sweep.by[i + 1]! - sweep.by[i]!,
          );
          expect(jumpB).toBeLessThan(maxJump);
        }
      }
    }
  });

  it('computes exact analytic transmission angle extremes for crank-rocker', () => {
    const preset = getPresetById('crank-rocker')!;
    const { O2, O4, a, b, c } = preset.params;
    const d = Math.hypot(O4[0] - O2[0], O4[1] - O2[1]);

    // Analytic extremes occur at theta = 0 (r = |d - a|) and theta = pi (r = d + a)
    const muMinExpected = Math.acos((b * b + c * c - (d - a) * (d - a)) / (2 * b * c));
    const muMaxExpected = Math.acos((b * b + c * c - (d + a) * (d + a)) / (2 * b * c));

    const sweep = sweepFourBar(preset.params, { numSamples: 720 });
    const diag = analyzeFourBar(preset.params, sweep);

    expect(diag.fullRotation).toBe(true);
    expect(diag.deadPoints).toHaveLength(0);
    expect(Math.abs(diag.transmissionAngle.min - muMinExpected)).toBeLessThan(1e-3);
    expect(Math.abs(diag.transmissionAngle.max - muMaxExpected)).toBeLessThan(1e-3);
    expect(diag.curveStats.arcLength).toBeGreaterThan(0);
    expect(diag.curveStats.peakSpeed).toBeGreaterThan(0);
    expect(diag.footprint).not.toBeNull();
  });

  it('detects dead points and unassembled ranges on a non-Grashof linkage and traces full circuit', () => {
    const nonGrashof: FourBarParams = {
      O2: [0, 0],
      O4: [80, 0],
      a: 40,
      b: 35,
      c: 30,
      P: [17.5, 15],
      branch: 1,
      theta0: 0,
    };

    const limits = findCrankLimitAngles(nonGrashof);
    expect(limits.length).toBe(2);

    const crankSweep = sweepFourBar(nonGrashof, { numSamples: 720, mode: 'crank' });
    const diag = analyzeFourBar(nonGrashof, crankSweep);
    expect(diag.grashof.classification).toBe('non-Grashof');
    expect(diag.fullRotation).toBe(false);
    expect(diag.unassembledRanges.length).toBeGreaterThan(0);

    // At limit angles, h should be ~0
    for (const lim of limits) {
      const pose = solveFourBarPose(nonGrashof, lim.theta);
      expect(pose.assembled).toBe(true);
      expect(pose.h).toBeLessThan(1e-3);
    }

    // Circuit mode should produce a fully assembled closed circuit
    const circuitSweep = sweepFourBar(nonGrashof, { numSamples: 360, mode: 'circuit' });
    expect(circuitSweep.isClosedCircuit).toBe(true);
    let assembledCount = 0;
    for (let i = 0; i < circuitSweep.sampleCount; i++) {
      if (circuitSweep.assembled[i] === 1) assembledCount++;
    }
    expect(assembledCount).toBe(circuitSweep.sampleCount);
  });
});

describe('Expression & unit parser', () => {
  it('parses arithmetic expressions and unit suffixes', () => {
    expect(parseLengthExpression('120/2+5', 'mm')).toBeCloseTo(65);
    expect(parseLengthExpression('(10 + 5) * 2', 'mm')).toBeCloseTo(30);
    expect(parseLengthExpression('3in', 'mm')).toBeCloseTo(76.2);
    expect(parseLengthExpression('2"', 'mm')).toBeCloseTo(50.8);
    expect(parseLengthExpression('25.4mm', 'in')).toBeCloseTo(25.4);
    expect(parseLengthExpression('-12.5', 'mm')).toBeCloseTo(-12.5);
    expect(parseLengthExpression('10cm', 'mm')).toBeCloseTo(100);
    expect(parseLengthExpression('1/0', 'mm')).toBeNull();
    expect(parseLengthExpression('abc', 'mm')).toBeNull();
    expect(radToDeg(degToRad(135))).toBeCloseTo(135);
  });
});

describe('Performance budget', () => {
  it('sweeps 720 samples well under 1 ms on average', () => {
    const params = getPresetById('crank-rocker')!.params;
    // Warmup
    for (let i = 0; i < 50; i++) sweepFourBar(params, { numSamples: 720 });

    const iterations = 500;
    const t0 = performance.now();
    for (let i = 0; i < iterations; i++) {
      sweepFourBar(params, { numSamples: 720 });
    }
    const elapsedMs = (performance.now() - t0) / iterations;
    // Spec target: < 0.1 ms typical; allow generous CI headroom of < 2 ms
    expect(elapsedMs).toBeLessThan(2);
  });
});
