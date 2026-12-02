import { describe, expect, it } from 'vitest';
import {
  decodeMechanismAtlasBinary,
  getMechanismPresetById,
  sweepMechanism,
  type MechanismType,
  type TargetPath,
} from '@linkage-studio/core';
import {
  buildMechanismAtlasInMemory,
  estimateSynthesisDurationMs,
  isIterativeMechanismType,
  runMechanismSynthesis,
  type SynthesisConstraints,
} from '../src/index.js';

describe('Milestone v2.4 — New 6-Bar Atlases & Iterative Synthesis', () => {
  it('generates and binary-round-trips atlases for new closed-form and iterative 6-bar types', () => {
    const types: MechanismType[] = [
      'watt1',
      'watt1Ternary',
      'watt2Ternary',
      'stephenson1',
      'stephenson2A',
      'stephenson2B',
      'stephenson3B',
    ];

    for (const t of types) {
      const { data, binary } = buildMechanismAtlasInMemory(t, {
        targetCount: 25,
        seed: 20261204,
        dedupeL2: 4,
      });
      expect(data.mechanismType).toBe(t);
      expect(data.count, `Expected entries for ${t}`).toBeGreaterThanOrEqual(15);

      const decoded = decodeMechanismAtlasBinary(binary.buffer as ArrayBuffer);
      expect(decoded.mechanismType).toBe(t);
      expect(decoded.count).toBe(data.count);
      expect(decoded.paramCount).toBe(data.paramCount);
    }
  });

  it('stretches estimated synthesis duration for iterative triad types', () => {
    expect(isIterativeMechanismType('fourbar')).toBe(false);
    expect(isIterativeMechanismType('stephenson1')).toBe(false);
    expect(isIterativeMechanismType('stephenson2A')).toBe(true);
    expect(isIterativeMechanismType('stephenson2B')).toBe(true);
    expect(isIterativeMechanismType('stephenson3B')).toBe(true);

    const closedQuick = estimateSynthesisDurationMs(['stephenson1'], 'quick');
    const iterQuick = estimateSynthesisDurationMs(['stephenson3B'], 'quick');
    expect(iterQuick).toBeGreaterThan(closedQuick * 3);
  });

  it('runs synthesis smoke test on Stephenson I (closed-form) and Stephenson III-B (iterative triad)', () => {
    const s1 = getMechanismPresetById('stephenson1-ternary')!.mechanism;
    const sw = sweepMechanism(s1, { numSamples: 96, mode: 'crank' });
    const pts: Array<[number, number]> = [];
    for (let i = 0; i < sw.sampleCount; i++) {
      pts.push([sw.px[i]!, sw.py[i]!]);
    }
    const target: TargetPath = {
      closed: true,
      points: pts,
      placement: { position: 'free', rotation: 'free', scale: 'free' },
    };
    const constraints: SynthesisConstraints = {
      fullRotation: true,
      crankDirection: 'either',
      minLinkLength: 2,
      maxLinkLength: null,
      maxLengthRatio: 20,
      minTransmissionAngleDeg: 20,
      minTransmissionAngleHard: false,
      boundingBox: null,
      timingHard: false,
      timingToleranceMm: 0.5,
      lockTheta0: false,
      theta0Deg: 0,
      precisionToleranceMm: 0.05,
      pivotConstraints: {},
    };

    const { data: s1Atlas } = buildMechanismAtlasInMemory('stephenson1', {
      targetCount: 40,
      seed: 101,
      dedupeL2: 4,
    });
    const res1 = runMechanismSynthesis({
      mechanismType: 'stephenson1',
      target,
      constraints,
      atlas: s1Atlas,
      options: { effort: 'quick', timeBudgetMs: 600, maxEvaluations: 120, seed: 42 },
    });
    expect(res1.evaluations).toBeGreaterThan(0);

    const res3b = runMechanismSynthesis({
      mechanismType: 'stephenson3B',
      target,
      constraints,
      options: { effort: 'quick', timeBudgetMs: 600, maxEvaluations: 60, seed: 42 },
    });
    expect(res3b.evaluations).toBeGreaterThan(0);
  });
});
