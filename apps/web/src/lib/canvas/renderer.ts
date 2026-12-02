import {
  mmToDisplay,
  radToDeg,
  solveFourBarPose,
  TWO_PI,
  type Bounds2D,
  type FourBarParams,
  type FourBarPose,
  type SweepResult,
  type Unit,
} from '@linkage-studio/core';
import type { JointId, ParamLocks } from '../state/studio.svelte.js';
import { computeGridSpacingMm, worldToScreen, type Camera } from './camera.js';

export type HoverTarget =
  | { kind: 'joint'; id: JointId; x: number; y: number }
  | { kind: 'link'; id: 'ground' | 'crank' | 'coupler' | 'rocker'; lengthMm: number }
  | { kind: 'curve'; thetaRad: number; x: number; y: number }
  | null;

export interface RenderScene {
  params: FourBarParams;
  pose: FourBarPose;
  sweep: SweepResult;
  footprint: Bounds2D | null;
  locks: ParamLocks;
  unit: Unit;
  theme: 'light' | 'dark';
  showJointPaths: boolean;
  showFootprint: boolean;
  ghostCount: number;
  tickIntervalDeg: number;
  hover: HoverTarget;
  draggingJoint: JointId | null;
  selectedJoint: JointId | null;
}

interface Palette {
  bg: string;
  gridMinor: string;
  gridMajor: string;
  axis: string;
  rulerBg: string;
  rulerBorder: string;
  rulerText: string;
  footprint: string;
  jointPathA: string;
  jointPathB: string;
  ghostLink: string;
  curve: string;
  curveTick: string;
  groundLine: string;
  crank: string;
  couplerFill: string;
  couplerStroke: string;
  rocker: string;
  jointFill: string;
  jointStroke: string;
  jointHover: string;
  tracePoint: string;
  labelBg: string;
  labelText: string;
  lockBadge: string;
}

const LIGHT_PALETTE: Palette = {
  bg: '#fafbfc',
  gridMinor: 'rgba(148, 163, 184, 0.16)',
  gridMajor: 'rgba(148, 163, 184, 0.34)',
  axis: 'rgba(100, 116, 139, 0.55)',
  rulerBg: 'rgba(255, 255, 255, 0.92)',
  rulerBorder: '#d8dfe8',
  rulerText: '#475569',
  footprint: 'rgba(71, 85, 105, 0.45)',
  jointPathA: 'rgba(29, 78, 216, 0.24)',
  jointPathB: 'rgba(15, 118, 110, 0.28)',
  ghostLink: 'rgba(100, 116, 139, 0.18)',
  curve: '#d94626',
  curveTick: '#9a2e16',
  groundLine: 'rgba(71, 85, 105, 0.45)',
  crank: '#1d4ed8',
  couplerFill: 'rgba(29, 78, 216, 0.09)',
  couplerStroke: '#334155',
  rocker: '#0f766e',
  jointFill: '#ffffff',
  jointStroke: '#1e293b',
  jointHover: '#1d4ed8',
  tracePoint: '#d94626',
  labelBg: 'rgba(255, 255, 255, 0.88)',
  labelText: '#0f172a',
  lockBadge: '#b45309',
};

const DARK_PALETTE: Palette = {
  bg: '#151a22',
  gridMinor: 'rgba(148, 163, 184, 0.08)',
  gridMajor: 'rgba(148, 163, 184, 0.18)',
  axis: 'rgba(148, 163, 184, 0.4)',
  rulerBg: 'rgba(27, 34, 44, 0.92)',
  rulerBorder: '#2c3747',
  rulerText: '#9fb0c7',
  footprint: 'rgba(148, 163, 184, 0.35)',
  jointPathA: 'rgba(59, 130, 246, 0.28)',
  jointPathB: 'rgba(45, 212, 191, 0.28)',
  ghostLink: 'rgba(148, 163, 184, 0.16)',
  curve: '#f97316',
  curveTick: '#fdba74',
  groundLine: 'rgba(148, 163, 184, 0.38)',
  crank: '#3b82f6',
  couplerFill: 'rgba(59, 130, 246, 0.14)',
  couplerStroke: '#cbd5e1',
  rocker: '#2dd4bf',
  jointFill: '#1b222c',
  jointStroke: '#e2e8f0',
  jointHover: '#60a5fa',
  tracePoint: '#f97316',
  labelBg: 'rgba(27, 34, 44, 0.88)',
  labelText: '#edf2f7',
  lockBadge: '#fbbf24',
};

