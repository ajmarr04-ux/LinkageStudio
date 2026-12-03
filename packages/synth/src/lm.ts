import {
  degToRad,
  evaluateClosedCurveError,
  evaluateOpenCurveError,
  evaluateTimedCurveError,
  radToDeg,
  resampleFloat64CurveArcLength,
  solveFourBarPointFast,
  solveMechanismPose,
  solveStephenson3PointFast,
  solveWatt2PointFast,
  sweepFourBarFast,
  sweepMechanism,
  sweepStephenson3Fast,
  sweepWatt2Fast,
  type Branch,
  type FastFourBarSweepOut,
} from '@linkage-studio/core';
import { vectorToMechanism } from './constraints.js';
import {
  copyFitness,
  createEmptyFitness,
  isBetterDeb,
  MechanismEvaluator,
  type FitnessResult,
} from './fitness.js';
import { isIterativeMechanismType, type SearchBounds } from './types.js';

/**
 * Solve small n x n linear system A x = b via Gaussian elimination with partial pivoting.
 * Mutates A (row-major flat Float64Array) and b. Returns true on success.
 */
function solveLinearSystem(A: Float64Array, b: Float64Array, n: number, out: Float64Array): boolean {
  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(A[col * n + col]!);
    for (let row = col + 1; row < n; row++) {
      const v = Math.abs(A[row * n + col]!);
      if (v > maxVal) {
        maxVal = v;
        pivotRow = row;
      }
    }
    if (maxVal < 1e-14 || !Number.isFinite(maxVal)) return false;

    if (pivotRow !== col) {
      for (let k = col; k < n; k++) {
        const tmp = A[col * n + k]!;
        A[col * n + k] = A[pivotRow * n + k]!;
        A[pivotRow * n + k] = tmp;
      }
      const tb = b[col]!;
      b[col] = b[pivotRow]!;
      b[pivotRow] = tb;
    }

    const diag = A[col * n + col]!;
    for (let row = col + 1; row < n; row++) {
      const factor = A[row * n + col]! / diag;
      if (factor === 0) continue;
      for (let k = col + 1; k < n; k++) {
        A[row * n + k] = A[row * n + k]! - factor * A[col * n + k]!;
      }
      b[row] = b[row]! - factor * b[col]!;
    }
  }

  for (let row = n - 1; row >= 0; row--) {
    let sum = b[row]!;
    for (let k = row + 1; k < n; k++) {
      sum -= A[row * n + k]! * out[k]!;
    }
    const val = sum / A[row * n + row]!;
    if (!Number.isFinite(val)) return false;
    out[row] = val;
  }
  return true;
}

interface ResidualAnchor {
  shift: number;
  spanSteps: number;
  reversed: boolean;
  theta0Rad: number;
  dirSign: 1 | -1;
}

