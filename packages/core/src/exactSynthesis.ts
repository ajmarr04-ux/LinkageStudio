import { solveFourBarPose, sweepFourBar } from './solver.js';
import type { Branch, FourBarParams, Vec2 } from './types.js';
import { TWO_PI, degToRad, normalizeAngleRad, radToDeg } from './units.js';

/** Complex number represented as [re, im] */
interface Cplx {
  re: number;
  im: number;
}

function cAdd(a: Cplx, b: Cplx): Cplx {
  return { re: a.re + b.re, im: a.im + b.im };
}

function cSub(a: Cplx, b: Cplx): Cplx {
  return { re: a.re - b.re, im: a.im - b.im };
}

function cMul(a: Cplx, b: Cplx): Cplx {
  return { re: a.re * b.re - a.im * b.im, im: a.re * b.im + a.im * b.re };
}

function cDiv(a: Cplx, b: Cplx): Cplx | null {
  const denom = b.re * b.re + b.im * b.im;
  if (denom <= 1e-24 || !Number.isFinite(denom)) return null;
  return {
    re: (a.re * b.re + a.im * b.im) / denom,
    im: (a.im * b.re - a.re * b.im) / denom,
  };
}

function cAbs(a: Cplx): number {
  return Math.hypot(a.re, a.im);
}

function cArg(a: Cplx): number {
  return Math.atan2(a.im, a.re);
}

function cExpI(theta: number): Cplx {
  return { re: Math.cos(theta), im: Math.sin(theta) };
}

function cExpIMinus1(theta: number): Cplx {
  return { re: Math.cos(theta) - 1, im: Math.sin(theta) };
}

/** Wrap angle into (-pi, pi] */
export function wrapSignedAngleRad(angle: number): number {
  let a = (angle + Math.PI) % TWO_PI;
  if (a <= 0) a += TWO_PI;
  return a - Math.PI;
}

/**
 * Solve a 2x2 complex linear system:
 *   a11 * U + a12 * V = b1
 *   a21 * U + a22 * V = b2
 */
function solveComplex2x2(
  a11: Cplx,
  a12: Cplx,
  b1: Cplx,
  a21: Cplx,
  a22: Cplx,
  b2: Cplx,
): { U: Cplx; V: Cplx; detAbs: number } | null {
  const det = cSub(cMul(a11, a22), cMul(a12, a21));
  const detAbs = cAbs(det);
  if (detAbs <= 1e-12 || !Number.isFinite(detAbs)) return null;
  const numU = cSub(cMul(b1, a22), cMul(a12, b2));
  const numV = cSub(cMul(a11, b2), cMul(b1, a21));
  const U = cDiv(numU, det);
  const V = cDiv(numV, det);
  if (!U || !V) return null;
  if (
    !Number.isFinite(U.re) ||
    !Number.isFinite(U.im) ||
    !Number.isFinite(V.re) ||
    !Number.isFinite(V.im)
  ) {
    return null;
  }
  return { U, V, detAbs };
}

/**
 * A solved complex-number dyad at position 1:
 *   groundPivot O = P1 - W - Z
 *   movingPivot M1 = P1 - Z = O + W
 */
export interface StandardDyad {
  /** Ground-pivot to moving-pivot vector at position 1 (mm) */
  W: Vec2;
  /** Moving-pivot to trace-point vector at position 1 (mm) */
  Z: Vec2;
  /** Ground pivot coordinates O = P1 - W - Z (mm) */
  groundPivot: Vec2;
  /** Moving pivot coordinates M1 = P1 - Z (mm) */
  movingPivot: Vec2;
  /** Relative ground-link rotations beta_j (rad) for j = 2..N */
  betas: number[];
  /** Relative coupler rotations alpha_j (rad) for j = 2..N */
  alphas: number[];
}

export interface BurmesterCurveSample {
  /** Free angle parameter in radians in [-pi, pi) */
  param: number;
  /** Branch index (0 or 1) of the circle-circle compatibility solution */
  branchIndex: 0 | 1;
  /** Ground pivot (centre point / m-curve) in mm */
  centrePoint: Vec2;
  /** Moving pivot at position 1 (circle point / k-curve) in mm */
  circlePoint: Vec2;
  /** Full solved dyad at this curve sample */
  dyad: StandardDyad;
}

export interface BurmesterCurveResult {
  /** Which angle sequence was prescribed ('alpha' for guidance/rocker, 'beta' for timed crank) */
  prescribedRole: 'alpha' | 'beta';
  /** Individual samples along the Burmester curves */
  samples: BurmesterCurveSample[];
  /** Continuous polyline segments of the centre-point (m) curve for rendering */
  centrePolylines: Vec2[][];
  /** Continuous polyline segments of the circle-point (k) curve for rendering */
  circlePolylines: Vec2[][];
}

export interface ExactSynthesisDefects {
  /** True when branch, order, and (if required) rotation checks all pass and hit error <= tol */
  defectFree: boolean;
  /** True when precision positions lie on different assembly branches or fail to assemble */
  branchDefect: boolean;
  /** True when precision positions are visited out of sequence or across a circuit break */
  orderDefect: boolean;
  /** True when full crank rotation is required but the linkage cannot turn 360° continuously */
  rotationDefect: boolean;
  /** Maximum Euclidean position error across all precision points (mm) */
  maxPositionErrorMm: number;
  /** Maximum coupler orientation error across all precision poses (deg, 0 for path-only) */
  maxAngleErrorDeg: number;
  /** Per-position crank angles (rad) found on the active branch (NaN if unassembled) */
  positionThetasRad: number[];
  /** Human-readable defect labels */
  reasons: string[];
}

export interface ExactFourBarSolution {
  params: FourBarParams;
  crankDyad: StandardDyad;
  rockerDyad: StandardDyad;
  defects: ExactSynthesisDefects;
}

export interface PrecisionPoseInput {
  point: Vec2;
  /** Crank angle in radians (for timed path generation) */
  thetaRad?: number;
  /** Coupler orientation in radians (for rigid-body guidance) */
  phiRad?: number;
}

/**
 * Solve a 2-point standard-form dyad given displacement delta2 = P2 - P1,
 * relative rotations (beta2, alpha2), and a free choice for W (ground-to-moving vector).
 * Solves: W*(e^(i*beta2) - 1) + Z*(e^(i*alpha2) - 1) = delta2  =>  Z = (delta2 - W*(e^(i*beta2)-1)) / (e^(i*alpha2)-1).
 */
