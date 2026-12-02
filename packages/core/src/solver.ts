import type {
  Branch,
  FourBarParams,
  FourBarPose,
  SweepOptions,
  SweepResult,
  Vec2,
} from './types.js';
import { TWO_PI, normalizeAngleRad } from './units.js';

export interface DyadResult {
  assembled: boolean;
  x: number;
  y: number;
  h: number;
  mu: number;
}

export function solveCrank(pivot: Vec2, a: number, theta: number): Vec2 {
  return [pivot[0] + a * Math.cos(theta), pivot[1] + a * Math.sin(theta)];
}

/**
 * Closed-form RR dyad solver via circle-circle intersection.
 * Known joints P1=(p1x,p1y), P2=(p2x,p2y), lengths L1 (P1->J) and L2 (P2->J), branch sigma=+-1.
 */
export function solveRRDyad(
  p1x: number,
  p1y: number,
  p2x: number,
  p2y: number,
  L1: number,
  L2: number,
  branch: Branch,
): DyadResult {
  const dx = p2x - p1x;
  const dy = p2y - p1y;
  const dSq = dx * dx + dy * dy;
  const d = Math.sqrt(dSq);

  if (d <= 1e-12 || L1 <= 0 || L2 <= 0) {
    return { assembled: false, x: NaN, y: NaN, h: NaN, mu: NaN };
  }

  const x = (L1 * L1 - L2 * L2 + dSq) / (2 * d);
  let hSq = L1 * L1 - x * x;

  const scale = Math.max(L1, L2, d);
  const tol = 1e-9 * scale * scale;

  if (hSq < -tol) {
    return { assembled: false, x: NaN, y: NaN, h: NaN, mu: NaN };
  }
  if (hSq < 0) {
    hSq = 0;
  }

  const h = Math.sqrt(hSq);
  const invD = 1 / d;
  const ex = dx * invD;
  const ey = dy * invD;
  // Normal CCW: (-ey, ex)
  const jx = p1x + x * ex + branch * h * -ey;
  const jy = p1y + x * ey + branch * h * ex;

  // Transmission angle mu at joint J between links L1 and L2
  let cosMu = (L1 * L1 + L2 * L2 - dSq) / (2 * L1 * L2);
  if (cosMu > 1) cosMu = 1;
  else if (cosMu < -1) cosMu = -1;
  const mu = Math.acos(cosMu);

  return { assembled: true, x: jx, y: jy, h, mu };
}

/**
 * Rigid body point P at local (u, v) in frame J1->J2.
 */
export function solveRigidPoint(
  j1x: number,
  j1y: number,
  j2x: number,
  j2y: number,
  u: number,
  v: number,
): Vec2 {
  const dx = j2x - j1x;
  const dy = j2y - j1y;
  const len = Math.hypot(dx, dy);
  if (len <= 1e-12) {
    return [j1x, j1y];
  }
  const invLen = 1 / len;
  const ex = dx * invLen;
  const ey = dy * invLen;
  return [j1x + u * ex - v * ey, j1y + u * ey + v * ex];
}

/**
 * Solve a single 4-bar pose at crank angle theta (radians).
 */
export function solveFourBarPose(
  params: FourBarParams,
  theta: number,
  branchOverride?: Branch,
): FourBarPose {
  const { O2, O4, a, b, c, P } = params;
  const branch = branchOverride ?? params.branch;

  const ax = O2[0] + a * Math.cos(theta);
  const ay = O2[1] + a * Math.sin(theta);

  const dyad = solveRRDyad(ax, ay, O4[0], O4[1], b, c, branch);
  if (!dyad.assembled) {
    return {
      theta,
      assembled: false,
      O2: [O2[0], O2[1]],
      O4: [O4[0], O4[1]],
      A: [ax, ay],
      B: [NaN, NaN],
      P: [NaN, NaN],
      mu: NaN,
      h: NaN,
      branch,
    };
  }

  const pPt = solveRigidPoint(ax, ay, dyad.x, dyad.y, P[0], P[1]);

  return {
    theta,
    assembled: true,
    O2: [O2[0], O2[1]],
    O4: [O4[0], O4[1]],
    A: [ax, ay],
    B: [dyad.x, dyad.y],
    P: pPt,
    mu: dyad.mu,
    h: dyad.h,
    branch,
  };
}