function sweepVector(
  v: Float64Array,
  branches: readonly Branch[],
  evaluator: MechanismEvaluator,
  sweepOut: FastFourBarSweepOut,
): boolean {
  const sc = evaluator.scratch;
  const b1: Branch = branches[0] ?? 1;
  const b2: Branch = branches[1] ?? 1;
  if (evaluator.mechanismType === 'fourbar') {
    return sweepFourBarFast(
      v[0]!, v[1]!, v[2]!, v[3]!, v[4]!, v[5]!, v[6]!, v[7]!, v[8]!, b1,
      sc.sweepCount, sc.sweepPx, sc.sweepPy, sweepOut, true,
    );
  }
  if (evaluator.mechanismType === 'watt2') {
    return sweepWatt2Fast(
      v[0]!, v[1]!, v[2]!, v[3]!, v[4]!, v[5]!, v[6]!, v[7]!, v[8]!,
      v[9]!, v[10]!, v[11]!, v[12]!, v[13]!, v[14]!, b1, b2,
      sc.sweepCount, sc.sweepPx, sc.sweepPy, sweepOut, true,
    );
  }
  if (evaluator.mechanismType === 'stephenson3') {
    return sweepStephenson3Fast(
      v[0]!, v[1]!, v[2]!, v[3]!, v[4]!, v[5]!, v[6]!, v[7]!, v[8]!,
      v[9]!, v[10]!, v[11]!, v[12]!, v[13]!, v[14]!, b1, b2,
      sc.sweepCount, sc.sweepPx, sc.sweepPy, sweepOut, true,
    );
  }
  const mech = vectorToMechanism(evaluator.mechanismType, v, branches, 0);
  const sw = sweepMechanism(mech, { numSamples: sc.sweepCount });
  let assembledCount = 0;
  for (let i = 0; i < sc.sweepCount; i++) {
    if (sw.assembled[i] === 1) assembledCount++;
  }
  if (evaluator.constraints.fullRotation && assembledCount < sc.sweepCount) {
    sweepOut.assembled = false;
    sweepOut.assembledCount = assembledCount;
    return false;
  }
  if (assembledCount < Math.max(8, Math.floor(sc.sweepCount * 0.5))) {
    sweepOut.assembled = false;
    sweepOut.assembledCount = assembledCount;
    return false;
  }
  let minMu = Math.PI;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let lastPx = 0;
  let lastPy = 0;
  for (let i = 0; i < sc.sweepCount; i++) {
    if (sw.assembled[i] === 1) {
      lastPx = sw.px[i]!;
      lastPy = sw.py[i]!;
      sc.sweepPx[i] = lastPx;
      sc.sweepPy[i] = lastPy;
      if (lastPx < minX) minX = lastPx;
      if (lastPx > maxX) maxX = lastPx;
      if (lastPy < minY) minY = lastPy;
      if (lastPy > maxY) maxY = lastPy;
      for (let mIdx = 0; mIdx < sw.mu.length; mIdx++) {
        const mu = sw.mu[mIdx]![i]!;
        if (Number.isFinite(mu) && mu < minMu) minMu = mu;
      }
    } else {
      sc.sweepPx[i] = lastPx;
      sc.sweepPy[i] = lastPy;
    }
  }
  sweepOut.assembled = true;
  sweepOut.assembledCount = assembledCount;
  sweepOut.minMu = Number.isFinite(minMu) ? minMu : Math.PI * 0.5;
  sweepOut.minX = minX;
  sweepOut.maxX = maxX;
  sweepOut.minY = minY;
  sweepOut.maxY = maxY;
  return true;
}

