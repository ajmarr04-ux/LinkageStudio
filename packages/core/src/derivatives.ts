import { createSolvePlan, getMechanismTopology } from './plan.js';
import { solveMechanismPose } from './solver.js';
import type {
  JointDerivative,
  JointKinematicTrack,
  KinematicsSweepResult,
  LinkDerivative,
  LinkKinematicTrack,
  MechanismConfig,
  MechanismPose,
  MechanismSweepResult,
  MovingLinkId,
  PoseDerivatives,
  SolvePlan,
  Vec2,
} from './types.js';

/** Relative determinant threshold for dyad singularity (sin(mu) <= 1e-7). */
const SINGULARITY_REL_TOL = 1e-7;

/**
 * Compute analytic 1st and 2nd derivatives (d/dtheta, d²/dtheta²) for a single mechanism pose
 * by differentiating along its SolvePlan.
 */
export function solvePoseDerivatives(
  mechanism: MechanismConfig,
  theta: number,
  poseInput?: MechanismPose,
): PoseDerivatives {
  const pose = poseInput ?? solveMechanismPose(mechanism, theta);
  const plan = createSolvePlan(mechanism);
  const topo = getMechanismTopology(mechanism.type);

  const joints: Record<string, JointDerivative> = {};
  const links: Partial<Record<MovingLinkId, LinkDerivative>> = {};

  for (const id of Object.keys(plan.groundJoints)) {
    joints[id] = { vel: [0, 0], acc: [0, 0] };
  }

  if (!pose.assembled) {
    for (const id of topo.movingJoints) {
      joints[id] = { vel: [NaN, NaN], acc: [NaN, NaN] };
    }
    for (const link of topo.links) {
      if (link.group !== 'ground') {
        links[link.group] = { omega: NaN, alpha: NaN };
      }
    }
    return { theta, assembled: false, singular: false, joints, links };
  }

  let singular = false;

  for (const step of plan.steps) {
    if (singular) {
      joints[step.out] = { vel: [NaN, NaN], acc: [NaN, NaN] };
      continue;
    }

    if (step.kind === 'crank') {
      const piv = pose.joints[step.pivot]!;
      const tip = pose.joints[step.out]!;
      const rx = tip[0] - piv[0];
      const ry = tip[1] - piv[1];
      joints[step.out] = {
        vel: [-ry, rx],
        acc: [-rx, -ry],
      };
    } else if (step.kind === 'dyad') {
      const p1 = pose.joints[step.j1]!;
      const p2 = pose.joints[step.j2]!;
      const jPos = pose.joints[step.out]!;
      const d1 = joints[step.j1]!;
      const d2 = joints[step.j2]!;

      const r1x = jPos[0] - p1[0];
      const r1y = jPos[1] - p1[1];
      const r2x = jPos[0] - p2[0];
      const r2y = jPos[1] - p2[1];

      const det = r1x * r2y - r1y * r2x;
      if (!Number.isFinite(det) || Math.abs(det) <= SINGULARITY_REL_TOL * step.L1 * step.L2) {
        singular = true;
        joints[step.out] = { vel: [NaN, NaN], acc: [NaN, NaN] };
        continue;
      }

      const invDet = 1 / det;
      const b1 = r1x * d1.vel[0] + r1y * d1.vel[1];
      const b2 = r2x * d2.vel[0] + r2y * d2.vel[1];
      const vx = (b1 * r2y - b2 * r1y) * invDet;
      const vy = (r1x * b2 - r2x * b1) * invDet;

      const dv1x = vx - d1.vel[0];
      const dv1y = vy - d1.vel[1];
      const dv2x = vx - d2.vel[0];
      const dv2y = vy - d2.vel[1];
      const a1 = r1x * d1.acc[0] + r1y * d1.acc[1] - (dv1x * dv1x + dv1y * dv1y);
      const a2 = r2x * d2.acc[0] + r2y * d2.acc[1] - (dv2x * dv2x + dv2y * dv2y);
      const ax = (a1 * r2y - a2 * r1y) * invDet;
      const ay = (r1x * a2 - r2x * a1) * invDet;

      joints[step.out] = { vel: [vx, vy], acc: [ax, ay] };
    } else {
      // rigid point P on link j1 -> j2
      const p1 = pose.joints[step.j1]!;
      const p2 = pose.joints[step.j2]!;
      const pOut = pose.joints[step.out]!;
      const d1 = joints[step.j1]!;
      const d2 = joints[step.j2]!;

      const dx = p2[0] - p1[0];
      const dy = p2[1] - p1[1];
      const lenSq = dx * dx + dy * dy;
      if (lenSq <= 1e-18) {
        joints[step.out] = { vel: [d1.vel[0], d1.vel[1]], acc: [d1.acc[0], d1.acc[1]] };
        continue;
      }
      const invLenSq = 1 / lenSq;
      const dvx = d2.vel[0] - d1.vel[0];
      const dvy = d2.vel[1] - d1.vel[1];
      const dax = d2.acc[0] - d1.acc[0];
      const day = d2.acc[1] - d1.acc[1];

      const omega = (dx * dvy - dy * dvx) * invLenSq;
      const alpha = (dx * day - dy * dax) * invLenSq;
      const rx = pOut[0] - p1[0];
      const ry = pOut[1] - p1[1];

      const vx = d1.vel[0] - omega * ry;
      const vy = d1.vel[1] + omega * rx;
      const omSq = omega * omega;
      const ax = d1.acc[0] - alpha * ry - omSq * rx;
      const ay = d1.acc[1] + alpha * rx - omSq * ry;

      joints[step.out] = { vel: [vx, vy], acc: [ax, ay] };
    }
  }

  for (const link of topo.links) {
    if (link.group === 'ground') continue;
    if (link.group === 'crank') {
      links.crank = { omega: 1, alpha: 0 };
      continue;
    }
    if (singular) {
      links[link.group] = { omega: NaN, alpha: NaN };
      continue;
    }
    const p1 = pose.joints[link.j1]!;
    const p2 = pose.joints[link.j2]!;
    const d1 = joints[link.j1]!;
    const d2 = joints[link.j2]!;
    const dx = p2[0] - p1[0];
    const dy = p2[1] - p1[1];
    const lenSq = dx * dx + dy * dy;
    if (lenSq <= 1e-18 || !Number.isFinite(d1.vel[0]) || !Number.isFinite(d2.vel[0])) {
      links[link.group] = { omega: NaN, alpha: NaN };
      continue;
    }
    const invLenSq = 1 / lenSq;
    links[link.group] = {
      omega: (dx * (d2.vel[1] - d1.vel[1]) - dy * (d2.vel[0] - d1.vel[0])) * invLenSq,
      alpha: (dx * (d2.acc[1] - d1.acc[1]) - dy * (d2.acc[0] - d1.acc[0])) * invLenSq,
    };
  }

  return { theta, assembled: true, singular, joints, links };
}

