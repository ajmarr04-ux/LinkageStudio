import {
  getTopologyForMechanism,
  mmToDisplay,
  radToDeg,
  solveMechanismPose,
  TWO_PI,
  type Bounds2D,
  type MechanismConfig,
  type MechanismJointId,
  type MechanismPose,
  type MechanismSweepResult,
  type Unit,
} from '@linkage-studio/core';
import type { JointId, ParamLocks } from '../state/studio.svelte.js';
import type { ImageUnderlayState } from '../state/inverse.svelte.js';
import { computeGridSpacingMm, worldToScreen, type Camera } from './camera.js';

export type HoverTarget =
  | { kind: 'joint'; id: JointId; x: number; y: number }
  | { kind: 'link'; id: string; label: string; lengthMm: number }
  | { kind: 'curve'; thetaRad: number; x: number; y: number }
  | null;

export interface RenderScene {
  mechanism: MechanismConfig;
  pose: MechanismPose;
  sweep: MechanismSweepResult;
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
  imageUnderlay?: ImageUnderlayState | null;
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
  jointPath1: string;
  jointPath2: string;
  jointPath3: string;
  ghostLink: string;
  curve: string;
  curveTick: string;
  groundLine: string;
  crank: string;
  coupler1Fill: string;
  coupler1Stroke: string;
  rocker1Fill: string;
  rocker1: string;
  coupler2Fill: string;
  coupler2Stroke: string;
  rocker2: string;
  jointFill: string;
  jointStroke: string;
  jointHover: string;
  tracePoint: string;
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
  jointPath1: 'rgba(29, 78, 216, 0.24)',
  jointPath2: 'rgba(15, 118, 110, 0.26)',
  jointPath3: 'rgba(109, 40, 217, 0.24)',
  ghostLink: 'rgba(100, 116, 139, 0.16)',
  curve: '#d94626',
  curveTick: '#9a2e16',
  groundLine: 'rgba(71, 85, 105, 0.45)',
  crank: '#1d4ed8',
  coupler1Fill: 'rgba(29, 78, 216, 0.09)',
  coupler1Stroke: '#334155',
  rocker1Fill: 'rgba(15, 118, 110, 0.10)',
  rocker1: '#0f766e',
  coupler2Fill: 'rgba(109, 40, 217, 0.09)',
  coupler2Stroke: '#6d28d9',
  rocker2: '#b45309',
  jointFill: '#ffffff',
  jointStroke: '#1e293b',
  jointHover: '#1d4ed8',
  tracePoint: '#d94626',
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
  jointPath1: 'rgba(59, 130, 246, 0.28)',
  jointPath2: 'rgba(45, 212, 191, 0.28)',
  jointPath3: 'rgba(167, 139, 250, 0.28)',
  ghostLink: 'rgba(148, 163, 184, 0.15)',
  curve: '#f97316',
  curveTick: '#fdba74',
  groundLine: 'rgba(148, 163, 184, 0.38)',
  crank: '#3b82f6',
  coupler1Fill: 'rgba(59, 130, 246, 0.14)',
  coupler1Stroke: '#cbd5e1',
  rocker1Fill: 'rgba(45, 212, 191, 0.13)',
  rocker1: '#2dd4bf',
  coupler2Fill: 'rgba(167, 139, 250, 0.14)',
  coupler2Stroke: '#a78bfa',
  rocker2: '#f59e0b',
  jointFill: '#1b222c',
  jointStroke: '#e2e8f0',
  jointHover: '#60a5fa',
  tracePoint: '#f97316',
  labelText: '#edf2f7',
  lockBadge: '#fbbf24',
};

const RULER_SIZE = 22;

const JOINT_DISPLAY_LABELS: Record<MechanismJointId, string> = {
  O2: 'O₂',
  O4: 'O₄',
  O6: 'O₆',
  A: 'A',
  B: 'B',
  C: 'C',
  D: 'D',
  E: 'E',
  F: 'F',
  S: 'S',
  P: 'P',
};

function isJointLocked(jid: MechanismJointId, locks: ParamLocks): boolean {
  switch (jid) {
    case 'O2':
      return locks.O2;
    case 'O4':
      return locks.O4;
    case 'O6':
      return locks.O6;
    case 'A':
      return locks.a;
    case 'B':
      return locks.b && locks.c;
    case 'E':
      return locks.E;
    case 'C':
      return locks.C;
    case 'F':
      return locks.e && locks.f;
    case 'D':
      return locks.d2 && locks.f;
    case 'S':
      return false;
    case 'P':
      return locks.P;
    default:
      return false;
  }
}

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

  ctx.beginPath();
  ctx.moveTo(sx, sy);
  ctx.lineTo(sx - 9, sy + 13);
  ctx.lineTo(sx + 9, sy + 13);
  ctx.closePath();
  ctx.stroke();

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

