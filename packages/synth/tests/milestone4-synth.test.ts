import { describe, expect, it } from 'vitest';
import {
  defaultTargetPlacement,
  degToRad,
  FOURBAR_PRESETS,
  getMechanismPresetById,
  radToDeg,
  solveFourBarPointFast,
  sweepMechanism,
  type MechanismConfig,
  type Stephenson3Params,
  type TargetPath,
  type Vec2,
  type Watt2Params,
} from '@linkage-studio/core';
import {
  buildMechanismAtlasInMemory,
  defaultSynthesisConstraints,
  refineCurrentMechanism,
  runFourBarSynthesis,
  runMechanismSynthesis,
} from '../src/index.js';

function curveTargetFromMechanism(mech: MechanismConfig, numSamples = 360): TargetPath {
  const sweep = sweepMechanism(mech, { numSamples });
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

function angularDiffDeg(aDeg: number, bDeg: number): number {
  let d = ((aDeg - bDeg) % 360 + 360) % 360;
  if (d > 180) d = 360 - d;
  return d;
}

// Compact in-memory atlases for fast deterministic testing
const fourBarAtlas = buildMechanismAtlasInMemory('fourbar', {
  targetCount: 4000,
  seed: 42,
  dedupeL2: 6,
}).data;

const watt2Atlas = buildMechanismAtlasInMemory('watt2', {
  targetCount: 3000,
  seed: 101,
  dedupeL2: 6,
}).data;

const stephenson3Atlas = buildMechanismAtlasInMemory('stephenson3', {
  targetCount: 3000,
  seed: 202,
  dedupeL2: 6,
}).data;

describe('Milestone 4 — Full constraints & 6-bar synthesis', () => {
  it('enforces ground-pivot region and exact locked pivot hard constraints', { timeout: 15_000 }, () => {
    const preset = FOURBAR_PRESETS[0]!;
    const target = curveTargetFromMechanism({ type: 'fourbar', params: preset.params });
    const o4Box = { minX: 60, maxX: 100, minY: -20, maxY: 20, width: 40, height: 40 };

    const constraints = {
      ...defaultSynthesisConstraints(),
      pivotConstraints: {
        O2: { kind: 'fixed' as const, point: [0, 0] as Vec2 },
        O4: { kind: 'region' as const, box: o4Box },
      },
    };

    const res = runFourBarSynthesis({
      target,
      constraints,
      atlas: fourBarAtlas,
      options: { effort: 'quick', timeBudgetMs: 3500, seed: 303 },
    });

    const feasible = res.candidates.filter((c) => c.feasible);
    expect(feasible.length).toBeGreaterThan(0);
    for (const c of feasible) {
      if (c.mechanism.type !== 'fourbar') continue;
      const p = c.mechanism.params;
      expect(Math.hypot(p.O2[0], p.O2[1])).toBeLessThan(1e-4);
      expect(p.O4[0]).toBeGreaterThanOrEqual(o4Box.minX - 1e-4);
      expect(p.O4[0]).toBeLessThanOrEqual(o4Box.maxX + 1e-4);
      expect(p.O4[1]).toBeGreaterThanOrEqual(o4Box.minY - 1e-4);
      expect(p.O4[1]).toBeLessThanOrEqual(o4Box.maxY + 1e-4);
    }
  });

  it('enforces hard minimum transmission angle constraint', { timeout: 15_000 }, () => {
    const preset = FOURBAR_PRESETS[0]!;
    const target = curveTargetFromMechanism({ type: 'fourbar', params: preset.params });
    const constraints = {
      ...defaultSynthesisConstraints(),
      minTransmissionAngleDeg: 35,
      minTransmissionAngleHard: true,
    };

    const res = runFourBarSynthesis({
      target,
      constraints,
      atlas: fourBarAtlas,
      options: { effort: 'quick', timeBudgetMs: 3500, seed: 404 },
    });

    const feasible = res.candidates.filter((c) => c.feasible);
    expect(feasible.length).toBeGreaterThan(0);
    for (const c of feasible) {
      expect(c.minTransmissionAngleDeg).toBeGreaterThanOrEqual(35 - 0.15);
    }
  });

  it('recovers timing pins and phase offset theta0 within 0.5 deg (timing round-trip)', { timeout: 20_000 }, () => {
    const preset = FOURBAR_PRESETS[0]!;
    const p = preset.params;
    const trueTheta0Deg = 52;
    const trueTheta0Rad = degToRad(trueTheta0Deg);
    const pt = new Float64Array(2);

    const sweep = sweepMechanism({ type: 'fourbar', params: p }, { numSamples: 360 });
    const pts: Vec2[] = [];
    for (let i = 0; i < sweep.sampleCount; i++) {
      pts.push([sweep.px[i]!, sweep.py[i]!]);
    }

    // Take 4 timing pins at known relative crank angles starting from trueTheta0Deg
    const pinRelDegs = [0, 90, 180, 270];
    const timing = pinRelDegs.map((relDeg) => {
      const absDeg = (trueTheta0Deg + relDeg) % 360;
      const idx = Math.round(absDeg) % 360;
      return { index: idx, theta: relDeg };
    });

    const target: TargetPath = {
      closed: true,
      source: 'preset',
      points: pts,
      timing,
      placement: defaultTargetPlacement(),
    };

    const constraints = {
      ...defaultSynthesisConstraints(),
      crankDirection: 'ccw' as const,
      timingHard: true,
      timingToleranceMm: 0.5,
      lockTheta0: false,
    };

    // Refine from a perturbed linkage to verify timing & theta0 recovery to < 0.5 deg
    const perturbed = {
      ...p,
      a: p.a + 1.5,
      b: p.b - 2.0,
      P: [p.P[0] + 1.8, p.P[1] - 1.5] as Vec2,
    };
    const res = refineCurrentMechanism({ type: 'fourbar', params: perturbed }, target, constraints);
    expect(res.candidate.feasible).toBe(true);
    expect(res.candidate.timingMaxMm).toBeDefined();
    expect(res.candidate.timingMaxMm!).toBeLessThanOrEqual(0.5);
    expect(angularDiffDeg(radToDeg(res.candidate.theta0Rad), trueTheta0Deg)).toBeLessThan(0.5);

    // Also verify solveFourBarPointFast at recovered theta0 matches pin 0
    expect(res.candidate.mechanism.type).toBe('fourbar');
    if (res.candidate.mechanism.type === 'fourbar') {
      const cp = res.candidate.mechanism.params;
      const ok = solveFourBarPointFast(
        cp.O2[0], cp.O2[1], cp.O4[0], cp.O4[1], cp.a, cp.b, cp.c, cp.P[0], cp.P[1],
        cp.branch,
        res.candidate.theta0Rad,
        pt,
      );
      expect(ok).toBe(true);
      expect(Math.hypot(pt[0]! - pts[timing[0]!.index]![0], pt[1]! - pts[timing[0]!.index]![1])).toBeLessThanOrEqual(0.5);
    }
    void trueTheta0Rad;
  });

  it('enforces ordered precision points within 0.05 mm tolerance', { timeout: 15_000 }, () => {
    const preset = FOURBAR_PRESETS[0]!;
    const p = preset.params;
    const sweep = sweepMechanism({ type: 'fourbar', params: p }, { numSamples: 360 });
    const precision = [20, 100, 195, 285].map((idx) => ({
      point: [sweep.px[idx]!, sweep.py[idx]!] as Vec2,
    }));

    const target: TargetPath = {
      closed: true,
      source: 'preset',
      points: Array.from({ length: 180 }, (_, i) => [sweep.px[i * 2]!, sweep.py[i * 2]!] as Vec2),
      precision,
      placement: defaultTargetPlacement(),
    };

    const constraints = {
      ...defaultSynthesisConstraints(),
      precisionToleranceMm: 0.05,
    };

    const perturbed = {
      ...p,
      a: p.a + 1.2,
      c: p.c - 1.5,
      P: [p.P[0] - 1.4, p.P[1] + 1.2] as Vec2,
    };
    const res = refineCurrentMechanism({ type: 'fourbar', params: perturbed }, target, constraints);
    expect(res.candidate.feasible).toBe(true);
    expect(res.candidate.precisionMaxMm).toBeDefined();
    expect(res.candidate.precisionMaxMm!).toBeLessThanOrEqual(0.05 + 1e-3);
  });

  it('synthesizes an open-target sub-arc stroke accurately', { timeout: 20_000 }, () => {
    const preset = FOURBAR_PRESETS[0]!;
    const sweep = sweepMechanism({ type: 'fourbar', params: preset.params }, { numSamples: 256 });
    const openPts: Vec2[] = [];
    for (let i = 30; i <= 125; i++) {
      openPts.push([sweep.px[i]!, sweep.py[i]!]);
    }
    const target: TargetPath = {
      closed: false,
      source: 'spline',
      points: openPts,
      placement: defaultTargetPlacement(),
    };

    const res = runFourBarSynthesis({
      target,
      constraints: defaultSynthesisConstraints(),
      atlas: null, // open targets skip atlas per spec
      options: { effort: 'quick', timeBudgetMs: 4500, seed: 505 },
    });

    expect(res.candidates.length).toBeGreaterThan(0);
    const best = res.candidates[0]!;
    expect(best.feasible).toBe(true);
    expect(best.rmsPercent).toBeLessThan(1.5);
  });

  it('round-trips a known Watt II 6-bar curve to < 0.5% RMS on Normal', { timeout: 45_000 }, () => {
    const preset = getMechanismPresetById('watt2-series')!;
    const target = curveTargetFromMechanism(preset.mechanism);

    const res = runMechanismSynthesis({
      mechanismType: 'watt2',
      target,
      constraints: defaultSynthesisConstraints(),
      atlas: watt2Atlas,
      options: { effort: 'normal', timeBudgetMs: 20_000, seed: 606 },
    });

    expect(res.candidates.length).toBeGreaterThan(0);
    const best = res.candidates[0]!;
    expect(best.mechanismType).toBe('watt2');
    expect(best.feasible).toBe(true);
    expect(best.rmsPercent).toBeLessThan(0.5);
  });

  it('round-trips a known Stephenson III 6-bar curve to < 0.5% RMS on Normal', { timeout: 45_000 }, () => {
    const preset = getMechanismPresetById('stephenson3-path')!;
    const target = curveTargetFromMechanism(preset.mechanism);

    const res = runMechanismSynthesis({
      mechanismType: 'stephenson3',
      target,
      constraints: defaultSynthesisConstraints(),
      atlas: stephenson3Atlas,
      options: { effort: 'normal', timeBudgetMs: 20_000, seed: 707 },
    });

    expect(res.candidates.length).toBeGreaterThan(0);
    const best = res.candidates[0]!;
    expect(best.mechanismType).toBe('stephenson3');
    expect(best.feasible).toBe(true);
    expect(best.rmsPercent).toBeLessThan(0.5);
  });

  it('refines perturbed Watt II and Stephenson III 6-bars with LM (IR-4)', { timeout: 15_000 }, () => {
    const wPreset = getMechanismPresetById('watt2-series')!;
    if (wPreset.mechanism.type !== 'watt2') throw new Error('Expected watt2');
    const wTarget = curveTargetFromMechanism(wPreset.mechanism);
    const wPert: Watt2Params = {
      ...wPreset.mechanism.params,
      a: wPreset.mechanism.params.a + 1.5,
      e: wPreset.mechanism.params.e - 2.0,
      P: [wPreset.mechanism.params.P[0] + 2.0, wPreset.mechanism.params.P[1] - 1.5],
    };
    const wRes = refineCurrentMechanism(
      { type: 'watt2', params: wPert },
      wTarget,
      defaultSynthesisConstraints(),
    );
    expect(wRes.candidate.feasible).toBe(true);
    expect(wRes.candidate.rmsPercent).toBeLessThan(0.2);

    const sPreset = getMechanismPresetById('stephenson3-path')!;
    if (sPreset.mechanism.type !== 'stephenson3') throw new Error('Expected stephenson3');
    const sTarget = curveTargetFromMechanism(sPreset.mechanism);
    const sPert: Stephenson3Params = {
      ...sPreset.mechanism.params,
      a: sPreset.mechanism.params.a - 1.5,
      d2: sPreset.mechanism.params.d2 + 2.0,
      P: [sPreset.mechanism.params.P[0] - 2.0, sPreset.mechanism.params.P[1] + 1.5],
    };
    const sRes = refineCurrentMechanism(
      { type: 'stephenson3', params: sPert },
      sTarget,
      defaultSynthesisConstraints(),
    );
    expect(sRes.candidate.feasible).toBe(true);
    expect(sRes.candidate.rmsPercent).toBeLessThan(0.2);
  });
});