export function solveDyad2Point(
  P1: Vec2,
  P2: Vec2,
  beta2: number,
  alpha2: number,
  freeW: Vec2,
): StandardDyad | null {
  const denom = cExpIMinus1(alpha2);
  if (cAbs(denom) <= 1e-8) return null;
  const delta: Cplx = { re: P2[0] - P1[0], im: P2[1] - P1[1] };
  const W: Cplx = { re: freeW[0], im: freeW[1] };
  const rhs = cSub(delta, cMul(W, cExpIMinus1(beta2)));
  const Z = cDiv(rhs, denom);
  if (!Z) return null;
  if (cAbs(W) < 1e-6 || cAbs(Z) < 1e-6) return null;
  return {
    W: [W.re, W.im],
    Z: [Z.re, Z.im],
    groundPivot: [P1[0] - W.re - Z.re, P1[1] - W.im - Z.im],
    movingPivot: [P1[0] - Z.re, P1[1] - Z.im],
    betas: [beta2],
    alphas: [alpha2],
  };
}

/**
 * Solve a 3-point standard-form dyad given P1, P2, P3 and relative rotations (beta2, beta3), (alpha2, alpha3).
 */
export function solveDyad3Point(
  points: readonly [Vec2, Vec2, Vec2],
  betas: readonly [number, number],
  alphas: readonly [number, number],
): StandardDyad | null {
  const P1 = points[0];
  const d2: Cplx = { re: points[1][0] - P1[0], im: points[1][1] - P1[1] };
  const d3: Cplx = { re: points[2][0] - P1[0], im: points[2][1] - P1[1] };

  const sol = solveComplex2x2(
    cExpIMinus1(betas[0]),
    cExpIMinus1(alphas[0]),
    d2,
    cExpIMinus1(betas[1]),
    cExpIMinus1(alphas[1]),
    d3,
  );
  if (!sol) return null;

  const W = sol.U;
  const Z = sol.V;
  if (cAbs(W) < 1e-6 || cAbs(Z) < 1e-6) return null;

  return {
    W: [W.re, W.im],
    Z: [Z.re, Z.im],
    groundPivot: [P1[0] - W.re - Z.re, P1[1] - W.im - Z.im],
    movingPivot: [P1[0] - Z.re, P1[1] - Z.im],
    betas: [betas[0], betas[1]],
    alphas: [alphas[0], alphas[1]],
  };
}

/**
 * Compute compatibility cofactors for 4 positions with prescribed rotations v = [v2, v3, v4]:
 *   D1 + D2 * e^(i*u2) + D3 * e^(i*u3) + D4 * e^(i*u4) = 0
 */
interface Compat4Cofactors {
  D1: Cplx;
  D2: Cplx;
  D3: Cplx;
  D4: Cplx;
  r3: number;
  r4: number;
  phi3: number;
  phi4: number;
  A2: Cplx;
  A3: Cplx;
  A4: Cplx;
  B2: Cplx;
  B3: Cplx;
  B4: Cplx;
}

function computeCompat4Cofactors(
  deltas: readonly [Cplx, Cplx, Cplx],
  prescribed: readonly [number, number, number],
): Compat4Cofactors {
  const A2 = cExpIMinus1(prescribed[0]);
  const A3 = cExpIMinus1(prescribed[1]);
  const A4 = cExpIMinus1(prescribed[2]);
  const B2 = deltas[0];
  const B3 = deltas[1];
  const B4 = deltas[2];

  const D2 = cSub(cMul(A3, B4), cMul(A4, B3));
  const D3 = cSub(cMul(A4, B2), cMul(A2, B4));
  const D4 = cSub(cMul(A2, B3), cMul(A3, B2));
  const sum = cAdd(cAdd(D2, D3), D4);
  const D1: Cplx = { re: -sum.re, im: -sum.im };

  return {
    D1,
    D2,
    D3,
    D4,
    r3: cAbs(D3),
    r4: cAbs(D4),
    phi3: cArg(D3),
    phi4: cArg(D4),
    A2,
    A3,
    A4,
    B2,
    B3,
    B4,
  };
}

/**
 * Solve the 4-point compatibility triangle equation for u3, u4 given u2 and branch sign (+1 or -1).
 */
function solveCompat4Angles(
  cof: Compat4Cofactors,
  u2: number,
  branchSign: 1 | -1,
): { u3: number; u4: number } | null {
  const { D1, D2, D3, r3, r4, phi3, phi4 } = cof;
  if (r3 <= 1e-12 || r4 <= 1e-12) return null;

  const rhs = cAdd(D1, cMul(D2, cExpI(u2)));
  const Delta: Cplx = { re: -rhs.re, im: -rhs.im };
  const d = cAbs(Delta);
  if (d <= 1e-12) return null;

  const cosPsi = (d * d + r3 * r3 - r4 * r4) / (2 * d * r3);
  if (cosPsi < -1 - 1e-10 || cosPsi > 1 + 1e-10) return null;
  const clamped = Math.max(-1, Math.min(1, cosPsi));
  const psi = Math.acos(clamped);

  const phiDelta = cArg(Delta);
  const u3 = wrapSignedAngleRad(phiDelta + branchSign * psi - phi3);
  const term3 = cMul(D3, cExpI(u3));
  const rem = cSub(Delta, term3);
  const u4 = wrapSignedAngleRad(cArg(rem) - phi4);

  return { u3, u4 };
}

/**
 * Check if a candidate angle triple (u2, u3, u4) is trivial (all ~0 or all ~prescribed).
 */
function isTrivialSolution(
  u: readonly number[],
  prescribed: readonly number[],
  tol = 1e-4,
): boolean {
  let allZero = true;
  let allEqual = true;
  for (let i = 0; i < u.length; i++) {
    if (Math.abs(wrapSignedAngleRad(u[i]!)) > tol) allZero = false;
    if (Math.abs(wrapSignedAngleRad(u[i]! - prescribed[i]!)) > tol) allEqual = false;
  }
  return allZero || allEqual;
}

/**
 * Solve for (U, V) from 3+ overdetermined compatible equations by picking the best-conditioned 2x2 pair.
 */