function computeResiduals(
  v: Float64Array,
  branches: readonly Branch[],
  evaluator: MechanismEvaluator,
  outRes: Float64Array,
  sweepOut: FastFourBarSweepOut,
  ptScratch: Float64Array,
  fixedAnchor?: ResidualAnchor,
): { ok: boolean; anchor: ResidualAnchor } {
  const sc = evaluator.scratch;
  const target = evaluator.target;
  const n = target.n;
  const c = evaluator.constraints;

  const ok = sweepVector(v, branches, evaluator, sweepOut);
  const emptyAnchor: ResidualAnchor = {
    shift: 0,
    spanSteps: 1,
    reversed: false,
    theta0Rad: 0,
    dirSign: 1,
  };
  if (!ok) return { ok: false, anchor: emptyAnchor };

  let rIdx = 0;
  let shift = fixedAnchor?.shift ?? 0;
  let spanSteps = fixedAnchor?.spanSteps ?? 1;
  let reversed = fixedAnchor?.reversed ?? false;
  let theta0Rad = fixedAnchor?.theta0Rad ?? 0;
  let dirSign: 1 | -1 = fixedAnchor?.dirSign ?? 1;

  // 1. Path residuals (closed or open)
  if (evaluator.hasPath) {
    const invSqrtN = 1 / Math.sqrt(n);
    if (target.closed) {
      resampleFloat64CurveArcLength(
        sc.sweepPx, sc.sweepPy, sc.sweepCount, n, true, sc.resX, sc.resY, sc.cumLen,
      );
      const err = evaluateClosedCurveError(
        sc.resX, sc.resY, target, evaluator.placement, sc, false, c.crankDirection,
      );
      shift = fixedAnchor?.shift ?? err.shift;
      reversed = fixedAnchor?.reversed ?? err.reversed;
      const cosR = Math.cos(err.rotRad) * err.scale;
      const sinR = Math.sin(err.rotRad) * err.scale;
      const tx = err.tx;
      const ty = err.ty;
      for (let k = 0; k < n; k++) {
        const idxShifted = (k + shift) % n;
        const srcIdx = reversed ? (idxShifted === 0 ? 0 : n - idxShifted) : idxShifted;
        const wx = sc.resX[srcIdx]!;
        const wy = sc.resY[srcIdx]!;
        const px = tx + cosR * wx - sinR * wy;
        const py = ty + sinR * wx + cosR * wy;
        outRes[rIdx++] = (px - target.x[k]!) * invSqrtN;
        outRes[rIdx++] = (py - target.y[k]!) * invSqrtN;
      }
    } else {
      const K = 128;
      const err = evaluateOpenCurveError(
        sc.sweepPx, sc.sweepPy, sc.sweepCount, target, evaluator.placement, sc, false, c.crankDirection,
      );
      shift = fixedAnchor?.shift ?? err.startIdx;
      spanSteps = fixedAnchor?.spanSteps ?? err.spanSteps;
      reversed = fixedAnchor?.reversed ?? err.reversed;
      const candX = sc.wRe;
      const candY = sc.wIm;
      const step = spanSteps / Math.max(1, n - 1);
      const dSign = reversed ? -1 : 1;
      const cosR = Math.cos(err.rotRad) * err.scale;
      const sinR = Math.sin(err.rotRad) * err.scale;
      const tx = err.tx;
      const ty = err.ty;
      for (let k = 0; k < n; k++) {
        const f = shift + dSign * k * step;
        let i0 = Math.floor(f);
        const frac = f - i0;
        i0 = ((i0 % K) + K) % K;
        const i1 = (i0 + 1) % K;
        const wx = candX[i0]! + frac * (candX[i1]! - candX[i0]!);
        const wy = candY[i0]! + frac * (candY[i1]! - candY[i0]!);
        const px = tx + cosR * wx - sinR * wy;
        const py = ty + sinR * wx + cosR * wy;
        outRes[rIdx++] = (px - target.x[k]!) * invSqrtN;
        outRes[rIdx++] = (py - target.y[k]!) * invSqrtN;
      }
    }
  }

  // 2. Timed pin residuals
  if (evaluator.timedPins.length > 0) {
    const b1: Branch = branches[0] ?? 1;
    const b2: Branch = branches[1] ?? 1;
    const solvePt = (th: number, ptOut: Float64Array): boolean => {
      if (evaluator.mechanismType === 'fourbar') {
        return solveFourBarPointFast(v[0]!, v[1]!, v[2]!, v[3]!, v[4]!, v[5]!, v[6]!, v[7]!, v[8]!, b1, th, ptOut);
      }
      if (evaluator.mechanismType === 'watt2') {
        return solveWatt2PointFast(
          v[0]!, v[1]!, v[2]!, v[3]!, v[4]!, v[5]!, v[6]!, v[7]!, v[8]!,
          v[9]!, v[10]!, v[11]!, v[12]!, v[13]!, v[14]!, b1, b2, th, ptOut,
        );
      }
      if (evaluator.mechanismType === 'stephenson3') {
        return solveStephenson3PointFast(
          v[0]!, v[1]!, v[2]!, v[3]!, v[4]!, v[5]!, v[6]!, v[7]!, v[8]!,
          v[9]!, v[10]!, v[11]!, v[12]!, v[13]!, v[14]!, b1, b2, th, ptOut,
        );
      }
      const mech = vectorToMechanism(evaluator.mechanismType, v, branches, 0);
      const pose = solveMechanismPose(mech, th);
      if (!pose.assembled) return false;
      const pt = pose.joints.P ?? pose.joints.S;
      if (!pt) return false;
      ptOut[0] = pt[0];
      ptOut[1] = pt[1];
      return true;
    };

    if (!fixedAnchor) {
      const tRes = evaluateTimedCurveError(
        evaluator.timedPins,
        solvePt,
        c.crankDirection,
        c.lockTheta0,
        degToRad(c.theta0Deg),
        c.timingToleranceMm,
        ptScratch,
      );
      if (!tRes.assembled) return { ok: false, anchor: emptyAnchor };
      theta0Rad = tRes.theta0Rad;
      dirSign = tRes.dirSign;
    }

    const mPins = evaluator.timedPins.length;
    const wPin = (evaluator.hasPath ? 1.5 : 1.0) / Math.sqrt(mPins);
    for (let i = 0; i < mPins; i++) {
      const pin = evaluator.timedPins[i]!;
      if (!solvePt(theta0Rad + dirSign * pin.thetaRad, ptScratch)) {
        return { ok: false, anchor: emptyAnchor };
      }
      outRes[rIdx++] = (ptScratch[0]! - pin.x) * wPin;
      outRes[rIdx++] = (ptScratch[1]! - pin.y) * wPin;
    }
  }

  // 3. Soft penalty residuals (length ratio & min transmission angle)
  let ratio = 1;
  const mt = evaluator.mechanismType;
  if (mt === 'fourbar') {
    const d1 = Math.hypot(v[2]! - v[0]!, v[3]! - v[1]!);
    const sLen = Math.min(d1, v[4]!, v[5]!, v[6]!);
    const lLen = Math.max(d1, v[4]!, v[5]!, v[6]!);
    ratio = lLen / Math.max(sLen, 1e-6);
  } else if (mt === 'watt2' || mt === 'watt2Ternary' || mt === 'stephenson3' || mt === 'stephenson3B') {
    const d1 = Math.hypot(v[2]! - v[0]!, v[3]! - v[1]!);
    const d46 = Math.hypot(v[4]! - v[2]!, v[5]! - v[3]!);
    const d26 = Math.hypot(v[4]! - v[0]!, v[5]! - v[1]!);
    const sLen = Math.min(d1, v[6]!, v[7]!, v[8]!, v[11]!, v[12]!);
    const lLen = Math.max(d1, v[6]!, v[7]!, v[8]!, v[11]!, v[12]!, d46, d26);
    ratio = lLen / Math.max(sLen, 1e-6);
  } else if (mt === 'watt1' || mt === 'watt1Ternary' || mt === 'stephenson1' || mt === 'stephenson2A' || mt === 'stephenson2B') {
    const d1 = Math.hypot(v[2]! - v[0]!, v[3]! - v[1]!);
    const sLen = Math.min(d1, v[4]!, v[5]!, v[6]!, v[11]!, v[12]!);
    const lLen = Math.max(d1, v[4]!, v[5]!, v[6]!, v[11]!, v[12]!);
    ratio = lLen / Math.max(sLen, 1e-6);
  }
  const scaleRef = target.diagonal * 0.01;

  outRes[rIdx++] =
    ratio > c.maxLengthRatio ? scaleRef * 0.5 * (ratio - c.maxLengthRatio) : 0;

  const minMuDeg = radToDeg(sweepOut.minMu);
  outRes[rIdx++] =
    minMuDeg < c.minTransmissionAngleDeg
      ? scaleRef * 0.25 * (c.minTransmissionAngleDeg - minMuDeg)
      : 0;

  return {
    ok: true,
    anchor: { shift, spanSteps, reversed, theta0Rad, dirSign },
  };
}