/**
 * Compute analytic crank-angle limit positions where d(A(theta), O4) = b + c or |b - c|.
 * Returns sorted angles in [0, 2*pi).
 */
export function findCrankLimitAngles(params: FourBarParams): Array<{
  theta: number;
  kind: 'extended' | 'folded';
}> {
  const { O2, O4, a, b, c } = params;
  const gx = O4[0] - O2[0];
  const gy = O4[1] - O2[1];
  const d = Math.hypot(gx, gy);
  if (d <= 1e-12 || a <= 1e-12) return [];

  const groundAngle = Math.atan2(gy, gx);
  const results: Array<{ theta: number; kind: 'extended' | 'folded' }> = [];

  const targets: Array<{ r: number; kind: 'extended' | 'folded' }> = [
    { r: b + c, kind: 'extended' },
    { r: Math.abs(b - c), kind: 'folded' },
  ];

  for (const { r, kind } of targets) {
    // Law of cosines in triangle O2 - A - O4:
    // r^2 = d^2 + a^2 - 2*d*a*cos(phi)  => cos(phi) = (d^2 + a^2 - r^2) / (2*d*a)
    const cosPhi = (d * d + a * a - r * r) / (2 * d * a);
    if (cosPhi >= -1 - 1e-12 && cosPhi <= 1 + 1e-12) {
      const clamped = Math.max(-1, Math.min(1, cosPhi));
      const phi = Math.acos(clamped);
      const t1 = normalizeAngleRad(groundAngle + phi);
      results.push({ theta: t1, kind });
      if (phi > 1e-9 && Math.abs(Math.PI - phi) > 1e-9) {
        const t2 = normalizeAngleRad(groundAngle - phi);
        results.push({ theta: t2, kind });
      }
    }
  }

  results.sort((u, v) => u.theta - v.theta);
  // Deduplicate nearly identical angles
  const deduped: Array<{ theta: number; kind: 'extended' | 'folded' }> = [];
  for (const item of results) {
    const prev = deduped[deduped.length - 1];
    if (!prev || Math.abs(item.theta - prev.theta) > 1e-7) {
      deduped.push(item);
    }
  }
  return deduped;
}

/**
 * Sweep a 4-bar mechanism across 360 degrees (crank mode) or its full closed circuit (circuit mode).
 * Zero allocations inside the inner loop; writes directly into Float64Arrays for speed (< 0.1 ms at 720 samples).
 */