function solveDyadFromAngles(
  P1: Vec2,
  deltas: readonly Cplx[],
  uAngles: readonly number[],
  vAngles: readonly number[],
  prescribedRole: 'alpha' | 'beta',
  scaleRef: number,
): StandardDyad | null {
  const m = deltas.length;
  let bestSol: { U: Cplx; V: Cplx; detAbs: number } | null = null;
  const eU = uAngles.map(cExpIMinus1);
  const eV = vAngles.map(cExpIMinus1);

  for (let i = 0; i < m; i++) {
    for (let j = i + 1; j < m; j++) {
      const sol = solveComplex2x2(eU[i]!, eV[i]!, deltas[i]!, eU[j]!, eV[j]!, deltas[j]!);
      if (sol && (!bestSol || sol.detAbs > bestSol.detAbs)) {
        bestSol = sol;
      }
    }
  }
  if (!bestSol) return null;

  // Verify residual across all equations
  const resTol = Math.max(1e-5, 1e-6 * scaleRef);
  for (let i = 0; i < m; i++) {
    const lhs = cAdd(cMul(bestSol.U, eU[i]!), cMul(bestSol.V, eV[i]!));
    const err = cAbs(cSub(lhs, deltas[i]!));
    if (err > resTol) return null;
  }

  // Map (U, V) back to (W, Z) depending on which angle was prescribed
  const W = prescribedRole === 'alpha' ? bestSol.U : bestSol.V;
  const Z = prescribedRole === 'alpha' ? bestSol.V : bestSol.U;
  const betas = prescribedRole === 'alpha' ? [...uAngles] : [...vAngles];
  const alphas = prescribedRole === 'alpha' ? [...vAngles] : [...uAngles];

  const lenW = cAbs(W);
  const lenZ = cAbs(Z);
  if (lenW < 1e-5 || lenZ < 1e-5) return null;

  return {
    W: [W.re, W.im],
    Z: [Z.re, Z.im],
    groundPivot: [P1[0] - W.re - Z.re, P1[1] - W.im - Z.im],
    movingPivot: [P1[0] - Z.re, P1[1] - Z.im],
    betas,
    alphas,
  };
}

/**
 * Evaluate a single 4-point Burmester dyad at free parameter u2 and branch index (0 or 1).
 */
export function solveBurmester4PointAtParam(
  points: readonly [Vec2, Vec2, Vec2, Vec2],
  prescribedAngles: readonly [number, number, number],
  prescribedRole: 'alpha' | 'beta',
  u2: number,
  branchIndex: 0 | 1,
): StandardDyad | null {
  const P1 = points[0];
  const deltas: [Cplx, Cplx, Cplx] = [
    { re: points[1][0] - P1[0], im: points[1][1] - P1[1] },
    { re: points[2][0] - P1[0], im: points[2][1] - P1[1] },
    { re: points[3][0] - P1[0], im: points[3][1] - P1[1] },
  ];
  const scaleRef = Math.max(1, cAbs(deltas[0]), cAbs(deltas[1]), cAbs(deltas[2]));
  const cof = computeCompat4Cofactors(deltas, prescribedAngles);
  const branchSign: 1 | -1 = branchIndex === 0 ? 1 : -1;
  const ang = solveCompat4Angles(cof, u2, branchSign);
  if (!ang) return null;
  const uArr = [u2, ang.u3, ang.u4];
  if (isTrivialSolution(uArr, prescribedAngles, 1e-3)) return null;
  return solveDyadFromAngles(P1, deltas, uArr, prescribedAngles, prescribedRole, scaleRef);
}

/**
 * Sample the 4-point Burmester centre-point (m) and circle-point (k) curves.
 * Filters out asymptote blow-ups and splits curves cleanly at discontinuities.
 */
export function solveBurmester4PointCurve(
  points: readonly [Vec2, Vec2, Vec2, Vec2],
  prescribedAngles: readonly [number, number, number],
  prescribedRole: 'alpha' | 'beta',
  numSamples = 360,
): BurmesterCurveResult {
  const P1 = points[0];
  const deltas: [Cplx, Cplx, Cplx] = [
    { re: points[1][0] - P1[0], im: points[1][1] - P1[1] },
    { re: points[2][0] - P1[0], im: points[2][1] - P1[1] },
    { re: points[3][0] - P1[0], im: points[3][1] - P1[1] },
  ];
  const scaleRef = Math.max(10, cAbs(deltas[0]), cAbs(deltas[1]), cAbs(deltas[2]));
  const maxRadius = scaleRef * 15;
  const jumpLimit = scaleRef * 1.8;

  const cof = computeCompat4Cofactors(deltas, prescribedAngles);
  const samples: BurmesterCurveSample[] = [];
  const centrePolylines: Vec2[][] = [];
  const circlePolylines: Vec2[][] = [];

  const n = Math.max(36, numSamples);
  for (const branchIndex of [0, 1] as const) {
    const branchSign: 1 | -1 = branchIndex === 0 ? 1 : -1;
    let curCentre: Vec2[] = [];
    let curCircle: Vec2[] = [];
    let prevCentre: Vec2 | null = null;
    let prevCircle: Vec2 | null = null;

    const flush = () => {
      if (curCentre.length >= 2) centrePolylines.push(curCentre);
      if (curCircle.length >= 2) circlePolylines.push(curCircle);
      curCentre = [];
      curCircle = [];
      prevCentre = null;
      prevCircle = null;
    };

    for (let i = 0; i <= n; i++) {
      const u2 = -Math.PI + (TWO_PI * (i % n)) / n;
      const ang = solveCompat4Angles(cof, u2, branchSign);
      if (!ang) {
        flush();
        continue;
      }
      const uArr = [u2, ang.u3, ang.u4];
      if (isTrivialSolution(uArr, prescribedAngles, 2e-3)) {
        flush();
        continue;
      }
      const dyad = solveDyadFromAngles(P1, deltas, uArr, prescribedAngles, prescribedRole, scaleRef);
      if (!dyad) {
        flush();
        continue;
      }
      const distO = Math.hypot(dyad.groundPivot[0] - P1[0], dyad.groundPivot[1] - P1[1]);
      const distM = Math.hypot(dyad.movingPivot[0] - P1[0], dyad.movingPivot[1] - P1[1]);
      if (distO > maxRadius || distM > maxRadius) {
        flush();
        continue;
      }

      if (i < n) {
        samples.push({
          param: u2,
          branchIndex,
          centrePoint: dyad.groundPivot,
          circlePoint: dyad.movingPivot,
          dyad,
        });
      }

      if (
        prevCentre &&
        (Math.hypot(dyad.groundPivot[0] - prevCentre[0], dyad.groundPivot[1] - prevCentre[1]) >
          jumpLimit ||
          (prevCircle &&
            Math.hypot(dyad.movingPivot[0] - prevCircle[0], dyad.movingPivot[1] - prevCircle[1]) >
              jumpLimit))
      ) {
        flush();
      }
      curCentre.push(dyad.groundPivot);
      curCircle.push(dyad.movingPivot);
      prevCentre = dyad.groundPivot;
      prevCircle = dyad.movingPivot;
    }
    flush();
  }

  return {
    prescribedRole,
    samples,
    centrePolylines,
    circlePolylines,
  };
}

