import type {
  AssemblyModeInfo,
  JointDerivative,
  NewtonGroupStep,
  SolvePlan,
  Vec2,
} from './types.js';
import { solveCrank, solvePRRDyad, solveRPRDyad, solveRRDyad, solveRRPDyad, solveRigidPoint } from './solver.js';

export interface NewtonSolveOptions {
  maxIterations?: number;
  /** Convergence tolerance on max length/guide residual in mm (spec: 1e-10) */
  tolMm?: number;
  maxLineSearchHalvings?: number;
}

export interface NewtonSolveResult {
  assembled: boolean;
  joints: Record<string, Vec2>;
  iterations: number;
  maxResidualMm: number;
  detJ: number;
}

interface CompiledSub {
  id: string;
  /** Index into unknownJoints (-1 if known upstream) */
  r1Idx: number;
  r2Idx: number;
  r1Id: string;
  r2Id: string;
  alpha: number;
  beta: number;
  oneMinusAlpha: number;
}

interface CompiledGroupMeta {
  n: number;
  m: number;
  unknownIndex: Map<string, number>;
  subById: Map<string, CompiledSub>;
  subs: CompiledSub[];
}

function buildGroupMeta(step: NewtonGroupStep): CompiledGroupMeta {
  const m = step.unknownJoints.length;
  const n = 2 * m;
  const unknownIndex = new Map<string, number>();
  for (let i = 0; i < m; i++) {
    unknownIndex.set(step.unknownJoints[i]!, i);
  }
  const subById = new Map<string, CompiledSub>();
  const subs: CompiledSub[] = [];
  for (const s of step.substitutedRigidPoints) {
    const invL = s.refLength > 1e-12 ? 1 / s.refLength : 0;
    const alpha = s.u * invL;
    const beta = s.v * invL;
    const cs: CompiledSub = {
      id: s.id,
      r1Idx: unknownIndex.get(s.refJ1) ?? -1,
      r2Idx: unknownIndex.get(s.refJ2) ?? -1,
      r1Id: s.refJ1,
      r2Id: s.refJ2,
      alpha,
      beta,
      oneMinusAlpha: 1 - alpha,
    };
    subById.set(s.id, cs);
    subs.push(cs);
  }
  return { n, m, unknownIndex, subById, subs };
}

/**
 * Solve N x N linear system A * x = b in-place using Gaussian elimination with partial pivoting.
 * Returns determinant of A (0 if singular).
 */
export function solveLinearSystem(A: Float64Array, b: Float64Array, x: Float64Array, n: number): number {
  let detSign = 1;
  let detProd = 1;

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let pivotAbs = Math.abs(A[col * n + col]!);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(A[r * n + col]!);
      if (v > pivotAbs) {
        pivotAbs = v;
        pivotRow = r;
      }
    }
    if (pivotAbs <= 1e-18 || !Number.isFinite(pivotAbs)) {
      return 0;
    }
    if (pivotRow !== col) {
      detSign = -detSign;
      const rowA = col * n;
      const rowB = pivotRow * n;
      for (let k = col; k < n; k++) {
        const tmp = A[rowA + k]!;
        A[rowA + k] = A[rowB + k]!;
        A[rowB + k] = tmp;
      }
      const tmpB = b[col]!;
      b[col] = b[pivotRow]!;
      b[pivotRow] = tmpB;
    }

    const diag = A[col * n + col]!;
    detProd *= diag;
    const invDiag = 1 / diag;
    const colRow = col * n;

    for (let r = col + 1; r < n; r++) {
      const rRow = r * n;
      const factor = A[rRow + col]! * invDiag;
      if (factor === 0) continue;
      A[rRow + col] = 0;
      for (let k = col + 1; k < n; k++) {
        A[rRow + k] = A[rRow + k]! - factor * A[colRow + k]!;
      }
      b[r] = b[r]! - factor * b[col]!;
    }
  }

  for (let r = n - 1; r >= 0; r--) {
    const rRow = r * n;
    let sum = b[r]!;
    for (let k = r + 1; k < n; k++) {
      sum -= A[rRow + k]! * x[k]!;
    }
    x[r] = sum / A[rRow + r]!;
  }

  return detSign * detProd;
}

