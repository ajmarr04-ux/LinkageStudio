import { fftInPlace, getFFTPlan } from './fft.js';
import type { Bounds2D, Vec2 } from './types.js';

export type PlacementFreedom = 'fixed' | 'free';

export interface TargetPlacement {
  position: PlacementFreedom;
  rotation: PlacementFreedom;
  scale: PlacementFreedom;
}

export interface TargetTimingMark {
  index: number;
  /** Crank angle in degrees */
  theta: number;
}

export type PrecisionSynthesisMode = 'tolerance' | 'exact-path' | 'exact-guidance';

export interface TargetPrecisionPoint {
  point: Vec2;
  /** Optional crank angle in degrees (required for exact timed path synthesis) */
  theta?: number;
  /** Optional coupler orientation angle in degrees (used for exact rigid-body guidance) */
  phi?: number;
}

export type TargetSourceKind = 'spline' | 'freehand' | 'svg' | 'csv' | 'json' | 'dxf' | 'preset' | 'image';

export interface TargetPath {
  closed: boolean;
  source?: TargetSourceKind;
  /** Editable Catmull-Rom spline control points (in mm), when created via spline/freehand editor */
  controlPoints?: Vec2[];
  /** Dense path vertices in mm */
  points: Vec2[];
  timing?: TargetTimingMark[];
  precision?: TargetPrecisionPoint[];
  /** Precision point synthesis mode (defaults to 'tolerance') */
  precisionMode?: PrecisionSynthesisMode;
  placement: TargetPlacement;
}

export interface ResampledTarget {
  readonly n: number;
  readonly closed: boolean;
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly cx: number;
  readonly cy: number;
  readonly bounds: Bounds2D;
  readonly diagonal: number;
  readonly arcLength: number;
  readonly centeredX: Float64Array;
  readonly centeredY: Float64Array;
  readonly centeredEnergy: number;
  readonly rawEnergy: number;
  /** FFT of centered target (x - cx) + i(y - cy) */
  readonly zRe: Float64Array;
  readonly zIm: Float64Array;
  /** FFT of uncentered target x + i*y */
  readonly zRawRe: Float64Array;
  readonly zRawIm: Float64Array;
}

export function defaultTargetPlacement(): TargetPlacement {
  return { position: 'fixed', rotation: 'fixed', scale: 'fixed' };
}

/**
 * Remove consecutive duplicate or near-duplicate points.
 */
export function dedupePoints(points: readonly Vec2[], tol = 1e-6): Vec2[] {
  if (points.length === 0) return [];
  const out: Vec2[] = [];
  const tolSq = tol * tol;
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
    if (out.length === 0) {
      out.push([p[0], p[1]]);
      continue;
    }
    const prev = out[out.length - 1]!;
    const dx = p[0] - prev[0];
    const dy = p[1] - prev[1];
    if (dx * dx + dy * dy > tolSq) {
      out.push([p[0], p[1]]);
    }
  }
  return out;
}

export function computePolylineLength(points: readonly Vec2[], closed: boolean): number {
  if (points.length < 2) return 0;
  let len = 0;
  for (let i = 1; i < points.length; i++) {
    len += Math.hypot(points[i]![0] - points[i - 1]![0], points[i]![1] - points[i - 1]![1]);
  }
  if (closed && points.length >= 3) {
    const first = points[0]!;
    const last = points[points.length - 1]!;
    len += Math.hypot(first[0] - last[0], first[1] - last[1]);
  }
  return len;
}

/**
 * Spec preprocessing step 2: closed if endpoint gap < 2% of total path length.
 */
export function detectClosedPath(points: readonly Vec2[], thresholdRatio = 0.02): boolean {
  if (points.length < 3) return false;
  const openLen = computePolylineLength(points, false);
  if (openLen <= 1e-9) return false;
  const first = points[0]!;
  const last = points[points.length - 1]!;
  const gap = Math.hypot(first[0] - last[0], first[1] - last[1]);
  return gap <= thresholdRatio * openLen;
}

/**
 * Evaluate a centripetal Catmull-Rom spline through controlPoints (open or closed).
 */
