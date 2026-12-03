import {
  degToRad,
  type Bounds2D,
  type BurmesterCurveResult,
  type BurmesterCurveSample,
  type GroundPivotId,
  type PivotConstraint,
  type ResampledTarget,
  type TargetPath,
  type Vec2,
} from '@linkage-studio/core';
import type { CanvasTargetTool } from '../state/inverse.svelte.js';
import { worldToScreen, type Camera } from './camera.js';

export type BoxHandle = 'nw' | 'ne' | 'se' | 'sw';

export interface BoxHandleHit {
  target: 'boundingBox' | GroundPivotId;
  handle: BoxHandle;
}

export interface CoincidentSnapCue {
  point: Vec2;
  label: string;
}

export interface InverseOverlayData {
  mode: 'forward' | 'inverse';
  target: TargetPath | null;
  resampled: ResampledTarget | null;
  showReferenceInForward: boolean;
  freehandDraft: Vec2[];
  boundingBox: Bounds2D | null;
  pivotConstraints: Partial<Record<GroundPivotId, PivotConstraint>>;
  deviations: number[] | null;
  showDeviationOverlay: boolean;
  hoveredControlIdx: number | null;
  draggingControlIdx: number | null;
  hoveredBoxHandle?: BoxHandleHit | null;
  draggingBoxHandle?: BoxHandleHit | null;
  snapCue?: CoincidentSnapCue | null;
  targetTool: CanvasTargetTool;
  theme: 'light' | 'dark';
  burmesterCrankCurve?: BurmesterCurveResult | null;
  burmesterRockerCurve?: BurmesterCurveResult | null;
  burmesterCrankSample?: BurmesterCurveSample | null;
  burmesterRockerSample?: BurmesterCurveSample | null;
}

const PIVOT_COLORS: Record<GroundPivotId, { fill: string; stroke: string; text: string }> = {
  O2: { fill: 'rgba(14, 165, 233, 0.12)', stroke: '#0284c7', text: '#0369a1' },
  O4: { fill: 'rgba(249, 115, 22, 0.12)', stroke: '#ea580c', text: '#c2410c' },
  O6: { fill: 'rgba(168, 85, 247, 0.12)', stroke: '#9333ea', text: '#7e22ce' },
};

function drawBoxCornerHandles(
  ctx: CanvasRenderingContext2D,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
  strokeColor: string,
  target: 'boundingBox' | GroundPivotId,
  hovered: BoxHandleHit | null | undefined,
  dragging: BoxHandleHit | null | undefined,
): void {
  const corners: Array<{ handle: BoxHandle; cx: number; cy: number }> = [
    { handle: 'nw', cx: rx, cy: ry },
    { handle: 'ne', cx: rx + rw, cy: ry },
    { handle: 'se', cx: rx + rw, cy: ry + rh },
    { handle: 'sw', cx: rx, cy: ry + rh },
  ];
  for (const { handle, cx, cy } of corners) {
    const isActive =
      (dragging?.target === target && dragging.handle === handle) ||
      (hovered?.target === target && hovered.handle === handle);
    const half = isActive ? 6 : 5;
    ctx.fillStyle = isActive ? strokeColor : '#ffffff';
    ctx.strokeStyle = isActive ? '#ffffff' : strokeColor;
    ctx.lineWidth = isActive ? 2 : 1.8;
    ctx.fillRect(cx - half, cy - half, half * 2, half * 2);
    ctx.strokeRect(cx - half, cy - half, half * 2, half * 2);
  }
}

