import { describe, expect, it } from 'vitest';
import {
  defaultTargetPlacement,
  FOURBAR_PRESETS,
  preprocessTarget,
  sweepMechanism,
  type Vec2,
} from '@linkage-studio/core';
import {
  createEmptyFitness,
  defaultSynthesisConstraints,
  FourBarEvaluator,
  fourBarToVector,
} from '../src/index.js';

describe('Stage 2 Fitness Evaluation Benchmark (WASM Go/No-Go Profiling)', () => {
  it('measures single-evaluation latency and throughput in TypeScript', () => {
    const preset = FOURBAR_PRESETS[0]!;
    const sweep = sweepMechanism({ type: 'fourbar', params: preset.params }, { numSamples: 360 });
    const pts: Vec2[] = [];
    for (let i = 0; i < sweep.sampleCount; i++) {
      if (sweep.assembled[i] === 1) pts.push([sweep.px[i]!, sweep.py[i]!]);
    }
    const target = preprocessTarget({
      closed: true,
      points: pts,
      placement: defaultTargetPlacement(),
    });
    const evaluator = new FourBarEvaluator(
      target,
      defaultTargetPlacement(),
      defaultSynthesisConstraints(),
      256,
    );
    const vec = fourBarToVector(preset.params);
    const fit = createEmptyFitness();

    // Warmup V8 JIT
    for (let i = 0; i < 1000; i++) {
      evaluator.evaluate(vec, preset.params.branch, fit);
    }

    const iters = 10_000;
    const t0 = performance.now();
    for (let i = 0; i < iters; i++) {
      evaluator.evaluate(vec, preset.params.branch, fit);
    }
    const elapsedMs = performance.now() - t0;
    const usPerEval = (elapsedMs * 1000) / iters;
    const evalsPerSec = (iters / elapsedMs) * 1000;

    console.log(
      `[Profile] 4-bar feasible eval (256-sample sweep + 128-pt FFT): ${usPerEval.toFixed(2)} µs/eval (${Math.round(evalsPerSec).toLocaleString()} evals/s per worker)`,
    );

    // Spec budget: single fitness evaluation <= 25 us in TS (~40k evals/s); guard against severe regression
    expect(usPerEval).toBeLessThan(100);
    expect(fit.feasible).toBe(true);
  });
});