export function evaluateCatmullRom(
  controlPoints: readonly Vec2[],
  closed: boolean,
  segmentsPerSpan = 16,
): Vec2[] {
  const n = controlPoints.length;
  if (n < 2) return controlPoints.map((p) => [p[0], p[1]]);
  if (n === 2) {
    const out: Vec2[] = [];
    const p0 = controlPoints[0]!;
    const p1 = controlPoints[1]!;
    for (let s = 0; s <= segmentsPerSpan; s++) {
      const t = s / segmentsPerSpan;
      out.push([p0[0] + (p1[0] - p0[0]) * t, p0[1] + (p1[1] - p0[1]) * t]);
    }
    return out;
  }

  const out: Vec2[] = [];
  const spanCount = closed ? n : n - 1;

  const getPt = (idx: number): Vec2 => {
    if (closed) {
      return controlPoints[((idx % n) + n) % n]!;
    }
    if (idx < 0) {
      // Extrapolate phantom start point
      const p0 = controlPoints[0]!;
      const p1 = controlPoints[1]!;
      return [2 * p0[0] - p1[0], 2 * p0[1] - p1[1]];
    }
    if (idx >= n) {
      const pn1 = controlPoints[n - 1]!;
      const pn2 = controlPoints[n - 2]!;
      return [2 * pn1[0] - pn2[0], 2 * pn1[1] - pn2[1]];
    }
    return controlPoints[idx]!;
  };

  for (let i = 0; i < spanCount; i++) {
    const p0 = getPt(i - 1);
    const p1 = getPt(i);
    const p2 = getPt(i + 1);
    const p3 = getPt(i + 2);

    // Centripetal knot spacing (alpha = 0.5) prevents cusps & self-loops
    const d01 = Math.pow(Math.max(1e-9, Math.hypot(p1[0] - p0[0], p1[1] - p0[1])), 0.5);
    const d12 = Math.pow(Math.max(1e-9, Math.hypot(p2[0] - p1[0], p2[1] - p1[1])), 0.5);
    const d23 = Math.pow(Math.max(1e-9, Math.hypot(p3[0] - p2[0], p3[1] - p2[1])), 0.5);

    const t0 = 0;
    const t1 = t0 + d01;
    const t2 = t1 + d12;
    const t3 = t2 + d23;

    const steps = !closed && i === spanCount - 1 ? segmentsPerSpan + 1 : segmentsPerSpan;
    for (let s = 0; s < steps; s++) {
      const u = s / segmentsPerSpan;
      const t = t1 + u * (t2 - t1);

      const a1x = ((t1 - t) / (t1 - t0)) * p0[0] + ((t - t0) / (t1 - t0)) * p1[0];
      const a1y = ((t1 - t) / (t1 - t0)) * p0[1] + ((t - t0) / (t1 - t0)) * p1[1];

      const a2x = ((t2 - t) / (t2 - t1)) * p1[0] + ((t - t1) / (t2 - t1)) * p2[0];
      const a2y = ((t2 - t) / (t2 - t1)) * p1[1] + ((t - t1) / (t2 - t1)) * p2[1];

      const a3x = ((t3 - t) / (t3 - t2)) * p2[0] + ((t - t2) / (t3 - t2)) * p3[0];
      const a3y = ((t3 - t) / (t3 - t2)) * p2[1] + ((t - t2) / (t3 - t2)) * p3[1];

      const b1x = ((t2 - t) / (t2 - t0)) * a1x + ((t - t0) / (t2 - t0)) * a2x;
      const b1y = ((t2 - t) / (t2 - t0)) * a1y + ((t - t0) / (t2 - t0)) * a2y;

      const b2x = ((t3 - t) / (t3 - t1)) * a2x + ((t - t1) / (t3 - t1)) * a3x;
      const b2y = ((t3 - t) / (t3 - t1)) * a2y + ((t - t1) / (t3 - t1)) * a3y;

      const cx = ((t2 - t) / (t2 - t1)) * b1x + ((t - t1) / (t2 - t1)) * b2x;
      const cy = ((t2 - t) / (t2 - t1)) * b1y + ((t - t1) / (t2 - t1)) * b2y;

      out.push([cx, cy]);
    }
  }

  return out;
}