/**
 * Helper: evaluate position, velocity (d/dtheta), and acceleration (d²/dtheta²)
 * of a rigid point attached to link (j1 -> j2) with local coordinates (u, v).
 */
export function evalLinkPointKinematics(
  j1x: number,
  j1y: number,
  j1vx: number,
  j1vy: number,
  j1ax: number,
  j1ay: number,
  j2x: number,
  j2y: number,
  omega: number,
  alpha: number,
  u: number,
  v: number,
  outPos: Vec2,
  outVel: Vec2,
  outAcc: Vec2,
): void {
  const dx = j2x - j1x;
  const dy = j2y - j1y;
  const len = Math.sqrt(dx * dx + dy * dy);
  if (len <= 1e-12) {
    outPos[0] = j1x;
    outPos[1] = j1y;
    outVel[0] = j1vx;
    outVel[1] = j1vy;
    outAcc[0] = j1ax;
    outAcc[1] = j1ay;
    return;
  }
  const invLen = 1 / len;
  const ex = dx * invLen;
  const ey = dy * invLen;
  const rx = u * ex - v * ey;
  const ry = u * ey + v * ex;
  const omSq = omega * omega;

  outPos[0] = j1x + rx;
  outPos[1] = j1y + ry;
  outVel[0] = j1vx - omega * ry;
  outVel[1] = j1vy + omega * rx;
  outAcc[0] = j1ax - alpha * ry - omSq * rx;
  outAcc[1] = j1ay + alpha * rx - omSq * ry;
}