/**
 * Find the closest Burmester curve sample to a clicked world coordinate (on the centre-point curve).
 */
export function pickNearestBurmesterSample(
  curve: BurmesterCurveResult,
  worldPt: Vec2,
  maxDistMm = Infinity,
): { sample: BurmesterCurveSample; distanceMm: number } | null {
  let best: BurmesterCurveSample | null = null;
  let bestDist = maxDistMm;
  for (const s of curve.samples) {
    const d = Math.hypot(s.centrePoint[0] - worldPt[0], s.centrePoint[1] - worldPt[1]);
    if (d < bestDist) {
      bestDist = d;
      best = s;
    }
  }
  return best ? { sample: best, distanceMm: bestDist } : null;
}

/**
 * Solve the 5-point Burmester problem for a single side, returning up to 4 distinct exact dyads.
 * Uses fine sweep + bisection + secant/Newton refinement on the intersection of the two
 * 4-point compatibility conditions for positions {1,2,3,4} and {1,2,3,5}.
 */
export function solveBurmester5PointDyads(
  points: readonly [Vec2, Vec2, Vec2, Vec2, Vec2],
  prescribedAngles: readonly [number, number, number, number],
  prescribedRole: 'alpha' | 'beta',
): StandardDyad[] {
  const P1 = points[0];
  const deltas: Cplx[] = [
    { re: points[1][0] - P1[0], im: points[1][1] - P1[1] },
    { re: points[2][0] - P1[0], im: points[2][1] - P1[1] },
    { re: points[3][0] - P1[0], im: points[3][1] - P1[1] },
    { re: points[4][0] - P1[0], im: points[4][1] - P1[1] },
  ];
  const scaleRef = Math.max(10, ...deltas.map(cAbs));

  const cofA = computeCompat4Cofactors(
    [deltas[0]!, deltas[1]!, deltas[2]!],
    [prescribedAngles[0], prescribedAngles[1], prescribedAngles[2]],
  );
  const cofB = computeCompat4Cofactors(
    [deltas[0]!, deltas[1]!, deltas[3]!],
    [prescribedAngles[0], prescribedAngles[1], prescribedAngles[3]],
  );

  const rawDyads: StandardDyad[] = [];
  const N = 1440;
  const du = TWO_PI / N;

  const evalDiff = (u2: number, sA: 1 | -1, sB: 1 | -1): number | null => {
    const rA = solveCompat4Angles(cofA, u2, sA);
    if (!rA) return null;
    const rB = solveCompat4Angles(cofB, u2, sB);
    if (!rB) return null;
    return wrapSignedAngleRad(rA.u3 - rB.u3);
  };

  const refineRoot = (a0: number, b0: number, sA: 1 | -1, sB: 1 | -1): number | null => {
    let a = a0;
    let b = b0;
    let fa = evalDiff(a, sA, sB);
    let fb = evalDiff(b, sA, sB);
    if (fa === null || fb === null) return null;
    if (Math.abs(fa) < 1e-13) return a;
    if (Math.abs(fb) < 1e-13) return b;
    if (fa * fb > 0) return null;

    // Bisection + secant hybrid for guaranteed convergence to < 1e-12
    for (let iter = 0; iter < 60; iter++) {
      const mid = 0.5 * (a + b);
      // Try secant step if well inside [a, b]
      let next = mid;
      if (Math.abs(fb - fa) > 1e-14) {
        const sec = b - (fb * (b - a)) / (fb - fa);
        if (sec > a + 0.05 * (b - a) && sec < b - 0.05 * (b - a)) {
          next = sec;
        }
      }
      const fn = evalDiff(next, sA, sB);
      if (fn === null) {
        next = mid;
        const fm = evalDiff(mid, sA, sB);
        if (fm === null) return null;
        if (fa * fm <= 0) {
          b = mid;
          fb = fm;
        } else {
          a = mid;
          fa = fm;
        }
      } else {
        if (Math.abs(fn) < 1e-12 || Math.abs(b - a) < 1e-13) {
          return next;
        }
        if (fa * fn <= 0) {
          b = next;
          fb = fn;
        } else {
          a = next;
          fa = fn;
        }
      }
    }
    return 0.5 * (a + b);
  };

  const polishNearZero = (lo0: number, hi0: number, sA: 1 | -1, sB: 1 | -1): number | null => {
    let lo = lo0;
    let hi = hi0;
    const phiG = 0.6180339887498949;
    const fAbs = (u: number): number => {
      const v = evalDiff(u, sA, sB);
      return v === null ? 1e9 : Math.abs(v);
    };
    let c1 = hi - phiG * (hi - lo);
    let c2 = lo + phiG * (hi - lo);
    let f1 = fAbs(c1);
    let f2 = fAbs(c2);
    for (let iter = 0; iter < 50; iter++) {
      if (f1 < f2) {
        hi = c2;
        c2 = c1;
        f2 = f1;
        c1 = hi - phiG * (hi - lo);
        f1 = fAbs(c1);
      } else {
        lo = c1;
        c1 = c2;
        f1 = f2;
        c2 = lo + phiG * (hi - lo);
        f2 = fAbs(c2);
      }
    }
    const mid = 0.5 * (lo + hi);
    const fm = evalDiff(mid, sA, sB);
    return fm !== null && Math.abs(fm) < 1e-5 ? mid : null;
  };

  const tryAddRoot = (u2: number, sA: 1 | -1, sB: 1 | -1) => {
    const rA = solveCompat4Angles(cofA, u2, sA);
    const rB = solveCompat4Angles(cofB, u2, sB);
    if (!rA || !rB) return;
    if (Math.abs(wrapSignedAngleRad(rA.u3 - rB.u3)) > 1e-5) return;
    const uArr = [wrapSignedAngleRad(u2), rA.u3, rA.u4, rB.u4];
    if (isTrivialSolution(uArr, prescribedAngles, 1e-3)) return;
    const dyad = solveDyadFromAngles(P1, deltas, uArr, prescribedAngles, prescribedRole, scaleRef);
    if (!dyad) return;
    // Reject astronomical pivots
    if (
      Math.hypot(dyad.groundPivot[0] - P1[0], dyad.groundPivot[1] - P1[1]) > scaleRef * 50 ||
      Math.hypot(dyad.movingPivot[0] - P1[0], dyad.movingPivot[1] - P1[1]) > scaleRef * 50
    ) {
      return;
    }
    rawDyads.push(dyad);
  };

  const branchPairs: Array<[1 | -1, 1 | -1]> = [
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ];

  for (const [sA, sB] of branchPairs) {
    const vals: Array<number | null> = new Array(N + 1);
    for (let i = 0; i <= N; i++) {
      const u2 = -Math.PI + i * du;
      vals[i] = evalDiff(u2, sA, sB);
    }

    for (let i = 0; i < N; i++) {
      const v0 = vals[i];
      const v1 = vals[i + 1];
      const u0 = -Math.PI + i * du;
      const u1 = -Math.PI + (i + 1) * du;
      if (v0 !== null && v0 !== undefined && v1 !== null && v1 !== undefined) {
        // Avoid false sign change across +-pi wrap discontinuity
        if (Math.abs(v1 - v0) > Math.PI * 0.6) continue;
        if (v0 === 0) {
          tryAddRoot(u0, sA, sB);
        } else if (v0 * v1 <= 0) {
          const root = refineRoot(u0, u1, sA, sB);
          if (root !== null) tryAddRoot(root, sA, sB);
        } else if (Math.min(Math.abs(v0), Math.abs(v1)) < 0.08) {
          const root = polishNearZero(u0, u1, sA, sB);
          if (root !== null) tryAddRoot(root, sA, sB);
        }
      } else if ((v0 !== null && v0 !== undefined && Math.abs(v0) < 0.25) || (v1 !== null && v1 !== undefined && Math.abs(v1) < 0.25)) {
        // Domain boundary transition where root lies close to the edge
        const root = polishNearZero(u0, u1, sA, sB);
        if (root !== null) tryAddRoot(root, sA, sB);
      }
    }
  }

  // Deduplicate dyads by ground & moving pivot coordinates
  const deduped: StandardDyad[] = [];
  const dupTol = Math.max(1e-3, scaleRef * 1e-4);
  for (const d of rawDyads) {
    let isDup = false;
    for (const k of deduped) {
      const dO = Math.hypot(d.groundPivot[0] - k.groundPivot[0], d.groundPivot[1] - k.groundPivot[1]);
      const dM = Math.hypot(d.movingPivot[0] - k.movingPivot[0], d.movingPivot[1] - k.movingPivot[1]);
      if (dO < dupTol && dM < dupTol) {
        isDup = true;
        break;
      }
    }
    if (!isDup) deduped.push(d);
  }

  return deduped;
}

