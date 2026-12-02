import { describe, expect, it } from 'vitest';
import {
  getMechanismPresetById,
  sweepMechanism,
  type TargetPath,
  type Vec2,
} from '@linkage-studio/core';
import {
  defaultSynthesisConstraints,
  runMechanismSynthesis,
} from '../src/index.js';

describe('v2.2 synthesis (slider-crank & actuator 4-bar)', () => {
  it('synthesizes a slider-crank mechanism for a synthetic closed slider-crank coupler curve', { timeout: 15_000 }, () => {
    const preset = getMechanismPresetById('slider-crank-centered')!.mechanism;
    const sw = sweepMechanism(preset, { numSamples: 96 });
    const pts: Vec2[] = [];
    for (let i = 0; i < sw.sampleCount; i++) {
      pts.push([sw.px[i]!, sw.py[i]!]);
    }
    const target: TargetPath = {
      closed: true,
      points: pts,
      placement: { position: 'free', rotation: 'free', scale: 'free' },
    };

    const constraints = defaultSynthesisConstraints();
    constraints.fullRotation = true;
    constraints.maxPressureAngleDeg = 35;

    const res = runMechanismSynthesis({
      mechanismType: 'sliderCrank',
      target,
      constraints,
      options: {
        effort: 'quick',
        timeBudgetMs: 1500,
        maxEvaluations: 1500,
        seed: 42,
      },
    });

    expect(res.candidates.length).toBeGreaterThan(0);
    const best = res.candidates[0]!;
    expect(best.mechanismType).toBe('sliderCrank');
    expect(best.rmsMm).toBeLessThan(20);
  });

  it('synthesizes an actuator-driven 4-bar respecting catalogue stroke bounds [lMin, lMax]', { timeout: 15_000 }, () => {
    const preset = getMechanismPresetById('actuator-fourbar-lift')!.mechanism;
    const sw = sweepMechanism(preset, { numSamples: 64 });
    const pts: Vec2[] = [];
    for (let i = 0; i < sw.sampleCount; i++) {
      pts.push([sw.px[i]!, sw.py[i]!]);
    }
    const target: TargetPath = {
      closed: false,
      points: pts,
      placement: { position: 'free', rotation: 'free', scale: 'free' },
    };

    const constraints = defaultSynthesisConstraints();
    constraints.fullRotation = false;
    constraints.actuatorBoundsMm = [50, 105];

    const res = runMechanismSynthesis({
      mechanismType: 'actuatorFourBar',
      target,
      constraints,
      options: {
        effort: 'quick',
        timeBudgetMs: 1500,
        maxEvaluations: 1500,
        seed: 123,
      },
    });

    expect(res.candidates.length).toBeGreaterThan(0);
    const best = res.candidates[0]!;
    expect(best.mechanism.type).toBe('actuatorFourBar');
    if (best.mechanism.type === 'actuatorFourBar') {
      expect(best.mechanism.params.minLength).toBeGreaterThanOrEqual(49.9);
      expect(best.mechanism.params.maxLength).toBeLessThanOrEqual(105.1);
    }
  });
});