const RULER_SIZE = 22;

function formatRulerValue(mm: number, unit: Unit): string {
  const val = mmToDisplay(mm, unit);
  if (Math.abs(val) < 1e-9) return '0';
  if (Math.abs(val) >= 100 || Number.isInteger(Number(val.toFixed(2)))) {
    return String(Number(val.toFixed(1)));
  }
  return Number(val.toFixed(2)).toString();
}

function drawGroundSymbol(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  color: string,
): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1.5;

  // Base triangle pointing up to pivot
  ctx.beginPath();
  ctx.moveTo(sx, sy);
  ctx.lineTo(sx - 9, sy + 13);
  ctx.lineTo(sx + 9, sy + 13);
  ctx.closePath();
  ctx.stroke();

  // Ground line & hatch marks
  ctx.beginPath();
  ctx.moveTo(sx - 12, sy + 13);
  ctx.lineTo(sx + 12, sy + 13);
  for (let i = -9; i <= 9; i += 4.5) {
    ctx.moveTo(sx + i, sy + 13);
    ctx.lineTo(sx + i - 3.5, sy + 18);
  }
  ctx.stroke();
  ctx.restore();
}

export function renderCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  cam: Camera,
  scene: RenderScene,
): void {
  const pal = scene.theme === 'dark' ? DARK_PALETTE : LIGHT_PALETTE;
  const toScr = (wx: number, wy: number) => worldToScreen(cam, wx, wy, width, height);

  // 1. Background
  ctx.fillStyle = pal.bg;
  ctx.fillRect(0, 0, width, height);

  // 2. Engineering Grid
  const { majorMm, minorMm } = computeGridSpacingMm(cam.zoom, scene.unit);
  const leftW = cam.cx - (width * 0.5) / cam.zoom;
  const rightW = cam.cx + (width * 0.5) / cam.zoom;
  const bottomW = cam.cy - (height * 0.5) / cam.zoom;
  const topW = cam.cy + (height * 0.5) / cam.zoom;

  // Minor lines
  ctx.strokeStyle = pal.gridMinor;
  ctx.lineWidth = 1;
  ctx.beginPath();
  const startMinorX = Math.floor(leftW / minorMm) * minorMm;
  for (let x = startMinorX; x <= rightW; x += minorMm) {
    const [sx] = toScr(x, 0);
    const px = Math.round(sx) + 0.5;
    ctx.moveTo(px, RULER_SIZE);
    ctx.lineTo(px, height);
  }
  const startMinorY = Math.floor(bottomW / minorMm) * minorMm;
  for (let y = startMinorY; y <= topW; y += minorMm) {
    const [, sy] = toScr(0, y);
    const py = Math.round(sy) + 0.5;
    ctx.moveTo(RULER_SIZE, py);
    ctx.lineTo(width, py);
  }
  ctx.stroke();

  // Major lines
  ctx.strokeStyle = pal.gridMajor;
  ctx.beginPath();
  const startMajorX = Math.floor(leftW / majorMm) * majorMm;
  for (let x = startMajorX; x <= rightW; x += majorMm) {
    const [sx] = toScr(x, 0);
    const px = Math.round(sx) + 0.5;
    ctx.moveTo(px, RULER_SIZE);
    ctx.lineTo(px, height);
  }
  const startMajorY = Math.floor(bottomW / majorMm) * majorMm;
  for (let y = startMajorY; y <= topW; y += majorMm) {
    const [, sy] = toScr(0, y);
    const py = Math.round(sy) + 0.5;
    ctx.moveTo(RULER_SIZE, py);
    ctx.lineTo(width, py);
  }
  ctx.stroke();

  // Origin axes
  const [ox, oy] = toScr(0, 0);
  ctx.strokeStyle = pal.axis;
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  if (ox >= RULER_SIZE && ox <= width) {
    ctx.moveTo(Math.round(ox) + 0.5, RULER_SIZE);
    ctx.lineTo(Math.round(ox) + 0.5, height);
  }
  if (oy >= RULER_SIZE && oy <= height) {
    ctx.moveTo(RULER_SIZE, Math.round(oy) + 0.5);
    ctx.lineTo(width, Math.round(oy) + 0.5);
  }
  ctx.stroke();

  // 3. Footprint dashed rectangle (FR-15)
  if (scene.showFootprint && scene.footprint) {
    const [fx1, fy1] = toScr(scene.footprint.minX, scene.footprint.maxY);
    const [fx2, fy2] = toScr(scene.footprint.maxX, scene.footprint.minY);
    ctx.save();
    ctx.strokeStyle = pal.footprint;
    ctx.lineWidth = 1.2;
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(fx1, fy1, fx2 - fx1, fy2 - fy1);
    ctx.restore();
  }

  // 4. Optional other joint paths (FR-7)
  if (scene.showJointPaths) {
    const sw = scene.sweep;
    // Joint A path
    ctx.save();
    ctx.strokeStyle = pal.jointPathA;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let i = 0; i < sw.sampleCount; i++) {
      const [sx, sy] = toScr(sw.ax[i]!, sw.ay[i]!);
      if (i === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    }
    if (sw.mode === 'crank') ctx.closePath();
    ctx.stroke();

    // Joint B path (only assembled)
    ctx.strokeStyle = pal.jointPathB;
    ctx.beginPath();
    let drawing = false;
    for (let i = 0; i < sw.sampleCount; i++) {
      if (sw.assembled[i] === 1) {
        const [sx, sy] = toScr(sw.bx[i]!, sw.by[i]!);
        if (!drawing) {
          ctx.moveTo(sx, sy);
          drawing = true;
        } else {
          ctx.lineTo(sx, sy);
        }
      } else {
        drawing = false;
      }
    }
    ctx.stroke();
    ctx.restore();
  }

  // 5. Optional ghost frames (FR-17)
  if (scene.ghostCount > 0) {
    ctx.save();
    ctx.strokeStyle = pal.ghostLink;
    ctx.lineWidth = 1.5;
    const count = Math.min(24, Math.max(1, scene.ghostCount));
    for (let i = 0; i < count; i++) {
      const gTheta = scene.params.theta0 + (i * TWO_PI) / count;
      const gPose = solveFourBarPose(scene.params, gTheta);
      if (!gPose.assembled) continue;
      const [o2x, o2y] = toScr(gPose.O2[0], gPose.O2[1]);
      const [o4x, o4y] = toScr(gPose.O4[0], gPose.O4[1]);
      const [ax, ay] = toScr(gPose.A[0], gPose.A[1]);
      const [bx, by] = toScr(gPose.B[0], gPose.B[1]);
      const [px, py] = toScr(gPose.P[0], gPose.P[1]);

      ctx.beginPath();
      ctx.moveTo(o2x, o2y);
      ctx.lineTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.lineTo(o4x, o4y);
      ctx.moveTo(ax, ay);
      ctx.lineTo(px, py);
      ctx.lineTo(bx, by);
      ctx.stroke();
    }
    ctx.restore();
  }

  // 6. Coupler Curve (FR-7, FR-8, FR-9)
  const sw = scene.sweep;
  ctx.save();
  ctx.strokeStyle = pal.curve;
  ctx.lineWidth = 2.4;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  let segmentOpen = false;
  let firstValidIdx = -1;
  ctx.beginPath();
  for (let i = 0; i < sw.sampleCount; i++) {
    if (sw.assembled[i] === 1) {
      const [sx, sy] = toScr(sw.px[i]!, sw.py[i]!);
      if (!segmentOpen) {
        ctx.moveTo(sx, sy);
        segmentOpen = true;
        if (firstValidIdx === -1) firstValidIdx = i;
      } else {
        ctx.lineTo(sx, sy);
      }
    } else {
      segmentOpen = false;
    }
  }
  if (sw.isClosedCircuit && firstValidIdx !== -1) {
    const [sx, sy] = toScr(sw.px[firstValidIdx]!, sw.py[firstValidIdx]!);
    ctx.lineTo(sx, sy);
  }
  ctx.stroke();

  // FR-9: Crank-angle tick marks every N degrees + direction arrow
  if (scene.tickIntervalDeg > 0 && sw.sampleCount >= 36) {
    const stepSamples = Math.max(1, Math.round((scene.tickIntervalDeg / 360) * sw.sampleCount));
    ctx.strokeStyle = pal.curveTick;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    let arrowDrawn = false;

    for (let i = 0; i < sw.sampleCount; i += stepSamples) {
      if (sw.assembled[i] !== 1) continue;
      const prev = (i - 1 + sw.sampleCount) % sw.sampleCount;
      const next = (i + 1) % sw.sampleCount;
      if (sw.assembled[prev] !== 1 || sw.assembled[next] !== 1) continue;

      const [sx, sy] = toScr(sw.px[i]!, sw.py[i]!);
      const [sxPrev, syPrev] = toScr(sw.px[prev]!, sw.py[prev]!);
      const [sxNext, syNext] = toScr(sw.px[next]!, sw.py[next]!);
      const tx = sxNext - sxPrev;
      const ty = syNext - syPrev;
      const tLen = Math.hypot(tx, ty);
      if (tLen < 1e-4) continue;
      const nx = -ty / tLen;
      const ny = tx / tLen;

      // Perpendicular tick
      ctx.moveTo(sx - nx * 4, sy - ny * 4);
      ctx.lineTo(sx + nx * 4, sy + ny * 4);

      // Draw a direction arrowhead on a well-spaced sample
      if (!arrowDrawn && i >= stepSamples && tLen > 0.3) {
        arrowDrawn = true;
        const ux = tx / tLen;
        const uy = ty / tLen;
        const aSize = 7;
        ctx.save();
        ctx.fillStyle = pal.curve;
        ctx.beginPath();
        ctx.moveTo(sx + ux * aSize, sy + uy * aSize);
        ctx.lineTo(sx - ux * aSize * 0.6 + nx * aSize * 0.65, sy - uy * aSize * 0.6 + ny * aSize * 0.65);
        ctx.lineTo(sx - ux * aSize * 0.6 - nx * aSize * 0.65, sy - uy * aSize * 0.6 - ny * aSize * 0.65);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    }
    ctx.stroke();
  }
  ctx.restore();

  // 7. Linkage geometry at current pose
  const { pose, params } = scene;
  const [o2x, o2y] = toScr(pose.O2[0], pose.O2[1]);
  const [o4x, o4y] = toScr(pose.O4[0], pose.O4[1]);
  const [ax, ay] = toScr(pose.A[0], pose.A[1]);

  // Ground link dashed line
  ctx.save();
  ctx.strokeStyle = pal.groundLine;
  ctx.lineWidth = scene.hover?.kind === 'link' && scene.hover.id === 'ground' ? 3 : 1.5;
  ctx.setLineDash([5, 5]);
  ctx.beginPath();
  ctx.moveTo(o2x, o2y);
  ctx.lineTo(o4x, o4y);
  ctx.stroke();
  ctx.restore();

  // Ground pivot symbols
  drawGroundSymbol(ctx, o2x, o2y, pal.jointStroke);
  drawGroundSymbol(ctx, o4x, o4y, pal.jointStroke);

  // Crank O2 -> A (always drawn even if dyad fails to assemble)
  ctx.save();
  ctx.strokeStyle = pal.crank;
  ctx.lineWidth = scene.hover?.kind === 'link' && scene.hover.id === 'crank' ? 5.5 : 4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(o2x, o2y);
  ctx.lineTo(ax, ay);
  ctx.stroke();
  ctx.restore();

  if (pose.assembled) {
    const [bx, by] = toScr(pose.B[0], pose.B[1]);
    const [px, py] = toScr(pose.P[0], pose.P[1]);

    // Coupler rigid body triangle A-B-P
    ctx.save();
    ctx.fillStyle = pal.couplerFill;
    ctx.strokeStyle = pal.couplerStroke;
    ctx.lineWidth = scene.hover?.kind === 'link' && scene.hover.id === 'coupler' ? 3 : 2;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.lineTo(px, py);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Emphasize main coupler bar A-B
    ctx.lineWidth = scene.hover?.kind === 'link' && scene.hover.id === 'coupler' ? 5 : 3.5;
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.stroke();
    ctx.restore();

    // Rocker O4 -> B
    ctx.save();
    ctx.strokeStyle = pal.rocker;
    ctx.lineWidth = scene.hover?.kind === 'link' && scene.hover.id === 'rocker' ? 5.5 : 4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(o4x, o4y);
    ctx.lineTo(bx, by);
    ctx.stroke();
    ctx.restore();

    // Moving joints B and trace point P
    drawJointPin(ctx, bx, by, 'B', pal, {
      hovered: scene.hover?.kind === 'joint' && scene.hover.id === 'B',
      active: scene.draggingJoint === 'B' || scene.selectedJoint === 'B',
      locked: scene.locks.b && scene.locks.c,
    });
    drawTracePoint(ctx, px, py, pal, {
      hovered: scene.hover?.kind === 'joint' && scene.hover.id === 'P',
      active: scene.draggingJoint === 'P' || scene.selectedJoint === 'P',
      locked: scene.locks.P,
    });
  } else {
    // Draw unreachable indicator ring around A and O4
    ctx.save();
    ctx.strokeStyle = 'rgba(225, 29, 72, 0.45)';
    ctx.lineWidth = 1.25;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.arc(ax, ay, params.b * cam.zoom, 0, TWO_PI);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(o4x, o4y, params.c * cam.zoom, 0, TWO_PI);
    ctx.stroke();
    ctx.restore();
  }

  // Ground pivots & Crank tip A
  drawJointPin(ctx, o2x, o2y, 'O₂', pal, {
    hovered: scene.hover?.kind === 'joint' && scene.hover.id === 'O2',
    active: scene.draggingJoint === 'O2' || scene.selectedJoint === 'O2',
    locked: scene.locks.O2,
  });
  drawJointPin(ctx, o4x, o4y, 'O₄', pal, {
    hovered: scene.hover?.kind === 'joint' && scene.hover.id === 'O4',
    active: scene.draggingJoint === 'O4' || scene.selectedJoint === 'O4',
    locked: scene.locks.O4,
  });
  drawJointPin(ctx, ax, ay, 'A', pal, {
    hovered: scene.hover?.kind === 'joint' && scene.hover.id === 'A',
    active: scene.draggingJoint === 'A' || scene.selectedJoint === 'A',
    locked: scene.locks.a,
  });

  // Hover point highlight on curve
  if (scene.hover?.kind === 'curve') {
    const [hx, hy] = toScr(scene.hover.x, scene.hover.y);
    ctx.save();
    ctx.fillStyle = pal.curve;
    ctx.strokeStyle = pal.jointFill;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(hx, hy, 5, 0, TWO_PI);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  // 8. Top & Left World Rulers
  drawRulers(ctx, width, height, cam, majorMm, scene.unit, pal);
}

function drawJointPin(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  label: string,
  pal: Palette,
  state: { hovered: boolean; active: boolean; locked: boolean },
): void {
  const r = state.hovered || state.active ? 7 : 5.5;
  ctx.save();

  if (state.active) {
    ctx.strokeStyle = pal.jointHover;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(sx, sy, r + 4, 0, TWO_PI);
    ctx.stroke();
  }

  ctx.fillStyle = pal.jointFill;
  ctx.strokeStyle = state.locked ? pal.lockBadge : state.hovered ? pal.jointHover : pal.jointStroke;
  ctx.lineWidth = state.hovered || state.active ? 2.5 : 2;
  ctx.beginPath();
  ctx.arc(sx, sy, r, 0, TWO_PI);
  ctx.fill();
  ctx.stroke();

  // Center dot
  ctx.fillStyle = state.locked ? pal.lockBadge : pal.jointStroke;
  ctx.beginPath();
  ctx.arc(sx, sy, 1.8, 0, TWO_PI);
  ctx.fill();

  // Label
  ctx.font = '600 11px Inter, sans-serif';
  const text = state.locked ? `${label} 🔒` : label;
  ctx.fillStyle = pal.labelText;
  ctx.fillText(text, sx + 9, sy - 8);
  ctx.restore();
}

function drawTracePoint(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  pal: Palette,
  state: { hovered: boolean; active: boolean; locked: boolean },
): void {
  const r = state.hovered || state.active ? 7.5 : 6;
  ctx.save();
  if (state.active) {
    ctx.strokeStyle = pal.tracePoint;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(sx, sy, r + 4, 0, TWO_PI);
    ctx.stroke();
  }
  ctx.fillStyle = pal.tracePoint;
  ctx.strokeStyle = pal.jointFill;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(sx, sy, r, 0, TWO_PI);
  ctx.fill();
  ctx.stroke();

  ctx.font = '700 11px Inter, sans-serif';
  ctx.fillStyle = pal.tracePoint;
  ctx.fillText(state.locked ? 'P 🔒' : 'P', sx + 9, sy - 8);
  ctx.restore();
}

function drawRulers(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  cam: Camera,
  majorMm: number,
  unit: Unit,
  pal: Palette,
): void {
  const toScr = (wx: number, wy: number) => worldToScreen(cam, wx, wy, width, height);
  const leftW = cam.cx - (width * 0.5) / cam.zoom;
  const rightW = cam.cx + (width * 0.5) / cam.zoom;
  const bottomW = cam.cy - (height * 0.5) / cam.zoom;
  const topW = cam.cy + (height * 0.5) / cam.zoom;

  ctx.save();
  // Top ruler bar
  ctx.fillStyle = pal.rulerBg;
  ctx.fillRect(0, 0, width, RULER_SIZE);
  // Left ruler bar
  ctx.fillRect(0, RULER_SIZE, RULER_SIZE, height - RULER_SIZE);

  ctx.strokeStyle = pal.rulerBorder;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, RULER_SIZE + 0.5);
  ctx.lineTo(width, RULER_SIZE + 0.5);
  ctx.moveTo(RULER_SIZE + 0.5, 0);
  ctx.lineTo(RULER_SIZE + 0.5, height);
  ctx.stroke();

  ctx.fillStyle = pal.rulerText;
  ctx.font = '500 10px "JetBrains Mono", monospace';
  ctx.textBaseline = 'middle';

  // X ruler ticks
  ctx.textAlign = 'center';
  const startX = Math.floor(leftW / majorMm) * majorMm;
  for (let x = startX; x <= rightW; x += majorMm) {
    const [sx] = toScr(x, 0);
    if (sx < RULER_SIZE + 14 || sx > width - 10) continue;
    ctx.beginPath();
    ctx.moveTo(Math.round(sx) + 0.5, RULER_SIZE - 5);
    ctx.lineTo(Math.round(sx) + 0.5, RULER_SIZE);
    ctx.stroke();
    ctx.fillText(formatRulerValue(x, unit), sx, RULER_SIZE * 0.45);
  }

  // Y ruler ticks
  const startY = Math.floor(bottomW / majorMm) * majorMm;
  for (let y = startY; y <= topW; y += majorMm) {
    const [, sy] = toScr(0, y);
    if (sy < RULER_SIZE + 14 || sy > height - 10) continue;
    ctx.beginPath();
    ctx.moveTo(RULER_SIZE - 5, Math.round(sy) + 0.5);
    ctx.lineTo(RULER_SIZE, Math.round(sy) + 0.5);
    ctx.stroke();

    ctx.save();
    ctx.translate(RULER_SIZE * 0.45, sy);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = 'center';
    ctx.fillText(formatRulerValue(y, unit), 0, 0);
    ctx.restore();
  }

  // Corner unit badge
  ctx.fillStyle = pal.rulerBg;
  ctx.fillRect(0, 0, RULER_SIZE, RULER_SIZE);
  ctx.fillStyle = pal.rulerText;
  ctx.textAlign = 'center';
  ctx.font = '600 9px "JetBrains Mono", monospace';
  ctx.fillText(unit, RULER_SIZE * 0.5, RULER_SIZE * 0.52);
  ctx.restore();
}

function pointToSegmentDistSq(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-9) return (px - x1) ** 2 + (py - y1) ** 2;
  let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const projX = x1 + t * dx;
  const projY = y1 + t * dy;
  return (px - projX) ** 2 + (py - projY) ** 2;
}

