import { describe, expect, it } from 'vitest';
import {
  defaultTargetPlacement,
  FOURBAR_PRESETS,
  preprocessTarget,
  sweepMechanism,
  type FourBarParams,
  type MechanismConfig,
  type TargetPath,
  type Vec2,
} from '@linkage-studio/core';
import {
  buildFourBarAtlasInMemory,
  defaultSynthesisConstraints,
  refineFourBarCurrent,
  runFourBarSynthesis,
} from '../src/index.js';

function curveTargetFromFourBar(params: FourBarParams): TargetPath {
  const mech: MechanismConfig = { type: 'fourbar', params };
  const sweep = sweepMechanism(mech, { numSamples: 360 });
  const pts: Vec2[] = [];
  for (let i = 0; i < sweep.sampleCount; i++) {
    if (sweep.assembled[i] === 1) {
      pts.push([sweep.px[i]!, sweep.py[i]!]);
    }
  }
  return {
    closed: true,
    source: 'preset',
    points: pts,
    placement: defaultTargetPlacement(),
  };
}

// Build a compact in-memory atlas once for the test suite (~1.5s)
const testAtlas = buildFourBarAtlasInMemory({
  targetCount: 4000,
  seed: 42,
  dedupeL2: 6,
}).data;

describe('4-bar synthesis pipeline (Milestone 3)', () => {
  it('round-trips a known crank-rocker curve to < 0.5% RMS on Quick', () => {
    const preset = FOURBAR_PRESETS[0]!; // Crank-rocker
    const target = curveTargetFromFourBar(preset.params);
    const constraints = defaultSynthesisConstraints();

    const res = runFourBarSynthesis({
      target,
      constraints,
      atlas: testAtlas,
      options: {
        effort: 'quick',
        timeBudgetMs: 4500,
        seed: 1337,
      },
    });

    expect(res.candidates.length).toBeGreaterThan(0);
    const best = res.candidates[0]!;
    expect(best.feasible).toBe(true);
    expect(best.rmsPercent).toBeLessThan(0.5);
    expect(best.cognates).toBeDefined();
    expect(best.cognates!.length).toBeGreaterThanOrEqual(1);
  });

  it('round-trips the Hoeken straight-line crank-rocker curve to < 0.5% RMS on Quick', () => {
    const hoeken = FOURBAR_PRESETS.find((p) => p.id === 'hoeken') ?? FOURBAR_PRESETS[1]!;
    const target = curveTargetFromFourBar(hoeken.params);
    const constraints = defaultSynthesisConstraints();

    const res = runFourBarSynthesis({
      target,
      constraints,
      atlas: testAtlas,
      options: {
        effort: 'quick',
        timeBudgetMs: 4500,
        seed: 2026,
      },
    });

    expect(res.candidates.length).toBeGreaterThan(0);
    const best = res.candidates[0]!;
    expect(best.feasible).toBe(true);
    expect(best.rmsPercent).toBeLessThan(0.5);
  });

  it('enforces active/binding maxLinkLength (Lmax) hard constraint', () => {
    const preset = FOURBAR_PRESETS[0]!;
    const target = curveTargetFromFourBar(preset.params);
    const constraints = {
      ...defaultSynthesisConstraints(),
      maxLinkLength: 95,
    };

    const res = runFourBarSynthesis({
      target,
      constraints,
      atlas: testAtlas,
      options: {
        effort: 'quick',
        timeBudgetMs: 3000,
        seed: 77,
      },
    });

    const feasible = res.candidates.filter((c) => c.feasible);
    expect(feasible.length).toBeGreaterThan(0);
    for (const c of feasible) {
      if (c.mechanism.type !== 'fourbar') continue;
      const p = c.mechanism.params;
      const d = Math.hypot(p.O4[0] - p.O2[0], p.O4[1] - p.O2[1]);
      const pDist = Math.hypot(p.P[0], p.P[1]);
      expect(d).toBeLessThanOrEqual(95 + 1e-6);
      expect(p.a).toBeLessThanOrEqual(95 + 1e-6);
      expect(p.b).toBeLessThanOrEqual(95 + 1e-6);
      expect(p.c).toBeLessThanOrEqual(95 + 1e-6);
      expect(pDist).toBeLessThanOrEqual(95 + 1e-6);
    }
  });

  it('enforces active/binding mechanism boundingBox hard constraint', () => {
    const preset = FOURBAR_PRESETS[0]!;
    const target = curveTargetFromFourBar(preset.params);
    const pre = preprocessTarget(target);
    const box = {
      minX: pre.bounds.minX - 60,
      maxX: pre.bounds.maxX + 60,
      minY: pre.bounds.minY - 80,
      maxY: pre.bounds.maxY + 40,
      width: pre.bounds.width + 120,
      height: pre.bounds.height + 120,
    };

    const constraints = {
      ...defaultSynthesisConstraints(),
      boundingBox: box,
    };

    const res = runFourBarSynthesis({
      target,
      constraints,
      atlas: testAtlas,
      options: {
        effort: 'quick',
        timeBudgetMs: 3000,
        seed: 88,
      },
    });

    const feasible = res.candidates.filter((c) => c.feasible);
    expect(feasible.length).toBeGreaterThan(0);
    for (const c of feasible) {
      expect(c.footprint.minX).toBeGreaterThanOrEqual(box.minX - 1e-3);
      expect(c.footprint.maxX).toBeLessThanOrEqual(box.maxX + 1e-3);
      expect(c.footprint.minY).toBeGreaterThanOrEqual(box.minY - 1e-3);
      expect(c.footprint.maxY).toBeLessThanOrEqual(box.maxY + 1e-3);
    }
  });

  it('is deterministic for identical seed and evaluation budget', () => {
    const preset = FOURBAR_PRESETS[0]!;
    const target = curveTargetFromFourBar(preset.params);
    const constraints = defaultSynthesisConstraints();

    const r1 = runFourBarSynthesis({
      target,
      constraints,
      atlas: testAtlas,
      options: {
        effort: 'quick',
        timeBudgetMs: 60_000,
        maxEvaluations: 4500,
        seed: 9999,
      },
    });

    const r2 = runFourBarSynthesis({
      target,
      constraints,
      atlas: testAtlas,
      options: {
        effort: 'quick',
        timeBudgetMs: 60_000,
        maxEvaluations: 4500,
        seed: 9999,
      },
    });

    expect(r1.candidates[0]!.rmsMm).toBeCloseTo(r2.candidates[0]!.rmsMm, 10);
    if (r1.candidates[0]!.mechanism.type === 'fourbar' && r2.candidates[0]!.mechanism.type === 'fourbar') {
      expect(r1.candidates[0]!.mechanism.params.a).toBeCloseTo(r2.candidates[0]!.mechanism.params.a, 10);
      expect(r1.candidates[0]!.mechanism.params.b).toBeCloseTo(r2.candidates[0]!.mechanism.params.b, 10);
      expect(r1.candidates[0]!.mechanism.params.c).toBeCloseTo(r2.candidates[0]!.mechanism.params.c, 10);
    }
  });

  it('refines a perturbed linkage with LM (IR-4 Refine current)', () => {
    const preset = FOURBAR_PRESETS[0]!;
    const target = curveTargetFromFourBar(preset.params);
    const perturbed: FourBarParams = {
      ...preset.params,
      a: preset.params.a + 2.5,
      b: preset.params.b - 3.0,
      P: [preset.params.P[0] + 3.0, preset.params.P[1] - 2.0],
    };

    const res = refineFourBarCurrent(perturbed, target, defaultSynthesisConstraints());
    expect(res.candidate.feasible).toBe(true);
    expect(res.candidate.rmsPercent).toBeLessThan(0.2);
  });
});
