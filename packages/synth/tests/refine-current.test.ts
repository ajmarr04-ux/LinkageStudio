import { describe, expect, it } from 'vitest';
import {
  FOURBAR_PRESETS,
  MECHANISM_CATALOGUE,
  defaultTargetPlacement,
  getMechanismPresetById,
  sweepMechanism,
  type MechanismConfig,
  type TargetPath,
  type Vec2,
} from '@linkage-studio/core';
import {
  defaultSynthesisConstraints,
  isIterativeMechanismType,
  refineCurrentMechanism,
} from '../src/index.js';

function targetFromMechanism(mech: MechanismConfig): TargetPath {
  const sw = sweepMechanism(mech, { numSamples: 180 });
  const points: Vec2[] = [];
  for (let i = 0; i < sw.sampleCount; i++) {
    if (sw.assembled[i] === 1) points.push([sw.px[i]!, sw.py[i]!]);
  }
  return {
    closed: true,
    source: 'preset',
    points,
    timing: [],
    precision: [],
    placement: defaultTargetPlacement(),
  };
}

describe('MECHANISM_CATALOGUE metadata', () => {
  it('provides non-empty bestFor, limitations, and valid speedTier for all 15 mechanisms', () => {
    expect(MECHANISM_CATALOGUE.length).toBeGreaterThanOrEqual(15);
    for (const entry of MECHANISM_CATALOGUE) {
      expect(entry.bestFor.length, `${entry.type} bestFor`).toBeGreaterThan(0);
      expect(entry.limitations.length, `${entry.type} limitations`).toBeGreaterThan(0);
      expect(['fast', 'medium', 'slow']).toContain(entry.speedTier);
      if (isIterativeMechanismType(entry.type)) {
        expect(entry.speedTier).toBe('slow');
      }
    }
  });
});

describe('refineCurrentMechanism (seeded refinement)', () => {
  it('improves a perturbed 4-bar mechanism and emits live progress updates', () => {
    const refParams = FOURBAR_PRESETS[0]!.params;
    const target = targetFromMechanism({ type: 'fourbar', params: refParams });

    // Perturb starting mechanism away from the target
    const perturbed: MechanismConfig = {
      type: 'fourbar',
      params: {
        ...refParams,
        a: refParams.a + 4,
        b: refParams.b - 6,
        c: refParams.c + 5,
        P: [refParams.P[0] + 7, refParams.P[1] - 6],
      },
    };

    const progressStages: string[] = [];
    const res = refineCurrentMechanism(
      perturbed,
      target,
      defaultSynthesisConstraints(),
      undefined,
      30,
      undefined,
      {
        timeBudgetMs: 900,
        seed: 42,
        onProgress: (p) => progressStages.push(p.stage),
      },
    );

    expect(res.startingRmsMm).not.toBeNull();
    expect(res.candidates.length).toBeGreaterThan(0);
    expect(res.candidate.feasible).toBe(true);
    expect(res.candidate.rmsMm).toBeLessThan(res.startingRmsMm! * 0.6);
    expect(res.evaluations).toBeGreaterThan(50);
    expect(progressStages).toContain('polish');
    expect(progressStages).toContain('done');
  });

  it('refines a Watt I mechanism cleanly using the generalized LM fallback', () => {
    const watt1Preset = getMechanismPresetById('watt1-general')!;
    const target = targetFromMechanism(watt1Preset.mechanism);
    if (watt1Preset.mechanism.type !== 'watt1') throw new Error('expected watt1');

    const p = watt1Preset.mechanism.params;
    const perturbed: MechanismConfig = {
      type: 'watt1',
      params: {
        ...p,
        e: p.e + 5,
        P: [p.P[0] + 6, p.P[1] - 5],
      },
    };

    const res = refineCurrentMechanism(
      perturbed,
      target,
      defaultSynthesisConstraints(),
      undefined,
      30,
      undefined,
      { timeBudgetMs: 900, seed: 99 },
    );

    expect(res.startingRmsMm).not.toBeNull();
    expect(res.candidate.mechanismType).toBe('watt1');
    expect(res.candidate.rmsMm).toBeLessThan(res.startingRmsMm!);
  });
});
