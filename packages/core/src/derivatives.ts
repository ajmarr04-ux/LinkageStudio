import { createSolvePlan, getTopologyForMechanism } from './plan.js';
import { solveNewtonGroupDerivatives } from './newton.js';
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
 * Helper: evaluate position, velocity (d/dq), and acceleration (d²/dq²)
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
 * Compute analytic 1st and 2nd derivatives (d/dq, d²/dq²) for a single mechanism pose
 * by differentiating along its compiled SolvePlan.
 * q is crank angle theta (rad) for rotary inputs, or actuator length l (mm) for actuator inputs.
 */
export function solvePoseDerivatives(
  mechanism: MechanismConfig,
  theta: number,
  poseInput?: MechanismPose,
): PoseDerivatives {
  const pose = poseInput ?? solveMechanismPose(mechanism, theta);
  const plan = createSolvePlan(mechanism);
  const topo = getTopologyForMechanism(mechanism);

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
    return { theta, inputKind: plan.inputKind, assembled: false, singular: false, joints, links };
  }

  let singular = false;

  for (const step of plan.steps) {
    if (step.kind === 'newton') {
      if (singular) {
        for (const id of step.unknownJoints) joints[id] = { vel: [NaN, NaN], acc: [NaN, NaN] };
        for (const s of step.substitutedRigidPoints) joints[s.id] = { vel: [NaN, NaN], acc: [NaN, NaN] };
        continue;
      }
      const nd = solveNewtonGroupDerivatives(step, pose.joints, joints, SINGULARITY_REL_TOL);
      if (nd.singular) {
        singular = true;
        for (const id of step.unknownJoints) joints[id] = { vel: [NaN, NaN], acc: [NaN, NaN] };
        for (const s of step.substitutedRigidPoints) joints[s.id] = { vel: [NaN, NaN], acc: [NaN, NaN] };
        continue;
      }
      Object.assign(joints, nd.derivs);
      continue;
    }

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
    } else if (step.kind === 'actuator') {
      const p1 = pose.joints[step.basePivot]!;
      const p2 = pose.joints[step.armPivot]!;
      const jPos = pose.joints[step.out]!;
      const r1x = jPos[0] - p1[0];
      const r1y = jPos[1] - p1[1];
      const r2x = jPos[0] - p2[0];
      const r2y = jPos[1] - p2[1];
      const det = r1x * r2y - r1y * r2x;
      if (!Number.isFinite(det) || Math.abs(det) <= SINGULARITY_REL_TOL * Math.abs(theta) * step.armLength) {
        singular = true;
        joints[step.out] = { vel: [NaN, NaN], acc: [NaN, NaN] };
        continue;
      }
      const invDet = 1 / det;
      // r1 . J' = l (= theta), r2 . J' = 0
      const vx = theta * r2y * invDet;
      const vy = -theta * r2x * invDet;
      const vSq = vx * vx + vy * vy;
      // r1 . J'' = 1 - |J'|^2, r2 . J'' = -|J'|^2
      const a1 = 1 - vSq;
      const a2 = -vSq;
      const ax = (a1 * r2y - a2 * r1y) * invDet;
      const ay = (r1x * a2 - r2x * a1) * invDet;
      joints[step.out] = { vel: [vx, vy], acc: [ax, ay] };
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
    } else if (step.kind === 'rrp') {
      const p1 = pose.joints[step.j1]!;
      const jPos = pose.joints[step.out]!;
      const d1 = joints[step.j1]!;
      const ux = step.guideDir[0];
      const uy = step.guideDir[1];
      const r1x = jPos[0] - p1[0];
      const r1y = jPos[1] - p1[1];
      const det = r1x * ux + r1y * uy;
      if (!Number.isFinite(det) || Math.abs(det) <= SINGULARITY_REL_TOL * step.L1) {
        singular = true;
        joints[step.out] = { vel: [NaN, NaN], acc: [NaN, NaN] };
        continue;
      }
      const invDet = 1 / det;
      const sDot = (r1x * d1.vel[0] + r1y * d1.vel[1]) * invDet;
      const vx = sDot * ux;
      const vy = sDot * uy;
      const dvx = vx - d1.vel[0];
      const dvy = vy - d1.vel[1];
      const sDdot = (r1x * d1.acc[0] + r1y * d1.acc[1] - (dvx * dvx + dvy * dvy)) * invDet;
      joints[step.out] = {
        vel: [vx, vy],
        acc: [sDdot * ux, sDdot * uy],
      };
    } else if (step.kind === 'rpr') {
      const p1 = pose.joints[step.j1]!;
      const p2 = pose.joints[step.j2]!;
      const d1 = joints[step.j1]!;
      const d2 = joints[step.j2]!;
      const dx = p2[0] - p1[0];
      const dy = p2[1] - p1[1];
      const s = Math.hypot(dx, dy);
      if (s <= SINGULARITY_REL_TOL * Math.max(step.offset, 1)) {
        singular = true;
        joints[step.out] = { vel: [NaN, NaN], acc: [NaN, NaN] };
        continue;
      }
      const invS = 1 / s;
      const ex = dx * invS;
      const ey = dy * invS;
      const vrx = d2.vel[0] - d1.vel[0];
      const vry = d2.vel[1] - d1.vel[1];
      const arx = d2.acc[0] - d1.acc[0];
      const ary = d2.acc[1] - d1.acc[1];

      const sDot = ex * vrx + ey * vry;
      const edx = (vrx - sDot * ex) * invS;
      const edy = (vry - sDot * ey) * invS;

      const sDdot = edx * vrx + edy * vry + ex * arx + ey * ary;
      const eddx = (arx - 2 * sDot * edx - sDdot * ex) * invS;
      const eddy = (ary - 2 * sDot * edy - sDdot * ey) * invS;

      joints[step.out] = {
        vel: [d1.vel[0] + step.offset * edx, d1.vel[1] + step.offset * edy],
        acc: [d1.acc[0] + step.offset * eddx, d1.acc[1] + step.offset * eddy],
      };
    } else if (step.kind === 'prr') {
      const p1 = pose.joints[step.j1]!;
      const jPos = pose.joints[step.out]!;
      const d1 = joints[step.j1]!;
      const gj1 = pose.joints[step.guideJ1]!;
      const gj2 = pose.joints[step.guideJ2]!;
      const dg1 = joints[step.guideJ1]!;
      const dg2 = joints[step.guideJ2]!;

      const gdx = gj2[0] - gj1[0];
      const gdy = gj2[1] - gj1[1];
      const gLenSq = gdx * gdx + gdy * gdy;
      if (gLenSq <= 1e-18) {
        singular = true;
        joints[step.out] = { vel: [NaN, NaN], acc: [NaN, NaN] };
        continue;
      }
      const invGLenSq = 1 / gLenSq;
      const gdvx = dg2.vel[0] - dg1.vel[0];
      const gdvy = dg2.vel[1] - dg1.vel[1];
      const gdax = dg2.acc[0] - dg1.acc[0];
      const gday = dg2.acc[1] - dg1.acc[1];
      const omegaG = (gdx * gdvy - gdy * gdvx) * invGLenSq;
      const alphaG =
        (gdx * gday - gdy * gdax - 2 * omegaG * (gdx * gdvx + gdy * gdvy)) * invGLenSq;

      const qPos: Vec2 = [0, 0];
      const qVel: Vec2 = [0, 0];
      const qAcc: Vec2 = [0, 0];
      evalLinkPointKinematics(
        gj1[0],
        gj1[1],
        dg1.vel[0],
        dg1.vel[1],
        dg1.acc[0],
        dg1.acc[1],
        gj2[0],
        gj2[1],
        omegaG,
        alphaG,
        step.localOrigin[0],
        step.localOrigin[1],
        qPos,
        qVel,
        qAcc,
      );

      const worldAngle = Math.atan2(gdy, gdx) + step.localAngleRad;
      const ux = Math.cos(worldAngle);
      const uy = Math.sin(worldAngle);
      const nx = -uy;
      const ny = ux;
      const ndx = -omegaG * ux;
      const ndy = -omegaG * uy;
      const omGSq = omegaG * omegaG;
      const nddx = -alphaG * ux - omGSq * nx;
      const nddy = -alphaG * uy - omGSq * ny;

      const r1x = jPos[0] - p1[0];
      const r1y = jPos[1] - p1[1];
      const det = r1x * ny - r1y * nx; // = r1 . u
      if (!Number.isFinite(det) || Math.abs(det) <= SINGULARITY_REL_TOL * step.L1) {
        singular = true;
        joints[step.out] = { vel: [NaN, NaN], acc: [NaN, NaN] };
        continue;
      }
      const invDet = 1 / det;
      const rqx = jPos[0] - qPos[0];
      const rqy = jPos[1] - qPos[1];

      const b1 = r1x * d1.vel[0] + r1y * d1.vel[1];
      const b2 = nx * qVel[0] + ny * qVel[1] - (rqx * ndx + rqy * ndy);
      const vx = (b1 * ny - b2 * r1y) * invDet;
      const vy = (r1x * b2 - nx * b1) * invDet;

      const dv1x = vx - d1.vel[0];
      const dv1y = vy - d1.vel[1];
      const dvqx = vx - qVel[0];
      const dvqy = vy - qVel[1];
      const a1 = r1x * d1.acc[0] + r1y * d1.acc[1] - (dv1x * dv1x + dv1y * dv1y);
      const a2 =
        nx * qAcc[0] +
        ny * qAcc[1] -
        2 * (dvqx * ndx + dvqy * ndy) -
        (rqx * nddx + rqy * nddy);
      const ax = (a1 * ny - a2 * r1y) * invDet;
      const ay = (r1x * a2 - nx * a1) * invDet;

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
      const alpha = (dx * day - dy * dax - 2 * omega * (dx * dvx + dy * dvy)) * invLenSq;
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
    if (link.group === 'crank' && plan.inputKind === 'rotary') {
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
    const dvx = d2.vel[0] - d1.vel[0];
    const dvy = d2.vel[1] - d1.vel[1];
    const dax = d2.acc[0] - d1.acc[0];
    const day = d2.acc[1] - d1.acc[1];
    const omega = (dx * dvy - dy * dvx) * invLenSq;
    const alpha = (dx * day - dy * dax - 2 * omega * (dx * dvx + dy * dvy)) * invLenSq;
    links[link.group] = { omega, alpha };
  }

  return { theta, inputKind: plan.inputKind, assembled: true, singular, joints, links };
}