/**
 * Convert a crank-side dyad (O2 -> A1 -> P1) and rocker-side dyad (O4 -> B1 -> P1)
 * into a FourBarParams compatible with solveFourBarPose.
 */
export function dyadPairToFourBar(
  P1: Vec2,
  crankDyad: StandardDyad,
  rockerDyad: StandardDyad,
  theta1Rad = 0,
): FourBarParams | null {
  const O2 = crankDyad.groundPivot;
  const A1 = crankDyad.movingPivot;
  const O4 = rockerDyad.groundPivot;
  const B1 = rockerDyad.movingPivot;

  const a = Math.hypot(A1[0] - O2[0], A1[1] - O2[1]);
  const b = Math.hypot(B1[0] - A1[0], B1[1] - A1[1]);
  const c = Math.hypot(B1[0] - O4[0], B1[1] - O4[1]);
  const d = Math.hypot(O4[0] - O2[0], O4[1] - O2[1]);

  if (
    !Number.isFinite(a) ||
    !Number.isFinite(b) ||
    !Number.isFinite(c) ||
    !Number.isFinite(d) ||
    a <= 1e-6 ||
    b <= 1e-6 ||
    c <= 1e-6 ||
    d <= 1e-6
  ) {
    return null;
  }

  // Local frame A1 -> B1 for coupler trace point P
  const ux = (B1[0] - A1[0]) / b;
  const uy = (B1[1] - A1[1]) / b;
  const pDx = P1[0] - A1[0];
  const pDy = P1[1] - A1[1];
  const pu = pDx * ux + pDy * uy;
  const pv = -pDx * uy + pDy * ux;

  // Determine assembly branch (+1 or -1) matching solveRRDyad(A1, O4, b, c, branch)
  // In solveRRDyad: normal CCW of (A1->O4) is (-ey, ex), so branch = sign((O4 - A1) x (B1 - A1))
  const cross = (O4[0] - A1[0]) * (B1[1] - A1[1]) - (O4[1] - A1[1]) * (B1[0] - A1[0]);
  const branch: Branch = cross >= 0 ? 1 : -1;

  // Absolute crank angle at position 1
  const thetaA1 = Math.atan2(A1[1] - O2[1], A1[0] - O2[0]);
  const theta0 = normalizeAngleRad(thetaA1 - theta1Rad);

  return {
    O2: [O2[0], O2[1]],
    O4: [O4[0], O4[1]],
    a,
    b,
    c,
    P: [pu, pv],
    branch,
    theta0,
  };
}

/**
 * Check a 4-bar linkage for exact precision-point defects:
 *   - Branch defect (positions split across +1/-1 branches or unassembled)
 *   - Order defect (positions visited out of sequence or across a circuit break)
 *   - Rotation defect (cannot turn 360° continuously when fullRotation is required)
 */