/**
 * Moving average smoothing for freehand pointer strokes.
 */
export function smoothMovingAverage(
  points: readonly Vec2[],
  radius = 2,
  closed = false,
): Vec2[] {
  const n = points.length;
  if (n <= 2 || radius <= 0) return points.map((p) => [p[0], p[1]]);
  const out: Vec2[] = new Array(n);
  for (let i = 0; i < n; i++) {
    if (!closed && (i === 0 || i === n - 1)) {
      out[i] = [points[i]![0], points[i]![1]];
      continue;
    }
    let sx = 0;
    let sy = 0;
    let count = 0;
    for (let k = -radius; k <= radius; k++) {
      const idx = closed ? (((i + k) % n) + n) % n : Math.max(0, Math.min(n - 1, i + k));
      sx += points[idx]![0];
      sy += points[idx]![1];
      count++;
    }
    out[i] = [sx / count, sy / count];
  }
  return out;
}

function pointToSegmentDistSq(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-18) {
    const ex = px - ax;
    const ey = py - ay;
    return ex * ex + ey * ey;
  }
  let t = ((px - ax) * dx + (py - ay) * dy) / lenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  const ex = px - cx;
  const ey = py - cy;
  return ex * ex + ey * ey;
}

/**
 * Ramer-Douglas-Peucker polyline simplification.
 */
export function douglasPeucker(points: readonly Vec2[], epsilon: number): Vec2[] {
  const n = points.length;
  if (n <= 2) return points.map((p) => [p[0], p[1]]);

  const epsSq = epsilon * epsilon;
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;

  const stack: Array<[number, number]> = [[0, n - 1]];
  while (stack.length > 0) {
    const [start, end] = stack.pop()!;
    if (end - start <= 1) continue;
    const a = points[start]!;
    const b = points[end]!;
    let maxDistSq = -1;
    let maxIdx = -1;
    for (let i = start + 1; i < end; i++) {
      const p = points[i]!;
      const dSq = pointToSegmentDistSq(p[0], p[1], a[0], a[1], b[0], b[1]);
      if (dSq > maxDistSq) {
        maxDistSq = dSq;
        maxIdx = i;
      }
    }
    if (maxDistSq > epsSq && maxIdx >= 0) {
      keep[maxIdx] = 1;
      stack.push([start, maxIdx], [maxIdx, end]);
    }
  }

  const out: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    if (keep[i] === 1) {
      out.push([points[i]![0], points[i]![1]]);
    }
  }
  return out;
}

/**
 * Convert a raw freehand stroke into an editable set of Catmull-Rom control points
 * via moving-average smoothing + Douglas-Peucker simplification.
 */
export function freehandToSplineControlPoints(
  rawPoints: readonly Vec2[],
  closedOverride?: boolean,
): { controlPoints: Vec2[]; closed: boolean } {
  const cleaned = dedupePoints(rawPoints, 1e-3);
  if (cleaned.length < 3) {
    return { controlPoints: cleaned, closed: false };
  }

  const closed = closedOverride ?? detectClosedPath(cleaned, 0.08);
  const smoothed = smoothMovingAverage(cleaned, 2, closed);
  const pathLen = computePolylineLength(smoothed, closed);
  const epsilon = Math.max(0.5, pathLen * 0.012);

  let simplified = douglasPeucker(smoothed, epsilon);
  // If closed and last point is very close to first, drop the redundant closing point
  if (closed && simplified.length >= 4) {
    const first = simplified[0]!;
    const last = simplified[simplified.length - 1]!;
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) < epsilon * 1.5) {
      simplified = simplified.slice(0, -1);
    }
  }

  // Cap to at most 24 editable control points for comfortable hand editing
  if (simplified.length > 24) {
    simplified = simplifyTargetPoints(simplified, 24);
  }

  return { controlPoints: simplified, closed };
}

/**
 * Simplify a point list to at most maxPoints (used for share-link encoding <= 64 points).
 */