/**
 * Draw target path, spline control points, freehand stroke draft, constraint bounding box,
 * ground-pivot regions/locks, timing pin callouts, precision point diamonds, and deviation plot.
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
    const strokeColor = data.theme === 'dark' ? '#818cf8' : '#4f46e5';

    ctx.save();
    ctx.fillStyle = data.theme === 'dark' ? 'rgba(99, 102, 241, 0.08)' : 'rgba(79, 70, 229, 0.06)';
    ctx.fillRect(rx, ry, rw, rh);
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 1.6;
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(rx, ry, rw, rh);
    ctx.setLineDash([]);

    ctx.fillStyle = data.theme === 'dark' ? '#a5b4fc' : '#4338ca';
    ctx.font = '600 10px ui-sans-serif, system-ui, sans-serif';
    ctx.fillText(
      `Constraint Box (${bb.width.toFixed(0)} × ${bb.height.toFixed(0)} mm)`,
      rx + 8,
      ry + 14,
    );

    drawBoxCornerHandles(
      ctx,
      rx,
      ry,
      rw,
      rh,
      strokeColor,
      'boundingBox',
      data.hoveredBoxHandle,
      data.draggingBoxHandle,
    );
    ctx.restore();
  }

  // 1b. Ground-pivot constraint regions & fixed locks (Inverse mode)
  if (isInverse && data.pivotConstraints) {
    for (const pid of ['O2', 'O4', 'O6'] as const) {
      const pc = data.pivotConstraints[pid];
      if (!pc) continue;
      const pal = PIVOT_COLORS[pid];
      ctx.save();
      if (pc.kind === 'region') {
        const [x1, y1] = worldToScreen(camera, pc.box.minX, pc.box.maxY, width, height);
        const [x2, y2] = worldToScreen(camera, pc.box.maxX, pc.box.minY, width, height);
        const rx = Math.min(x1, x2);
        const ry = Math.min(y1, y2);
        const rw = Math.abs(x2 - x1);
        const rh = Math.abs(y2 - y1);
        ctx.fillStyle = pal.fill;
        ctx.fillRect(rx, ry, rw, rh);
        ctx.strokeStyle = pal.stroke;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        ctx.strokeRect(rx, ry, rw, rh);
        ctx.setLineDash([]);
        ctx.fillStyle = data.theme === 'dark' ? '#e2e8f0' : pal.text;
        ctx.font = '600 10px ui-sans-serif, system-ui, sans-serif';
        ctx.fillText(`${pid} region`, rx + 6, ry + 13);
        drawBoxCornerHandles(
          ctx,
          rx,
          ry,
          rw,
          rh,
          pal.stroke,
          pid,
          data.hoveredBoxHandle,
          data.draggingBoxHandle,
        );
      } else {
        const [sx, sy] = worldToScreen(camera, pc.point[0], pc.point[1], width, height);
        ctx.strokeStyle = pal.stroke;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(sx - 7, sy);
        ctx.lineTo(sx + 7, sy);
        ctx.moveTo(sx, sy - 7);
        ctx.lineTo(sx, sy + 7);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(sx, sy, 5, 0, Math.PI * 2);
        ctx.fillStyle = pal.fill;
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = data.theme === 'dark' ? '#e2e8f0' : pal.text;
        ctx.font = '600 10px ui-sans-serif, system-ui, sans-serif';
        ctx.fillText(`${pid} (locked)`, sx + 8, sy - 6);
      }
      ctx.restore();
    }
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

  // 4b. Timing pin badges on target path
  if (isInverse && data.target?.timing && data.target.timing.length > 0 && data.target.points.length > 0) {
    ctx.save();
    ctx.font = '600 10px ui-sans-serif, system-ui, sans-serif';
    for (const pin of data.target.timing) {
      const pt = data.target.points[Math.min(pin.index, data.target.points.length - 1)];
      if (!pt) continue;
      const [sx, sy] = worldToScreen(camera, pt[0], pt[1], width, height);
      ctx.beginPath();
      ctx.arc(sx, sy, 5, 0, Math.PI * 2);
      ctx.fillStyle = '#f59e0b';
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = data.theme === 'dark' ? '#fde68a' : '#b45309';
      ctx.fillText(`${pin.theta.toFixed(0)}°`, sx + 7, sy - 5);
    }
    ctx.restore();
  }

  // 4c. Precision points (ordered diamonds P1..Pn, plus orientation arrows for rigid-body guidance)
  if (isInverse && data.target?.precision && data.target.precision.length > 0) {
    const isGuidance = data.target.precisionMode === 'exact-guidance';
    ctx.save();
    ctx.font = '600 10px ui-sans-serif, system-ui, sans-serif';
    for (let i = 0; i < data.target.precision.length; i++) {
      const pr = data.target.precision[i]!;
      const [sx, sy] = worldToScreen(camera, pr.point[0], pr.point[1], width, height);

      // Draw orientation arrow for rigid-body guidance poses
      if (isGuidance && pr.phi !== undefined) {
        const rad = degToRad(pr.phi);
        const lenPx = 22;
        const ex = sx + Math.cos(rad) * lenPx;
        const ey = sy - Math.sin(rad) * lenPx; // canvas y is inverted
        ctx.strokeStyle = data.theme === 'dark' ? '#f472b6' : '#db2777';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(ex, ey);
        ctx.stroke();
        // Arrowhead
        const head = 6;
        const a1 = rad + Math.PI * 0.82;
        const a2 = rad - Math.PI * 0.82;
        ctx.beginPath();
        ctx.moveTo(ex, ey);
        ctx.lineTo(ex + Math.cos(a1) * head, ey - Math.sin(a1) * head);
        ctx.moveTo(ex, ey);
        ctx.lineTo(ex + Math.cos(a2) * head, ey - Math.sin(a2) * head);
        ctx.stroke();
      }

      ctx.beginPath();
      ctx.moveTo(sx, sy - 6);
      ctx.lineTo(sx + 6, sy);
      ctx.lineTo(sx, sy + 6);
      ctx.lineTo(sx - 6, sy);
      ctx.closePath();
      ctx.fillStyle = '#ec4899';
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      const label = isGuidance
        ? `P${i + 1} (φ=${(pr.phi ?? 0).toFixed(0)}°)`
        : pr.theta !== undefined
          ? `P${i + 1} (${pr.theta}°)`
          : `P${i + 1}`;
      ctx.fillStyle = data.theme === 'dark' ? '#f9a8d4' : '#be185d';
      ctx.fillText(label, sx + 8, sy + 3);
    }
    ctx.restore();
  }

  // 4d. 4-point Burmester centre-point (m) and circle-point (k) curves
  if (isInverse && data.burmesterCrankCurve) {
    const drawPolylines = (
      polylines: readonly Vec2[][],
      stroke: string,
      lineWidth: number,
      dash: number[],
    ) => {
      ctx.save();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lineWidth;
      ctx.setLineDash(dash);
      for (const poly of polylines) {
        if (poly.length < 2) continue;
        ctx.beginPath();
        for (let i = 0; i < poly.length; i++) {
          const [sx, sy] = worldToScreen(camera, poly[i]![0], poly[i]![1], width, height);
          if (i === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        }
        ctx.stroke();
      }
      ctx.restore();
    };

    const crankCentreColor = data.theme === 'dark' ? '#38bdf8' : '#0284c7';
    const crankCircleColor = data.theme === 'dark' ? 'rgba(56, 189, 248, 0.5)' : 'rgba(2, 132, 199, 0.45)';
    drawPolylines(data.burmesterCrankCurve.centrePolylines, crankCentreColor, 1.9, []);
    drawPolylines(data.burmesterCrankCurve.circlePolylines, crankCircleColor, 1.2, [4, 4]);

    if (data.burmesterRockerCurve && data.burmesterRockerCurve !== data.burmesterCrankCurve) {
      const rockerCentreColor = data.theme === 'dark' ? '#fb923c' : '#ea580c';
      const rockerCircleColor = data.theme === 'dark' ? 'rgba(251, 146, 60, 0.5)' : 'rgba(234, 88, 12, 0.45)';
      drawPolylines(data.burmesterRockerCurve.centrePolylines, rockerCentreColor, 1.9, []);
      drawPolylines(data.burmesterRockerCurve.circlePolylines, rockerCircleColor, 1.2, [4, 4]);
    }

    // Highlight picked crank/rocker pivots on the Burmester curve
    const drawPicked = (sample: BurmesterCurveSample | null | undefined, label: string, color: string) => {
      if (!sample) return;
      const [ox, oy] = worldToScreen(camera, sample.centrePoint[0], sample.centrePoint[1], width, height);
      const [mx, my] = worldToScreen(camera, sample.circlePoint[0], sample.circlePoint[1], width, height);
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(ox, oy);
      ctx.lineTo(mx, my);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.beginPath();
      ctx.arc(ox, oy, 6.5, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = data.theme === 'dark' ? '#f8fafc' : '#0f172a';
      ctx.font = '700 10px ui-sans-serif, system-ui, sans-serif';
      ctx.fillText(label, ox + 9, oy - 6);
      ctx.restore();
    };

    drawPicked(data.burmesterCrankSample, 'O2 (picked)', crankCentreColor);
    drawPicked(data.burmesterRockerSample, 'O4 (picked)', data.theme === 'dark' ? '#fb923c' : '#ea580c');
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

  // 6. CAD-style coincident snap cue (Close loop / Merge / Connect)
  if (isInverse && data.snapCue) {
    const [sx, sy] = worldToScreen(camera, data.snapCue.point[0], data.snapCue.point[1], width, height);
    ctx.save();
    // Outer concentric ring
    ctx.beginPath();
    ctx.arc(sx, sy, 12, 0, Math.PI * 2);
    ctx.fillStyle = data.theme === 'dark' ? 'rgba(16, 185, 129, 0.2)' : 'rgba(5, 150, 105, 0.16)';
    ctx.fill();
    ctx.strokeStyle = data.theme === 'dark' ? '#34d399' : '#059669';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Inner dot
    ctx.beginPath();
    ctx.arc(sx, sy, 3.5, 0, Math.PI * 2);
    ctx.fillStyle = data.theme === 'dark' ? '#6ee7b7' : '#047857';
    ctx.fill();

    // Label pill
    const text = `⊙ ${data.snapCue.label}`;
    ctx.font = '600 10.5px ui-sans-serif, system-ui, sans-serif';
    const tw = ctx.measureText(text).width;
    const px = sx + 15;
    const py = sy - 11;
    ctx.fillStyle = data.theme === 'dark' ? '#0f172a' : '#ffffff';
    ctx.strokeStyle = data.theme === 'dark' ? '#34d399' : '#059669';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(px - 4, py - 10, tw + 8, 17, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = data.theme === 'dark' ? '#6ee7b7' : '#047857';
    ctx.fillText(text, px, py + 2);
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
  excludeIndex = -1,
): number | null {
  if (!controlPoints) return null;
  const rSq = radiusPx * radiusPx;
  let bestIdx: number | null = null;
  let bestDistSq = rSq;
  for (let i = 0; i < controlPoints.length; i++) {
    if (i === excludeIndex) continue;
    const [px, py] = worldToScreen(camera, controlPoints[i]![0], controlPoints[i]![1], width, height);
    const dx = sx - px;
    const dy = sy - py;
    const dSq = dx * dx + dy * dy;
    if (dSq <= bestDistSq) {
      bestDistSq = dSq;
      bestIdx = i;
    }
  }
  return bestIdx;
}

export function hitTestPrecisionPoint(
  sx: number,
  sy: number,
  precision: ReadonlyArray<{ point: Vec2 }> | undefined,
  camera: Camera,
  width: number,
  height: number,
  radiusPx = 11,
): number | null {
  if (!precision) return null;
  const rSq = radiusPx * radiusPx;
  for (let i = 0; i < precision.length; i++) {
    const [px, py] = worldToScreen(camera, precision[i]!.point[0], precision[i]!.point[1], width, height);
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
  radiusPx = 14,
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

export function hitTestAnyBoxHandle(
  sx: number,
  sy: number,
  boundingBox: Bounds2D | null,
  pivotConstraints: Partial<Record<GroundPivotId, PivotConstraint>>,
  camera: Camera,
  width: number,
  height: number,
  radiusPx = 14,
): BoxHandleHit | null {
  // Check pivot region boxes first (typically smaller and nested inside constraint box)
  for (const pid of ['O2', 'O4', 'O6'] as const) {
    const pc = pivotConstraints[pid];
    if (pc?.kind === 'region') {
      const h = hitTestBoxHandle(sx, sy, pc.box, camera, width, height, radiusPx);
      if (h) return { target: pid, handle: h };
    }
  }
  const bbH = hitTestBoxHandle(sx, sy, boundingBox, camera, width, height, radiusPx);
  if (bbH) return { target: 'boundingBox', handle: bbH };
  return null;
}
