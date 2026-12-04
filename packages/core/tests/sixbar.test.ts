import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  MECHANISM_PRESETS,
  analyzeMechanism,
  checkMechanismFullRotation,
  createSolvePlan,
  degToRad,
  executeSolvePlan,
  getMechanismPresetById,
  solveMechanismPose,
  sweepMechanism,
  type Branch,
  type MechanismConfig,
  type Stephenson3Params,
  type Vec2,
  type Watt2Params,
} from '../src/index.js';

function dist(p: Vec2, q: Vec2): number {
  return Math.hypot(p[0] - q[0], p[1] - q[1]);
}

function projectLocal(j1: Vec2, j2: Vec2, p: Vec2): Vec2 {
  const dx = j2[0] - j1[0];
  const dy = j2[1] - j1[1];
  const len = Math.hypot(dx, dy);
  const ex = dx / len;
  const ey = dy / len;
  const rx = p[0] - j1[0];
  const ry = p[1] - j1[1];
  return [rx * ex + ry * ey, -rx * ey + ry * ex];
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('6-bar loop closure & solve plan equivalence', () => {
  it('satisfies all link lengths and rigid offsets to < 1e-9 relative error for 100 random Watt II linkages', () => {
    const rng = mulberry32(202602);
    let checkedPoses = 0;

    for (let i = 0; i < 100; i++) {
      const params: Watt2Params = {
        O2: [(rng() - 0.5) * 40, (rng() - 0.5) * 40],
        O4: [60 + rng() * 40, (rng() - 0.5) * 40],
        O6: [130 + rng() * 50, (rng() - 0.5) * 50],
        a: 15 + rng() * 20,
        b: 55 + rng() * 40,
        c: 45 + rng() * 40,
        E: [15 + rng() * 35, (rng() - 0.5) * 40],
        e: 60 + rng() * 50,
        f: 55 + rng() * 50,
        P: [(rng() - 0.5) * 80, (rng() - 0.5) * 80],
        branches: [rng() < 0.5 ? 1 : -1, rng() < 0.5 ? 1 : -1],
        theta0: 0,
      };
      const mech: MechanismConfig = { type: 'watt2', params };
      const plan = createSolvePlan(mech);
      const sw = sweepMechanism(mech, { numSamples: 36, mode: 'crank' });

      for (let s = 0; s < 36; s++) {
        const theta = (s * 2 * Math.PI) / 36;
        const pose = solveMechanismPose(mech, theta);
        const planPose = executeSolvePlan(plan, theta);
        expect(pose.assembled).toBe(planPose.assembled);
        expect(sw.assembled[s] === 1).toBe(pose.assembled);

        if (!pose.assembled) continue;
        checkedPoses++;

        const O2 = pose.joints['O2']!;
        const O4 = pose.joints['O4']!;
        const O6 = pose.joints['O6']!;
        const A = pose.joints['A']!;
        const B = pose.joints['B']!;
        const E = pose.joints['E']!;
        const F = pose.joints['F']!;
        const P = pose.joints['P']!;

        expect(Math.abs(dist(O2, A) - params.a) / params.a).toBeLessThan(1e-9);
        expect(Math.abs(dist(A, B) - params.b) / params.b).toBeLessThan(1e-9);
        expect(Math.abs(dist(O4, B) - params.c) / params.c).toBeLessThan(1e-9);
        expect(Math.abs(dist(E, F) - params.e) / params.e).toBeLessThan(1e-9);
        expect(Math.abs(dist(O6, F) - params.f) / params.f).toBeLessThan(1e-9);

        const localE = projectLocal(O4, B, E);
        expect(Math.hypot(localE[0] - params.E[0], localE[1] - params.E[1])).toBeLessThan(1e-8);
        const localP = projectLocal(E, F, P);
        expect(Math.hypot(localP[0] - params.P[0], localP[1] - params.P[1])).toBeLessThan(1e-8);

        // Plan & sweep equivalence
        expect(dist(P, planPose.joints['P']!)).toBeLessThan(1e-9);
        expect(Math.hypot(sw.px[s]! - P[0], sw.py[s]! - P[1])).toBeLessThan(1e-9);
      }
    }

    expect(checkedPoses).toBeGreaterThan(500);
  });

  it('satisfies all link lengths and rigid offsets to < 1e-9 relative error for 100 random Stephenson III linkages', () => {
    const rng = mulberry32(202603);
    let checkedPoses = 0;

    for (let i = 0; i < 100; i++) {
      const params: Stephenson3Params = {
        O2: [(rng() - 0.5) * 40, (rng() - 0.5) * 40],
        O4: [60 + rng() * 40, (rng() - 0.5) * 40],
        O6: [115 + rng() * 50, (rng() - 0.5) * 50],
        a: 15 + rng() * 20,
        b: 55 + rng() * 40,
        c: 45 + rng() * 40,
        C: [15 + rng() * 40, (rng() - 0.5) * 40],
        d2: 65 + rng() * 50,
        f: 60 + rng() * 50,
        P: [(rng() - 0.5) * 80, (rng() - 0.5) * 80],
        branches: [rng() < 0.5 ? 1 : -1, rng() < 0.5 ? 1 : -1],
        theta0: 0,
      };
      const mech: MechanismConfig = { type: 'stephenson3', params };
      const plan = createSolvePlan(mech);
      const sw = sweepMechanism(mech, { numSamples: 36, mode: 'crank' });

      for (let s = 0; s < 36; s++) {
        const theta = (s * 2 * Math.PI) / 36;
        const pose = solveMechanismPose(mech, theta);
        const planPose = executeSolvePlan(plan, theta);
        expect(pose.assembled).toBe(planPose.assembled);
        expect(sw.assembled[s] === 1).toBe(pose.assembled);

        if (!pose.assembled) continue;
        checkedPoses++;

        const O2 = pose.joints['O2']!;
        const O4 = pose.joints['O4']!;
        const O6 = pose.joints['O6']!;
        const A = pose.joints['A']!;
        const B = pose.joints['B']!;
        const C = pose.joints['C']!;
        const D = pose.joints['D']!;
        const P = pose.joints['P']!;

        expect(Math.abs(dist(O2, A) - params.a) / params.a).toBeLessThan(1e-9);
        expect(Math.abs(dist(A, B) - params.b) / params.b).toBeLessThan(1e-9);
        expect(Math.abs(dist(O4, B) - params.c) / params.c).toBeLessThan(1e-9);
        expect(Math.abs(dist(C, D) - params.d2) / params.d2).toBeLessThan(1e-9);
        expect(Math.abs(dist(O6, D) - params.f) / params.f).toBeLessThan(1e-9);

        const localC = projectLocal(A, B, C);
        expect(Math.hypot(localC[0] - params.C[0], localC[1] - params.C[1])).toBeLessThan(1e-8);
        const localP = projectLocal(C, D, P);
        expect(Math.hypot(localP[0] - params.P[0], localP[1] - params.P[1])).toBeLessThan(1e-8);

        expect(dist(P, planPose.joints['P']!)).toBeLessThan(1e-9);
        expect(Math.hypot(sw.px[s]! - P[0], sw.py[s]! - P[1])).toBeLessThan(1e-9);
      }
    }

    expect(checkedPoses).toBeGreaterThan(500);
  });
});

describe('6-bar branches, full-rotation, and second-loop failure diagnostics', () => {
  it('produces 4 distinct valid assembly poses across branch combinations (+1/-1, +1/-1)', () => {
    for (const id of ['watt2-series', 'stephenson3-path']) {
      const preset = getMechanismPresetById(id)!;
      const combos: Array<[Branch, Branch]> = [
        [1, 1],
        [1, -1],
        [-1, 1],
        [-1, -1],
      ];
      const tracePts: Vec2[] = [];
      for (const branches of combos) {
        const pose = solveMechanismPose(preset.mechanism, degToRad(45), branches);
        expect(pose.assembled).toBe(true);
        tracePts.push(pose.joints['P']!);
      }
      // Every pair of branch combinations should give a distinct trace point
      for (let i = 0; i < tracePts.length; i++) {
        for (let j = i + 1; j < tracePts.length; j++) {
          expect(dist(tracePts[i]!, tracePts[j]!)).toBeGreaterThan(1);
        }
      }
    }
  });

  it('verifies full rotation on full-cycle 6-bar presets and Loop 2 failure on stephenson3-limit', () => {
    const watt2 = getMechanismPresetById('watt2-series')!.mechanism;
    const watt2Dwell = getMechanismPresetById('watt2-dwell')!.mechanism;
    const s3Path = getMechanismPresetById('stephenson3-path')!.mechanism;
    const s3Limit = getMechanismPresetById('stephenson3-limit')!.mechanism;

    expect(checkMechanismFullRotation(watt2)).toBe(true);
    expect(checkMechanismFullRotation(watt2Dwell)).toBe(true);
    expect(checkMechanismFullRotation(s3Path)).toBe(true);
    expect(checkMechanismFullRotation(s3Limit)).toBe(false);

    const swLimit = sweepMechanism(s3Limit, { numSamples: 720, mode: 'crank' });
    const diagLimit = analyzeMechanism(s3Limit, swLimit);
    expect(diagLimit.grashof.crankCanRotateFully).toBe(true); // Loop 1 is full-rotation crank-rocker
    expect(diagLimit.fullRotation).toBe(false); // Loop 2 fails over part of cycle
    expect(diagLimit.curveStats.assembledFraction).toBeGreaterThan(0.2);
    expect(diagLimit.curveStats.assembledFraction).toBeLessThan(0.95);
    expect(diagLimit.unassembledRanges.some((r) => r.failedDyad === 2)).toBe(true);
    expect(diagLimit.deadPoints.some((dp) => dp.dyadIndex === 1)).toBe(true);
  });

  it('sweeps 720 samples for all presets well within the performance budget', () => {
    for (const preset of MECHANISM_PRESETS) {
      const isTriad =
        preset.mechanism.type === 'stephenson2A' ||
        preset.mechanism.type === 'stephenson2B' ||
        preset.mechanism.type === 'stephenson3B';
      // Warm up JIT once for steady-state timing
      sweepMechanism(preset.mechanism, { numSamples: 180, mode: 'crank' });
      const start = performance.now();
      const sw = sweepMechanism(preset.mechanism, { numSamples: 720, mode: 'crank' });
      const elapsed = performance.now() - start;
      expect(sw.sampleCount).toBe(720);
      expect(elapsed, `Preset ${preset.id}`).toBeLessThan(isTriad ? 80 : 25);
    }
  });
});

interface FixtureFile {
  name: string;
  source: string;
  mechanism: MechanismConfig;
  toleranceMm: number;
  samples: Array<Record<string, number | Vec2>>;
}

describe('Reference fixture cross-check (< 1e-4 mm)', () => {
  const fixtureNames = [
    'fourbar-crank-rocker.json',
    'watt2-series.json',
    'stephenson3-path.json',
  ];

  for (const filename of fixtureNames) {
    it(`matches reference fixture ${filename} at all 10-degree steps within tolerance`, () => {
      const fullPath = resolve(import.meta.dirname, '../../../tests/fixtures', filename);
      const fixture = JSON.parse(readFileSync(fullPath, 'utf8')) as FixtureFile;
      expect(fixture.samples.length).toBe(36);

      for (const sample of fixture.samples) {
        const thetaDeg = sample['thetaDeg'] as number;
        const pose = solveMechanismPose(fixture.mechanism, degToRad(thetaDeg));
        expect(pose.assembled).toBe(true);

        for (const [key, val] of Object.entries(sample)) {
          if (key === 'thetaDeg') continue;
          const expected = val as Vec2;
          const actual = pose.joints[key];
          expect(actual).toBeDefined();
          expect(dist(actual!, expected)).toBeLessThan(fixture.toleranceMm);
        }
      }
    });
  }
});
