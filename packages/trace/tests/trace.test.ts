import { describe, expect, it } from 'vitest';
import type { Vec2 } from '@linkage-studio/core';
import {
  applyHomography,
  computeCalibrationTransform,
  computeHomography,
  douglasPeucker,
  fitTracedPolylineToTarget,
  joinSelectedCurves,
  pixelToWorld,
  traceImagePipeline,
  type PerspectiveCorners,
  type RgbaImage,
} from '../src/index.js';

/**
 * Deterministic PRNG for reproducible synthetic noise.
 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Render an anti-aliased dark pen stroke along `curve` onto a synthetic paper image
 * with optional uneven lighting shading, Gaussian-like blur, and additive noise.
 */
function renderSyntheticSketch(
  width: number,
  height: number,
  curves: readonly (readonly Vec2[])[],
  opts: {
    strokeWidthPx?: number;
    shadingGradient?: number;
    noiseAmplitude?: number;
    seed?: number;
  } = {},
): RgbaImage {
  const strokeW = opts.strokeWidthPx ?? 4.0;
  const halfW = strokeW * 0.5;
  const shading = opts.shadingGradient ?? 0;
  const noiseAmp = opts.noiseAmplitude ?? 0;
  const rand = mulberry32(opts.seed ?? 12345);
  const data = new Uint8ClampedArray(width * height * 4);

  // Fill white paper with optional uneven lighting gradient + noise
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const shade = shading * ((x / width - 0.5) * 0.7 + (y / height - 0.5) * 0.5);
      const noise = noiseAmp > 0 ? (rand() - 0.5) * 2 * noiseAmp : 0;
      const v = Math.max(0, Math.min(255, Math.round(240 + shade + noise)));
      const off = (y * width + x) * 4;
      data[off] = v;
      data[off + 1] = v;
      data[off + 2] = v;
      data[off + 3] = 255;
    }
  }

  // Paint anti-aliased dark ink along each polyline segment
  const pad = Math.ceil(halfW + 2);
  for (const pts of curves) {
    for (let i = 1; i < pts.length; i++) {
      const [ax, ay] = pts[i - 1]!;
      const [bx, by] = pts[i]!;
      const vx = bx - ax;
      const vy = by - ay;
      const lenSq = vx * vx + vy * vy;

      const minX = Math.max(0, Math.floor(Math.min(ax, bx) - pad));
      const maxX = Math.min(width - 1, Math.ceil(Math.max(ax, bx) + pad));
      const minY = Math.max(0, Math.floor(Math.min(ay, by) - pad));
      const maxY = Math.min(height - 1, Math.ceil(Math.max(ay, by) + pad));

      for (let y = minY; y <= maxY; y++) {
        for (let x = minX; x <= maxX; x++) {
          const wx = x - ax;
          const wy = y - ay;
          const t = lenSq > 1e-9 ? Math.max(0, Math.min(1, (wx * vx + wy * vy) / lenSq)) : 0;
          const dist = Math.hypot(x - (ax + t * vx), y - (ay + t * vy));
          if (dist <= halfW + 1.0) {
            // Smooth anti-aliased edge
            const alpha = dist <= halfW - 0.5 ? 1 : Math.max(0, Math.min(1, (halfW + 0.5 - dist)));
            const off = (y * width + x) * 4;
            const bg = data[off]!;
            const ink = Math.round(bg * (1 - alpha) + 25 * alpha);
            data[off] = ink;
            data[off + 1] = ink;
            data[off + 2] = ink;
          }
        }
      }
    }
  }

  return { width, height, data };
}

/**
 * Compute RMS distance (in pixels) from every traced point to the nearest point on the ground-truth polyline.
 */
function computeRmsToPolyline(traced: readonly Vec2[], truth: readonly Vec2[]): number {
  let sumSq = 0;
  for (const p of traced) {
    let bestSq = Infinity;
    for (let i = 1; i < truth.length; i++) {
      const a = truth[i - 1]!;
      const b = truth[i]!;
      const vx = b[0] - a[0];
      const vy = b[1] - a[1];
      const lenSq = vx * vx + vy * vy;
      const t = lenSq > 1e-12 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / lenSq)) : 0;
      const dx = p[0] - (a[0] + t * vx);
      const dy = p[1] - (a[1] + t * vy);
      const dSq = dx * dx + dy * dy;
      if (dSq < bestSq) bestSq = dSq;
    }
    sumSq += bestSq;
  }
  return Math.sqrt(sumSq / Math.max(1, traced.length));
}

