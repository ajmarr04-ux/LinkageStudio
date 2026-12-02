import {
  getTopologyForMechanism,
  isAngleInWindow,
  resolveAnchorPositionAtPose,
  rpmToRadPerSec,
  type MechanismConfig,
  type MechanismPose,
  type PoseDerivatives,
  type SessionLoads,
} from '@linkage-studio/core';
import { worldToScreen, type Camera } from './camera.js';

export interface AnalysisOverlayScene {
  mechanism: MechanismConfig;
  pose: MechanismPose;
  poseDerivatives: PoseDerivatives;
  loads: SessionLoads;
  rpm: number;
  showVelocityVectors: boolean;
  velocityScale: number;
  theme: 'light' | 'dark';
}

function drawArrow(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: string,
  lineWidth = 2,
  headLen = 8,
): void {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 2) return;

  const angle = Math.atan2(dy, dx);
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';

  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2 - Math.cos(angle) * (headLen * 0.65), y2 - Math.sin(angle) * (headLen * 0.65));
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(
    x2 - headLen * Math.cos(angle - Math.PI / 6),
    y2 - headLen * Math.sin(angle - Math.PI / 6),
  );
  ctx.lineTo(
    x2 - headLen * Math.cos(angle + Math.PI / 6),
    y2 - headLen * Math.sin(angle + Math.PI / 6),
  );
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawSpringZigZag(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: string,
): void {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 8) return;

  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy;
  const ny = ux;
  const coils = 8;
  const lead = Math.min(12, len * 0.15);
  const body = len - 2 * lead;
  const amp = 5;

  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.6;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x1 + ux * lead, y1 + uy * lead);
  for (let i = 0; i < coils; i++) {
    const t = (i + 0.5) / coils;
    const sign = i % 2 === 0 ? 1 : -1;
    const px = x1 + ux * (lead + t * body) + nx * amp * sign;
    const py = y1 + uy * (lead + t * body) + ny * amp * sign;
    ctx.lineTo(px, py);
  }
  ctx.lineTo(x2 - ux * lead, y2 - uy * lead);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.restore();
}

/**
 * Render v2.1 analysis overlays on the linkage canvas:
 * - Velocity arrows on moving joints (when showVelocityVectors is true)
 * - Active springs and point force arrows from SessionLoads
 */
export function renderAnalysisOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  cam: Camera,
  scene: AnalysisOverlayScene,
): void {
  if (!scene.pose.assembled) return;

  const toScr = (wx: number, wy: number) => worldToScreen(cam, wx, wy, width, height);
  const isDark = scene.theme === 'dark';

  // 1. Active springs
  const springColor = isDark ? '#38bdf8' : '#0284c7';
  for (const sp of scene.loads.springs) {
    if (!sp.enabled) continue;
    const pA = resolveAnchorPositionAtPose(scene.mechanism, scene.pose, sp.anchorA);
    const pB = resolveAnchorPositionAtPose(scene.mechanism, scene.pose, sp.anchorB);
    if (!pA || !pB) continue;
    const [x1, y1] = toScr(pA[0], pA[1]);
    const [x2, y2] = toScr(pB[0], pB[1]);
    drawSpringZigZag(ctx, x1, y1, x2, y2, springColor);
  }

  // 2. Active point forces
  const forceColor = isDark ? '#fb7185' : '#e11d48';
  for (const f of scene.loads.forces) {
    if (!f.enabled) continue;
    if (!isAngleInWindow(scene.pose.theta, f.angleWindowDeg)) continue;
    const p = resolveAnchorPositionAtPose(scene.mechanism, scene.pose, f.anchor);
    if (!p) continue;
    let fx = f.vector[0];
    let fy = f.vector[1];
    if (f.mode === 'path' && f.anchor.kind === 'joint') {
      const jd = scene.poseDerivatives.joints[f.anchor.jointId];
      if (jd) {
        const vm = Math.hypot(jd.vel[0], jd.vel[1]);
        if (vm > 1e-9) {
          const tx = jd.vel[0] / vm;
          const ty = jd.vel[1] / vm;
          fx = f.vector[0] * tx - f.vector[1] * ty;
          fy = f.vector[0] * ty + f.vector[1] * tx;
        }
      }
    }
    const fMag = Math.hypot(fx, fy);
    if (fMag < 1e-6) continue;
    const [sx, sy] = toScr(p[0], p[1]);
    // Fixed screen-length visual arrow (34..54 px scaled gently by log magnitude)
    const pxLen = Math.min(56, Math.max(26, 20 + Math.log10(1 + fMag) * 14));
    const ux = fx / fMag;
    const uy = -fy / fMag; // canvas Y is downward
    drawArrow(ctx, sx, sy, sx + ux * pxLen, sy + uy * pxLen, forceColor, 2.2, 8);
  }

  // 3. Velocity vectors on moving joints
  if (!scene.showVelocityVectors || scene.poseDerivatives.singular) return;
  const omegaCrank = rpmToRadPerSec(scene.rpm);
  const crankLen =
    scene.mechanism.type === 'custom'
      ? scene.mechanism.params.graph.input.kind === 'rotary'
        ? scene.mechanism.params.graph.input.length
        : scene.mechanism.params.graph.input.armLength
      : scene.mechanism.params.a;
  const crankRefSpeed = Math.max(1e-6, crankLen * Math.abs(omegaCrank));
  // Normalize so crank-tip speed renders at ~48 px * velocityScale
  const pxPerMmS = (48 * Math.max(0.2, scene.velocityScale)) / crankRefSpeed;

  const velColor = isDark ? '#34d399' : '#059669';
  const topo = getTopologyForMechanism(scene.mechanism);

  for (const jid of topo.movingJoints) {
    const pt = scene.pose.joints[jid];
    const jd = scene.poseDerivatives.joints[jid];
    if (!pt || !jd || !Number.isFinite(jd.vel[0]) || !Number.isFinite(jd.vel[1])) continue;
    const vxMmS = jd.vel[0] * omegaCrank;
    const vyMmS = jd.vel[1] * omegaCrank;
    const speed = Math.hypot(vxMmS, vyMmS);
    if (speed < 1e-6) continue;

    const [sx, sy] = toScr(pt[0], pt[1]);
    const dxPx = vxMmS * pxPerMmS;
    const dyPx = -vyMmS * pxPerMmS;
    // Cap arrow length to keep canvas readable near near-singular poses
    const rawPx = Math.hypot(dxPx, dyPx);
    const maxPx = 160;
    const clampScale = rawPx > maxPx ? maxPx / rawPx : 1;

    drawArrow(ctx, sx, sy, sx + dxPx * clampScale, sy + dyPx * clampScale, velColor, 2, 7);
  }
}
