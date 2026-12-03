import {
  defaultTargetPlacement,
  detectClosedPath,
  evaluateCatmullRom,
  type TargetPath,
  type Vec2,
} from '@linkage-studio/core';
import type { ImageUnderlayTransform, ScaleCalibration } from './types.js';

function pointToSegmentDistSq(p: Vec2, a: Vec2, b: Vec2): number {
  const vx = b[0] - a[0];
  const vy = b[1] - a[1];
  const wx = p[0] - a[0];
  const wy = p[1] - a[1];
  const lenSq = vx * vx + vy * vy;
  if (lenSq <= 1e-12) {
    return wx * wx + wy * wy;
  }
  const t = Math.max(0, Math.min(1, (wx * vx + wy * vy) / lenSq));
  const dx = p[0] - (a[0] + t * vx);
  const dy = p[1] - (a[1] + t * vy);
  return dx * dx + dy * dy;
}

/**
 * Ramer-Douglas-Peucker polyline simplification.
 */
export function douglasPeucker(points: readonly Vec2[], epsilon: number): Vec2[] {
  if (points.length <= 2 || epsilon <= 0) {
    return points.map((p) => [p[0], p[1]]);
  }

  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const epsSq = epsilon * epsilon;

  const stack: Array<[number, number]> = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [start, end] = stack.pop()!;
    if (end - start <= 1) continue;

    const a = points[start]!;
    const b = points[end]!;
    let maxDistSq = -1;
    let splitIdx = -1;

    for (let i = start + 1; i < end; i++) {
      const dSq = pointToSegmentDistSq(points[i]!, a, b);
      if (dSq > maxDistSq) {
        maxDistSq = dSq;
        splitIdx = i;
      }
    }

    if (maxDistSq > epsSq && splitIdx !== -1) {
      keep[splitIdx] = 1;
      stack.push([start, splitIdx]);
      stack.push([splitIdx, end]);
    }
  }

  const out: Vec2[] = [];
  for (let i = 0; i < points.length; i++) {
    if (keep[i] === 1) {
      out.push([points[i]![0], points[i]![1]]);
    }
  }
  return out;
}

/**
 * Compute the affine transform mapping image pixel coordinates (y-down) into
 * Linkage Studio world coordinates in mm (y-up) from a 2-point scale + optional 3rd-point axis calibration.
 */
export function computeCalibrationTransform(
  widthPx: number,
  heightPx: number,
  calibration: ScaleCalibration,
  originWorld: Vec2 = [0, 0],
): ImageUnderlayTransform {
  const dxPx = calibration.p2[0] - calibration.p1[0];
  const dyPx = calibration.p2[1] - calibration.p1[1];
  const pixelDist = Math.hypot(dxPx, dyPx);
  if (pixelDist < 1e-6) {
    throw new Error('Scale reference points must be distinct');
  }
  if (!Number.isFinite(calibration.distanceMm) || calibration.distanceMm <= 0) {
    throw new Error('Calibration distance must be positive');
  }

  const mmPerPx = calibration.distanceMm / pixelDist;

  // Optional 3rd click aligns (p1 -> axisPoint) to world +X (horizontal) or +Y (vertical)
  let rotationRad = 0;
  if (calibration.axisPoint && calibration.axisLock && calibration.axisLock !== 'none') {
    // Convert pixel vector (y-down) to unrotated world vector (y-up)
    const ax = calibration.axisPoint[0] - calibration.p1[0];
    const ay = -(calibration.axisPoint[1] - calibration.p1[1]);
    if (Math.hypot(ax, ay) > 1e-6) {
      const currentAngle = Math.atan2(ay, ax);
      const desiredAngle = calibration.axisLock === 'vertical' ? Math.PI / 2 : 0;
      rotationRad = desiredAngle - currentAngle;
    }
  }

  return {
    widthPx,
    heightPx,
    originPx: [calibration.p1[0], calibration.p1[1]],
    originWorld: [originWorld[0], originWorld[1]],
    mmPerPx,
    rotationRad,
  };
}

/**
 * Map a single pixel coordinate (px, py) to world coordinates (wx, wy) in mm.
 */
export function pixelToWorld(pt: Vec2, transform: ImageUnderlayTransform): Vec2 {
  const dx = pt[0] - transform.originPx[0];
  const dy = -(pt[1] - transform.originPx[1]);
  const c = Math.cos(transform.rotationRad);
  const s = Math.sin(transform.rotationRad);
  return [
    transform.originWorld[0] + transform.mmPerPx * (c * dx - s * dy),
    transform.originWorld[1] + transform.mmPerPx * (s * dx + c * dy),
  ];
}

/**
 * Fit an editable Catmull-Rom spline TargetPath from a traced pixel polyline
 * using Douglas-Peucker simplification and the calibrated pixel-to-world transform.
 */
export function fitTracedPolylineToTarget(
  pixelPoints: readonly Vec2[],
  transform: ImageUnderlayTransform,
  options: {
    simplifyEpsilonPx?: number;
    closed?: boolean;
    maxControlPoints?: number;
  } = {},
): TargetPath {
  if (pixelPoints.length < 2) {
    throw new Error('Need at least 2 points to create a target path');
  }

  const isClosed = options.closed ?? detectClosedPath(pixelPoints);
  const maxCtrl = options.maxControlPoints ?? 36;
  let eps = options.simplifyEpsilonPx ?? 2.0;

  // Simplify with Douglas-Peucker; gently increase epsilon if control point count exceeds maxCtrl
  let simplified = douglasPeucker(pixelPoints, eps);
  while (simplified.length > maxCtrl && eps < 40) {
    eps *= 1.35;
    simplified = douglasPeucker(pixelPoints, eps);
  }

  // For closed curves, drop duplicate closing vertex if coincident with first vertex
  if (isClosed && simplified.length >= 4) {
    const first = simplified[0]!;
    const last = simplified[simplified.length - 1]!;
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) < Math.max(2, eps * 1.5)) {
      simplified = simplified.slice(0, -1);
    }
  }

  const controlPoints = simplified.map((p) => pixelToWorld(p, transform));
  const densePoints =
    controlPoints.length >= 2
      ? evaluateCatmullRom(controlPoints, isClosed, 16)
      : [...controlPoints];

  return {
    closed: isClosed,
    source: 'image',
    controlPoints,
    points: densePoints,
    timing: [],
    precision: [],
    placement: defaultTargetPlacement(),
  };
}
