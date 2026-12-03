import type { Bounds2D, Vec2 } from '@linkage-studio/core';

/**
 * DOM-independent RGBA image buffer (compatible with browser ImageData).
 */
export interface RgbaImage {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

/**
 * 4-corner perspective quad in source image pixel coordinates:
 * [topLeft, topRight, bottomRight, bottomLeft].
 */
export type PerspectiveCorners = [Vec2, Vec2, Vec2, Vec2];

export interface TracePipelineOptions {
  /** Maximum long-side dimension in pixels (spec: 2000) */
  maxLongSide?: number;
  /** Optional 4-corner perspective correction quad (TL, TR, BR, BL) */
  perspectiveCorners?: PerspectiveCorners | null;
  /** Separable box blur radius in px before thresholding (default: 1) */
  blurRadius?: number;
  /** Adaptive threshold local window radius in px (default: 15) */
  adaptiveWindowRadius?: number;
  /** Adaptive threshold bias: pixel is dark if gray < localMean - thresholdBias (default: 12) */
  thresholdBias?: number;
  /** Invert polarity for light lines on dark background (default: false) */
  invert?: boolean;
  /** Morphological line thickness adjustment: -2..+2 (negative = erode, positive = dilate, default: 0) */
  thicknessDelta?: number;
  /** Minimum spur length in px to keep when pruning skeleton branches (default: 12) */
  minSpurLengthPx?: number;
  /** Minimum polyline arc length in px to include in candidates (default: 20) */
  minCurveLengthPx?: number;
  /** Optional lasso polygon in image pixel coordinates to restrict candidate curves */
  lassoPolygon?: Vec2[] | null;
}

export interface TracedCurve {
  readonly id: number;
  /** Ordered pixel coordinates along the 1-px skeleton centerline */
  readonly points: Vec2[];
  /** Polyline arc length in pixels */
  readonly lengthPx: number;
  /** Whether the traced skeleton segment forms a closed loop */
  readonly closed: boolean;
  /** Bounding box in pixel coordinates */
  readonly bounds: Bounds2D;
}

export interface TracePipelineResult {
  readonly width: number;
  readonly height: number;
  /** Binary foreground mask after adaptive threshold + morphology (0 or 1 per pixel) */
  readonly binary: Uint8Array;
  /** 1-px Zhang-Suen skeleton mask (0 or 1 per pixel) */
  readonly skeleton: Uint8Array;
  /** Extracted candidate curves sorted by length descending */
  readonly curves: TracedCurve[];
  readonly elapsedMs: number;
}

export type AxisLockMode = 'none' | 'horizontal' | 'vertical';

export interface ScaleCalibration {
  /** First clicked reference point in image pixel coordinates */
  p1: Vec2;
  /** Second clicked reference point in image pixel coordinates */
  p2: Vec2;
  /** Real-world distance between p1 and p2 in millimeters */
  distanceMm: number;
  /** Optional third clicked point defining an axis direction from p1 */
  axisPoint?: Vec2 | null;
  /** Which world axis the (p1 -> axisPoint) vector aligns with */
  axisLock?: AxisLockMode;
}

/**
 * Affine transform mapping image pixel coordinates (px, py) [y-down]
 * into Linkage Studio world coordinates (wx, wy) [y-up, mm].
 *
 * Specifically:
 *   dx = px - originPx, dy = -(py - originPy)
 *   wx = originWorld[0] + mmPerPx * (cos(rot) * dx - sin(rot) * dy)
 *   wy = originWorld[1] + mmPerPx * (sin(rot) * dx + cos(rot) * dy)
 */
export interface ImageUnderlayTransform {
  readonly widthPx: number;
  readonly heightPx: number;
  readonly originPx: Vec2;
  readonly originWorld: Vec2;
  readonly mmPerPx: number;
  /** Counter-clockwise rotation in world coordinates (radians) */
  readonly rotationRad: number;
}
