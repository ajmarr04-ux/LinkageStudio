import {
  evaluateClosedCurveError,
  radToDeg,
  resampleFloat64CurveArcLength,
  sweepFourBarFast,
  type Branch,
  type FastFourBarSweepOut,
} from '@linkage-studio/core';
import { FOURBAR_DIM } from './constraints.js';
import {
  copyFitness,
  createEmptyFitness,
  FourBarEvaluator,
  isBetterDeb,
  type FitnessResult,
} from './fitness.js';
import type { SearchBounds } from './types.js';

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

/**
 * Compute residual vector r (length 2*N + 2) for a 4-bar parameter vector:
 * - r[0..2N-1]: (alignedPx_k - targetX_k, alignedPy_k - targetY_k) / sqrt(N)
 * - r[2N]: soft length-ratio excess residual
 * - r[2N+1]: soft min transmission-angle deficit residual
 */
function computeResiduals(
  v: Float64Array,
  branch: Branch,
  evaluator: FourBarEvaluator,
  outRes: Float64Array,
  sweepOut: FastFourBarSweepOut,
  fixedShift?: number,
  fixedReversed?: boolean,
): { ok: boolean; shift: number; reversed: boolean } {
  const sc = evaluator.scratch;
  const target = evaluator.target;
  const n = target.n;

  const ok = sweepFourBarFast(
    v[0]!,
    v[1]!,
    v[2]!,
    v[3]!,
    v[4]!,
    v[5]!,
    v[6]!,
    v[7]!,
    v[8]!,
    branch,
    sc.sweepCount,
    sc.sweepPx,
    sc.sweepPy,
    sweepOut,
    true,
  );
  if (!ok) return { ok: false, shift: 0, reversed: false };

  resampleFloat64CurveArcLength(
    sc.sweepPx,
    sc.sweepPy,
    sc.sweepCount,
    n,
    true,
    sc.resX,
    sc.resY,
    sc.cumLen,
  );

  const err = evaluateClosedCurveError(sc.resX, sc.resY, target, evaluator.placement, sc, false);
  const shift = fixedShift ?? err.shift;
  const reversed = fixedReversed ?? err.reversed;
  const cosR = Math.cos(err.rotRad) * err.scale;
  const sinR = Math.sin(err.rotRad) * err.scale;
  const tx = err.tx;
  const ty = err.ty;
  const invSqrtN = 1 / Math.sqrt(n);

  for (let k = 0; k < n; k++) {
    const idxShifted = (k + shift) % n;
    const srcIdx = reversed ? (idxShifted === 0 ? 0 : n - idxShifted) : idxShifted;
    const wx = sc.resX[srcIdx]!;
    const wy = sc.resY[srcIdx]!;
    const px = tx + cosR * wx - sinR * wy;
    const py = ty + sinR * wx + cosR * wy;
    outRes[2 * k] = (px - target.x[k]!) * invSqrtN;
    outRes[2 * k + 1] = (py - target.y[k]!) * invSqrtN;
  }

  // Soft penalty residuals
  const d = Math.hypot(v[2]! - v[0]!, v[3]! - v[1]!);
  const sLen = Math.min(d, v[4]!, v[5]!, v[6]!);
  const lLen = Math.max(d, v[4]!, v[5]!, v[6]!);
  const ratio = lLen / Math.max(sLen, 1e-6);
  const scaleRef = target.diagonal * 0.01;

  outRes[2 * n] =
    ratio > evaluator.constraints.maxLengthRatio
      ? scaleRef * 0.5 * (ratio - evaluator.constraints.maxLengthRatio)
      : 0;

  const minMuDeg = radToDeg(sweepOut.minMu);
  outRes[2 * n + 1] =
    minMuDeg < evaluator.constraints.minTransmissionAngleDeg
      ? scaleRef * 0.25 * (evaluator.constraints.minTransmissionAngleDeg - minMuDeg)
      : 0;

  return { ok: true, shift, reversed };
}

export interface LMOptions {
  maxIterations?: number;
}

/**
 * Stage 3 — Levenberg-Marquardt local refinement for a 4-bar linkage.
 * Uses finite-difference Jacobian, projects steps back into bounds, and reverts to
 * the last feasible point if a step violates any hard constraint.
 */
export function polishFourBarLM(
  startVec: Float64Array,
  branch: Branch,
  bounds: SearchBounds,
  evaluator: FourBarEvaluator,
  options: LMOptions = {},
): { vector: Float64Array; branch: Branch; fitness: FitnessResult } {
  const maxIter = options.maxIterations ?? 28;
  const n = evaluator.target.n;
  const m = 2 * n + 2;
  const dim = FOURBAR_DIM;

  const x = new Float64Array(startVec);
  const bestX = new Float64Array(startVec);
  const bestFit = createEmptyFitness();
  evaluator.evaluate(x, branch, bestFit);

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
    const baseRes = computeResiduals(x, branch, evaluator, r0, sweepOut);
    if (!baseRes.ok) break;

    // Build finite-difference Jacobian keeping shift/direction fixed for smoothness
    let jacOk = true;
    for (let j = 0; j < dim; j++) {
      const orig = x[j]!;
      const eps = Math.max(scaleStep, Math.abs(orig) * 1e-5);
      const hi = bounds.max[j]!;
      const lo = bounds.min[j]!;
      let delta = eps;
      if (orig + delta > hi) delta = -eps;
      if (orig + delta < lo) delta = (hi - lo) * 1e-5;
      if (Math.abs(delta) < 1e-9) {
        for (let i = 0; i < m; i++) J[i * dim + j] = 0;
        continue;
      }

      x[j] = orig + delta;
      const pRes = computeResiduals(
        x,
        branch,
        evaluator,
        rPert,
        sweepOut,
        baseRes.shift,
        baseRes.reversed,
      );
      x[j] = orig;

      if (!pRes.ok) {
        // Try opposite finite difference direction
        x[j] = Math.max(lo, Math.min(hi, orig - delta));
        const actualDelta = x[j]! - orig;
        const pRes2 =
          Math.abs(actualDelta) > 1e-9
            ? computeResiduals(
                x,
                branch,
                evaluator,
                rPert,
                sweepOut,
                baseRes.shift,
                baseRes.reversed,
              )
            : { ok: false, shift: 0, reversed: false };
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

    // Form JTJ and -JTr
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

    // Try damped steps until one improves objective while preserving feasibility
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
        const raw = x[j]! + step[j]!;
        const clamped = Math.max(bounds.min[j]!, Math.min(bounds.max[j]!, raw));
        candX[j] = clamped;
        const d = clamped - x[j]!;
        stepNorm += d * d;
      }

      if (stepNorm < 1e-12) {
        accepted = false;
        break;
      }

      evaluator.evaluate(candX, branch, candFit);
      // Never leave feasibility if we were already feasible
      const allowed = curFit.feasible ? candFit.feasible && isBetterDeb(candFit, curFit) : isBetterDeb(candFit, curFit);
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

    if (!accepted) {
      if (lambda >= 1e5) break;
    }
  }

  return { vector: bestX, branch, fitness: bestFit };
}
