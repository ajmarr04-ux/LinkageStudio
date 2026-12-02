import { describe, expect, it } from 'vitest';
import {
  analyzePhysicalCycle,
  defaultSessionPhysical,
  getMechanismPresetById,
  sweepMechanism,
  type SessionPhysical,
  type TargetPath,
  type Vec2,
} from '@linkage-studio/core';
import {
  defaultSynthesisConstraints,
  runMechanismSynthesis,
} from '../src/index.js';

function targetFromPreset(id: string): TargetPath {
  const preset = getMechanismPresetById(id)!;
  const sw = sweepMechanism(preset.mechanism, { numSamples: 96, mode: 'crank' });
  const points: Vec2[] = [];
  for (let i = 0; i < sw.sampleCount; i++) {
    if (sw.assembled[i] === 1) {
      points.push([sw.px[i]!, sw.py[i]!]);
    }
  }
  return {
    closed: true,
    points,
    placement: { position: 'fixed', rotation: 'fixed', scale: 'fixed' },
  };
}

describe('Milestone v2.3 — Physical Geometry Synthesis Constraints & Auto-Layering', () => {
  it('enforces noInterference + minClearanceMm hard constraints and reports layersRequired on candidates', () => {
    const target = targetFromPreset('crank-rocker');
    const physical: SessionPhysical = {
      ...defaultSessionPhysical('fourbar'),
      enabled: true,
      pinDiameterMm: 6,
      bossDiameterMm: 14,
      defaultBarWidthMm: 12,
      minClearanceMm: 1.5,
    };
    const constraints = {
      ...defaultSynthesisConstraints(),
      noInterference: true,
      minClearanceMm: 1.5,
    };

    const res = runMechanismSynthesis({
      mechanismType: 'fourbar',
      target,
      constraints,
      options: {
        effort: 'quick',
        timeBudgetMs: 1200,
        maxEvaluations: 1500,
        seed: 42,
        physical,
      },
    });

    expect(res.candidates.length).toBeGreaterThan(0);
    const best = res.candidates[0]!;
    expect(best.layersRequired).toBeDefined();
    expect(best.layersRequired!).toBeGreaterThanOrEqual(1);
    expect(best.layersRequired!).toBeLessThanOrEqual(3);
    expect(best.assignedLayers).toBeDefined();

    if (best.feasible) {
      const stacked: SessionPhysical = {
        ...physical,
        links: Object.fromEntries(
          Object.entries(best.assignedLayers!).map(([k, layer]) => [k, { layer: layer! }]),
        ),
      };
      const report = analyzePhysicalCycle(best.mechanism, stacked, { numSamples: 120 });
      expect(report.hasInterference).toBe(false);
      if (Number.isFinite(report.minClearanceMm)) {
        expect(report.minClearanceMm).toBeGreaterThanOrEqual(1.45);
      }
    }
  });
});