function getJointCoord(
  id: string,
  x: Float64Array,
  meta: CompiledGroupMeta,
  knownJoints: Record<string, Vec2>,
  out: Vec2,
): boolean {
  const uIdx = meta.unknownIndex.get(id);
  if (uIdx !== undefined) {
    out[0] = x[2 * uIdx]!;
    out[1] = x[2 * uIdx + 1]!;
    return true;
  }
  const sub = meta.subById.get(id);
  if (sub) {
    let x1: number, y1: number, x2: number, y2: number;
    if (sub.r1Idx >= 0) {
      x1 = x[2 * sub.r1Idx]!;
      y1 = x[2 * sub.r1Idx + 1]!;
    } else {
      const p1 = knownJoints[sub.r1Id];
      if (!p1) return false;
      x1 = p1[0];
      y1 = p1[1];
    }
    if (sub.r2Idx >= 0) {
      x2 = x[2 * sub.r2Idx]!;
      y2 = x[2 * sub.r2Idx + 1]!;
    } else {
      const p2 = knownJoints[sub.r2Id];
      if (!p2) return false;
      x2 = p2[0];
      y2 = p2[1];
    }
    out[0] = sub.oneMinusAlpha * x1 + sub.beta * y1 + sub.alpha * x2 - sub.beta * y2;
    out[1] = -sub.beta * x1 + sub.oneMinusAlpha * y1 + sub.beta * x2 + sub.alpha * y2;
    return true;
  }
  const kp = knownJoints[id];
  if (!kp) return false;
  out[0] = kp[0];
  out[1] = kp[1];
  return true;
}

function addGradContribution(
  J: Float64Array,
  rowOffset: number,
  jointId: string,
  gx: number,
  gy: number,
  meta: CompiledGroupMeta,
): void {
  const uIdx = meta.unknownIndex.get(jointId);
  if (uIdx !== undefined) {
    J[rowOffset + 2 * uIdx]! += gx;
    J[rowOffset + 2 * uIdx + 1]! += gy;
    return;
  }
  const sub = meta.subById.get(jointId);
  if (sub) {
    // dS_x/d(x1,y1,x2,y2) = (1-a, b, a, -b)
    // dS_y/d(x1,y1,x2,y2) = (-b, 1-a, b, a)
    if (sub.r1Idx >= 0) {
      J[rowOffset + 2 * sub.r1Idx]! += gx * sub.oneMinusAlpha - gy * sub.beta;
      J[rowOffset + 2 * sub.r1Idx + 1]! += gx * sub.beta + gy * sub.oneMinusAlpha;
    }
    if (sub.r2Idx >= 0) {
      J[rowOffset + 2 * sub.r2Idx]! += gx * sub.alpha + gy * sub.beta;
      J[rowOffset + 2 * sub.r2Idx + 1]! += -gx * sub.beta + gy * sub.alpha;
    }
  }
}

function evalResidualAndJacobian(
  step: NewtonGroupStep,
  meta: CompiledGroupMeta,
  x: Float64Array,
  knownJoints: Record<string, Vec2>,
  F: Float64Array,
  J: Float64Array | null,
): { ok: boolean; maxResidualMm: number; normSq: number } {
  const n = meta.n;
  if (J) J.fill(0);

  let row = 0;
  let maxResidualMm = 0;
  let normSq = 0;
  const pa: Vec2 = [0, 0];
  const pb: Vec2 = [0, 0];

  for (let i = 0; i < step.distanceConstraints.length; i++) {
    const c = step.distanceConstraints[i]!;
    if (!getJointCoord(c.j1, x, meta, knownJoints, pa)) return { ok: false, maxResidualMm: NaN, normSq: NaN };
    if (!getJointCoord(c.j2, x, meta, knownJoints, pb)) return { ok: false, maxResidualMm: NaN, normSq: NaN };

    const dx = pa[0] - pb[0];
    const dy = pa[1] - pb[1];
    const distSq = dx * dx + dy * dy;
    const dist = Math.sqrt(distSq);
    const lenErr = Math.abs(dist - c.length);
    if (lenErr > maxResidualMm) maxResidualMm = lenErr;

    // Scaled residual: 0.5 * (|pa - pb|^2 - L^2) / L  (units of mm, well-conditioned)
    const invL = c.length > 1e-12 ? 1 / c.length : 1;
    const r = 0.5 * (distSq - c.length * c.length) * invL;
    F[row] = r;
    normSq += r * r;

    if (J) {
      const rowOff = row * n;
      const gx = dx * invL;
      const gy = dy * invL;
      addGradContribution(J, rowOff, c.j1, gx, gy, meta);
      addGradContribution(J, rowOff, c.j2, -gx, -gy, meta);
    }
    row++;
  }

  if (step.sliderConstraints) {
    for (let i = 0; i < step.sliderConstraints.length; i++) {
      const sc = step.sliderConstraints[i]!;
      if (!getJointCoord(sc.joint, x, meta, knownJoints, pa)) {
        return { ok: false, maxResidualMm: NaN, normSq: NaN };
      }
      const nx = -sc.dir[1];
      const ny = sc.dir[0];
      const r = nx * (pa[0] - sc.origin[0]) + ny * (pa[1] - sc.origin[1]);
      const absR = Math.abs(r);
      if (absR > maxResidualMm) maxResidualMm = absR;
      F[row] = r;
      normSq += r * r;
      if (J) {
        addGradContribution(J, row * n, sc.joint, nx, ny, meta);
      }
      row++;
    }
  }

  return { ok: row === n, maxResidualMm, normSq };
}