export interface LMOptions {
  maxIterations?: number;
}

/**
 * Stage 3 — Levenberg-Marquardt local refinement for 4-bar, Watt II, or Stephenson III.
 * Uses finite-difference Jacobian, skips locked dimensions (fixed pivots), projects steps
 * back into bounds, and reverts to the last feasible point if a step violates hard constraints.
 */
export function polishMechanismLM(
  startVec: Float64Array,
  branches: readonly Branch[],
  bounds: SearchBounds,
  evaluator: MechanismEvaluator,
  options: LMOptions = {},
): { vector: Float64Array; branches: Branch[]; fitness: FitnessResult } {
  const requestedIter = options.maxIterations ?? 28;
  const maxIter = isIterativeMechanismType(evaluator.mechanismType)
    ? Math.min(requestedIter, 5)
    : requestedIter;
  const dim = evaluator.dim;
  const mPath = evaluator.hasPath ? 2 * evaluator.target.n : 0;
  const mTimed = 2 * evaluator.timedPins.length;
  const m = mPath + mTimed + 2;

  const x = new Float64Array(startVec);
  const bestX = new Float64Array(startVec);
  const branchCopy: Branch[] = [...branches];
  const bestFit = createEmptyFitness();
  evaluator.evaluate(x, branchCopy, bestFit);

  if (m <= 2) {
    return { vector: bestX, branches: branchCopy, fitness: bestFit };
  }

  const curFit = createEmptyFitness();
  copyFitness(bestFit, curFit);

  const r0 = new Float64Array(m);
  const rPert = new Float64Array(m);
  const J = new Float64Array(m * dim);
  const JTJ = new Float64Array(dim * dim);
  const A = new Float64Array(dim * dim);
  const JTr = new Float64Array(dim);
  const rhs = new Float64Array(dim);
  const step = new Float64Array(dim);
  const candX = new Float64Array(dim);
  const candFit = createEmptyFitness();
  const ptScratch = new Float64Array(2);

  const sweepOut: FastFourBarSweepOut = {
    assembled: false,
    assembledCount: 0,
    minMu: 0,
    minX: 0,
    maxX: 0,
    minY: 0,
    maxY: 0,
  };

  let lambda = 1e-2;
  const scaleStep = Math.max(evaluator.target.diagonal * 1e-5, 1e-4);

  for (let iter = 0; iter < maxIter; iter++) {
    const baseRes = computeResiduals(x, branchCopy, evaluator, r0, sweepOut, ptScratch);
    if (!baseRes.ok) break;

    let jacOk = true;
    for (let j = 0; j < dim; j++) {
      const orig = x[j]!;
      const hi = bounds.max[j]!;
      const lo = bounds.min[j]!;
      if (hi - lo < 1e-9) {
        for (let i = 0; i < m; i++) J[i * dim + j] = 0;
        continue;
      }

      const eps = Math.max(scaleStep, Math.abs(orig) * 1e-5);
      let delta = eps;
      if (orig + delta > hi) delta = -eps;
      if (orig + delta < lo) delta = (hi - lo) * 1e-5;
      if (Math.abs(delta) < 1e-9) {
        for (let i = 0; i < m; i++) J[i * dim + j] = 0;
        continue;
      }

      x[j] = orig + delta;
      const pRes = computeResiduals(
        x, branchCopy, evaluator, rPert, sweepOut, ptScratch, baseRes.anchor,
      );
      x[j] = orig;

      if (!pRes.ok) {
        x[j] = Math.max(lo, Math.min(hi, orig - delta));
        const actualDelta = x[j]! - orig;
        const pRes2 =
          Math.abs(actualDelta) > 1e-9
            ? computeResiduals(x, branchCopy, evaluator, rPert, sweepOut, ptScratch, baseRes.anchor)
            : { ok: false, anchor: baseRes.anchor };
        x[j] = orig;
        if (!pRes2.ok) {
          jacOk = false;
          break;
        }
        const invD = 1 / actualDelta;
        for (let i = 0; i < m; i++) {
          J[i * dim + j] = (rPert[i]! - r0[i]!) * invD;
        }
      } else {
        const invD = 1 / delta;
        for (let i = 0; i < m; i++) {
          J[i * dim + j] = (rPert[i]! - r0[i]!) * invD;
        }
      }
    }
    if (!jacOk) break;

    JTJ.fill(0);
    JTr.fill(0);
    for (let i = 0; i < m; i++) {
      const ri = r0[i]!;
      const rowOff = i * dim;
      for (let a = 0; a < dim; a++) {
        const jia = J[rowOff + a]!;
        JTr[a] = JTr[a]! - jia * ri;
        for (let b = a; b < dim; b++) {
          JTJ[a * dim + b] = JTJ[a * dim + b]! + jia * J[rowOff + b]!;
        }
      }
    }
    for (let a = 0; a < dim; a++) {
      for (let b = 0; b < a; b++) {
        JTJ[a * dim + b] = JTJ[b * dim + a]!;
      }
    }

    let accepted = false;
    for (let retry = 0; retry < 6; retry++) {
      A.set(JTJ);
      rhs.set(JTr);
      for (let a = 0; a < dim; a++) {
        const diag = Math.max(A[a * dim + a]!, 1e-6);
        A[a * dim + a] = A[a * dim + a]! + lambda * diag;
      }

      if (!solveLinearSystem(A, rhs, dim, step)) {
        lambda *= 10;
        continue;
      }

      let stepNorm = 0;
      for (let j = 0; j < dim; j++) {
        const lo = bounds.min[j]!;
        const hi = bounds.max[j]!;
        const clamped = lo === hi ? lo : Math.max(lo, Math.min(hi, x[j]! + step[j]!));
        candX[j] = clamped;
        const d = clamped - x[j]!;
        stepNorm += d * d;
      }

      if (stepNorm < 1e-12) {
        accepted = false;
        break;
      }

      evaluator.evaluate(candX, branchCopy, candFit);
      const allowed = curFit.feasible
        ? candFit.feasible && isBetterDeb(candFit, curFit)
        : isBetterDeb(candFit, curFit);
      if (allowed) {
        x.set(candX);
        copyFitness(candFit, curFit);
        if (isBetterDeb(curFit, bestFit)) {
          bestX.set(x);
          copyFitness(curFit, bestFit);
        }
        lambda = Math.max(1e-6, lambda * 0.35);
        accepted = true;
        break;
      }

      lambda = Math.min(1e6, lambda * 5);
    }

    if (!accepted && lambda >= 1e5) break;
  }

  return { vector: bestX, branches: branchCopy, fitness: bestFit };
}

/**
 * Backward-compatible 4-bar LM polish wrapper.
 */
export function polishFourBarLM(
  startVec: Float64Array,
  branch: Branch,
  bounds: SearchBounds,
  evaluator: MechanismEvaluator,
  options: LMOptions = {},
): { vector: Float64Array; branch: Branch; fitness: FitnessResult } {
  const res = polishMechanismLM(startVec, [branch], bounds, evaluator, options);
  return { vector: res.vector, branch: res.branches[0] ?? 1, fitness: res.fitness };
}
