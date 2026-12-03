import { describe, expect, it } from 'vitest';
import {
  defaultTargetPlacement,
  preprocessTarget,
  type TargetPath,
  type Vec2,
} from '@linkage-studio/core';
import {
  buildFourBarAtlasInMemory,
  defaultSynthesisConstraints,
  filterOpenAtlasTier1,
  lookupOpenAtlasSeeds,
  MechanismEvaluator,
  runFourBarSynthesis,
  type OpenAtlasTimingStats,
} from '../src/index.js';

function makeOpenArc(): TargetPath {
  const pts: Vec2[] = [];
  for (let i = 0; i < 48; i++) {
    const a = -0.3 + (i / 47) * 1.8;
    pts.push([60 + 55 * Math.cos(a), 40 + 55 * Math.sin(a)]);
  }
  return { closed: false, points: pts, placement: defaultTargetPlacement() };
}

function makeJHook(): TargetPath {
  const pts: Vec2[] = [];
  // Straight stem (24 pts) + 180-deg hook (24 pts)
  for (let i = 0; i < 24; i++) {
    pts.push([20 + (i / 23) * 70, 60]);
  }
  for (let i = 1; i <= 24; i++) {
    const a = Math.PI / 2 - (i / 24) * Math.PI;
    pts.push([90 + 22 * Math.cos(a), 38 + 22 * Math.sin(a)]);
  }
  return { closed: false, points: pts, placement: defaultTargetPlacement() };
}

function makeSCurve(): TargetPath {
  const pts: Vec2[] = [];
  for (let i = 0; i < 48; i++) {
    const t = i / 47;
    pts.push([15 + t * 90, 45 + 24 * Math.sin(t * 2 * Math.PI)]);
  }
  return { closed: false, points: pts, placement: defaultTargetPlacement() };
}

function makeStraightLine(): TargetPath {
  const pts: Vec2[] = [];
  for (let i = 0; i < 40; i++) {
    const t = i / 39;
    pts.push([10 + t * 80, 50]);
  }
  return { closed: false, points: pts, placement: defaultTargetPlacement() };
}

describe('Two-tier open-target atlas seeding', () => {
  const built = buildFourBarAtlasInMemory({
    targetCount: 2500,
    seed: 20261202,
    dedupeL2: 6,
  });

  it('Tier 1 curvature filter runs well under 10 ms and returns top-K indices', () => {
    const target = preprocessTarget(makeJHook());
    const t0 = performance.now();
    const indices = filterOpenAtlasTier1(built.openData, target, 500);
    const ms = performance.now() - t0;
    expect(indices.length).toBe(Math.min(500, built.openData.count));
    expect(ms).toBeLessThan(10);
  });

  it('Tier 2 FFT sub-arc matcher runs under 1.5 s and produces feasible seeds', () => {
    const target = makeJHook();
    const resampled = preprocessTarget(target);
    const constraints = defaultSynthesisConstraints();
    const evaluator = new MechanismEvaluator('fourbar', resampled, target.placement, constraints, 256, target);

    const stats: OpenAtlasTimingStats = {
      tier1Ms: 0,
      tier2Ms: 0,
      tier1Count: 0,
      tier2Matches: 0,
      seedsReturned: 0,
      timedWindowUsed: false,
    };

    const seeds = lookupOpenAtlasSeeds(
      built.data,
      built.openData,
      resampled,
      evaluator,
      { tier1TopK: 800, tier2TopMatches: 120, maxSeeds: 100, rawTarget: target },
      stats,
    );

    expect(stats.tier1Ms).toBeLessThan(10);
    expect(stats.tier2Ms).toBeLessThan(1500);
    expect(stats.timedWindowUsed).toBe(false);
    expect(seeds.length).toBeGreaterThan(10);
    expect(seeds[0]!.fitness.feasible).toBe(true);
    expect(seeds[0]!.fitness.rmsMm).toBeLessThan(resampled.diagonal * 0.08);
  });

  it('uses a single fixed crank-angle window for timed open targets', () => {
    const base = makeOpenArc();
    const timed: TargetPath = {
      ...base,
      timing: [
        { index: 0, theta: 20 },
        { index: base.points.length - 1, theta: 140 },
      ],
    };
    const resampled = preprocessTarget(timed);
    const constraints = defaultSynthesisConstraints();
    const evaluator = new MechanismEvaluator('fourbar', resampled, timed.placement, constraints, 256, timed);

    const stats: OpenAtlasTimingStats = {
      tier1Ms: 0,
      tier2Ms: 0,
      tier1Count: 0,
      tier2Matches: 0,
      seedsReturned: 0,
      timedWindowUsed: false,
    };

    const seeds = lookupOpenAtlasSeeds(
      built.data,
      built.openData,
      resampled,
      evaluator,
      { tier1TopK: 400, tier2TopMatches: 60, maxSeeds: 40, rawTarget: timed },
      stats,
    );

    expect(stats.timedWindowUsed).toBe(true);
    expect(seeds.length).toBeGreaterThan(5);
  });

  it('seeded open-target synthesis beats unseeded runs across open test shapes (arc, J-hook, S-curve, straight line)', () => {
    const shapes: Array<{ name: string; target: TargetPath }> = [
      { name: 'arc', target: makeOpenArc() },
      { name: 'J-hook', target: makeJHook() },
      { name: 'S-curve', target: makeSCurve() },
      { name: 'straight-line', target: makeStraightLine() },
    ];

    const constraints = defaultSynthesisConstraints();
    let seededWins = 0;
    let totalSeededRms = 0;
    let totalUnseededRms = 0;

    for (const shape of shapes) {
      const unseeded = runFourBarSynthesis({
        target: shape.target,
        constraints,
        options: {
          effort: 'quick',
          seed: 4242,
          timeBudgetMs: 900,
          maxEvaluations: 1200,
        },
        atlas: null,
        openAtlas: null,
      });

      const seeded = runFourBarSynthesis({
        target: shape.target,
        constraints,
        options: {
          effort: 'quick',
          seed: 4242,
          timeBudgetMs: 900,
          maxEvaluations: 1200,
        },
        atlas: built.data,
        openAtlas: built.openData,
      });

      const bestSeeded = seeded.candidates[0]!;
      const bestUnseeded = unseeded.candidates[0]!;
      expect(bestSeeded.feasible).toBe(true);
      totalSeededRms += bestSeeded.rmsMm;
      totalUnseededRms += bestUnseeded.rmsMm;
      if (bestSeeded.rmsMm <= bestUnseeded.rmsMm) {
        seededWins++;
      }
    }

    // Seeded should win on the majority (>= 3/4) of shapes and have strictly lower total RMS error
    expect(seededWins).toBeGreaterThanOrEqual(3);
    expect(totalSeededRms).toBeLessThan(totalUnseededRms);
  }, 30_000);
});