export function sweepFourBar(params: FourBarParams, options: SweepOptions = {}): SweepResult {
  const numSamples = Math.max(16, Math.floor(options.numSamples ?? 720));
  const mode = options.mode ?? 'crank';

  const { O2, O4, a, b, c, P, branch, theta0 } = params;
  const o2x = O2[0];
  const o2y = O2[1];
  const o4x = O4[0];
  const o4y = O4[1];
  const pu = P[0];
  const pv = P[1];
  const bSq = b * b;
  const cSq = c * c;
  const inv2bc = 1 / (2 * b * c);
  const invB = b > 1e-12 ? 1 / b : 0;

  // In circuit mode, if there are crank limit angles, trace the forward + reverse branch between limits
  if (mode === 'circuit') {
    const limits = findCrankLimitAngles(params);
    if (limits.length >= 2) {
      // Find the first assembled interval between consecutive limit angles
      let bestStart = 0;
      let bestEnd = 0;
      let found = false;

      for (let i = 0; i < limits.length; i++) {
        const tStart = limits[i]!.theta;
        const nextIdx = (i + 1) % limits.length;
        let tEnd = limits[nextIdx]!.theta;
        if (tEnd <= tStart) tEnd += TWO_PI;
        const mid = 0.5 * (tStart + tEnd);
        const test = solveFourBarPose(params, mid, branch);
        if (test.assembled) {
          bestStart = tStart;
          bestEnd = tEnd;
          found = true;
          break;
        }
      }

      if (found) {
        const half = Math.floor(numSamples / 2);
        const total = half * 2;
        const thetas = new Float64Array(total);
        const px = new Float64Array(total);
        const py = new Float64Array(total);
        const ax = new Float64Array(total);
        const ay = new Float64Array(total);
        const bx = new Float64Array(total);
        const by = new Float64Array(total);
        const mu = new Float64Array(total);
        const assembled = new Uint8Array(total);
        const branches = new Int8Array(total);

        const span = bestEnd - bestStart;
        const otherBranch: Branch = branch === 1 ? -1 : 1;

        for (let i = 0; i < total; i++) {
          const isForward = i < half;
          const frac = isForward ? i / half : 1 - (i - half) / half;
          const theta = bestStart + frac * span;
          const sigma: Branch = isForward ? branch : otherBranch;

          thetas[i] = normalizeAngleRad(theta);
          branches[i] = sigma;

          const curAx = o2x + a * Math.cos(theta);
          const curAy = o2y + a * Math.sin(theta);
          ax[i] = curAx;
          ay[i] = curAy;

          const res = solveRRDyad(curAx, curAy, o4x, o4y, b, c, sigma);
          if (res.assembled) {
            assembled[i] = 1;
            bx[i] = res.x;
            by[i] = res.y;
            mu[i] = res.mu;
            const ex = (res.x - curAx) * invB;
            const ey = (res.y - curAy) * invB;
            px[i] = curAx + pu * ex - pv * ey;
            py[i] = curAy + pu * ey + pv * ex;
          } else {
            assembled[i] = 0;
            bx[i] = NaN;
            by[i] = NaN;
            px[i] = NaN;
            py[i] = NaN;
            mu[i] = NaN;
          }
        }

        return {
          sampleCount: total,
          mode: 'circuit',
          thetas,
          px,
          py,
          ax,
          ay,
          bx,
          by,
          mu,
          assembled,
          branches,
          isClosedCircuit: true,
        };
      }
    }
  }

  // Default crank-driven 360-degree sweep
  const thetas = new Float64Array(numSamples);
  const px = new Float64Array(numSamples);
  const py = new Float64Array(numSamples);
  const ax = new Float64Array(numSamples);
  const ay = new Float64Array(numSamples);
  const bx = new Float64Array(numSamples);
  const by = new Float64Array(numSamples);
  const mu = new Float64Array(numSamples);
  const assembled = new Uint8Array(numSamples);
  const branches = new Int8Array(numSamples);

  const step = TWO_PI / numSamples;
  const maxBC = Math.max(b, c);
  let allAssembled = true;

  for (let i = 0; i < numSamples; i++) {
    const theta = theta0 + i * step;
    thetas[i] = normalizeAngleRad(theta);
    branches[i] = branch;

    const curAx = o2x + a * Math.cos(theta);
    const curAy = o2y + a * Math.sin(theta);
    ax[i] = curAx;
    ay[i] = curAy;

    const dx = o4x - curAx;
    const dy = o4y - curAy;
    const dSq = dx * dx + dy * dy;
    const d = Math.sqrt(dSq);

    if (d <= 1e-12 || b <= 0 || c <= 0) {
      assembled[i] = 0;
      bx[i] = NaN;
      by[i] = NaN;
      px[i] = NaN;
      py[i] = NaN;
      mu[i] = NaN;
      allAssembled = false;
      continue;
    }

    const x = (bSq - cSq + dSq) / (2 * d);
    let hSq = bSq - x * x;
    const scale = d > maxBC ? d : maxBC;
    const tol = 1e-9 * scale * scale;

    if (hSq < -tol) {
      assembled[i] = 0;
      bx[i] = NaN;
      by[i] = NaN;
      px[i] = NaN;
      py[i] = NaN;
      mu[i] = NaN;
      allAssembled = false;
      continue;
    }
    if (hSq < 0) hSq = 0;

    const h = Math.sqrt(hSq);
    const invD = 1 / d;
    const ex = dx * invD;
    const ey = dy * invD;
    const curBx = curAx + x * ex - branch * h * ey;
    const curBy = curAy + x * ey + branch * h * ex;

    assembled[i] = 1;
    bx[i] = curBx;
    by[i] = curBy;

    let cosMu = (bSq + cSq - dSq) * inv2bc;
    if (cosMu > 1) cosMu = 1;
    else if (cosMu < -1) cosMu = -1;
    mu[i] = Math.acos(cosMu);

    const cex = (curBx - curAx) * invB;
    const cey = (curBy - curAy) * invB;
    px[i] = curAx + pu * cex - pv * cey;
    py[i] = curAy + pu * cey + pv * cex;
  }

  return {
    sampleCount: numSamples,
    mode: 'crank',
    thetas,
    px,
    py,
    ax,
    ay,
    bx,
    by,
    mu,
    assembled,
    branches,
    isClosedCircuit: allAssembled,
  };
}