export function renderImageUnderlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  cam: Camera,
  u: ImageUnderlayState | null | undefined,
): void {
  if (!u || !u.visible || u.opacity <= 0.001) return;
  const [ox, oy] = worldToScreen(cam, u.originWorld[0], u.originWorld[1], width, height);
  const scale = u.mmPerPx * cam.zoom;
  ctx.save();
  ctx.beginPath();
  ctx.rect(
    RULER_SIZE,
    RULER_SIZE,
    Math.max(0, width - RULER_SIZE),
    Math.max(0, height - RULER_SIZE),
  );
  ctx.clip();
  ctx.globalAlpha = u.opacity;
  ctx.translate(ox, oy);
  ctx.rotate(-u.rotationRad);
  ctx.scale(scale, scale);
  ctx.drawImage(u.source, -u.originPx[0], -u.originPx[1], u.widthPx, u.heightPx);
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
  const topo = getTopologyForMechanism(scene.mechanism);

  // 1. Background
  ctx.fillStyle = pal.bg;
  ctx.fillRect(0, 0, width, height);

  if (scene.imageUnderlay) {
    renderImageUnderlay(ctx, width, height, cam, scene.imageUnderlay);
  }

  // 2. Engineering Grid
  const { majorMm, minorMm } = computeGridSpacingMm(cam.zoom, scene.unit);
  const leftW = cam.cx - (width * 0.5) / cam.zoom;
  const rightW = cam.cx + (width * 0.5) / cam.zoom;
  const bottomW = cam.cy - (height * 0.5) / cam.zoom;
  const topW = cam.cy + (height * 0.5) / cam.zoom;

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
    const pathColors = [pal.jointPath1, pal.jointPath2, pal.jointPath3, pal.jointPath2];
    const otherJoints = topo.movingJoints.filter((j) => j !== 'P');
    ctx.save();
    ctx.lineWidth = 1.5;
    otherJoints.forEach((jid, idx) => {
      const tr = sw.jointTracks[jid];
      if (!tr) return;
      ctx.strokeStyle = pathColors[idx % pathColors.length]!;
      ctx.beginPath();
      let drawing = false;
      for (let i = 0; i < sw.sampleCount; i++) {
        const wx = tr.x[i]!;
        const wy = tr.y[i]!;
        if (Number.isFinite(wx) && Number.isFinite(wy)) {
          const [sx, sy] = toScr(wx, wy);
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
    });
    ctx.restore();
  }

  // 5. Optional ghost frames (FR-17)
  if (scene.ghostCount > 0) {
    ctx.save();
    ctx.strokeStyle = pal.ghostLink;
    ctx.lineWidth = 1.4;
    const count = Math.min(24, Math.max(1, scene.ghostCount));
    for (let i = 0; i < count; i++) {
      const gInput =
        scene.mechanism.type === 'actuatorFourBar'
          ? scene.mechanism.params.minLength +
            (i / Math.max(1, count - 1)) *
              (scene.mechanism.params.maxLength - scene.mechanism.params.minLength)
          : (scene.mechanism.type === 'custom'
              ? scene.mechanism.params.graph.input.kind === 'rotary'
                ? scene.mechanism.params.graph.input.theta0
                : 0
              : scene.mechanism.params.theta0) +
            (i * TWO_PI) / count;
      const gPose = solveMechanismPose(scene.mechanism, gInput);
      if (!gPose.assembled) continue;

      ctx.beginPath();
      for (const link of topo.links) {
        if (link.group === 'ground') continue;
        const p1 = gPose.joints[link.j1];
        const p2 = gPose.joints[link.j2];
        if (!p1 || !p2) continue;
        const [x1, y1] = toScr(p1[0], p1[1]);
        const [x2, y2] = toScr(p2[0], p2[1]);
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
      }
      for (const tri of topo.triangles) {
        const p1 = gPose.joints[tri.j1];
        const p2 = gPose.joints[tri.j2];
        const p3 = gPose.joints[tri.j3];
        if (!p1 || !p2 || !p3) continue;
        const [x1, y1] = toScr(p1[0], p1[1]);
        const [x2, y2] = toScr(p2[0], p2[1]);
        const [x3, y3] = toScr(p3[0], p3[1]);
        ctx.moveTo(x1, y1);
        ctx.lineTo(x3, y3);
        ctx.lineTo(x2, y2);
      }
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

      ctx.moveTo(sx - nx * 4, sy - ny * 4);
      ctx.lineTo(sx + nx * 4, sy + ny * 4);

      if (!arrowDrawn && i >= stepSamples && tLen > 0.3) {
        arrowDrawn = true;
        const ux = tx / tLen;
        const uy = ty / tLen;
        const aSize = 7;
        ctx.save();
        ctx.fillStyle = pal.curve;
        ctx.beginPath();
        ctx.moveTo(sx + ux * aSize, sy + uy * aSize);
        ctx.lineTo(
          sx - ux * aSize * 0.6 + nx * aSize * 0.65,
          sy - uy * aSize * 0.6 + ny * aSize * 0.65,
        );
        ctx.lineTo(
          sx - ux * aSize * 0.6 - nx * aSize * 0.65,
          sy - uy * aSize * 0.6 - ny * aSize * 0.65,
        );
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    }
    ctx.stroke();
  }
  ctx.restore();

  // 7. Linkage geometry at current pose
  const { pose, mechanism } = scene;

  // Ground lines
  ctx.save();
  ctx.strokeStyle = pal.groundLine;
  ctx.setLineDash([5, 5]);
  for (const link of topo.links) {
    if (link.group !== 'ground') continue;
    const p1 = pose.joints[link.j1];
    const p2 = pose.joints[link.j2];
    if (!p1 || !p2) continue;
    const [x1, y1] = toScr(p1[0], p1[1]);
    const [x2, y2] = toScr(p2[0], p2[1]);
    ctx.lineWidth = scene.hover?.kind === 'link' && scene.hover.id === link.id ? 3 : 1.5;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }
  ctx.restore();

  // Ground pivot symbols
  for (const gId of topo.groundJoints) {
    const pt = pose.joints[gId];
    if (!pt) continue;
    const [gx, gy] = toScr(pt[0], pt[1]);
    drawGroundSymbol(ctx, gx, gy, pal.jointStroke);
  }

  // Ternary / rigid coupler triangles (drawn underneath primary bars)
  for (const tri of topo.triangles) {
    const p1 = pose.joints[tri.j1];
    const p2 = pose.joints[tri.j2];
    const p3 = pose.joints[tri.j3];
    if (!p1 || !p2 || !p3 || !Number.isFinite(p1[0]) || !Number.isFinite(p2[0]) || !Number.isFinite(p3[0])) {
      continue;
    }
    const [x1, y1] = toScr(p1[0], p1[1]);
    const [x2, y2] = toScr(p2[0], p2[1]);
    const [x3, y3] = toScr(p3[0], p3[1]);

    ctx.save();
    ctx.fillStyle =
      tri.group === 'rocker1'
        ? pal.rocker1Fill
        : tri.group === 'coupler2'
          ? pal.coupler2Fill
          : pal.coupler1Fill;
    ctx.strokeStyle =
      tri.group === 'rocker1'
        ? pal.rocker1
        : tri.group === 'coupler2'
          ? pal.coupler2Stroke
          : pal.coupler1Stroke;
    ctx.lineWidth = 1.8;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.lineTo(x3, y3);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  // Slider guide line (dashed rail) for RRP mechanisms
  if (mechanism.type === 'sliderCrank' || mechanism.type === 'sixbarSlider') {
    const q = mechanism.params.guideOrigin;
    const ang = mechanism.params.guideAngleRad;
    const ux = Math.cos(ang);
    const uy = Math.sin(ang);
    const extent = Math.max(200, (width + height) / Math.max(cam.zoom, 0.2));
    const [gx1, gy1] = toScr(q[0] - ux * extent, q[1] - uy * extent);
    const [gx2, gy2] = toScr(q[0] + ux * extent, q[1] + uy * extent);

    ctx.save();
    ctx.strokeStyle = pal.groundLine;
    ctx.lineWidth = 1.6;
    ctx.setLineDash([7, 5]);
    ctx.beginPath();
    ctx.moveTo(gx1, gy1);
    ctx.lineTo(gx2, gy2);
    ctx.stroke();
    ctx.restore();
  }

  // Primary bars (and telescopic actuator cylinder)
  const groupColor: Record<string, string> = {
    crank: pal.crank,
    coupler1: pal.coupler1Stroke,
    rocker1: pal.rocker1,
    coupler2: pal.coupler2Stroke,
    rocker2: pal.rocker2,
    slider: pal.rocker1,
    actuator: '#b45309',
  };
  for (const link of topo.links) {
    if (link.group === 'ground') continue;
    const p1 = pose.joints[link.j1];
    const p2 = pose.joints[link.j2];
    if (!p1 || !p2 || !Number.isFinite(p1[0]) || !Number.isFinite(p2[0])) continue;
    const [x1, y1] = toScr(p1[0], p1[1]);
    const [x2, y2] = toScr(p2[0], p2[1]);

    if (link.group === 'actuator' && mechanism.type === 'actuatorFourBar') {
      // Draw telescopic cylinder: thick barrel (length = minLength * 0.85) + piston rod
      const dx = x2 - x1;
      const dy = y2 - y1;
      const scrLen = Math.hypot(dx, dy);
      if (scrLen > 1) {
        const ux = dx / scrLen;
        const uy = dy / scrLen;
        const barrelPx = Math.min(scrLen * 0.88, mechanism.params.minLength * 0.85 * cam.zoom);
        const bx = x1 + ux * barrelPx;
        const by = y1 + uy * barrelPx;

        ctx.save();
        // Piston rod
        ctx.strokeStyle = '#d97706';
        ctx.lineWidth = 3.2;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(bx, by);
        ctx.lineTo(x2, y2);
        ctx.stroke();

        // Outer cylinder barrel
        ctx.strokeStyle = '#92400e';
        ctx.lineWidth = 8.5;
        ctx.lineCap = 'butt';
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(bx, by);
        ctx.stroke();

        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 4.5;
        ctx.beginPath();
        ctx.moveTo(x1 + ux * 2, y1 + uy * 2);
        ctx.lineTo(bx - ux * 2, by - uy * 2);
        ctx.stroke();
        ctx.restore();
      }
      continue;
    }

    ctx.save();
    ctx.strokeStyle = groupColor[link.group] ?? pal.coupler1Stroke;
    const hovered = scene.hover?.kind === 'link' && scene.hover.id === link.id;
    ctx.lineWidth = hovered ? 5.5 : 3.8;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.restore();
  }

  // Prismatic slider block overlay
  if (topo.sliderJoints && topo.sliderJoints.length > 0) {
    for (const sj of topo.sliderJoints) {
      const pt = pose.joints[sj];
      if (!pt || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) continue;
      const [sx, sy] = toScr(pt[0], pt[1]);
      let screenAngle = 0;
      if (mechanism.type === 'sliderCrank' || mechanism.type === 'sixbarSlider') {
        screenAngle = -mechanism.params.guideAngleRad;
      } else if (mechanism.type === 'invertedSliderCrank') {
        const o4 = pose.joints['O4'];
        if (o4 && Number.isFinite(o4[0])) {
          screenAngle = -Math.atan2(pt[1] - o4[1], pt[0] - o4[0]);
        }
      }
      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(screenAngle);
      ctx.fillStyle = pal.jointFill;
      ctx.strokeStyle = pal.rocker1;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.roundRect(-12, -8, 24, 16, 3);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  // Unassembled dyad indicator circles (User Story 3)
  if (!pose.assembled) {
    ctx.save();
    ctx.strokeStyle = 'rgba(225, 29, 72, 0.45)';
    ctx.lineWidth = 1.25;
    ctx.setLineDash([4, 4]);

    if (
      pose.failedDyad === 0 &&
      (mechanism.type === 'fourbar' ||
        mechanism.type === 'watt1' ||
        mechanism.type === 'watt2' ||
        mechanism.type === 'stephenson3' ||
        mechanism.type === 'sixbarSlider')
    ) {
      const aPt = pose.joints['A'];
      const o4Pt = pose.joints['O4'];
      if (aPt && o4Pt) {
        const [ax, ay] = toScr(aPt[0], aPt[1]);
        const [o4x, o4y] = toScr(o4Pt[0], o4Pt[1]);
        ctx.beginPath();
        ctx.arc(ax, ay, mechanism.params.b * cam.zoom, 0, TWO_PI);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(o4x, o4y, mechanism.params.c * cam.zoom, 0, TWO_PI);
        ctx.stroke();
      }
    } else if (
      pose.failedDyad === 1 &&
      (mechanism.type === 'watt2' || mechanism.type === 'stephenson3')
    ) {
      const drvId = mechanism.type === 'watt2' ? 'E' : 'C';
      const drvPt = pose.joints[drvId];
      const o6Pt = pose.joints['O6'];
      const L1 = mechanism.type === 'watt2' ? mechanism.params.e : mechanism.params.d2;
      const L2 = mechanism.params.f;
      if (drvPt && o6Pt && Number.isFinite(drvPt[0])) {
        const [dx, dy] = toScr(drvPt[0], drvPt[1]);
        const [o6x, o6y] = toScr(o6Pt[0], o6Pt[1]);
        ctx.beginPath();
        ctx.arc(dx, dy, L1 * cam.zoom, 0, TWO_PI);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(o6x, o6y, L2 * cam.zoom, 0, TWO_PI);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // Joints & trace point
  for (const jid of topo.allJoints) {
    const pt = pose.joints[jid];
    if (!pt || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) continue;
    const [sx, sy] = toScr(pt[0], pt[1]);
    const state = {
      hovered: scene.hover?.kind === 'joint' && scene.hover.id === jid,
      active: scene.draggingJoint === jid || scene.selectedJoint === jid,
      locked: isJointLocked(jid, scene.locks),
    };
    if (jid === 'P') {
      drawTracePoint(ctx, sx, sy, pal, state);
    } else {
      drawJointPin(ctx, sx, sy, JOINT_DISPLAY_LABELS[jid] ?? jid, pal, state);
    }
  }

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
  ctx.strokeStyle = state.locked
    ? pal.lockBadge
    : state.hovered
      ? pal.jointHover
      : pal.jointStroke;
  ctx.lineWidth = state.hovered || state.active ? 2.5 : 2;
  ctx.beginPath();
  ctx.arc(sx, sy, r, 0, TWO_PI);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = state.locked ? pal.lockBadge : pal.jointStroke;
  ctx.beginPath();
  ctx.arc(sx, sy, 1.8, 0, TWO_PI);
  ctx.fill();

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
  ctx.fillStyle = pal.rulerBg;
  ctx.fillRect(0, 0, width, RULER_SIZE);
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
 * Hit test joints, links, and coupler curve in screen space for any supported mechanism.
 */
export function hitTestScene(
  sx: number,
  sy: number,
  width: number,
  height: number,
  cam: Camera,
  mechanism: MechanismConfig,
  pose: MechanismPose,
  sweep: MechanismSweepResult,
): HoverTarget {
  const toScr = (wx: number, wy: number) => worldToScreen(cam, wx, wy, width, height);
  const topo = getTopologyForMechanism(mechanism);

  // 1. Joints (trace point P first, then moving joints, then ground pivots)
  const orderedJoints: MechanismJointId[] = [
    'P',
    ...topo.movingJoints.filter((j) => j !== 'P'),
    ...topo.groundJoints,
  ];

  const jointHitRadiusSq = 13 * 13;
  let bestJoint: HoverTarget = null;
  let bestDistSq = jointHitRadiusSq;

  for (const id of orderedJoints) {
    const pt = pose.joints[id];
    if (!pt || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) continue;
    const [jx, jy] = toScr(pt[0], pt[1]);
    const dSq = (sx - jx) ** 2 + (sy - jy) ** 2;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestJoint = { kind: 'joint', id, x: pt[0], y: pt[1] };
    }
  }
  if (bestJoint) return bestJoint;

  // 2. Links (non-ground first, then ground)
  const linkHitRadiusSq = 8 * 8;
  const orderedLinks = [
    ...topo.links.filter((l) => l.group !== 'ground'),
    ...topo.links.filter((l) => l.group === 'ground'),
  ];
  for (const link of orderedLinks) {
    const p1 = pose.joints[link.j1];
    const p2 = pose.joints[link.j2];
    if (!p1 || !p2 || !Number.isFinite(p1[0]) || !Number.isFinite(p2[0])) continue;
    const [x1, y1] = toScr(p1[0], p1[1]);
    const [x2, y2] = toScr(p2[0], p2[1]);
    if (pointToSegmentDistSq(sx, sy, x1, y1, x2, y2) < linkHitRadiusSq) {
      const lengthMm = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
      return { kind: 'link', id: link.id, label: link.label, lengthMm };
    }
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
    return `${hover.label} = ${fmt(hover.lengthMm)} ${unit}`;
  }
  return `Curve  θ = ${radToDeg(hover.thetaRad).toFixed(1)}°  (${fmt(hover.x)}, ${fmt(hover.y)}) ${unit}`;
}