/**
 * Sweep analytic 1st and 2nd derivatives (per unit input q) across all samples of a MechanismSweepResult.
 * Uses monomorphic step-outer / sample-inner loops over direct Float64Arrays for sub-millisecond speed.
 */
export function sweepKinematics(
  mechanism: MechanismConfig,
  sweep: MechanismSweepResult,
): KinematicsSweepResult {
  const plan: SolvePlan = createSolvePlan(mechanism);
  const topo = getTopologyForMechanism(mechanism);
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

  const qPosBuf: Vec2 = [0, 0];
  const qVelBuf: Vec2 = [0, 0];
  const qAccBuf: Vec2 = [0, 0];

  for (const step of plan.steps) {
    if (step.kind === 'newton') {
      const groupIds = [
        ...step.unknownJoints,
        ...step.substitutedRigidPoints.map((s) => s.id),
      ];
      for (let i = 0; i < n; i++) {
        if (assembled[i] !== 1 || singular[i] === 1) {
          for (const gid of groupIds) {
            vxMap.get(gid)![i] = NaN;
            vyMap.get(gid)![i] = NaN;
            axMap.get(gid)![i] = NaN;
            ayMap.get(gid)![i] = NaN;
          }
          continue;
        }
        const poseJ: Record<string, Vec2> = {};
        const knownD: Record<string, JointDerivative> = {};
        for (const [gid, gpt] of groundPos.entries()) {
          poseJ[gid] = gpt;
          knownD[gid] = { vel: [0, 0], acc: [0, 0] };
        }
        for (const mid of topo.movingJoints) {
          const pxArr = posX.get(mid);
          const pyArr = posY.get(mid);
          if (pxArr && pyArr) {
            poseJ[mid] = [pxArr[i]!, pyArr[i]!];
          }
          knownD[mid] = {
            vel: [vxMap.get(mid)![i]!, vyMap.get(mid)![i]!],
            acc: [axMap.get(mid)![i]!, ayMap.get(mid)![i]!],
          };
        }
        const nd = solveNewtonGroupDerivatives(step, poseJ, knownD, SINGULARITY_REL_TOL);
        if (nd.singular) {
          singular[i] = 1;
          for (const gid of groupIds) {
            vxMap.get(gid)![i] = NaN;
            vyMap.get(gid)![i] = NaN;
            axMap.get(gid)![i] = NaN;
            ayMap.get(gid)![i] = NaN;
          }
          continue;
        }
        for (const gid of groupIds) {
          const d = nd.derivs[gid]!;
          vxMap.get(gid)![i] = d.vel[0];
          vyMap.get(gid)![i] = d.vel[1];
          axMap.get(gid)![i] = d.acc[0];
          ayMap.get(gid)![i] = d.acc[1];
        }
      }
      continue;
    }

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
          outVx[i] = outVy[i] = outAx[i] = outAy[i] = NaN;
          continue;
        }
        const rx = outPx[i]! - pivX;
        const ry = outPy[i]! - pivY;
        outVx[i] = -ry;
        outVy[i] = rx;
        outAx[i] = -rx;
        outAy[i] = -ry;
      }
    } else if (step.kind === 'actuator') {
      const p1 = groundPos.get(step.basePivot)!;
      const p2 = groundPos.get(step.armPivot)!;
      const p1x = p1[0];
      const p1y = p1[1];
      const p2x = p2[0];
      const p2y = p2[1];
      const armL = step.armLength;

      for (let i = 0; i < n; i++) {
        if (assembled[i] !== 1 || singular[i] === 1) {
          outVx[i] = outVy[i] = outAx[i] = outAy[i] = NaN;
          continue;
        }
        const lVal = sweep.thetas[i]!;
        const r1x = outPx[i]! - p1x;
        const r1y = outPy[i]! - p1y;
        const r2x = outPx[i]! - p2x;
        const r2y = outPy[i]! - p2y;
        const det = r1x * r2y - r1y * r2x;
        if (!Number.isFinite(det) || Math.abs(det) <= SINGULARITY_REL_TOL * Math.abs(lVal) * armL) {
          singular[i] = 1;
          outVx[i] = outVy[i] = outAx[i] = outAy[i] = NaN;
          continue;
        }
        const invDet = 1 / det;
        const vx = lVal * r2y * invDet;
        const vy = -lVal * r2x * invDet;
        const vSq = vx * vx + vy * vy;
        const a1 = 1 - vSq;
        const a2 = -vSq;
        outVx[i] = vx;
        outVy[i] = vy;
        outAx[i] = (a1 * r2y - a2 * r1y) * invDet;
        outAy[i] = (r1x * a2 - r2x * a1) * invDet;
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
          outVx[i] = outVy[i] = outAx[i] = outAy[i] = NaN;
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
          outVx[i] = outVy[i] = outAx[i] = outAy[i] = NaN;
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
    } else if (step.kind === 'rrp') {
      const g1 = groundPos.get(step.j1);
      const p1xArr = posX.get(step.j1);
      const p1yArr = posY.get(step.j1);
      const g1x = g1 ? g1[0] : 0;
      const g1y = g1 ? g1[1] : 0;
      const v1xArr = vxMap.get(step.j1)!;
      const v1yArr = vyMap.get(step.j1)!;
      const a1xArr = axMap.get(step.j1)!;
      const a1yArr = ayMap.get(step.j1)!;
      const ux = step.guideDir[0];
      const uy = step.guideDir[1];
      const singTol = SINGULARITY_REL_TOL * step.L1;

      for (let i = 0; i < n; i++) {
        if (assembled[i] !== 1 || singular[i] === 1) {
          outVx[i] = outVy[i] = outAx[i] = outAy[i] = NaN;
          continue;
        }
        const p1x = p1xArr ? p1xArr[i]! : g1x;
        const p1y = p1yArr ? p1yArr[i]! : g1y;
        const r1x = outPx[i]! - p1x;
        const r1y = outPy[i]! - p1y;
        const det = r1x * ux + r1y * uy;
        if (!Number.isFinite(det) || Math.abs(det) <= singTol) {
          singular[i] = 1;
          outVx[i] = outVy[i] = outAx[i] = outAy[i] = NaN;
          continue;
        }
        const invDet = 1 / det;
        const v1x = v1xArr[i]!;
        const v1y = v1yArr[i]!;
        const sDot = (r1x * v1x + r1y * v1y) * invDet;
        const vx = sDot * ux;
        const vy = sDot * uy;
        const dvx = vx - v1x;
        const dvy = vy - v1y;
        const sDdot = (r1x * a1xArr[i]! + r1y * a1yArr[i]! - (dvx * dvx + dvy * dvy)) * invDet;
        outVx[i] = vx;
        outVy[i] = vy;
        outAx[i] = sDdot * ux;
        outAy[i] = sDdot * uy;
      }
    } else if (step.kind === 'rpr') {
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
      const offset = step.offset;
      const singTol = SINGULARITY_REL_TOL * Math.max(offset, 1);

      for (let i = 0; i < n; i++) {
        if (assembled[i] !== 1 || singular[i] === 1) {
          outVx[i] = outVy[i] = outAx[i] = outAy[i] = NaN;
          continue;
        }
        const p1x = p1xArr ? p1xArr[i]! : g1x;
        const p1y = p1yArr ? p1yArr[i]! : g1y;
        const p2x = p2xArr ? p2xArr[i]! : g2x;
        const p2y = p2yArr ? p2yArr[i]! : g2y;
        const dx = p2x - p1x;
        const dy = p2y - p1y;
        const s = Math.hypot(dx, dy);
        if (s <= singTol) {
          singular[i] = 1;
          outVx[i] = outVy[i] = outAx[i] = outAy[i] = NaN;
          continue;
        }
        const invS = 1 / s;
        const ex = dx * invS;
        const ey = dy * invS;
        const v1x = v1xArr[i]!;
        const v1y = v1yArr[i]!;
        const a1x = a1xArr[i]!;
        const a1y = a1yArr[i]!;
        const vrx = v2xArr[i]! - v1x;
        const vry = v2yArr[i]! - v1y;
        const arx = a2xArr[i]! - a1x;
        const ary = a2yArr[i]! - a1y;

        const sDot = ex * vrx + ey * vry;
        const edx = (vrx - sDot * ex) * invS;
        const edy = (vry - sDot * ey) * invS;
        const sDdot = edx * vrx + edy * vry + ex * arx + ey * ary;
        const eddx = (arx - 2 * sDot * edx - sDdot * ex) * invS;
        const eddy = (ary - 2 * sDot * edy - sDdot * ey) * invS;

        outVx[i] = v1x + offset * edx;
        outVy[i] = v1y + offset * edy;
        outAx[i] = a1x + offset * eddx;
        outAy[i] = a1y + offset * eddy;
      }
    } else if (step.kind === 'prr') {
      const g1 = groundPos.get(step.j1);
      const p1xArr = posX.get(step.j1);
      const p1yArr = posY.get(step.j1);
      const g1x = g1 ? g1[0] : 0;
      const g1y = g1 ? g1[1] : 0;
      const v1xArr = vxMap.get(step.j1)!;
      const v1yArr = vyMap.get(step.j1)!;
      const a1xArr = axMap.get(step.j1)!;
      const a1yArr = ayMap.get(step.j1)!;

      const gg1 = groundPos.get(step.guideJ1);
      const gg2 = groundPos.get(step.guideJ2);
      const gj1xArr = posX.get(step.guideJ1);
      const gj1yArr = posY.get(step.guideJ1);
      const gj2xArr = posX.get(step.guideJ2);
      const gj2yArr = posY.get(step.guideJ2);
      const gg1x = gg1 ? gg1[0] : 0;
      const gg1y = gg1 ? gg1[1] : 0;
      const gg2x = gg2 ? gg2[0] : 0;
      const gg2y = gg2 ? gg2[1] : 0;
      const gv1xArr = vxMap.get(step.guideJ1)!;
      const gv1yArr = vyMap.get(step.guideJ1)!;
      const ga1xArr = axMap.get(step.guideJ1)!;
      const ga1yArr = ayMap.get(step.guideJ1)!;
      const gv2xArr = vxMap.get(step.guideJ2)!;
      const gv2yArr = vyMap.get(step.guideJ2)!;
      const ga2xArr = axMap.get(step.guideJ2)!;
      const ga2yArr = ayMap.get(step.guideJ2)!;
      const singTol = SINGULARITY_REL_TOL * step.L1;

      for (let i = 0; i < n; i++) {
        if (assembled[i] !== 1 || singular[i] === 1) {
          outVx[i] = outVy[i] = outAx[i] = outAy[i] = NaN;
          continue;
        }
        const gj1x = gj1xArr ? gj1xArr[i]! : gg1x;
        const gj1y = gj1yArr ? gj1yArr[i]! : gg1y;
        const gj2x = gj2xArr ? gj2xArr[i]! : gg2x;
        const gj2y = gj2yArr ? gj2yArr[i]! : gg2y;
        const gdx = gj2x - gj1x;
        const gdy = gj2y - gj1y;
        const gLenSq = gdx * gdx + gdy * gdy;
        if (gLenSq <= 1e-18) {
          singular[i] = 1;
          outVx[i] = outVy[i] = outAx[i] = outAy[i] = NaN;
          continue;
        }
        const invGLenSq = 1 / gLenSq;
        const gdvx = gv2xArr[i]! - gv1xArr[i]!;
        const gdvy = gv2yArr[i]! - gv1yArr[i]!;
        const gdax = ga2xArr[i]! - ga1xArr[i]!;
        const gday = ga2yArr[i]! - ga1yArr[i]!;
        const omegaG = (gdx * gdvy - gdy * gdvx) * invGLenSq;
        const alphaG =
          (gdx * gday - gdy * gdax - 2 * omegaG * (gdx * gdvx + gdy * gdvy)) * invGLenSq;

        evalLinkPointKinematics(
          gj1x,
          gj1y,
          gv1xArr[i]!,
          gv1yArr[i]!,
          ga1xArr[i]!,
          ga1yArr[i]!,
          gj2x,
          gj2y,
          omegaG,
          alphaG,
          step.localOrigin[0],
          step.localOrigin[1],
          qPosBuf,
          qVelBuf,
          qAccBuf,
        );

        const worldAngle = Math.atan2(gdy, gdx) + step.localAngleRad;
        const ux = Math.cos(worldAngle);
        const uy = Math.sin(worldAngle);
        const nx = -uy;
        const ny = ux;
        const ndx = -omegaG * ux;
        const ndy = -omegaG * uy;
        const omGSq = omegaG * omegaG;
        const nddx = -alphaG * ux - omGSq * nx;
        const nddy = -alphaG * uy - omGSq * ny;

        const p1x = p1xArr ? p1xArr[i]! : g1x;
        const p1y = p1yArr ? p1yArr[i]! : g1y;
        const jx = outPx[i]!;
        const jy = outPy[i]!;
        const r1x = jx - p1x;
        const r1y = jy - p1y;
        const det = r1x * ny - r1y * nx;
        if (!Number.isFinite(det) || Math.abs(det) <= singTol) {
          singular[i] = 1;
          outVx[i] = outVy[i] = outAx[i] = outAy[i] = NaN;
          continue;
        }
        const invDet = 1 / det;
        const rqx = jx - qPosBuf[0];
        const rqy = jy - qPosBuf[1];
        const v1x = v1xArr[i]!;
        const v1y = v1yArr[i]!;
        const b1 = r1x * v1x + r1y * v1y;
        const b2 = nx * qVelBuf[0] + ny * qVelBuf[1] - (rqx * ndx + rqy * ndy);
        const vx = (b1 * ny - b2 * r1y) * invDet;
        const vy = (r1x * b2 - nx * b1) * invDet;

        const dv1x = vx - v1x;
        const dv1y = vy - v1y;
        const dvqx = vx - qVelBuf[0];
        const dvqy = vy - qVelBuf[1];
        const a1 = r1x * a1xArr[i]! + r1y * a1yArr[i]! - (dv1x * dv1x + dv1y * dv1y);
        const a2 =
          nx * qAccBuf[0] +
          ny * qAccBuf[1] -
          2 * (dvqx * ndx + dvqy * ndy) -
          (rqx * nddx + rqy * nddy);

        outVx[i] = vx;
        outVy[i] = vy;
        outAx[i] = (a1 * ny - a2 * r1y) * invDet;
        outAy[i] = (r1x * a2 - nx * a1) * invDet;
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
          outVx[i] = outVy[i] = outAx[i] = outAy[i] = NaN;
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
        const dvx = v2xArr[i]! - v1x;
        const dvy = v2yArr[i]! - v1y;
        const dax = a2xArr[i]! - a1x;
        const day = a2yArr[i]! - a1y;
        const omega = (dx * dvy - dy * dvx) * invLenSq;
        const alpha = (dx * day - dy * dax - 2 * omega * (dx * dvx + dy * dvy)) * invLenSq;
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

    if (link.group === 'crank' && plan.inputKind === 'rotary') {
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
      const dvx = v2xArr[i]! - v1xArr[i]!;
      const dvy = v2yArr[i]! - v1yArr[i]!;
      const dax = a2xArr[i]! - a1xArr[i]!;
      const day = a2yArr[i]! - a1yArr[i]!;
      const om = (dx * dvy - dy * dvx) * invLenSq;
      omega[i] = om;
      alpha[i] = (dx * day - dy * dax - 2 * om * (dx * dvx + dy * dvy)) * invLenSq;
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
    inputKind: plan.inputKind,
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