export function checkFourBarDefects(
  params: FourBarParams,
  poses: readonly PrecisionPoseInput[],
  options?: {
    mode?: 'exact-path' | 'exact-guidance';
    requireFullRotation?: boolean;
    positionTolMm?: number;
    angleTolDeg?: number;
  },
): ExactSynthesisDefects {
  const mode = options?.mode ?? 'exact-path';
  const requireFullRotation = options?.requireFullRotation ?? false;
  const posTol = options?.positionTolMm ?? 1e-3;
  const angTol = options?.angleTolDeg ?? 0.5;
  const N = poses.length;

  const sweep = sweepFourBar(params, { numSamples: 360 });
  let allAssembled = sweep.sampleCount > 0;
  for (let i = 0; i < sweep.sampleCount; i++) {
    if (sweep.assembled[i] !== 1) {
      allAssembled = false;
      break;
    }
  }
  const rotationDefect = requireFullRotation && !allAssembled;

  let branchDefect = false;
  let orderDefect = false;
  let maxPositionErrorMm = 0;
  let maxAngleErrorDeg = 0;
  const positionThetasRad: number[] = new Array(N).fill(NaN);

  if (mode === 'exact-path') {
    // Prescribed crank angles theta_j -> absolute crank angles theta0 + theta_j
    for (let j = 0; j < N; j++) {
      const targetPt = poses[j]!.point;
      const thetaAbs = normalizeAngleRad(params.theta0 + (poses[j]!.thetaRad ?? 0));
      const poseMain = solveFourBarPose(params, thetaAbs, params.branch);
      const errMain = poseMain.assembled
        ? Math.hypot(poseMain.P[0] - targetPt[0], poseMain.P[1] - targetPt[1])
        : Infinity;

      if (errMain <= posTol) {
        positionThetasRad[j] = thetaAbs;
        if (errMain > maxPositionErrorMm) maxPositionErrorMm = errMain;
      } else {
        // Check opposite branch to confirm branch defect
        const poseOther = solveFourBarPose(params, thetaAbs, (params.branch === 1 ? -1 : 1) as Branch);
        const errOther = poseOther.assembled
          ? Math.hypot(poseOther.P[0] - targetPt[0], poseOther.P[1] - targetPt[1])
          : Infinity;
        branchDefect = true;
        maxPositionErrorMm = Math.max(maxPositionErrorMm, Number.isFinite(errMain) ? errMain : errOther);
      }
    }

    // Order & circuit continuity check along the prescribed crank rotation sequence
    if (!branchDefect && N >= 2) {
      const deltas = [];
      for (let j = 1; j < N; j++) {
        deltas.push(wrapSignedAngleRad((poses[j]!.thetaRad ?? 0) - (poses[j - 1]!.thetaRad ?? 0)));
      }
      // Determine dominant direction (CCW if positive, CW if negative)
      const ccwSteps = [];
      const cwSteps = [];
      for (let j = 1; j < N; j++) {
        const dCcw = normalizeAngleRad((poses[j]!.thetaRad ?? 0) - (poses[j - 1]!.thetaRad ?? 0));
        ccwSteps.push(dCcw);
        cwSteps.push(dCcw === 0 ? 0 : TWO_PI - dCcw);
      }
      const totalCcw = ccwSteps.reduce((s, v) => s + v, 0);
      const totalCw = cwSteps.reduce((s, v) => s + v, 0);
      const useCcw = totalCcw <= totalCw;
      const totalSpan = useCcw ? totalCcw : totalCw;

      // If total monotonic span exceeds 2*pi, the prescribed angles wrap out of order
      if (totalSpan > TWO_PI + 1e-6) {
        orderDefect = true;
      } else {
        // Verify continuous single-branch assembly between every consecutive pose along that arc
        const dir = useCcw ? 1 : -1;
        const steps = useCcw ? ccwSteps : cwSteps;
        for (let j = 0; j < N - 1; j++) {
          const startTheta = positionThetasRad[j]!;
          const span = steps[j]!;
          const subSteps = Math.max(8, Math.ceil((span / TWO_PI) * 180));
          for (let s = 1; s < subSteps; s++) {
            const th = startTheta + dir * ((span * s) / subSteps);
            const midPose = solveFourBarPose(params, th, params.branch);
            if (!midPose.assembled || midPose.h <= 1e-6) {
              orderDefect = true;
              break;
            }
          }
          if (orderDefect) break;
        }
      }
    }
  } else {
    // Rigid-body guidance mode: locate each pose (P_j, phi_j) along the mechanism's motion
    const pose1 = solveFourBarPose(params, params.theta0, params.branch);
    const couplerAngleAt1 = pose1.assembled
      ? Math.atan2(pose1.B[1] - pose1.A[1], pose1.B[0] - pose1.A[0])
      : 0;
    const phi1 = poses[0]?.phiRad ?? 0;

    const findPoseOnBranch = (
      targetPt: Vec2,
      targetPhiRad: number,
      br: Branch,
    ): { theta: number; posErr: number; angErrDeg: number } | null => {
      const targetCouplerAngle = couplerAngleAt1 + (targetPhiRad - phi1);
      let bestTheta = NaN;
      let bestScore = Infinity;

      const sampleCount = 360;
      for (let i = 0; i < sampleCount; i++) {
        const th = (TWO_PI * i) / sampleCount;
        const p = solveFourBarPose(params, th, br);
        if (!p.assembled) continue;
        const dp = Math.hypot(p.P[0] - targetPt[0], p.P[1] - targetPt[1]);
        const cAng = Math.atan2(p.B[1] - p.A[1], p.B[0] - p.A[0]);
        const da = Math.abs(wrapSignedAngleRad(cAng - targetCouplerAngle));
        const score = dp + da * Math.max(1, params.b * 0.25);
        if (score < bestScore) {
          bestScore = score;
          bestTheta = th;
        }
      }
      if (!Number.isFinite(bestTheta)) return null;

      // Golden-section local refinement around bestTheta
      let lo = bestTheta - TWO_PI / sampleCount;
      let hi = bestTheta + TWO_PI / sampleCount;
      const phiG = 0.6180339887498949;
      const evalObj = (th: number): number => {
        const p = solveFourBarPose(params, th, br);
        if (!p.assembled) return 1e12;
        const dp = Math.hypot(p.P[0] - targetPt[0], p.P[1] - targetPt[1]);
        const cAng = Math.atan2(p.B[1] - p.A[1], p.B[0] - p.A[0]);
        const da = Math.abs(wrapSignedAngleRad(cAng - targetCouplerAngle));
        return dp + da * Math.max(1, params.b * 0.25);
      };
      let c1 = hi - phiG * (hi - lo);
      let c2 = lo + phiG * (hi - lo);
      let f1 = evalObj(c1);
      let f2 = evalObj(c2);
      for (let iter = 0; iter < 45; iter++) {
        if (f1 < f2) {
          hi = c2;
          c2 = c1;
          f2 = f1;
          c1 = hi - phiG * (hi - lo);
          f1 = evalObj(c1);
        } else {
          lo = c1;
          c1 = c2;
          f1 = f2;
          c2 = lo + phiG * (hi - lo);
          f2 = evalObj(c2);
        }
      }
      const thOpt = normalizeAngleRad(0.5 * (lo + hi));
      const pOpt = solveFourBarPose(params, thOpt, br);
      if (!pOpt.assembled) return null;
      const posErr = Math.hypot(pOpt.P[0] - targetPt[0], pOpt.P[1] - targetPt[1]);
      const cAng = Math.atan2(pOpt.B[1] - pOpt.A[1], pOpt.B[0] - pOpt.A[0]);
      const angErrDeg = radToDeg(Math.abs(wrapSignedAngleRad(cAng - targetCouplerAngle)));
      return { theta: thOpt, posErr, angErrDeg };
    };

    for (let j = 0; j < N; j++) {
      const targetPt = poses[j]!.point;
      const targetPhi = poses[j]!.phiRad ?? 0;
      const hitMain = findPoseOnBranch(targetPt, targetPhi, params.branch);
      if (hitMain && hitMain.posErr <= posTol && hitMain.angErrDeg <= angTol) {
        positionThetasRad[j] = hitMain.theta;
        maxPositionErrorMm = Math.max(maxPositionErrorMm, hitMain.posErr);
        maxAngleErrorDeg = Math.max(maxAngleErrorDeg, hitMain.angErrDeg);
      } else {
        branchDefect = true;
        if (hitMain) {
          maxPositionErrorMm = Math.max(maxPositionErrorMm, hitMain.posErr);
          maxAngleErrorDeg = Math.max(maxAngleErrorDeg, hitMain.angErrDeg);
        } else {
          maxPositionErrorMm = Infinity;
        }
      }
    }

    // Order & circuit continuity check for guidance (either CCW or CW continuous traversal 1 -> 2 -> ... -> N)
    if (!branchDefect && N >= 2) {
      const checkDirection = (dir: 1 | -1): boolean => {
        let totalSpan = 0;
        for (let j = 0; j < N - 1; j++) {
          const t0 = positionThetasRad[j]!;
          const t1 = positionThetasRad[j + 1]!;
          const diff =
            dir === 1 ? normalizeAngleRad(t1 - t0) : normalizeAngleRad(t0 - t1);
          totalSpan += diff;
          if (totalSpan > TWO_PI + 1e-5) return false;
          const subSteps = Math.max(8, Math.ceil((diff / TWO_PI) * 180));
          for (let s = 1; s < subSteps; s++) {
            const th = t0 + dir * ((diff * s) / subSteps);
            const p = solveFourBarPose(params, th, params.branch);
            if (!p.assembled || p.h <= 1e-6) return false;
          }
        }
        return true;
      };
      if (!checkDirection(1) && !checkDirection(-1)) {
        orderDefect = true;
      }
    }
  }

  const reasons: string[] = [];
  if (branchDefect) reasons.push('Branch defect');
  if (orderDefect) reasons.push('Order defect');
  if (rotationDefect) reasons.push('Rotation defect');

  const defectFree =
    !branchDefect &&
    !orderDefect &&
    !rotationDefect &&
    Number.isFinite(maxPositionErrorMm) &&
    maxPositionErrorMm <= posTol &&
    maxAngleErrorDeg <= angTol;

  return {
    defectFree,
    branchDefect,
    orderDefect,
    rotationDefect,
    maxPositionErrorMm,
    maxAngleErrorDeg,
    positionThetasRad,
    reasons,
  };
}