/**
 * Solve a coupled Assur group (such as a 6-bar triad) with damped Newton-Raphson
 * and an analytic Jacobian. Converges to < 1e-10 mm within 20 iterations.
 */
export function solveNewtonGroup(
  step: NewtonGroupStep,
  knownJoints: Record<string, Vec2>,
  seedJoints?: Record<string, Vec2>,
  options?: NewtonSolveOptions,
): NewtonSolveResult {
  const maxIter = options?.maxIterations ?? 20;
  const tolMm = options?.tolMm ?? 1e-10;
  const maxHalvings = options?.maxLineSearchHalvings ?? 8;

  const meta = buildGroupMeta(step);
  const n = meta.n;
  const eqCount = step.distanceConstraints.length + (step.sliderConstraints?.length ?? 0);
  if (n === 0 || eqCount !== n) {
    return { assembled: false, joints: {}, iterations: 0, maxResidualMm: NaN, detJ: 0 };
  }

  const x = new Float64Array(n);
  const xTry = new Float64Array(n);
  const F = new Float64Array(n);
  const FTry = new Float64Array(n);
  const J = new Float64Array(n * n);
  const JCopy = new Float64Array(n * n);
  const rhs = new Float64Array(n);
  const dx = new Float64Array(n);

  // Initialize from warm-start seed, step initialGuess, or centroid heuristic
  let cx = 0;
  let cy = 0;
  let kCount = 0;
  for (const pt of Object.values(knownJoints)) {
    if (Number.isFinite(pt[0]) && Number.isFinite(pt[1])) {
      cx += pt[0];
      cy += pt[1];
      kCount++;
    }
  }
  if (kCount > 0) {
    cx /= kCount;
    cy /= kCount;
  }

  for (let i = 0; i < meta.m; i++) {
    const id = step.unknownJoints[i]!;
    const seed = seedJoints?.[id] ?? step.initialGuess?.[id];
    if (seed && Number.isFinite(seed[0]) && Number.isFinite(seed[1])) {
      x[2 * i] = seed[0];
      x[2 * i + 1] = seed[1];
    } else {
      const ang = (i + 1) * 1.1;
      x[2 * i] = cx + 40 * Math.cos(ang);
      x[2 * i + 1] = cy + 40 * Math.sin(ang);
    }
  }

  let detJ = 0;
  let iterations = 0;
  let cur = evalResidualAndJacobian(step, meta, x, knownJoints, F, J);
  if (!cur.ok || !Number.isFinite(cur.maxResidualMm)) {
    return { assembled: false, joints: {}, iterations: 0, maxResidualMm: NaN, detJ: 0 };
  }

  while (iterations < maxIter && cur.maxResidualMm > tolMm) {
    iterations++;
    JCopy.set(J);
    for (let i = 0; i < n; i++) rhs[i] = -F[i]!;

    detJ = solveLinearSystem(JCopy, rhs, dx, n);
    if (detJ === 0 || !Number.isFinite(detJ)) {
      return { assembled: false, joints: {}, iterations, maxResidualMm: cur.maxResidualMm, detJ: 0 };
    }

    // Backtracking line search (step-halving if residual grows)
    let alpha = 1.0;
    let accepted = false;
    for (let ls = 0; ls <= maxHalvings; ls++) {
      for (let i = 0; i < n; i++) {
        xTry[i] = x[i]! + alpha * dx[i]!;
      }
      const next = evalResidualAndJacobian(step, meta, xTry, knownJoints, FTry, null);
      if (next.ok && Number.isFinite(next.normSq) && (next.normSq < cur.normSq || next.maxResidualMm <= tolMm)) {
        x.set(xTry);
        cur = evalResidualAndJacobian(step, meta, x, knownJoints, F, J);
        accepted = true;
        break;
      }
      alpha *= 0.5;
    }

    if (!accepted) {
      // Take smallest damped step once if close; otherwise abort
      for (let i = 0; i < n; i++) {
        x[i] = x[i]! + alpha * dx[i]!;
      }
      cur = evalResidualAndJacobian(step, meta, x, knownJoints, F, J);
      if (!cur.ok || !Number.isFinite(cur.maxResidualMm)) {
        return { assembled: false, joints: {}, iterations, maxResidualMm: NaN, detJ };
      }
    }
  }

  if (cur.maxResidualMm > tolMm) {
    return { assembled: false, joints: {}, iterations, maxResidualMm: cur.maxResidualMm, detJ };
  }

  // Compute exact Jacobian determinant at converged solution if not yet computed
  if (iterations === 0) {
    JCopy.set(J);
    rhs.fill(0);
    detJ = solveLinearSystem(JCopy, rhs, dx, n);
  }

  const outJoints: Record<string, Vec2> = {};
  for (let i = 0; i < meta.m; i++) {
    outJoints[step.unknownJoints[i]!] = [x[2 * i]!, x[2 * i + 1]!];
  }
  const tmpPt: Vec2 = [0, 0];
  for (const s of step.substitutedRigidPoints) {
    getJointCoord(s.id, x, meta, knownJoints, tmpPt);
    outJoints[s.id] = [tmpPt[0], tmpPt[1]];
  }

  return {
    assembled: true,
    joints: outJoints,
    iterations,
    maxResidualMm: cur.maxResidualMm,
    detJ,
  };
}

