import { describe, expect, it } from 'vitest';
import {
  MECHANISM_PRESETS,
  defaultTargetPlacement,
  type TargetPath,
  type Vec2,
} from '@linkage-studio/core';
import {
  defaultSynthesisConstraints,
  refineCurrentMechanism,
  runMechanismSynthesis,
} from '../src/index.js';

const DEGENERATE_TARGETS: Array<{ name: string; target: TargetPath }> = [
  {
    name: 'two-point-line',
    target: {
      closed: false,
      points: [
        [0, 0],
        [100, 0],
      ],
      placement: defaultTargetPlacement(),
    },
  },
  {
    name: 'duplicate-points',
    target: {
      closed: true,
      points: [
        [25, 25],
        [25, 25],
        [25, 25],
        [25, 25],
      ],
      placement: defaultTargetPlacement(),
    },
  },
  {
    name: 'tiny-0.1mm-curve',
    target: {
      closed: true,
      points: [
        [0, 0],
        [0.05, 0.04],
        [0.1, 0],
        [0.05, -0.04],
      ],
      placement: defaultTargetPlacement(),
    },
  },
  {
    name: 'huge-10000mm-curve',
    target: {
      closed: false,
      points: [
        [0, 0],
        [5000, 3000],
        [10000, 0],
      ],
      placement: defaultTargetPlacement(),
    },
  },
  {
    name: 'nan-first-point',
    target: {
      closed: false,
      points: [
        [Number.NaN, 0],
        [10, 0],
        [50, 30],
        [90, 0],
      ],
      placement: defaultTargetPlacement(),
    },
  },
  {
    name: 'infinity-interior-point',
    target: {
      closed: false,
      points: [
        [0, 0],
        [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY],
        [50, 30],
        [100, 0],
      ],
      placement: defaultTargetPlacement(),
    },
  },
  {
    name: 'empty-target',
    target: {
      closed: false,
      points: [],
      placement: defaultTargetPlacement(),
    },
  },
];

describe('Synth Stress & Degenerate Target Tests', () => {
  it('handles degenerate targets in runMechanismSynthesis without throwing or returning NaN RMS', () => {
    const failures: string[] = [];
    const constraints = defaultSynthesisConstraints();

    for (const { name, target } of DEGENERATE_TARGETS) {
      try {
        const res = runMechanismSynthesis({
          mechanismType: 'fourbar',
          target,
          constraints,
          options: {
            effort: 'quick',
            timeBudgetMs: 120,
            maxEvaluations: 150,
            seed: 42,
          },
        });
        for (const c of res.candidates) {
          if (Number.isNaN(c.rmsMm) || Number.isNaN(c.totalViolation)) {
            failures.push(`[${name}] candidate has NaN metrics: rmsMm=${c.rmsMm}, totalViolation=${c.totalViolation}`);
          }
        }
      } catch (err) {
        failures.push(`[${name}] runMechanismSynthesis threw: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    expect(failures, failures.join('\n')).toEqual([]);
  });

  it('handles immediate cancellation cleanly in runMechanismSynthesis and refineCurrentMechanism', () => {
    const target: TargetPath = {
      closed: false,
      points: [
        [0, 0],
        [40, 30],
        [80, 20],
        [120, 0],
      ],
      placement: defaultTargetPlacement(),
    };
    const constraints = defaultSynthesisConstraints();

    const synthRes = runMechanismSynthesis({
      mechanismType: 'fourbar',
      target,
      constraints,
      options: { effort: 'quick', timeBudgetMs: 500, seed: 7 },
      shouldCancel: () => true,
    });
    expect(synthRes.cancelled).toBe(true);

    const fourbar = MECHANISM_PRESETS.find((p) => p.mechanism.type === 'fourbar')!.mechanism;
    const refineRes = refineCurrentMechanism(fourbar, target, constraints, undefined, 60, undefined, {
      timeBudgetMs: 500,
      shouldCancel: () => true,
    });
    expect(refineRes.cancelled).toBe(true);
    expect(Number.isNaN(refineRes.candidate.rmsMm)).toBe(false);
  });

  it('handles degenerate targets and inverted/tiny constraints in refineCurrentMechanism', () => {
    const failures: string[] = [];
    const fourbar = MECHANISM_PRESETS.find((p) => p.mechanism.type === 'fourbar')!.mechanism;

    for (const { name, target } of DEGENERATE_TARGETS) {
      try {
        const res = refineCurrentMechanism(
          fourbar,
          target,
          defaultSynthesisConstraints(),
          undefined,
          60,
          undefined,
          { timeBudgetMs: 100, seed: 99 },
        );
        if (Number.isNaN(res.candidate.rmsMm) || Number.isNaN(res.candidate.totalViolation)) {
          failures.push(`[${name}] refineCurrentMechanism returned NaN rmsMm=${res.candidate.rmsMm}, totalViolation=${res.candidate.totalViolation}`);
        }
      } catch (err) {
        failures.push(`[${name}] refineCurrentMechanism threw: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    // Inverted bounding box constraint
    const invertedConstraints = {
      ...defaultSynthesisConstraints(),
      boundingBox: { minX: 100, maxX: -100, minY: 50, maxY: -50, width: -200, height: -100 },
    };
    const validTarget: TargetPath = {
      closed: true,
      points: [
        [0, 0],
        [50, 0],
        [50, 50],
        [0, 50],
      ] as Vec2[],
      placement: defaultTargetPlacement(),
    };
    expect(() =>
      refineCurrentMechanism(fourbar, validTarget, invertedConstraints, undefined, 60, undefined, {
        timeBudgetMs: 100,
      }),
    ).not.toThrow();

    expect(failures, failures.join('\n')).toEqual([]);
  });
});