/**
 * Synthesize a 4-bar linkage for 3 timed precision points given free angles [alpha2, alpha3, gamma2, gamma3] (rad).
 */
export function synthesizeFourBar3PointTimed(
  points: readonly [Vec2, Vec2, Vec2],
  thetasRad: readonly [number, number, number],
  freeAngles: readonly [number, number, number, number],
  requireFullRotation = false,
): ExactFourBarSolution | null {
  const beta2 = wrapSignedAngleRad(thetasRad[1] - thetasRad[0]);
  const beta3 = wrapSignedAngleRad(thetasRad[2] - thetasRad[0]);
  const [alpha2, alpha3, gamma2, gamma3] = freeAngles;

  const crankDyad = solveDyad3Point(points, [beta2, beta3], [alpha2, alpha3]);
  if (!crankDyad) return null;
  const rockerDyad = solveDyad3Point(points, [gamma2, gamma3], [alpha2, alpha3]);
  if (!rockerDyad) return null;

  const params = dyadPairToFourBar(points[0], crankDyad, rockerDyad, thetasRad[0]);
  if (!params) return null;

  const poses: PrecisionPoseInput[] = points.map((pt, idx) => ({
    point: pt,
    thetaRad: thetasRad[idx]!,
  }));
  const defects = checkFourBarDefects(params, poses, {
    mode: 'exact-path',
    requireFullRotation,
  });
  return { params, crankDyad, rockerDyad, defects };
}

/**
 * Synthesize a 4-bar linkage for 3 rigid-body guidance poses given free angles [beta2, beta3, gamma2, gamma3] (rad).
 */
export function synthesizeFourBar3PointGuidance(
  points: readonly [Vec2, Vec2, Vec2],
  phisRad: readonly [number, number, number],
  freeAngles: readonly [number, number, number, number],
  requireFullRotation = false,
): ExactFourBarSolution | null {
  const alpha2 = wrapSignedAngleRad(phisRad[1] - phisRad[0]);
  const alpha3 = wrapSignedAngleRad(phisRad[2] - phisRad[0]);
  const [beta2, beta3, gamma2, gamma3] = freeAngles;

  const crankDyad = solveDyad3Point(points, [beta2, beta3], [alpha2, alpha3]);
  if (!crankDyad) return null;
  const rockerDyad = solveDyad3Point(points, [gamma2, gamma3], [alpha2, alpha3]);
  if (!rockerDyad) return null;

  const params = dyadPairToFourBar(points[0], crankDyad, rockerDyad, 0);
  if (!params) return null;

  const poses: PrecisionPoseInput[] = points.map((pt, idx) => ({
    point: pt,
    phiRad: phisRad[idx]!,
  }));
  const defects = checkFourBarDefects(params, poses, {
    mode: 'exact-guidance',
    requireFullRotation,
  });
  return { params, crankDyad, rockerDyad, defects };
}

/**
 * Synthesize all finite 5-point Burmester-point 4-bar linkages for timed path generation.
 * Returns up to 12 distinct 4-bars (up to 4 crank dyads × up to 3 compatible rocker dyads).
 */
