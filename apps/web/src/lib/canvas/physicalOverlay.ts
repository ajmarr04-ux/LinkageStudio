import {
  sampleOutlinePolygon,
  type PosePhysicalCheck,
  type SessionPhysical,
  type Vec2,
} from '@linkage-studio/core';
import { worldToScreen, type Camera } from './camera.js';

export interface PhysicalOverlayScene {
  physical: SessionPhysical;
  posePhysical: PosePhysicalCheck | null;
  editingGroundPlate: boolean;
  theme: 'light' | 'dark';
}

const LAYER_FILL_LIGHT = [
  'rgba(100, 116, 139, 0.22)', // layer 0 (ground plate)
  'rgba(37, 99, 235, 0.24)', // layer 1
  'rgba(13, 148, 136, 0.24)', // layer 2
  'rgba(124, 58, 237, 0.24)', // layer 3
  'rgba(217, 119, 6, 0.24)', // layer 4
  'rgba(219, 39, 119, 0.24)', // layer 5
];

const LAYER_STROKE_LIGHT = [
  '#475569',
  '#1d4ed8',
  '#0f766e',
  '#6d28d9',
  '#b45309',
  '#be185d',
];

const LAYER_FILL_DARK = [
  'rgba(148, 163, 184, 0.20)',
  'rgba(59, 130, 246, 0.28)',
  'rgba(45, 212, 191, 0.26)',
  'rgba(167, 139, 250, 0.26)',
  'rgba(245, 158, 11, 0.26)',
  'rgba(244, 114, 182, 0.26)',
];

const LAYER_STROKE_DARK = [
  '#94a3b8',
  '#60a5fa',
  '#2dd4bf',
  '#a78bfa',
  '#fbbf24',
  '#f472b6',
];

function traceWorldPolygon(
  ctx: CanvasRenderingContext2D,
  pts: readonly Vec2[],
  camera: Camera,
  width: number,
  height: number,
  close = true,
): void {
  if (pts.length === 0) return;
  const [x0, y0] = worldToScreen(camera, pts[0]![0], pts[0]![1], width, height);
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  for (let i = 1; i < pts.length; i++) {
    const [sx, sy] = worldToScreen(camera, pts[i]![0], pts[i]![1], width, height);
    ctx.lineTo(sx, sy);
  }
  if (close) ctx.closePath();
}

export function renderPhysicalOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  camera: Camera,
  scene: PhysicalOverlayScene,
): void {
  if (!scene.physical.enabled) return;

  const isDark = scene.theme === 'dark';
  const fills = isDark ? LAYER_FILL_DARK : LAYER_FILL_LIGHT;
  const strokes = isDark ? LAYER_STROKE_DARK : LAYER_STROKE_LIGHT;

  // Draft ground plate while drawing (< 3 vertices or editing)
  const gp = scene.physical.groundPlate;
  if (gp && gp.length > 0 && (gp.length < 3 || scene.editingGroundPlate)) {
    ctx.save();
    traceWorldPolygon(ctx, gp, camera, width, height, gp.length >= 3);
    ctx.fillStyle = isDark ? 'rgba(148, 163, 184, 0.16)' : 'rgba(100, 116, 139, 0.14)';
    ctx.strokeStyle = isDark ? '#cbd5e1' : '#334155';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 4]);
    if (gp.length >= 3) ctx.fill();
    ctx.stroke();
    ctx.setLineDash([]);
    for (const v of gp) {
      const [sx, sy] = worldToScreen(camera, v[0], v[1], width, height);
      ctx.beginPath();
      ctx.arc(sx, sy, 4, 0, Math.PI * 2);
      ctx.fillStyle = '#0284c7';
      ctx.fill();
    }
    ctx.restore();
  }

  const check = scene.posePhysical;
  if (!check || check.outlines.length === 0) return;

  const collidingEntities = new Set<string>();
  for (const item of check.items) {
    collidingEntities.add(item.entityA);
    collidingEntities.add(item.entityB);
  }

  // Sort outlines ascending by stack layer so higher layers render on top
  const sorted = [...check.outlines].sort((a, b) => a.layer - b.layer);

  ctx.save();
  for (const outline of sorted) {
    const poly = sampleOutlinePolygon(outline, 16);
    if (poly.length < 3) continue;

    const isColliding = collidingEntities.has(outline.linkId);
    const colorIdx = Math.abs(outline.layer) % fills.length;

    traceWorldPolygon(ctx, poly, camera, width, height, true);
    ctx.fillStyle = isColliding
      ? isDark
        ? 'rgba(239, 68, 68, 0.36)'
        : 'rgba(220, 38, 38, 0.28)'
      : fills[colorIdx]!;
    ctx.strokeStyle = isColliding ? '#dc2626' : strokes[colorIdx]!;
    ctx.lineWidth = isColliding ? 2.2 : 1.5;
    if (outline.linkId === 'groundPlate') {
      ctx.setLineDash([6, 4]);
    } else {
      ctx.setLineDash([]);
    }
    ctx.fill();
    ctx.stroke();
    ctx.setLineDash([]);

    // Draw endpoint bosses (if larger than bar width) and true pin holes
    for (const boss of outline.bosses) {
      const [bx, by] = worldToScreen(camera, boss.center[0], boss.center[1], width, height);
      const bossPx = boss.bossRadiusMm * camera.zoom;
      const pinPx = boss.pinRadiusMm * camera.zoom;

      if (boss.bossRadiusMm > outline.radiusMm + 0.25 && bossPx >= 2) {
        ctx.beginPath();
        ctx.arc(bx, by, bossPx, 0, Math.PI * 2);
        ctx.fillStyle = isColliding
          ? isDark
            ? 'rgba(239, 68, 68, 0.32)'
            : 'rgba(220, 38, 38, 0.24)'
          : fills[colorIdx]!;
        ctx.strokeStyle = isColliding ? '#dc2626' : strokes[colorIdx]!;
        ctx.lineWidth = 1.25;
        ctx.fill();
        ctx.stroke();
      }

      if (pinPx >= 1.5) {
        ctx.beginPath();
        ctx.arc(bx, by, pinPx, 0, Math.PI * 2);
        ctx.fillStyle = isDark ? '#151a22' : '#ffffff';
        ctx.strokeStyle = isColliding ? '#dc2626' : strokes[colorIdx]!;
        ctx.lineWidth = 1.2;
        ctx.fill();
        ctx.stroke();
      }
    }
  }

  // Highlight contact points / pin pass-through markers
  for (const item of check.items) {
    const [cx, cy] = worldToScreen(camera, item.contactPoint[0], item.contactPoint[1], width, height);
    ctx.beginPath();
    ctx.arc(cx, cy, item.kind === 'pin-link' ? 9 : 6, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(220, 38, 38, 0.22)';
    ctx.strokeStyle = '#dc2626';
    ctx.lineWidth = 2;
    ctx.fill();
    ctx.stroke();
  }

  // Draw minimum clearance pinch indicator if below threshold and not penetrating
  const clr = check.clearance;
  if (clr && clr.belowThreshold && clr.minClearanceMm >= 0) {
    const [ax, ay] = worldToScreen(camera, clr.pointA[0], clr.pointA[1], width, height);
    const [bx, by] = worldToScreen(camera, clr.pointB[0], clr.pointB[1], width, height);
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.strokeStyle = '#d97706';
    ctx.lineWidth = 2;
    ctx.setLineDash([3, 3]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  ctx.restore();
}