/**
 * Compute exact analytic 1st and 2nd derivatives (d/dq, d²/dq²) for all joints in a NewtonGroupStep
 * by reusing the converged analytic Jacobian J(x).
 */
export function solveNewtonGroupDerivatives(
  step: NewtonGroupStep,
  poseJoints: Record<string, Vec2>,
  knownDerivs: Record<string, JointDerivative>,
  singularityRelTol = 1e-7,
): { singular: boolean; derivs: Record<string, JointDerivative> } {
  const meta = buildGroupMeta(step);
  const n = meta.n;
  const x = new Float64Array(n);
  for (let i = 0; i < meta.m; i++) {
    const pt = poseJoints[step.unknownJoints[i]!];
    if (!pt) return { singular: true, derivs: {} };
    x[2 * i] = pt[0];
    x[2 * i + 1] = pt[1];
  }

  const F = new Float64Array(n);
  const J = new Float64Array(n * n);
  const JCopy = new Float64Array(n * n);
  const rhs = new Float64Array(n);
  const vSol = new Float64Array(n);
  const aSol = new Float64Array(n);

  evalResidualAndJacobian(step, meta, x, poseJoints, F, J);

  // Helper: known (upstream) velocity/acceleration contribution for any joint ID
  const getKnownDeriv = (id: string, outVel: Vec2, outAcc: Vec2) => {
    if (meta.unknownIndex.has(id)) {
      outVel[0] = 0;
      outVel[1] = 0;
      outAcc[0] = 0;
      outAcc[1] = 0;
      return;
    }
    const sub = meta.subById.get(id);
    if (sub) {
      let vx1 = 0, vy1 = 0, ax1 = 0, ay1 = 0;
      let vx2 = 0, vy2 = 0, ax2 = 0, ay2 = 0;
      if (sub.r1Idx < 0) {
        const d1 = knownDerivs[sub.r1Id];
        if (d1) {
          vx1 = d1.vel[0];
          vy1 = d1.vel[1];
          ax1 = d1.acc[0];
          ay1 = d1.acc[1];
        }
      }
      if (sub.r2Idx < 0) {
        const d2 = knownDerivs[sub.r2Id];
        if (d2) {
          vx2 = d2.vel[0];
          vy2 = d2.vel[1];
          ax2 = d2.acc[0];
          ay2 = d2.acc[1];
        }
      }
      outVel[0] = sub.oneMinusAlpha * vx1 + sub.beta * vy1 + sub.alpha * vx2 - sub.beta * vy2;
      outVel[1] = -sub.beta * vx1 + sub.oneMinusAlpha * vy1 + sub.beta * vx2 + sub.alpha * vy2;
      outAcc[0] = sub.oneMinusAlpha * ax1 + sub.beta * ay1 + sub.alpha * ax2 - sub.beta * ay2;
      outAcc[1] = -sub.beta * ax1 + sub.oneMinusAlpha * ay1 + sub.beta * ax2 + sub.alpha * ay2;
      return;
    }
    const kd = knownDerivs[id];
    if (kd) {
      outVel[0] = kd.vel[0];
      outVel[1] = kd.vel[1];
      outAcc[0] = kd.acc[0];
      outAcc[1] = kd.acc[1];
    } else {
      outVel[0] = 0;
      outVel[1] = 0;
      outAcc[0] = 0;
      outAcc[1] = 0;
    }
  };

  // 1st derivative RHS: -(P_a - P_b)/L . (v_a_known - v_b_known)
  const vaK: Vec2 = [0, 0];
  const aaK: Vec2 = [0, 0];
  const vbK: Vec2 = [0, 0];
  const abK: Vec2 = [0, 0];

  let row = 0;
  for (let i = 0; i < step.distanceConstraints.length; i++) {
    const c = step.distanceConstraints[i]!;
    const pa = poseJoints[c.j1]!;
    const pb = poseJoints[c.j2]!;
    const invL = c.length > 1e-12 ? 1 / c.length : 1;
    const gx = (pa[0] - pb[0]) * invL;
    const gy = (pa[1] - pb[1]) * invL;
    getKnownDeriv(c.j1, vaK, aaK);
    getKnownDeriv(c.j2, vbK, abK);
    rhs[row] = -(gx * (vaK[0] - vbK[0]) + gy * (vaK[1] - vbK[1]));
    row++;
  }
  if (step.sliderConstraints) {
    for (let i = 0; i < step.sliderConstraints.length; i++) {
      rhs[row] = 0;
      row++;
    }
  }

  // Scale-invariant singularity check using Frobenius norm of J
  let jFrobSq = 0;
  for (let i = 0; i < n * n; i++) jFrobSq += J[i]! * J[i]!;
  const scaleDet = Math.pow(Math.sqrt(jFrobSq / n), n);

  JCopy.set(J);
  const detJ = solveLinearSystem(JCopy, rhs, vSol, n);
  if (detJ === 0 || !Number.isFinite(detJ) || Math.abs(detJ) <= singularityRelTol * Math.max(scaleDet, 1e-12)) {
    return { singular: true, derivs: {} };
  }

  // Full velocities of all joints (unknown + substituted + known)
  const getFullVel = (id: string, out: Vec2) => {
    const uIdx = meta.unknownIndex.get(id);
    if (uIdx !== undefined) {
      out[0] = vSol[2 * uIdx]!;
      out[1] = vSol[2 * uIdx + 1]!;
      return;
    }
    const sub = meta.subById.get(id);
    if (sub) {
      const vx1 = sub.r1Idx >= 0 ? vSol[2 * sub.r1Idx]! : (knownDerivs[sub.r1Id]?.vel[0] ?? 0);
      const vy1 = sub.r1Idx >= 0 ? vSol[2 * sub.r1Idx + 1]! : (knownDerivs[sub.r1Id]?.vel[1] ?? 0);
      const vx2 = sub.r2Idx >= 0 ? vSol[2 * sub.r2Idx]! : (knownDerivs[sub.r2Id]?.vel[0] ?? 0);
      const vy2 = sub.r2Idx >= 0 ? vSol[2 * sub.r2Idx + 1]! : (knownDerivs[sub.r2Id]?.vel[1] ?? 0);
      out[0] = sub.oneMinusAlpha * vx1 + sub.beta * vy1 + sub.alpha * vx2 - sub.beta * vy2;
      out[1] = -sub.beta * vx1 + sub.oneMinusAlpha * vy1 + sub.beta * vx2 + sub.alpha * vy2;
      return;
    }
    const kd = knownDerivs[id];
    out[0] = kd ? kd.vel[0] : 0;
    out[1] = kd ? kd.vel[1] : 0;
  };

  // 2nd derivative RHS: -[(P_a - P_b).(a_a_known - a_b_known) + |v_a - v_b|^2] / L
  const vaFull: Vec2 = [0, 0];
  const vbFull: Vec2 = [0, 0];
  row = 0;
  for (let i = 0; i < step.distanceConstraints.length; i++) {
    const c = step.distanceConstraints[i]!;
    const pa = poseJoints[c.j1]!;
    const pb = poseJoints[c.j2]!;
    const invL = c.length > 1e-12 ? 1 / c.length : 1;
    const gx = (pa[0] - pb[0]) * invL;
    const gy = (pa[1] - pb[1]) * invL;
    getKnownDeriv(c.j1, vaK, aaK);
    getKnownDeriv(c.j2, vbK, abK);
    getFullVel(c.j1, vaFull);
    getFullVel(c.j2, vbFull);
    const dvx = vaFull[0] - vbFull[0];
    const dvy = vaFull[1] - vbFull[1];
    rhs[row] = -(gx * (aaK[0] - abK[0]) + gy * (aaK[1] - abK[1]) + (dvx * dvx + dvy * dvy) * invL);
    row++;
  }
  if (step.sliderConstraints) {
    for (let i = 0; i < step.sliderConstraints.length; i++) {
      rhs[row] = 0;
      row++;
    }
  }

  JCopy.set(J);
  const detJ2 = solveLinearSystem(JCopy, rhs, aSol, n);
  if (detJ2 === 0 || !Number.isFinite(detJ2)) {
    return { singular: true, derivs: {} };
  }

  const derivs: Record<string, JointDerivative> = {};
  for (let i = 0; i < meta.m; i++) {
    derivs[step.unknownJoints[i]!] = {
      vel: [vSol[2 * i]!, vSol[2 * i + 1]!],
      acc: [aSol[2 * i]!, aSol[2 * i + 1]!],
    };
  }
  for (const sub of meta.subs) {
    const vx1 = sub.r1Idx >= 0 ? vSol[2 * sub.r1Idx]! : (knownDerivs[sub.r1Id]?.vel[0] ?? 0);
    const vy1 = sub.r1Idx >= 0 ? vSol[2 * sub.r1Idx + 1]! : (knownDerivs[sub.r1Id]?.vel[1] ?? 0);
    const vx2 = sub.r2Idx >= 0 ? vSol[2 * sub.r2Idx]! : (knownDerivs[sub.r2Id]?.vel[0] ?? 0);
    const vy2 = sub.r2Idx >= 0 ? vSol[2 * sub.r2Idx + 1]! : (knownDerivs[sub.r2Id]?.vel[1] ?? 0);
    const ax1 = sub.r1Idx >= 0 ? aSol[2 * sub.r1Idx]! : (knownDerivs[sub.r1Id]?.acc[0] ?? 0);
    const ay1 = sub.r1Idx >= 0 ? aSol[2 * sub.r1Idx + 1]! : (knownDerivs[sub.r1Id]?.acc[1] ?? 0);
    const ax2 = sub.r2Idx >= 0 ? aSol[2 * sub.r2Idx]! : (knownDerivs[sub.r2Id]?.acc[0] ?? 0);
    const ay2 = sub.r2Idx >= 0 ? aSol[2 * sub.r2Idx + 1]! : (knownDerivs[sub.r2Id]?.acc[1] ?? 0);
    derivs[sub.id] = {
      vel: [
        sub.oneMinusAlpha * vx1 + sub.beta * vy1 + sub.alpha * vx2 - sub.beta * vy2,
        -sub.beta * vx1 + sub.oneMinusAlpha * vy1 + sub.beta * vx2 + sub.alpha * vy2,
      ],
      acc: [
        sub.oneMinusAlpha * ax1 + sub.beta * ay1 + sub.alpha * ax2 - sub.beta * ay2,
        -sub.beta * ax1 + sub.oneMinusAlpha * ay1 + sub.beta * ax2 + sub.alpha * ay2,
      ],
    };
  }

  return { singular: false, derivs };
}