describe('@linkage-studio/trace image tracing pipeline', () => {
  it('traces synthetic shapes (arc, J-hook, S-curve, oval, straight line) with noise + shading within 1 px RMS', () => {
    const W = 400;
    const H = 300;

    const arc: Vec2[] = Array.from({ length: 80 }, (_, i) => {
      const a = -0.2 + (i / 79) * 2.1;
      return [200 + 100 * Math.cos(a), 170 - 95 * Math.sin(a)] as Vec2;
    });

    const jHook: Vec2[] = [
      ...Array.from({ length: 40 }, (_, i) => [60 + (i / 39) * 180, 100] as Vec2),
      ...Array.from({ length: 40 }, (_, i) => {
        const a = -Math.PI / 2 + ((i + 1) / 40) * Math.PI;
        return [240 + 45 * Math.cos(a), 145 + 45 * Math.sin(a)] as Vec2;
      }),
    ];

    const sCurve: Vec2[] = Array.from({ length: 90 }, (_, i) => {
      const t = i / 89;
      return [50 + t * 300, 150 + 65 * Math.sin(t * 2 * Math.PI)] as Vec2;
    });

    const oval: Vec2[] = Array.from({ length: 101 }, (_, i) => {
      const a = (i / 100) * 2 * Math.PI;
      return [200 + 110 * Math.cos(a), 150 + 75 * Math.sin(a)] as Vec2;
    });

    const straight: Vec2[] = [
      [50, 190],
      [350, 110],
    ];

    const cases: Array<{ name: string; pts: Vec2[]; closed: boolean }> = [
      { name: 'arc', pts: arc, closed: false },
      { name: 'J-hook', pts: jHook, closed: false },
      { name: 'S-curve', pts: sCurve, closed: false },
      { name: 'oval', pts: oval, closed: true },
      { name: 'straight', pts: straight, closed: false },
    ];

    for (const c of cases) {
      const img = renderSyntheticSketch(W, H, [c.pts], {
        strokeWidthPx: 4.5,
        shadingGradient: 70, // strong uneven lighting across paper
        noiseAmplitude: 10,
        seed: 99,
      });

      const res = traceImagePipeline(img, {
        blurRadius: 1,
        adaptiveWindowRadius: 15,
        thresholdBias: 14,
        minSpurLengthPx: 12,
        minCurveLengthPx: 30,
      });

      expect(res.curves.length, `shape ${c.name}`).toBeGreaterThanOrEqual(1);
      const best = res.curves[0]!;
      const rms = computeRmsToPolyline(best.points, c.pts);
      expect(rms, `shape ${c.name}`).toBeLessThan(1.0);
      if (c.closed) {
        expect(best.closed, `shape ${c.name}`).toBe(true);
      }
    }
  });

  it('recovers a perspective-tilted shape within 1 px RMS after 4-corner homography correction', () => {
    const W = 400;
    const H = 300;
    const corners: PerspectiveCorners = [
      [45, 35],
      [355, 50],
      [380, 265],
      [25, 250],
    ];
    const dstRect: PerspectiveCorners = [
      [0, 0],
      [320, 0],
      [320, 220],
      [0, 220],
    ];
    // Map a canonical arc from dstRect into the tilted photo quad
    const Hfwd = computeHomography(dstRect, corners);
    const canonArc: Vec2[] = Array.from({ length: 70 }, (_, i) => {
      const a = 0.2 + (i / 69) * 2.2;
      return [160 + 85 * Math.cos(a), 140 - 75 * Math.sin(a)] as Vec2;
    });
    const tiltedArc = canonArc.map(([x, y]) => applyHomography(Hfwd, x, y));

    const img = renderSyntheticSketch(W, H, [tiltedArc], {
      strokeWidthPx: 4.0,
      shadingGradient: 50,
      noiseAmplitude: 6,
      seed: 7,
    });

    const res = traceImagePipeline(img, {
      perspectiveCorners: corners,
      blurRadius: 1,
      adaptiveWindowRadius: 15,
      thresholdBias: 14,
    });

    expect(res.curves.length).toBeGreaterThanOrEqual(1);
    // Rescale canonical arc to warped output dimensions for comparison
    const sx = (res.width - 1) / 320;
    const sy = (res.height - 1) / 220;
    const expectedArc: Vec2[] = canonArc.map(([x, y]) => [x * sx, y * sy]);
    const rms = computeRmsToPolyline(res.curves[0]!.points, expectedArc);
    expect(rms).toBeLessThan(1.0);
  });

  it('splits at junctions, prunes short spurs, filters by lasso, and joins multi-selected segments', () => {
    const W = 320;
    const H = 240;
    // Main horizontal line + a short 8-px spur (should be pruned) + a separate vertical stroke outside lasso
    const mainLine: Vec2[] = [
      [30, 120],
      [210, 120],
    ];
    const shortSpur: Vec2[] = [
      [120, 120],
      [120, 113],
    ];
    const otherLine: Vec2[] = [
      [270, 30],
      [270, 210],
    ];

    const img = renderSyntheticSketch(W, H, [mainLine, shortSpur, otherLine], {
      strokeWidthPx: 3.5,
    });

    const full = traceImagePipeline(img, { minSpurLengthPx: 14, minCurveLengthPx: 30 });
    expect(full.curves.length).toBe(2);

    // Lasso around left region keeps only the horizontal line
    const lasso: Vec2[] = [
      [10, 80],
      [230, 80],
      [230, 160],
      [10, 160],
    ];
    const filtered = traceImagePipeline(img, {
      minSpurLengthPx: 14,
      minCurveLengthPx: 30,
      lassoPolygon: lasso,
    });
    expect(filtered.curves.length).toBe(1);

    // Multi-segment join automatically orients endpoints
    const joined = joinSelectedCurves(
      [
        {
          id: 0,
          points: [
            [0, 0],
            [50, 0],
          ],
          lengthPx: 50,
          closed: false,
          bounds: { minX: 0, maxX: 50, minY: 0, maxY: 0, width: 50, height: 0 },
        },
        {
          id: 1,
          points: [
            [100, 10],
            [50, 0],
          ],
          lengthPx: 51,
          closed: false,
          bounds: { minX: 50, maxX: 100, minY: 0, maxY: 10, width: 50, height: 10 },
        },
      ],
      [0, 1],
    );
    expect(joined.points[0]).toEqual([0, 0]);
    expect(joined.points[joined.points.length - 1]).toEqual([100, 10]);
  });

  it('calibrates 2-point scale + 3rd-point axis rotation and fits an editable Catmull-Rom TargetPath', () => {
    const transform = computeCalibrationTransform(400, 300, {
      p1: [100, 200],
      p2: [200, 200],
      distanceMm: 50, // 0.5 mm/px
      axisPoint: [100, 100], // straight up in image -> align to +Y (vertical)
      axisLock: 'vertical',
    });

    expect(transform.mmPerPx).toBeCloseTo(0.5, 6);
    expect(transform.rotationRad).toBeCloseTo(0, 6);
    const w1 = pixelToWorld([100, 200], transform);
    const w2 = pixelToWorld([200, 200], transform);
    expect(w1[0]).toBeCloseTo(0, 6);
    expect(w1[1]).toBeCloseTo(0, 6);
    expect(w2[0]).toBeCloseTo(50, 6);
    expect(w2[1]).toBeCloseTo(0, 6);

    // Rotated calibration: p1 -> axisPoint is tilted 30 deg clockwise; locking horizontal rotates it flat
    const rotTransform = computeCalibrationTransform(400, 300, {
      p1: [100, 100],
      p2: [200, 100],
      distanceMm: 100,
      axisPoint: [100 + 86.60254, 150], // +x, +y in pixel coords = -30 deg in world
      axisLock: 'horizontal',
    });
    const alignedAxis = pixelToWorld([100 + 86.60254, 150], rotTransform);
    expect(alignedAxis[1]).toBeCloseTo(0, 3);
    expect(alignedAxis[0]).toBeCloseTo(100, 3);

    const rawArc: Vec2[] = Array.from({ length: 60 }, (_, i) => {
      const a = (i / 59) * Math.PI;
      return [150 + 50 * Math.cos(a), 150 - 50 * Math.sin(a)] as Vec2;
    });
    const simplified = douglasPeucker(rawArc, 1.5);
    expect(simplified.length).toBeLessThan(rawArc.length);

    const target = fitTracedPolylineToTarget(rawArc, transform, {
      simplifyEpsilonPx: 1.5,
      closed: false,
    });
    expect(target.source).toBe('image');
    expect(target.closed).toBe(false);
    expect(target.controlPoints!.length).toBeGreaterThanOrEqual(4);
    expect(target.points.length).toBeGreaterThan(target.controlPoints!.length);
  });

  it('meets the <= 1.5 s end-to-end performance budget on a 2000 x 1500 px image', () => {
    const W = 2000;
    const H = 1500;
    const arc: Vec2[] = Array.from({ length: 120 }, (_, i) => {
      const a = -0.2 + (i / 119) * 2.0;
      return [1000 + 500 * Math.cos(a), 900 - 450 * Math.sin(a)] as Vec2;
    });
    const img = renderSyntheticSketch(W, H, [arc], { strokeWidthPx: 6 });

    const res = traceImagePipeline(img, {
      blurRadius: 1,
      adaptiveWindowRadius: 15,
      thresholdBias: 12,
    });

    expect(res.curves.length).toBeGreaterThanOrEqual(1);
    expect(res.elapsedMs).toBeLessThan(1500);
  }, 15_000);
});