export function simplifyTargetPoints(points: readonly Vec2[], maxPoints = 64): Vec2[] {
  if (points.length <= maxPoints) return points.map((p) => [p[0], p[1]]);
  const len = computePolylineLength(points, false);
  let lo = 0;
  let hi = Math.max(1e-3, len * 0.25);
  let best = douglasPeucker(points, hi);
  for (let iter = 0; iter < 18; iter++) {
    const mid = 0.5 * (lo + hi);
    const candidate = douglasPeucker(points, mid);
    if (candidate.length <= maxPoints) {
      best = candidate;
      hi = mid;
    } else {
      lo = mid;
    }
  }
  if (best.length > maxPoints) {
    // Fallback uniform decimation
    const decimated: Vec2[] = [];
    for (let i = 0; i < maxPoints; i++) {
      const idx = Math.round((i * (points.length - 1)) / (maxPoints - 1));
      decimated.push([points[idx]![0], points[idx]![1]]);
    }
    return decimated;
  }
  return best;
}

/**
 * Zero-allocation uniform arc-length resampler for Float64Array curves.
 * Writes n evenly spaced points into outX / outY and returns total arc length.
 * cumLenScratch must have length >= srcCount + 1.
 */
export function resampleFloat64CurveArcLength(
  srcX: Float64Array,
  srcY: Float64Array,
  srcCount: number,
  n: number,
  closed: boolean,
  outX: Float64Array,
  outY: Float64Array,
  cumLenScratch: Float64Array,
): number {
  if (srcCount <= 0) {
    outX.fill(0, 0, n);
    outY.fill(0, 0, n);
    return 0;
  }
  if (srcCount === 1) {
    outX.fill(srcX[0]!, 0, n);
    outY.fill(srcY[0]!, 0, n);
    return 0;
  }

  const segCount = closed ? srcCount : srcCount - 1;
  cumLenScratch[0] = 0;
  let totalLen = 0;
  for (let i = 0; i < segCount; i++) {
    const next = i + 1 < srcCount ? i + 1 : 0;
    const dx = srcX[next]! - srcX[i]!;
    const dy = srcY[next]! - srcY[i]!;
    totalLen += Math.sqrt(dx * dx + dy * dy);
    cumLenScratch[i + 1] = totalLen;
  }

  if (totalLen <= 1e-12) {
    outX.fill(srcX[0]!, 0, n);
    outY.fill(srcY[0]!, 0, n);
    return 0;
  }

  const step = closed ? totalLen / n : totalLen / Math.max(1, n - 1);
  let seg = 0;

  for (let k = 0; k < n; k++) {
    const targetS = k * step;
    while (seg + 1 < segCount && cumLenScratch[seg + 1]! < targetS) {
      seg++;
    }
    const s0 = cumLenScratch[seg]!;
    const s1 = cumLenScratch[seg + 1]!;
    const ds = s1 - s0;
    const t = ds > 1e-15 ? Math.min(1, Math.max(0, (targetS - s0) / ds)) : 0;
    const next = seg + 1 < srcCount ? seg + 1 : 0;
    outX[k] = srcX[seg]! + t * (srcX[next]! - srcX[seg]!);
    outY[k] = srcY[seg]! + t * (srcY[next]! - srcY[seg]!);
  }

  return totalLen;
}

/**
 * Uniformly resample a Vec2 polyline by arc length to n points.
 */
export function resamplePolylineArcLength(
  points: readonly Vec2[],
  n: number,
  closed: boolean,
): { x: Float64Array; y: Float64Array; arcLength: number } {
  const cleaned = dedupePoints(points);
  // If closed and last point equals first, drop duplicate closing vertex
  if (closed && cleaned.length >= 3) {
    const first = cleaned[0]!;
    const last = cleaned[cleaned.length - 1]!;
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) < 1e-6) {
      cleaned.pop();
    }
  }

  const m = cleaned.length;
  const srcX = new Float64Array(m);
  const srcY = new Float64Array(m);
  for (let i = 0; i < m; i++) {
    srcX[i] = cleaned[i]![0];
    srcY[i] = cleaned[i]![1];
  }
  const outX = new Float64Array(n);
  const outY = new Float64Array(n);
  const scratch = new Float64Array(m + 1);
  const arcLength = resampleFloat64CurveArcLength(srcX, srcY, m, n, closed, outX, outY, scratch);
  return { x: outX, y: outY, arcLength };
}