export function synthesizeFourBar5PointTimed(
  points: readonly [Vec2, Vec2, Vec2, Vec2, Vec2],
  thetasRad: readonly [number, number, number, number, number],
  requireFullRotation = false,
): ExactFourBarSolution[] {
  const betas: [number, number, number, number] = [
    wrapSignedAngleRad(thetasRad[1] - thetasRad[0]),
    wrapSignedAngleRad(thetasRad[2] - thetasRad[0]),
    wrapSignedAngleRad(thetasRad[3] - thetasRad[0]),
    wrapSignedAngleRad(thetasRad[4] - thetasRad[0]),
  ];

  const crankDyads = solveBurmester5PointDyads(points, betas, 'beta');
  const poses: PrecisionPoseInput[] = points.map((pt, idx) => ({
    point: pt,
    thetaRad: thetasRad[idx]!,
  }));

  const solutions: ExactFourBarSolution[] = [];
  for (const crankDyad of crankDyads) {
    const alphas: [number, number, number, number] = [
      crankDyad.alphas[0]!,
      crankDyad.alphas[1]!,
      crankDyad.alphas[2]!,
      crankDyad.alphas[3]!,
    ];
    const rockerDyads = solveBurmester5PointDyads(points, alphas, 'alpha');
    for (const rockerDyad of rockerDyads) {
      // Skip identical dyad (zero coupler length)
      if (
        Math.hypot(
          crankDyad.groundPivot[0] - rockerDyad.groundPivot[0],
          crankDyad.groundPivot[1] - rockerDyad.groundPivot[1],
        ) < 1e-3 &&
        Math.hypot(
          crankDyad.movingPivot[0] - rockerDyad.movingPivot[0],
          crankDyad.movingPivot[1] - rockerDyad.movingPivot[1],
        ) < 1e-3
      ) {
        continue;
      }
      const params = dyadPairToFourBar(points[0], crankDyad, rockerDyad, thetasRad[0]);
      if (!params) continue;
      const defects = checkFourBarDefects(params, poses, {
        mode: 'exact-path',
        requireFullRotation,
      });
      solutions.push({ params, crankDyad, rockerDyad, defects });
    }
  }

  return sortExactSolutions(solutions);
}

/**
 * Synthesize all finite 5-point Burmester-point 4-bar linkages for rigid-body guidance.
 * Finds up to 4 Burmester dyads and forms all unordered pairs (up to 6 distinct 4-bar linkages).
 */
export function synthesizeFourBar5PointGuidance(
  points: readonly [Vec2, Vec2, Vec2, Vec2, Vec2],
  phisRad: readonly [number, number, number, number, number],
  requireFullRotation = false,
): ExactFourBarSolution[] {
  const alphas: [number, number, number, number] = [
    wrapSignedAngleRad(phisRad[1] - phisRad[0]),
    wrapSignedAngleRad(phisRad[2] - phisRad[0]),
    wrapSignedAngleRad(phisRad[3] - phisRad[0]),
    wrapSignedAngleRad(phisRad[4] - phisRad[0]),
  ];

  const dyads = solveBurmester5PointDyads(points, alphas, 'alpha');
  const poses: PrecisionPoseInput[] = points.map((pt, idx) => ({
    point: pt,
    phiRad: phisRad[idx]!,
  }));

  const solutions: ExactFourBarSolution[] = [];
  for (let i = 0; i < dyads.length; i++) {
    for (let j = i + 1; j < dyads.length; j++) {
      // Try both crank/rocker assignments; prefer the one that is defect-free or has better rotation
      const s1 = buildGuidanceSolution(points[0], dyads[i]!, dyads[j]!, poses, requireFullRotation);
      const s2 = buildGuidanceSolution(points[0], dyads[j]!, dyads[i]!, poses, requireFullRotation);
      if (s1 && s2) {
        // Keep both if they differ in defect-free status or pick the better one; actually keeping the better crank assignment per unordered pair avoids duplicate geometry
        if (s1.defects.defectFree && !s2.defects.defectFree) {
          solutions.push(s1);
        } else if (!s1.defects.defectFree && s2.defects.defectFree) {
          solutions.push(s2);
        } else if (s1.defects.reasons.length <= s2.defects.reasons.length) {
          solutions.push(s1);
        } else {
          solutions.push(s2);
        }
      } else if (s1) {
        solutions.push(s1);
      } else if (s2) {
        solutions.push(s2);
      }
    }
  }

  return sortExactSolutions(solutions);
}

function buildGuidanceSolution(
  P1: Vec2,
  crankDyad: StandardDyad,
  rockerDyad: StandardDyad,
  poses: readonly PrecisionPoseInput[],
  requireFullRotation: boolean,
): ExactFourBarSolution | null {
  const params = dyadPairToFourBar(P1, crankDyad, rockerDyad, 0);
  if (!params) return null;
  const defects = checkFourBarDefects(params, poses, {
    mode: 'exact-guidance',
    requireFullRotation,
  });
  return { params, crankDyad, rockerDyad, defects };
}

function sortExactSolutions(solutions: ExactFourBarSolution[]): ExactFourBarSolution[] {
  return [...solutions].sort((a, b) => {
    if (a.defects.defectFree !== b.defects.defectFree) {
      return a.defects.defectFree ? -1 : 1;
    }
    if (a.defects.reasons.length !== b.defects.reasons.length) {
      return a.defects.reasons.length - b.defects.reasons.length;
    }
    const ratioA =
      Math.max(a.params.a, a.params.b, a.params.c) /
      Math.max(1e-6, Math.min(a.params.a, a.params.b, a.params.c));
    const ratioB =
      Math.max(b.params.a, b.params.b, b.params.c) /
      Math.max(1e-6, Math.min(b.params.a, b.params.b, b.params.c));
    return ratioA - ratioB;
  });
}

/**
 * Helper to convert degree-based TargetPrecisionPoint list into radians PrecisionPoseInput list.
 */
export function precisionPointsToPoses(
  precision: ReadonlyArray<{ point: Vec2; theta?: number; phi?: number }>,
): PrecisionPoseInput[] {
  return precision.map((p, idx) => ({
    point: [p.point[0], p.point[1]],
    thetaRad: p.theta !== undefined ? degToRad(p.theta) : degToRad(idx * 60),
    phiRad: p.phi !== undefined ? degToRad(p.phi) : 0,
  }));
}
