import { describe, expect, it } from 'vitest';
import {
  defaultSessionLoads,
  preprocessTarget,
  sweepFourBar,
  type FourBarParams,
  type SessionLoads,
  type TargetPath,
} from '@linkage-studio/core';
import {
  createEmptyFitness,
  defaultSynthesisConstraints,
  fourBarToVector,
  MechanismEvaluator,
  refineCurrentMechanism,
} from '../src/index.js';

const BASE_FOURBAR: FourBarParams = {
  O2: [0, 0],
  O4: [100, 0],
  a: 40,
  b: 120,
  c: 80,
  P: [60, 25],
  branch: 1,
  theta0: 0,
};

function makeTargetFromFourBar(params: FourBarParams): TargetPath {
  const sw = sweepFourBar(params, { numSamples: 96 });
  const points: Array<[number, number]> = [];
  for (let i = 0; i < sw.sampleCount; i++) {
    points.push([sw.px[i]!, sw.py[i]!]);
  }
  return {
    closed: true,
    points,
    placement: { position: 'fixed', rotation: 'fixed', scale: 'fixed' },
  };
}

describe('Milestone v2.1 — Synthesis dynamic soft constraints', () => {
  it('applies soft penalties for peak input torque and peak acceleration when exceeded', () => {
    const target = makeTargetFromFourBar(BASE_FOURBAR);
    const resampled = preprocessTarget(target);
    const loads: SessionLoads = {
      ...defaultSessionLoads(),
      forces: [
        {
          id: 'f1',
          name: 'Tip load',
          enabled: true,
          anchor: { kind: 'joint', jointId: 'P' },
          mode: 'fixed',
          vector: [0, -100],
          angleWindowDeg: null,
        },
      ],
    };

    const unconstrained = defaultSynthesisConstraints();
    const evalBase = new MechanismEvaluator(
      'fourbar',
      resampled,
      target.placement,
      unconstrained,
      256,
      target,
      loads,
      120,
    );
    const fitBase = createEmptyFitness();
    evalBase.evaluate(fourBarToVector(BASE_FOURBAR), [1], fitBase);
    expect(fitBase.feasible).toBe(true);
    expect(fitBase.peakTorqueNm).toBe(0); // skipped when dynamic constraints are off

    const constrained = {
      ...defaultSynthesisConstraints(),
      maxPeakTorqueNm: 1.0,
      maxPeakAccelMmS2: 1000,
    };
    const evalDyn = new MechanismEvaluator(
      'fourbar',
      resampled,
      target.placement,
      constrained,
      256,
      target,
      loads,
      120,
    );
    const fitDyn = createEmptyFitness();
    evalDyn.evaluate(fourBarToVector(BASE_FOURBAR), [1], fitDyn);

    expect(fitDyn.feasible).toBe(true); // soft constraints don't break feasibility
    expect(fitDyn.peakTorqueNm).toBeGreaterThan(1.0);
    expect(fitDyn.peakAccelMmS2).toBeGreaterThan(1000);
    expect(fitDyn.objective).toBeGreaterThan(fitBase.objective);
  });

  it('reports peakTorqueNm, peakAccelMmS2, and softViolations on finalized candidates', () => {
    const target = makeTargetFromFourBar(BASE_FOURBAR);
    const loads: SessionLoads = {
      ...defaultSessionLoads(),
      forces: [
        {
          id: 'f1',
          name: 'Tip load',
          enabled: true,
          anchor: { kind: 'joint', jointId: 'P' },
          mode: 'fixed',
          vector: [0, -100],
          angleWindowDeg: null,
        },
      ],
    };
    const constraints = {
      ...defaultSynthesisConstraints(),
      maxPeakTorqueNm: 0.5,
      maxPeakAccelMmS2: 500,
    };
    const res = refineCurrentMechanism(
      { type: 'fourbar', params: BASE_FOURBAR },
      target,
      constraints,
      loads,
      120,
    );
    expect(res.candidate.peakTorqueNm).toBeGreaterThan(0.5);
    expect(res.candidate.peakAccelMmS2).toBeGreaterThan(500);
    expect(res.candidate.softViolations.some((s) => s.includes('Peak torque'))).toBe(true);
    expect(res.candidate.softViolations.some((s) => s.includes('Peak accel'))).toBe(true);
  });
});