/**
 * Deterministic multi-start Newton search at a fixed input value `inputVal` to discover
 * all distinct assembly modes (up to 6 for a 6-bar triad) for a compiled SolvePlan.
 */
export function findOtherAssemblies(
  plan: SolvePlan,
  inputVal: number,
  currentJoints?: Record<string, Vec2>,
  options?: { numStarts?: number; dedupeTolMm?: number },
): AssemblyModeInfo[] {
  const numStarts = options?.numStarts ?? 36;
  const dedupeTolMm = options?.dedupeTolMm ?? 1e-2;

  // Compute upstream known joints before the first Newton step
  const baseJoints: Record<string, Vec2> = {};
  for (const [id, pt] of Object.entries(plan.groundJoints)) {
    baseJoints[id] = [pt[0], pt[1]];
  }

  let newtonStepIdx = -1;
  for (let i = 0; i < plan.steps.length; i++) {
    const step = plan.steps[i]!;
    if (step.kind === 'newton') {
      newtonStepIdx = i;
      break;
    }
    if (step.kind === 'crank') {
      const piv = baseJoints[step.pivot];
      if (!piv) return [];
      baseJoints[step.out] = solveCrank(piv, step.length, inputVal);
    } else if (step.kind === 'actuator') {
      const p1 = baseJoints[step.basePivot];
      const p2 = baseJoints[step.armPivot];
      if (!p1 || !p2) return [];
      const r = solveRRDyad(p1[0], p1[1], p2[0], p2[1], inputVal, step.armLength, step.branch);
      if (!r.assembled) return [];
      baseJoints[step.out] = [r.x, r.y];
    } else if (step.kind === 'dyad') {
      const p1 = baseJoints[step.j1];
      const p2 = baseJoints[step.j2];
      if (!p1 || !p2) return [];
      const r = solveRRDyad(p1[0], p1[1], p2[0], p2[1], step.L1, step.L2, step.branch);
      if (!r.assembled) return [];
      baseJoints[step.out] = [r.x, r.y];
    } else if (step.kind === 'rrp') {
      const p1 = baseJoints[step.j1];
      if (!p1) return [];
      const r = solveRRPDyad(
        p1[0],
        p1[1],
        step.guideOrigin[0],
        step.guideOrigin[1],
        step.guideDir[0],
        step.guideDir[1],
        step.L1,
        step.branch,
      );
      if (!r.assembled) return [];
      baseJoints[step.out] = [r.x, r.y];
    } else if (step.kind === 'rpr') {
      const p1 = baseJoints[step.j1];
      const p2 = baseJoints[step.j2];
      if (!p1 || !p2) return [];
      const r = solveRPRDyad(p1[0], p1[1], p2[0], p2[1], step.offset);
      if (!r.assembled) return [];
      baseJoints[step.out] = [r.x, r.y];
    } else if (step.kind === 'prr') {
      const p1 = baseJoints[step.j1];
      const gj1 = baseJoints[step.guideJ1];
      const gj2 = baseJoints[step.guideJ2];
      if (!p1 || !gj1 || !gj2) return [];
      const r = solvePRRDyad(
        p1[0],
        p1[1],
        gj1[0],
        gj1[1],
        gj2[0],
        gj2[1],
        step.localOrigin[0],
        step.localOrigin[1],
        step.localAngleRad,
        step.L1,
        step.branch,
      );
      if (!r.assembled) return [];
      baseJoints[step.out] = [r.x, r.y];
    } else if (step.kind === 'rigid') {
      const p1 = baseJoints[step.j1];
      const p2 = baseJoints[step.j2];
      if (!p1 || !p2) return [];
      baseJoints[step.out] = solveRigidPoint(p1[0], p1[1], p2[0], p2[1], step.u, step.v);
    }
  }

  if (newtonStepIdx < 0) return [];
  const newtonStep = plan.steps[newtonStepIdx]! as NewtonGroupStep;

  // Estimate mechanism spatial scale from ground/known joints and constraint lengths
  let cx = 0;
  let cy = 0;
  let cnt = 0;
  for (const pt of Object.values(baseJoints)) {
    cx += pt[0];
    cy += pt[1];
    cnt++;
  }
  if (cnt > 0) {
    cx /= cnt;
    cy /= cnt;
  }
  let maxLen = 50;
  for (const c of newtonStep.distanceConstraints) {
    if (c.length > maxLen) maxLen = c.length;
  }

  // Deterministic LCG PRNG for reproducible multi-start guesses
  let rngState = 0x517cc1b7;
  const nextRand = (): number => {
    rngState = (Math.imul(rngState, 1664525) + 1013904223) >>> 0;
    return rngState / 4294967296;
  };

  const seeds: Array<Record<string, Vec2>> = [];
  if (currentJoints) {
    seeds.push(currentJoints);
    // Reflections of current joints across horizontal/vertical axes through centroid
    const reflY: Record<string, Vec2> = {};
    const reflX: Record<string, Vec2> = {};
    const reflXY: Record<string, Vec2> = {};
    for (const id of newtonStep.unknownJoints) {
      const pt = currentJoints[id];
      if (pt) {
        reflY[id] = [pt[0], 2 * cy - pt[1]];
        reflX[id] = [2 * cx - pt[0], pt[1]];
        reflXY[id] = [2 * cx - pt[0], 2 * cy - pt[1]];
      }
    }
    seeds.push(reflY, reflX, reflXY);
  }
  if (newtonStep.initialGuess) {
    seeds.push(newtonStep.initialGuess);
  }

  for (let s = 0; s < numStarts; s++) {
    const guess: Record<string, Vec2> = {};
    for (let j = 0; j < newtonStep.unknownJoints.length; j++) {
      const id = newtonStep.unknownJoints[j]!;
      const ang = nextRand() * Math.PI * 2;
      const rad = (0.3 + 1.5 * nextRand()) * maxLen;
      guess[id] = [cx + rad * Math.cos(ang), cy + rad * Math.sin(ang)];
    }
    seeds.push(guess);
  }

  const found: AssemblyModeInfo[] = [];
  const completeRemaining = (jointsMap: Record<string, Vec2>): boolean => {
    for (let i = newtonStepIdx + 1; i < plan.steps.length; i++) {
      const step = plan.steps[i]!;
      if (step.kind === 'rigid') {
        const p1 = jointsMap[step.j1];
        const p2 = jointsMap[step.j2];
        if (!p1 || !p2) return false;
        jointsMap[step.out] = solveRigidPoint(p1[0], p1[1], p2[0], p2[1], step.u, step.v);
      } else if (step.kind === 'dyad') {
        const p1 = jointsMap[step.j1];
        const p2 = jointsMap[step.j2];
        if (!p1 || !p2) return false;
        const r = solveRRDyad(p1[0], p1[1], p2[0], p2[1], step.L1, step.L2, step.branch);
        if (!r.assembled) return false;
        jointsMap[step.out] = [r.x, r.y];
      } else if (step.kind === 'newton') {
        const nr = solveNewtonGroup(step, jointsMap, currentJoints);
        if (!nr.assembled) return false;
        Object.assign(jointsMap, nr.joints);
      }
    }
    return true;
  };

  for (const seed of seeds) {
    const res = solveNewtonGroup(newtonStep, baseJoints, seed, { maxIterations: 30, tolMm: 1e-10 });
    if (!res.assembled) continue;

    // Deduplicate against already found assemblies using unknown joint coordinates
    let isDup = false;
    for (const prev of found) {
      let maxDiff = 0;
      for (const id of newtonStep.unknownJoints) {
        const a = res.joints[id]!;
        const b = prev.joints[id]!;
        const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (d > maxDiff) maxDiff = d;
      }
      if (maxDiff < dedupeTolMm) {
        isDup = true;
        break;
      }
    }
    if (isDup) continue;

    const fullJoints: Record<string, Vec2> = { ...baseJoints, ...res.joints };
    if (!completeRemaining(fullJoints)) continue;

    found.push({
      id: found.length,
      joints: fullJoints,
      maxResidualMm: res.maxResidualMm,
      detJ: res.detJ,
      detJSign: res.detJ > 1e-12 ? 1 : res.detJ < -1e-12 ? -1 : 0,
    });
    if (found.length >= 8) break;
  }

  return found;
}
