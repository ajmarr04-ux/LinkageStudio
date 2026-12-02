import { describe, expect, it } from 'vitest';
import {
  defaultTargetPlacement,
  degToRad,
  FOURBAR_PRESETS,
  radToDeg,
  solveFourBarPose,
  sweepFourBar,
  type TargetPath,
  type Vec2,
} from '@linkage-studio/core';
import {
  defaultSynthesisConstraints,
  runMechanismSynthesis,
} from '../src/index.js';

function sampleCurveFromPreset(numSamples = 64): Vec2[] {
  const ref = FOURBAR_PRESETS[0]!.params;
  const sw = sweepFourBar(ref, { numSamples });
  const pts: Vec2[] = [];
  for (let i = 0; i < sw.sampleCount; i++) {
    if (sw.assembled[i] === 1) {
      pts.push([sw.px[i]!, sw.py[i]!]);
    }
  }
  return pts;
}

describe('Milestone v2.5 — Hybrid Exact & 5-Point Burmester Synthesis Pipeline', () => {
  it('runs hybrid 3-point exact timed synthesis hitting all 3 points to < 1e-6 mm while fitting the path', () => {
    const ref = FOURBAR_PRESETS[0]!.params;
    const anglesDeg = [20, 140, 260];
    const precision = anglesDeg.map((deg) => {
      const p = solveFourBarPose(ref, degToRad(deg), ref.branch);
      return { point: [p.P[0], p.P[1]] as Vec2, theta: deg };
    });

    const target: TargetPath = {
      closed: true,
      points: sampleCurveFromPreset(64),
      precision,
      precisionMode: 'exact-path',
      placement: defaultTargetPlacement(),
    };

    const constraints = defaultSynthesisConstraints();
    const res = runMechanismSynthesis({
      mechanismType: 'fourbar',
      target,
      constraints,
      options: {
        effort: 'quick',
        timeBudgetMs: 1200,
        seed: 42,
      },
    });

    expect(res.candidates.length).toBeGreaterThan(0);
    const best = res.candidates[0]!;
    expect(best.synthesisMethod).toBe('hybrid-exact');
    expect(best.exactDefects).toBeDefined();
    expect(best.exactDefects!.defectFree).toBe(true);
    expect(best.exactDefects!.maxPositionErrorMm).toBeLessThan(1e-6);
    expect(best.precisionMaxMm).toBeLessThan(1e-6);
    expect(best.feasible).toBe(true);
  });

  it('runs hybrid 4-point exact timed synthesis hitting all 4 points to < 1e-6 mm', () => {
    const ref = FOURBAR_PRESETS[0]!.params;
    const anglesDeg = [15, 105, 195, 285];
    const precision = anglesDeg.map((deg) => {
      const p = solveFourBarPose(ref, degToRad(deg), ref.branch);
      return { point: [p.P[0], p.P[1]] as Vec2, theta: deg };
    });

    const target: TargetPath = {
      closed: true,
      points: sampleCurveFromPreset(64),
      precision,
      precisionMode: 'exact-path',
      placement: defaultTargetPlacement(),
    };

    const constraints = defaultSynthesisConstraints();
    const res = runMechanismSynthesis({
      mechanismType: 'fourbar',
      target,
      constraints,
      options: {
        effort: 'quick',
        timeBudgetMs: 1200,
        seed: 101,
      },
    });

    expect(res.candidates.length).toBeGreaterThan(0);
    const best = res.candidates[0]!;
    expect(best.synthesisMethod).toBe('hybrid-exact');
    expect(best.exactDefects?.defectFree).toBe(true);
    expect(best.exactDefects!.maxPositionErrorMm).toBeLessThan(1e-6);
    expect(best.feasible).toBe(true);
  });

  it('runs hybrid 3-point exact rigid-body guidance synthesis hitting poses to < 1e-6 mm', () => {
    const ref = FOURBAR_PRESETS[0]!.params;
    const anglesDeg = [30, 120, 220];
    const precision = anglesDeg.map((deg) => {
      const p = solveFourBarPose(ref, degToRad(deg), ref.branch);
      const phiDeg = radToDeg(Math.atan2(p.B[1] - p.A[1], p.B[0] - p.A[0]));
      return { point: [p.P[0], p.P[1]] as Vec2, phi: phiDeg };
    });

    const target: TargetPath = {
      closed: false,
      points: [],
      precision,
      precisionMode: 'exact-guidance',
      placement: defaultTargetPlacement(),
    };

    const constraints = defaultSynthesisConstraints();
    constraints.fullRotation = false;
    const res = runMechanismSynthesis({
      mechanismType: 'fourbar',
      target,
      constraints,
      options: {
        effort: 'quick',
        timeBudgetMs: 900,
        seed: 77,
      },
    });

    expect(res.candidates.length).toBeGreaterThan(0);
    const best = res.candidates[0]!;
    expect(best.synthesisMethod).toBe('hybrid-exact');
    expect(best.exactDefects?.defectFree).toBe(true);
    expect(best.exactDefects!.maxPositionErrorMm).toBeLessThan(1e-6);
    expect(best.exactDefects!.maxAngleErrorDeg).toBeLessThan(1e-2);
  });

  it('runs direct 5-point Burmester synthesis via runMechanismSynthesis with defect status', () => {
    const ref = FOURBAR_PRESETS[0]!.params;
    const anglesDeg = [15, 85, 160, 235, 310];
    const precision = anglesDeg.map((deg) => {
      const p = solveFourBarPose(ref, degToRad(deg), ref.branch);
      return { point: [p.P[0], p.P[1]] as Vec2, theta: deg };
    });

    const target: TargetPath = {
      closed: true,
      points: sampleCurveFromPreset(64),
      precision,
      precisionMode: 'exact-path',
      placement: defaultTargetPlacement(),
    };

    const constraints = defaultSynthesisConstraints();
    const res = runMechanismSynthesis({
      mechanismType: 'fourbar',
      target,
      constraints,
      options: {
        effort: 'quick',
        seed: 1,
      },
    });

    expect(res.candidates.length).toBeGreaterThanOrEqual(2);
    expect(res.candidates[0]!.synthesisMethod).toBe('exact');
    expect(res.candidates[0]!.exactDefects?.defectFree).toBe(true);
    expect(res.candidates[0]!.exactDefects!.maxPositionErrorMm).toBeLessThan(1e-6);
    expect(res.candidates[0]!.feasible).toBe(true);
  });
});
