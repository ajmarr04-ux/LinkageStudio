import { MM_PER_INCH, type Bounds2D, type Unit, type Vec2 } from '@linkage-studio/core';

export interface Camera {
  /** World center in mm */
  cx: number;
  cy: number;
  /** Pixels per millimetre */
  zoom: number;
}

export function worldToScreen(
  cam: Camera,
  wx: number,
  wy: number,
  width: number,
  height: number,
): Vec2 {
  return [width * 0.5 + (wx - cam.cx) * cam.zoom, height * 0.5 - (wy - cam.cy) * cam.zoom];
}

export function screenToWorld(
  cam: Camera,
  sx: number,
  sy: number,
  width: number,
  height: number,
): Vec2 {
  return [cam.cx + (sx - width * 0.5) / cam.zoom, cam.cy - (sy - height * 0.5) / cam.zoom];
}

export function fitCameraToBounds(
  bounds: Bounds2D | null,
  width: number,
  height: number,
  paddingPx = 68,
): Camera {
  if (!bounds || width <= 0 || height <= 0) {
    return { cx: 40, cy: 20, zoom: 3.2 };
  }
  const availW = Math.max(80, width - paddingPx * 2);
  const availH = Math.max(80, height - paddingPx * 2);
  const spanW = Math.max(bounds.width, 40);
  const spanH = Math.max(bounds.height, 40);
  const zoom = Math.min(availW / spanW, availH / spanH);
  return {
    cx: (bounds.minX + bounds.maxX) * 0.5,
    cy: (bounds.minY + bounds.maxY) * 0.5,
    zoom: Math.max(0.15, Math.min(40, zoom)),
  };
}

/**
 * Choose a clean major/minor grid spacing in millimetres given current zoom and display unit.
 */
export function computeGridSpacingMm(zoom: number, unit: Unit): { majorMm: number; minorMm: number } {
  const targetPx = 80;
  const unitScale = unit === 'in' ? MM_PER_INCH : 1;
  const rawUnits = targetPx / (zoom * unitScale);

  const pow10 = Math.pow(10, Math.floor(Math.log10(Math.max(rawUnits, 1e-6))));
  const norm = rawUnits / pow10;

  let stepUnits: number;
  if (norm < 1.5) stepUnits = 1 * pow10;
  else if (norm < 3.5) stepUnits = 2 * pow10;
  else if (norm < 7.5) stepUnits = 5 * pow10;
  else stepUnits = 10 * pow10;

  const majorMm = stepUnits * unitScale;
  const subdivisions = norm < 3.5 && stepUnits / pow10 === 2 ? 4 : 5;
  return { majorMm, minorMm: majorMm / subdivisions };
}
