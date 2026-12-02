import type { Bounds2D, ResampledTarget, TargetPath, Vec2 } from '@linkage-studio/core';
import { worldToScreen, type Camera } from './camera.js';

export interface InverseOverlayData {
  mode: 'forward' | 'inverse';
  target: TargetPath | null;
  resampled: ResampledTarget | null;
  showReferenceInForward: boolean;
  freehandDraft: Vec2[];
  boundingBox: Bounds2D | null;
  deviations: number[] | null;
  showDeviationOverlay: boolean;
  hoveredControlIdx: number | null;
  draggingControlIdx: number | null;
  targetTool: 'select' | 'spline' | 'freehand' | 'box';
  theme: 'light' | 'dark';
}

export type BoxHandle = 'nw' | 'ne' | 'se' | 'sw';

/**
 * Draw target path, spline control points, freehand stroke draft, constraint bounding box,
 * and color+width-coded deviation plot onto the 2D canvas.
 */
export function renderInverseOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  camera: Camera,
  data: InverseOverlayData,
): void {
  const isInverse = data.mode === 'inverse';

  // 1. Mechanism constraint bounding box (Inverse mode only)
  if (isInverse && data.boundingBox) {
    const bb = data.boundingBox;
    const [x1, y1] = worldToScreen(camera, bb.minX, bb.maxY, width, height);
    const [x2, y2] = worldToScreen(camera, bb.maxX, bb.minY, width, height);
    const rx = Math.min(x1, x2);
    const ry = Math.min(y1, y2);
    const rw = Math.abs(x2 - x1);
    const rh = Math.abs(y2 - y1);

    ctx.save();
    ctx.fillStyle = data.theme === 'dark' ? 'rgba(99, 102, 241, 0.08)' : 'rgba(79, 70, 229, 0.06)';
    ctx.fillRect(rx, ry, rw, rh);
    ctx.strokeStyle = data.theme === 'dark' ? '#818cf8' : '#4f46e5';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(rx, ry, rw, rh);
    ctx.setLineDash([]);

    ctx.fillStyle = data.theme === 'dark' ? '#a5b4fc' : '#4338ca';
    ctx.font = '600 10px ui-sans-serif, system-ui, sans-serif';
    ctx.fillText(
      `Constraint Box (${bb.width.toFixed(0)} × ${bb.height.toFixed(0)} mm)`,
      rx + 6,
      ry + 14,
    );

    const corners: Array<[number, number]> = [
      [rx, ry],
      [rx + rw, ry],
      [rx + rw, ry + rh],
      [rx, ry + rh],
    ];
    for (const [cx, cy] of corners) {
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#4f46e5';
      ctx.lineWidth = 1.8;
      ctx.fillRect(cx - 4, cy - 4, 8, 8);
      ctx.strokeRect(cx - 4, cy - 4, 8, 8);
    }
    ctx.restore();
  }

  // 2. Target curve
  const shouldDrawTarget =
    data.target &&
    data.target.points.length >= 2 &&
    (isInverse || data.showReferenceInForward);

  if (shouldDrawTarget && data.target) {
    const pts = data.target.points;
    ctx.save();
    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      const [sx, sy] = worldToScreen(camera, pts[i]![0], pts[i]![1], width, height);
      if (i === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    }
    if (data.target.closed) ctx.closePath();

    if (isInverse) {
      ctx.strokeStyle = data.theme === 'dark' ? '#34d399' : '#059669';
      ctx.lineWidth = 2.4;
      ctx.setLineDash([7, 4]);
    } else {
      ctx.strokeStyle = data.theme === 'dark' ? 'rgba(52, 211, 153, 0.55)' : 'rgba(5, 150, 105, 0.5)';
      ctx.lineWidth = 1.8;
      ctx.setLineDash([5, 4]);
    }
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  // 3. Deviation overlay along target path (color + line width scale for accessibility)
  if (
    isInverse &&
    data.showDeviationOverlay &&
    data.resampled &&
    data.deviations &&
    data.deviations.length === data.resampled.n
  ) {
    const res = data.resampled;
    const devs = data.deviations;
    const refScale = Math.max(res.diagonal * 0.02, 0.5);

    ctx.save();
    ctx.lineCap = 'round';
    const segCount = res.closed ? res.n : res.n - 1;
    for (let i = 0; i < segCount; i++) {
      const next = (i + 1) % res.n;
      const d = 0.5 * (devs[i]! + devs[next]!);
      const t = Math.min(1, d / refScale);

      let color: string;
      if (t < 0.4) color = '#10b981';
      else if (t < 0.75) color = '#f59e0b';
      else color = '#ef4444';

      const [x1, y1] = worldToScreen(camera, res.x[i]!, res.y[i]!, width, height);
      const [x2, y2] = worldToScreen(camera, res.x[next]!, res.y[next]!, width, height);
      ctx.strokeStyle = color;
      ctx.lineWidth = 2 + t * 5;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
    ctx.restore();
  }

  // 4. Spline control points (Inverse mode)
  if (isInverse && data.target?.controlPoints && data.target.controlPoints.length > 0) {
    ctx.save();
    const ctrl = data.target.controlPoints;
    for (let i = 0; i < ctrl.length; i++) {
      const [sx, sy] = worldToScreen(camera, ctrl[i]![0], ctrl[i]![1], width, height);
      const active = i === data.hoveredControlIdx || i === data.draggingControlIdx;
      ctx.beginPath();
      ctx.arc(sx, sy, active ? 6.5 : 5, 0, Math.PI * 2);
      ctx.fillStyle = active ? '#10b981' : '#ffffff';
      ctx.fill();
      ctx.strokeStyle = data.theme === 'dark' ? '#34d399' : '#047857';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    ctx.restore();
  }

  // 5. Active freehand draft stroke
  if (isInverse && data.freehandDraft.length >= 2) {
    ctx.save();
    ctx.beginPath();
    for (let i = 0; i < data.freehandDraft.length; i++) {
      const [sx, sy] = worldToScreen(
        camera,
        data.freehandDraft[i]![0],
        data.freehandDraft[i]![1],
        width,
        height,
      );
      if (i === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    }
    ctx.strokeStyle = '#10b981';
    ctx.lineWidth = 2.5;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.restore();
  }
}

export function hitTestSplineControlPoint(
  sx: number,
  sy: number,
  controlPoints: readonly Vec2[] | undefined,
  camera: Camera,
  width: number,
  height: number,
  radiusPx = 11,
): number | null {
  if (!controlPoints) return null;
  const rSq = radiusPx * radiusPx;
  for (let i = 0; i < controlPoints.length; i++) {
    const [px, py] = worldToScreen(camera, controlPoints[i]![0], controlPoints[i]![1], width, height);
    const dx = sx - px;
    const dy = sy - py;
    if (dx * dx + dy * dy <= rSq) return i;
  }
  return null;
}

export function hitTestBoxHandle(
  sx: number,
  sy: number,
  box: Bounds2D | null,
  camera: Camera,
  width: number,
  height: number,
  radiusPx = 11,
): BoxHandle | null {
  if (!box) return null;
  const [x1, y1] = worldToScreen(camera, box.minX, box.maxY, width, height);
  const [x2, y2] = worldToScreen(camera, box.maxX, box.minY, width, height);
  const corners: Array<{ handle: BoxHandle; x: number; y: number }> = [
    { handle: 'nw', x: x1, y: y1 },
    { handle: 'ne', x: x2, y: y1 },
    { handle: 'se', x: x2, y: y2 },
    { handle: 'sw', x: x1, y: y2 },
  ];
  const rSq = radiusPx * radiusPx;
  for (const c of corners) {
    const dx = sx - c.x;
    const dy = sy - c.y;
    if (dx * dx + dy * dy <= rSq) return c.handle;
  }
  return null;
}