/**
 * Full target preprocessing pipeline:
 * 1. Dedupe points (evaluating Catmull-Rom if controlPoints provided and points empty)
 * 2. Resample uniformly by arc length (N = 128 closed, N = 64 open)
 * 3. Compute centroid, bounds, diagonal, centered coordinates, and FFT spectra
 */
export function preprocessTarget(target: TargetPath): ResampledTarget {
  const sourcePoints =
    target.points.length >= 2
      ? target.points
      : target.controlPoints && target.controlPoints.length >= 2
        ? evaluateCatmullRom(target.controlPoints, target.closed)
        : target.points;

  const n = target.closed ? 128 : 64;
  const { x, y, arcLength } = resamplePolylineArcLength(sourcePoints, n, target.closed);

  let sx = 0;
  let sy = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let rawEnergy = 0;

  for (let i = 0; i < n; i++) {
    const xi = x[i]!;
    const yi = y[i]!;
    sx += xi;
    sy += yi;
    rawEnergy += xi * xi + yi * yi;
    if (xi < minX) minX = xi;
    if (xi > maxX) maxX = xi;
    if (yi < minY) minY = yi;
    if (yi > maxY) maxY = yi;
  }

  const cx = sx / n;
  const cy = sy / n;
  const width = Number.isFinite(minX) ? maxX - minX : 0;
  const height = Number.isFinite(minY) ? maxY - minY : 0;
  const bounds: Bounds2D = {
    minX: Number.isFinite(minX) ? minX : 0,
    maxX: Number.isFinite(maxX) ? maxX : 0,
    minY: Number.isFinite(minY) ? minY : 0,
    maxY: Number.isFinite(maxY) ? maxY : 0,
    width,
    height,
  };
  const diagonal = Math.max(Math.hypot(width, height), 1e-6);

  const centeredX = new Float64Array(n);
  const centeredY = new Float64Array(n);
  let centeredEnergy = 0;
  for (let i = 0; i < n; i++) {
    const dx = x[i]! - cx;
    const dy = y[i]! - cy;
    centeredX[i] = dx;
    centeredY[i] = dy;
    centeredEnergy += dx * dx + dy * dy;
  }

  const plan = getFFTPlan(n);
  const zRe = new Float64Array(centeredX);
  const zIm = new Float64Array(centeredY);
  fftInPlace(zRe, zIm, plan, false);

  const zRawRe = new Float64Array(x);
  const zRawIm = new Float64Array(y);
  fftInPlace(zRawRe, zRawIm, plan, false);

  return {
    n,
    closed: target.closed,
    x,
    y,
    cx,
    cy,
    bounds,
    diagonal,
    arcLength,
    centeredX,
    centeredY,
    centeredEnergy,
    rawEnergy,
    zRe,
    zIm,
    zRawRe,
    zRawIm,
  };
}

/**
 * Apply translation, rotation (rad), and uniform scale around a pivot (defaults to centroid).
 */
export function transformTargetPoints(
  points: readonly Vec2[],
  dx: number,
  dy: number,
  rotRad: number,
  scale: number,
  pivot?: Vec2,
): Vec2[] {
  if (points.length === 0) return [];
  let px = 0;
  let py = 0;
  if (pivot) {
    px = pivot[0];
    py = pivot[1];
  } else {
    for (const p of points) {
      px += p[0];
      py += p[1];
    }
    px /= points.length;
    py /= points.length;
  }

  const c = Math.cos(rotRad) * scale;
  const s = Math.sin(rotRad) * scale;

  return points.map(([x, y]) => {
    const rx = x - px;
    const ry = y - py;
    return [px + dx + c * rx - s * ry, py + dy + s * rx + c * ry];
  });
}