/**
 * Sweep analytic 1st and 2nd derivatives (per unit crank angle) across all samples of a MechanismSweepResult.
 * Uses monomorphic step-outer / sample-inner loops over direct Float64Arrays for sub-millisecond speed.
 */
export function sweepKinematics(
  mechanism: MechanismConfig,
  sweep: MechanismSweepResult,
): KinematicsSweepResult {
  const plan: SolvePlan = createSolvePlan(mechanism);
  const topo = getMechanismTopology(mechanism.type);
  const n = sweep.sampleCount;
  const assembled = sweep.assembled;
  const singular = new Uint8Array(n);

  const zeroArr = new Float64Array(n);
  const posX = new Map<string, Float64Array | null>();
  const posY = new Map<string, Float64Array | null>();
  const groundPos = new Map<string, Vec2>();
  const vxMap = new Map<string, Float64Array>();
  const vyMap = new Map<string, Float64Array>();
  const axMap = new Map<string, Float64Array>();
  const ayMap = new Map<string, Float64Array>();
  const jointTracks: Record<string, JointKinematicTrack> = {};

  for (const [id, pt] of Object.entries(plan.groundJoints)) {
    groundPos.set(id, pt);
    posX.set(id, null);
    posY.set(id, null);
    vxMap.set(id, zeroArr);
    vyMap.set(id, zeroArr);
    axMap.set(id, zeroArr);
    ayMap.set(id, zeroArr);
  }

  for (const id of topo.movingJoints) {
    const tr = sweep.jointTracks[id];
    posX.set(id, tr ? tr.x : null);
    posY.set(id, tr ? tr.y : null);
    const vx = new Float64Array(n);
    const vy = new Float64Array(n);
    const ax = new Float64Array(n);
    const ay = new Float64Array(n);
    vxMap.set(id, vx);
    vyMap.set(id, vy);
    axMap.set(id, ax);
    ayMap.set(id, ay);
    jointTracks[id] = { vx, vy, ax, ay };
  }

  for (const step of plan.steps) {
    const outPx = posX.get(step.out)!;
    const outPy = posY.get(step.out)!;
    const outVx = vxMap.get(step.out)!;
    const outVy = vyMap.get(step.out)!;
    const outAx = axMap.get(step.out)!;
    const outAy = ayMap.get(step.out)!;

    if (step.kind === 'crank') {
      const piv = groundPos.get(step.pivot)!;
      const pivX = piv[0];
      const pivY = piv[1];
      for (let i = 0; i < n; i++) {
        if (assembled[i] !== 1) {
          outVx[i] = NaN;
          outVy[i] = NaN;
          outAx[i] = NaN;
          outAy[i] = NaN;
          continue;
        }
        const rx = outPx[i]! - pivX;
        const ry = outPy[i]! - pivY;
        outVx[i] = -ry;
        outVy[i] = rx;
        outAx[i] = -rx;
        outAy[i] = -ry;
      }
    } else if (step.kind === 'dyad') {
      const g1 = groundPos.get(step.j1);
      const g2 = groundPos.get(step.j2);
      const p1xArr = posX.get(step.j1);
      const p1yArr = posY.get(step.j1);
      const p2xArr = posX.get(step.j2);
      const p2yArr = posY.get(step.j2);
      const g1x = g1 ? g1[0] : 0;
      const g1y = g1 ? g1[1] : 0;
      const g2x = g2 ? g2[0] : 0;
      const g2y = g2 ? g2[1] : 0;
      const v1xArr = vxMap.get(step.j1)!;
      const v1yArr = vyMap.get(step.j1)!;
      const a1xArr = axMap.get(step.j1)!;
      const a1yArr = ayMap.get(step.j1)!;
      const v2xArr = vxMap.get(step.j2)!;
      const v2yArr = vyMap.get(step.j2)!;
      const a2xArr = axMap.get(step.j2)!;
      const a2yArr = ayMap.get(step.j2)!;
      const singTol = SINGULARITY_REL_TOL * step.L1 * step.L2;

      for (let i = 0; i < n; i++) {
        if (assembled[i] !== 1 || singular[i] === 1) {
          outVx[i] = NaN;
          outVy[i] = NaN;
          outAx[i] = NaN;
          outAy[i] = NaN;
          continue;
        }
        const jx = outPx[i]!;
        const jy = outPy[i]!;
        const p1x = p1xArr ? p1xArr[i]! : g1x;
        const p1y = p1yArr ? p1yArr[i]! : g1y;
        const p2x = p2xArr ? p2xArr[i]! : g2x;
        const p2y = p2yArr ? p2yArr[i]! : g2y;

        const r1x = jx - p1x;
        const r1y = jy - p1y;
        const r2x = jx - p2x;
        const r2y = jy - p2y;
        const det = r1x * r2y - r1y * r2x;

        if (!Number.isFinite(det) || Math.abs(det) <= singTol) {
          singular[i] = 1;
          outVx[i] = NaN;
          outVy[i] = NaN;
          outAx[i] = NaN;
          outAy[i] = NaN;
          continue;
        }

        const invDet = 1 / det;
        const v1x = v1xArr[i]!;
        const v1y = v1yArr[i]!;
        const v2x = v2xArr[i]!;
        const v2y = v2yArr[i]!;
        const b1 = r1x * v1x + r1y * v1y;
        const b2 = r2x * v2x + r2y * v2y;
        const vx = (b1 * r2y - b2 * r1y) * invDet;
        const vy = (r1x * b2 - r2x * b1) * invDet;

        const dv1x = vx - v1x;
        const dv1y = vy - v1y;
        const dv2x = vx - v2x;
        const dv2y = vy - v2y;
        const a1 = r1x * a1xArr[i]! + r1y * a1yArr[i]! - (dv1x * dv1x + dv1y * dv1y);
        const a2 = r2x * a2xArr[i]! + r2y * a2yArr[i]! - (dv2x * dv2x + dv2y * dv2y);

        outVx[i] = vx;
        outVy[i] = vy;
        outAx[i] = (a1 * r2y - a2 * r1y) * invDet;
        outAy[i] = (r1x * a2 - r2x * a1) * invDet;
      }
    } else {
      // rigid point
      const g1 = groundPos.get(step.j1);
      const g2 = groundPos.get(step.j2);
      const p1xArr = posX.get(step.j1);
      const p1yArr = posY.get(step.j1);
      const p2xArr = posX.get(step.j2);
      const p2yArr = posY.get(step.j2);
      const g1x = g1 ? g1[0] : 0;
      const g1y = g1 ? g1[1] : 0;
      const g2x = g2 ? g2[0] : 0;
      const g2y = g2 ? g2[1] : 0;
      const v1xArr = vxMap.get(step.j1)!;
      const v1yArr = vyMap.get(step.j1)!;
      const a1xArr = axMap.get(step.j1)!;
      const a1yArr = ayMap.get(step.j1)!;
      const v2xArr = vxMap.get(step.j2)!;
      const v2yArr = vyMap.get(step.j2)!;
      const a2xArr = axMap.get(step.j2)!;
      const a2yArr = ayMap.get(step.j2)!;

      for (let i = 0; i < n; i++) {
        if (assembled[i] !== 1 || singular[i] === 1) {
          outVx[i] = NaN;
          outVy[i] = NaN;
          outAx[i] = NaN;
          outAy[i] = NaN;
          continue;
        }
        const p1x = p1xArr ? p1xArr[i]! : g1x;
        const p1y = p1yArr ? p1yArr[i]! : g1y;
        const p2x = p2xArr ? p2xArr[i]! : g2x;
        const p2y = p2yArr ? p2yArr[i]! : g2y;
        const dx = p2x - p1x;
        const dy = p2y - p1y;
        const lenSq = dx * dx + dy * dy;
        const v1x = v1xArr[i]!;
        const v1y = v1yArr[i]!;
        const a1x = a1xArr[i]!;
        const a1y = a1yArr[i]!;

        if (lenSq <= 1e-18) {
          outVx[i] = v1x;
          outVy[i] = v1y;
          outAx[i] = a1x;
          outAy[i] = a1y;
          continue;
        }
        const invLenSq = 1 / lenSq;
        const omega = (dx * (v2yArr[i]! - v1y) - dy * (v2xArr[i]! - v1x)) * invLenSq;
        const alpha = (dx * (a2yArr[i]! - a1y) - dy * (a2xArr[i]! - a1x)) * invLenSq;
        const rx = outPx[i]! - p1x;
        const ry = outPy[i]! - p1y;
        const omSq = omega * omega;

        outVx[i] = v1x - omega * ry;
        outVy[i] = v1y + omega * rx;
        outAx[i] = a1x - alpha * ry - omSq * rx;
        outAy[i] = a1y + alpha * rx - omSq * ry;
      }
    }
  }

  const linkTracks: Partial<Record<MovingLinkId, LinkKinematicTrack>> = {};
  for (const link of topo.links) {
    if (link.group === 'ground') continue;
    const omega = new Float64Array(n);
    const alpha = new Float64Array(n);
    linkTracks[link.group] = { omega, alpha };

    if (link.group === 'crank') {
      for (let i = 0; i < n; i++) {
        if (assembled[i] === 1) {
          omega[i] = 1;
          alpha[i] = 0;
        } else {
          omega[i] = NaN;
          alpha[i] = NaN;
        }
      }
      continue;
    }

    const g1 = groundPos.get(link.j1);
    const g2 = groundPos.get(link.j2);
    const p1xArr = posX.get(link.j1);
    const p1yArr = posY.get(link.j1);
    const p2xArr = posX.get(link.j2);
    const p2yArr = posY.get(link.j2);
    const g1x = g1 ? g1[0] : 0;
    const g1y = g1 ? g1[1] : 0;
    const g2x = g2 ? g2[0] : 0;
    const g2y = g2 ? g2[1] : 0;
    const v1xArr = vxMap.get(link.j1)!;
    const v1yArr = vyMap.get(link.j1)!;
    const a1xArr = axMap.get(link.j1)!;
    const a1yArr = ayMap.get(link.j1)!;
    const v2xArr = vxMap.get(link.j2)!;
    const v2yArr = vyMap.get(link.j2)!;
    const a2xArr = axMap.get(link.j2)!;
    const a2yArr = ayMap.get(link.j2)!;

    for (let i = 0; i < n; i++) {
      if (assembled[i] !== 1 || singular[i] === 1) {
        omega[i] = NaN;
        alpha[i] = NaN;
        continue;
      }
      const dx = (p2xArr ? p2xArr[i]! : g2x) - (p1xArr ? p1xArr[i]! : g1x);
      const dy = (p2yArr ? p2yArr[i]! : g2y) - (p1yArr ? p1yArr[i]! : g1y);
      const lenSq = dx * dx + dy * dy;
      if (lenSq <= 1e-18) {
        omega[i] = NaN;
        alpha[i] = NaN;
        continue;
      }
      const invLenSq = 1 / lenSq;
      omega[i] = (dx * (v2yArr[i]! - v1yArr[i]!) - dy * (v2xArr[i]! - v1xArr[i]!)) * invLenSq;
      alpha[i] = (dx * (a2yArr[i]! - a1yArr[i]!) - dy * (a2xArr[i]! - a1xArr[i]!)) * invLenSq;
    }
  }

  const traceSpeedPerRad = new Float64Array(n);
  const traceAccelPerRad2 = new Float64Array(n);
  const tvx = vxMap.get(plan.traceJoint)!;
  const tvy = vyMap.get(plan.traceJoint)!;
  const tax = axMap.get(plan.traceJoint)!;
  const tay = ayMap.get(plan.traceJoint)!;

  for (let i = 0; i < n; i++) {
    if (assembled[i] !== 1 || singular[i] === 1) {
      traceSpeedPerRad[i] = NaN;
      traceAccelPerRad2[i] = NaN;
    } else {
      const vx = tvx[i]!;
      const vy = tvy[i]!;
      const ax = tax[i]!;
      const ay = tay[i]!;
      traceSpeedPerRad[i] = Math.sqrt(vx * vx + vy * vy);
      traceAccelPerRad2[i] = Math.sqrt(ax * ax + ay * ay);
    }
  }

  return {
    type: mechanism.type,
    sampleCount: n,
    thetas: sweep.thetas,
    assembled: sweep.assembled,
    singular,
    jointTracks,
    linkTracks,
    traceSpeedPerRad,
    traceAccelPerRad2,
  };
}