/**
 * Hit test joints, links, and coupler curve in screen space.
 */
export function hitTestScene(
  sx: number,
  sy: number,
  width: number,
  height: number,
  cam: Camera,
  params: FourBarParams,
  pose: FourBarPose,
  sweep: SweepResult,
): HoverTarget {
  const toScr = (wx: number, wy: number) => worldToScreen(cam, wx, wy, width, height);

  // 1. Joints (highest priority)
  const jointCandidates: Array<{ id: JointId; wx: number; wy: number }> = [
    { id: 'P', wx: pose.P[0], wy: pose.P[1] },
    { id: 'A', wx: pose.A[0], wy: pose.A[1] },
    { id: 'B', wx: pose.B[0], wy: pose.B[1] },
    { id: 'O2', wx: pose.O2[0], wy: pose.O2[1] },
    { id: 'O4', wx: pose.O4[0], wy: pose.O4[1] },
  ];

  const jointHitRadiusSq = 13 * 13;
  let bestJoint: HoverTarget = null;
  let bestDistSq = jointHitRadiusSq;

  for (const jc of jointCandidates) {
    if (!Number.isFinite(jc.wx) || !Number.isFinite(jc.wy)) continue;
    const [jx, jy] = toScr(jc.wx, jc.wy);
    const dSq = (sx - jx) ** 2 + (sy - jy) ** 2;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestJoint = { kind: 'joint', id: jc.id, x: jc.wx, y: jc.wy };
    }
  }
  if (bestJoint) return bestJoint;

  // 2. Links
  const linkHitRadiusSq = 8 * 8;
  const [o2x, o2y] = toScr(pose.O2[0], pose.O2[1]);
  const [o4x, o4y] = toScr(pose.O4[0], pose.O4[1]);
  const [ax, ay] = toScr(pose.A[0], pose.A[1]);

  if (pointToSegmentDistSq(sx, sy, o2x, o2y, ax, ay) < linkHitRadiusSq) {
    return { kind: 'link', id: 'crank', lengthMm: params.a };
  }
  if (pose.assembled) {
    const [bx, by] = toScr(pose.B[0], pose.B[1]);
    if (pointToSegmentDistSq(sx, sy, ax, ay, bx, by) < linkHitRadiusSq) {
      return { kind: 'link', id: 'coupler', lengthMm: params.b };
    }
    if (pointToSegmentDistSq(sx, sy, o4x, o4y, bx, by) < linkHitRadiusSq) {
      return { kind: 'link', id: 'rocker', lengthMm: params.c };
    }
  }
  if (pointToSegmentDistSq(sx, sy, o2x, o2y, o4x, o4y) < linkHitRadiusSq) {
    const gLen = Math.hypot(params.O4[0] - params.O2[0], params.O4[1] - params.O2[1]);
    return { kind: 'link', id: 'ground', lengthMm: gLen };
  }

  // 3. Coupler curve
  const curveHitRadiusSq = 10 * 10;
  let bestCurveDistSq = curveHitRadiusSq;
  let bestCurveIdx = -1;
  for (let i = 0; i < sweep.sampleCount; i++) {
    if (sweep.assembled[i] !== 1) continue;
    const [cx, cy] = toScr(sweep.px[i]!, sweep.py[i]!);
    const dSq = (sx - cx) ** 2 + (sy - cy) ** 2;
    if (dSq < bestCurveDistSq) {
      bestCurveDistSq = dSq;
      bestCurveIdx = i;
    }
  }
  if (bestCurveIdx !== -1) {
    return {
      kind: 'curve',
      thetaRad: sweep.thetas[bestCurveIdx]!,
      x: sweep.px[bestCurveIdx]!,
      y: sweep.py[bestCurveIdx]!,
    };
  }

  return null;
}

export function formatHoverReadout(hover: HoverTarget, unit: Unit): string {
  if (!hover) return '';
  const fmt = (mm: number) => mmToDisplay(mm, unit).toFixed(unit === 'in' ? 3 : 1);
  if (hover.kind === 'joint') {
    return `${hover.id}  (${fmt(hover.x)}, ${fmt(hover.y)}) ${unit}`;
  }
  if (hover.kind === 'link') {
    const names = { ground: 'Ground d', crank: 'Crank a', coupler: 'Coupler b', rocker: 'Rocker c' };
    return `${names[hover.id]} = ${fmt(hover.lengthMm)} ${unit}`;
  }
  return `Curve  θ = ${radToDeg(hover.thetaRad).toFixed(1)}°  (${fmt(hover.x)}, ${fmt(hover.y)}) ${unit}`;
}
