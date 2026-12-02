import type {
  AssemblyModeInfo,
  Branch,
  FourBarParams,
  FourBarPose,
  MechanismConfig,
  MechanismDeadPoint,
  MechanismPose,
  MechanismSweepResult,
  Stephenson3Params,
  SweepOptions,
  SweepResult,
  Vec2,
  Watt2Params,
} from './types.js';
import { TWO_PI, normalizeAngleRad } from './units.js';
import { createSolvePlan, executeSolvePlan, getTopologyForMechanism } from './plan.js';
import { findOtherAssemblies, solveNewtonGroup } from './newton.js';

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

export interface SliderDyadResult {
  assembled: boolean;
  x: number;
  y: number;
  /** Signed coordinate along guide line from Q (or pin distance for RPR) in mm */
  s: number;
  /** Discriminant altitude h in mm (0 at limit/toggle positions) */
  h: number;
  /** Pressure angle in radians in [0, pi/2] (0 = ideal inline push) */
  pressureAngle: number;
  /** Transmission angle mu = pi/2 - pressureAngle in radians */
  mu: number;
}

/**
 * Closed-form RRP dyad solver: joint J slides on line Q + s*d and is linked to P1 by length L1.
 * Solves |Q + s*d - P1| = L1 via quadratic; branch = +1 or -1 selects the root.
 */
export function solveRRPDyad(
  p1x: number,
  p1y: number,
  qx: number,
  qy: number,
  dx: number,
  dy: number,
  L1: number,
  branch: Branch,
): SliderDyadResult {
  const dLen = Math.hypot(dx, dy);
  if (dLen <= 1e-12 || L1 <= 0) {
    return { assembled: false, x: NaN, y: NaN, s: NaN, h: NaN, pressureAngle: NaN, mu: NaN };
  }
  const ux = dx / dLen;
  const uy = dy / dLen;

  const wx = qx - p1x;
  const wy = qy - p1y;
  const proj = wx * ux + wy * uy;
  // Signed perpendicular distance from P1 to guide line
  const perp = -wx * uy + wy * ux;

  let hSq = L1 * L1 - perp * perp;
  const scale = Math.max(L1, Math.hypot(wx, wy));
  const tol = 1e-9 * scale * scale;
  if (hSq < -tol) {
    return { assembled: false, x: NaN, y: NaN, s: NaN, h: NaN, pressureAngle: NaN, mu: NaN };
  }
  if (hSq < 0) hSq = 0;

  const h = Math.sqrt(hSq);
  const s = -proj + branch * h;
  const jx = qx + s * ux;
  const jy = qy + s * uy;

  // Pressure angle: angle between push link (J - P1) and slide direction u
  let cosAlpha = Math.abs((jx - p1x) * ux + (jy - p1y) * uy) / L1;
  if (cosAlpha > 1) cosAlpha = 1;
  const pressureAngle = Math.acos(cosAlpha);
  const mu = Math.PI * 0.5 - pressureAngle;

  return { assembled: true, x: jx, y: jy, s, h, pressureAngle, mu };
}

/**
 * Closed-form RPR (inverted slider) dyad solver:
 * A slotted link pivoted at P1 passes through a sliding/pivoting block at P2.
 * Output point lies at distance `offset` from P1 along (P2 - P1)/|P2 - P1|.
 */
export function solveRPRDyad(
  p1x: number,
  p1y: number,
  p2x: number,
  p2y: number,
  offset: number,
): SliderDyadResult {
  const dx = p2x - p1x;
  const dy = p2y - p1y;
  const s = Math.hypot(dx, dy);
  if (s <= 1e-12) {
    return { assembled: false, x: NaN, y: NaN, s: NaN, h: NaN, pressureAngle: NaN, mu: NaN };
  }
  const invS = 1 / s;
  const ux = dx * invS;
  const uy = dy * invS;
  const jx = p1x + offset * ux;
  const jy = p1y + offset * uy;

  return {
    assembled: true,
    x: jx,
    y: jy,
    s,
    h: s,
    pressureAngle: 0,
    mu: Math.PI * 0.5,
  };
}

/**
 * Closed-form PRR dyad solver (mirror of RRP):
 * The slider guide line is carried by a moving link (gj1 -> gj2) at local origin (u, v) and
 * local angle `localAngleRad`, while joint J stays at distance L1 from known point P1.
 */
export function solvePRRDyad(
  p1x: number,
  p1y: number,
  gj1x: number,
  gj1y: number,
  gj2x: number,
  gj2y: number,
  localOriginU: number,
  localOriginV: number,
  localAngleRad: number,
  L1: number,
  branch: Branch,
): SliderDyadResult {
  const gdx = gj2x - gj1x;
  const gdy = gj2y - gj1y;
  const gLen = Math.hypot(gdx, gdy);
  if (gLen <= 1e-12) {
    return { assembled: false, x: NaN, y: NaN, s: NaN, h: NaN, pressureAngle: NaN, mu: NaN };
  }
  const q = solveRigidPoint(gj1x, gj1y, gj2x, gj2y, localOriginU, localOriginV);
  const carrierAngle = Math.atan2(gdy, gdx);
  const worldAngle = carrierAngle + localAngleRad;
  return solveRRPDyad(
    p1x,
    p1y,
    q[0],
    q[1],
    Math.cos(worldAngle),
    Math.sin(worldAngle),
    L1,
    branch,
  );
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

function getMechanismBranches(mechanism: MechanismConfig): Branch[] {
  switch (mechanism.type) {
    case 'fourbar':
    case 'sliderCrank':
      return [mechanism.params.branch];
    case 'invertedSliderCrank':
    case 'stephenson2A':
    case 'stephenson2B':
    case 'stephenson3B':
      return [];
    case 'custom':
      return [...mechanism.params.graph.branches];
    default:
      return [...mechanism.params.branches];
  }
}

function getMechanismTheta0(mechanism: MechanismConfig): number {
  if (mechanism.type === 'actuatorFourBar') return 0;
  if (mechanism.type === 'custom') {
    return mechanism.params.graph.input.kind === 'rotary' ? mechanism.params.graph.input.theta0 : 0;
  }
  return mechanism.params.theta0;
}

/**
 * Solve a single pose for any supported mechanism (closed-form or Newton-iterative).
 */
export function solveMechanismPose(
  mechanism: MechanismConfig,
  theta: number,
  branchOverrides?: Branch[],
  warmStartJoints?: Record<string, Vec2>,
): MechanismPose {
  if (mechanism.type === 'fourbar') {
    const p = mechanism.params;
    const sigma1 = branchOverrides?.[0] ?? p.branch;
    const fb = solveFourBarPose(p, theta, sigma1);
    return {
      type: 'fourbar',
      theta,
      assembled: fb.assembled,
      failedDyad: fb.assembled ? -1 : 0,
      joints: {
        O2: fb.O2,
        O4: fb.O4,
        A: fb.A,
        B: fb.B,
        P: fb.P,
      },
      mu: [fb.mu],
      h: [fb.h],
      branches: [sigma1],
    };
  }

  if (mechanism.type === 'watt2') {
    const p = mechanism.params;
    const sigma1 = branchOverrides?.[0] ?? p.branches[0];
    const sigma2 = branchOverrides?.[1] ?? p.branches[1];

    const ax = p.O2[0] + p.a * Math.cos(theta);
    const ay = p.O2[1] + p.a * Math.sin(theta);

    const d1 = solveRRDyad(ax, ay, p.O4[0], p.O4[1], p.b, p.c, sigma1);
    if (!d1.assembled) {
      return {
        type: 'watt2',
        theta,
        assembled: false,
        failedDyad: 0,
        joints: {
          O2: [p.O2[0], p.O2[1]],
          O4: [p.O4[0], p.O4[1]],
          O6: [p.O6[0], p.O6[1]],
          A: [ax, ay],
          B: [NaN, NaN],
          E: [NaN, NaN],
          F: [NaN, NaN],
          P: [NaN, NaN],
        },
        mu: [NaN, NaN],
        h: [NaN, NaN],
        branches: [sigma1, sigma2],
      };
    }

    const E = solveRigidPoint(p.O4[0], p.O4[1], d1.x, d1.y, p.E[0], p.E[1]);
    const d2 = solveRRDyad(E[0], E[1], p.O6[0], p.O6[1], p.e, p.f, sigma2);
    if (!d2.assembled) {
      return {
        type: 'watt2',
        theta,
        assembled: false,
        failedDyad: 1,
        joints: {
          O2: [p.O2[0], p.O2[1]],
          O4: [p.O4[0], p.O4[1]],
          O6: [p.O6[0], p.O6[1]],
          A: [ax, ay],
          B: [d1.x, d1.y],
          E,
          F: [NaN, NaN],
          P: [NaN, NaN],
        },
        mu: [d1.mu, NaN],
        h: [d1.h, NaN],
        branches: [sigma1, sigma2],
      };
    }

    const P = solveRigidPoint(E[0], E[1], d2.x, d2.y, p.P[0], p.P[1]);
    return {
      type: 'watt2',
      theta,
      assembled: true,
      failedDyad: -1,
      joints: {
        O2: [p.O2[0], p.O2[1]],
        O4: [p.O4[0], p.O4[1]],
        O6: [p.O6[0], p.O6[1]],
        A: [ax, ay],
        B: [d1.x, d1.y],
        E,
        F: [d2.x, d2.y],
        P,
      },
      mu: [d1.mu, d2.mu],
      h: [d1.h, d2.h],
      branches: [sigma1, sigma2],
    };
  }

  if (mechanism.type === 'stephenson3') {
    const p = mechanism.params;
    const sigma1 = branchOverrides?.[0] ?? p.branches[0];
    const sigma2 = branchOverrides?.[1] ?? p.branches[1];

    const ax = p.O2[0] + p.a * Math.cos(theta);
    const ay = p.O2[1] + p.a * Math.sin(theta);

    const d1 = solveRRDyad(ax, ay, p.O4[0], p.O4[1], p.b, p.c, sigma1);
    if (!d1.assembled) {
      return {
        type: 'stephenson3',
        theta,
        assembled: false,
        failedDyad: 0,
        joints: {
          O2: [p.O2[0], p.O2[1]],
          O4: [p.O4[0], p.O4[1]],
          O6: [p.O6[0], p.O6[1]],
          A: [ax, ay],
          B: [NaN, NaN],
          C: [NaN, NaN],
          D: [NaN, NaN],
          P: [NaN, NaN],
        },
        mu: [NaN, NaN],
        h: [NaN, NaN],
        branches: [sigma1, sigma2],
      };
    }

    const C = solveRigidPoint(ax, ay, d1.x, d1.y, p.C[0], p.C[1]);
    const d2 = solveRRDyad(C[0], C[1], p.O6[0], p.O6[1], p.d2, p.f, sigma2);
    if (!d2.assembled) {
      return {
        type: 'stephenson3',
        theta,
        assembled: false,
        failedDyad: 1,
        joints: {
          O2: [p.O2[0], p.O2[1]],
          O4: [p.O4[0], p.O4[1]],
          O6: [p.O6[0], p.O6[1]],
          A: [ax, ay],
          B: [d1.x, d1.y],
          C,
          D: [NaN, NaN],
          P: [NaN, NaN],
        },
        mu: [d1.mu, NaN],
        h: [d1.h, NaN],
        branches: [sigma1, sigma2],
      };
    }

    const P = solveRigidPoint(C[0], C[1], d2.x, d2.y, p.P[0], p.P[1]);
    return {
      type: 'stephenson3',
      theta,
      assembled: true,
      failedDyad: -1,
      joints: {
        O2: [p.O2[0], p.O2[1]],
        O4: [p.O4[0], p.O4[1]],
        O6: [p.O6[0], p.O6[1]],
        A: [ax, ay],
        B: [d1.x, d1.y],
        C,
        D: [d2.x, d2.y],
        P,
      },
      mu: [d1.mu, d2.mu],
      h: [d1.h, d2.h],
      branches: [sigma1, sigma2],
    };
  }

  // Compiled-plan execution for all other catalogue mechanisms & custom graphs
  const plan = createSolvePlan(mechanism);
  const topo = getTopologyForMechanism(mechanism);

  let seed = warmStartJoints;
  if (!seed && plan.solveClass === 'iterative' && plan.inputKind === 'rotary') {
    // March smoothly along shortest angular arc from theta0 to theta to preserve branch continuity
    const t0 = getMechanismTheta0(mechanism);
    let delta = normalizeAngleRad(theta - t0);
    if (delta > Math.PI) delta -= TWO_PI;
    const nSteps = Math.max(1, Math.ceil(Math.abs(delta) / 0.175)); // ~10 deg steps
    if (nSteps > 1) {
      let curSeed: Record<string, Vec2> | undefined;
      for (let s = 0; s < nSteps; s++) {
        const q = t0 + (delta * s) / nSteps;
        const r = executeSolvePlan(plan, q, branchOverrides, curSeed);
        if (r.assembled) curSeed = r.joints;
      }
      seed = curSeed;
    }
  }

  const res = executeSolvePlan(plan, theta, branchOverrides, seed);

  const joints: Record<string, Vec2> = {};
  for (const jid of topo.allJoints) {
    joints[jid] = res.joints[jid] ?? [NaN, NaN];
  }

  const dyadCount = topo.dyadLabels.length;
  const mu: number[] = [];
  const h: number[] = [];
  for (let d = 0; d < dyadCount; d++) {
    mu.push(res.transmissionAngles[d] ?? NaN);
    h.push(res.dyadAltitudes[d] ?? NaN);
  }

  const branches: Branch[] =
    branchOverrides && branchOverrides.length > 0
      ? [...branchOverrides]
      : getMechanismBranches(mechanism);

  return {
    type: mechanism.type,
    theta,
    inputKind: plan.inputKind,
    assembled: res.assembled,
    failedDyad: res.failedDyad,
    joints,
    mu,
    h,
    ...(res.pressureAngles.length > 0 ? { pressureAngles: res.pressureAngles } : {}),
    ...(res.sliderPositions.length > 0 ? { sliderPositions: res.sliderPositions } : {}),
    ...(res.maxResidualMm !== undefined ? { maxResidualMm: res.maxResidualMm } : {}),
    ...(res.detJ !== undefined ? { detJ: res.detJ } : {}),
    branches,
  };
}

/**
 * Find distinct assembly modes at `theta` for an iterative mechanism using multi-start Newton.
 */
export function solveMechanismOtherAssemblies(
  mechanism: MechanismConfig,
  theta: number,
  currentJoints?: Record<string, Vec2>,
): AssemblyModeInfo[] {
  const plan = createSolvePlan(mechanism);
  return findOtherAssemblies(plan, theta, currentJoints);
}

/**
 * Evaluate the signed margin of dyad 2 at crank angle theta for a 6-bar mechanism:
 * returns { assembledLoop1, extMargin: (L1+L2) - dist, foldMargin: dist - |L1-L2| }.
 */
function evalSecondDyadMargin(
  mechanism: { type: 'watt2'; params: Watt2Params } | { type: 'stephenson3'; params: Stephenson3Params },
  theta: number,
): { loop1Assembled: boolean; extMargin: number; foldMargin: number } {
  const p = mechanism.params;
  const ax = p.O2[0] + p.a * Math.cos(theta);
  const ay = p.O2[1] + p.a * Math.sin(theta);
  const d1 = solveRRDyad(ax, ay, p.O4[0], p.O4[1], p.b, p.c, p.branches[0]);
  if (!d1.assembled) {
    return { loop1Assembled: false, extMargin: NaN, foldMargin: NaN };
  }

  let drvX: number;
  let drvY: number;
  let L1: number;
  const L2 = p.f;

  if (mechanism.type === 'watt2') {
    const wp = mechanism.params;
    const E = solveRigidPoint(wp.O4[0], wp.O4[1], d1.x, d1.y, wp.E[0], wp.E[1]);
    drvX = E[0];
    drvY = E[1];
    L1 = wp.e;
  } else {
    const sp = mechanism.params;
    const C = solveRigidPoint(ax, ay, d1.x, d1.y, sp.C[0], sp.C[1]);
    drvX = C[0];
    drvY = C[1];
    L1 = sp.d2;
  }

  const dist = Math.hypot(p.O6[0] - drvX, p.O6[1] - drvY);
  return {
    loop1Assembled: true,
    extMargin: L1 + L2 - dist,
    foldMargin: dist - Math.abs(L1 - L2),
  };
}

/**
 * Find limit / dead-point crank angles (or actuator lengths) for any supported mechanism.
 * Loop 1 limits are analytic where applicable; Loop 2 & slider limits are bracketed and refined by bisection.
 */
export function findMechanismLimitAngles(mechanism: MechanismConfig): MechanismDeadPoint[] {
  if (mechanism.type === 'fourbar') {
    return findCrankLimitAngles(mechanism.params).map((dp) => ({ ...dp, dyadIndex: 0 }));
  }

  if (mechanism.type === 'watt2' || mechanism.type === 'stephenson3') {
    const loop1Params: FourBarParams = {
      O2: mechanism.params.O2,
      O4: mechanism.params.O4,
      a: mechanism.params.a,
      b: mechanism.params.b,
      c: mechanism.params.c,
      P: [0, 0],
      branch: mechanism.params.branches[0],
      theta0: mechanism.params.theta0,
    };

    const results: MechanismDeadPoint[] = findCrankLimitAngles(loop1Params).map((dp) => ({
      ...dp,
      dyadIndex: 0,
    }));

    const N = 720;
    const step = TWO_PI / N;
    const samples: Array<{
      theta: number;
      loop1Assembled: boolean;
      extMargin: number;
      foldMargin: number;
    }> = [];
    for (let i = 0; i < N; i++) {
      const th = i * step;
      samples.push({ theta: th, ...evalSecondDyadMargin(mechanism, th) });
    }

    const bisectRoot = (
      tLo: number,
      tHi: number,
      valLo: number,
      kind: 'extended' | 'folded',
    ): number => {
      let a = tLo;
      let b = tHi;
      let fa = valLo;
      for (let iter = 0; iter < 36; iter++) {
        const mid = 0.5 * (a + b);
        const m = evalSecondDyadMargin(mechanism, mid);
        const fm = kind === 'extended' ? m.extMargin : m.foldMargin;
        if (!Number.isFinite(fm)) break;
        if (fa * fm <= 0) {
          b = mid;
        } else {
          a = mid;
          fa = fm;
        }
      }
      return normalizeAngleRad(0.5 * (a + b));
    };

    for (let i = 0; i < N; i++) {
      const s0 = samples[i]!;
      const s1 = samples[(i + 1) % N]!;
      if (!s0.loop1Assembled || !s1.loop1Assembled) continue;
      const t0 = s0.theta;
      const t1 = i + 1 < N ? s1.theta : TWO_PI;

      if (s0.extMargin * s1.extMargin < 0) {
        results.push({
          theta: bisectRoot(t0, t1, s0.extMargin, 'extended'),
          kind: 'extended',
          dyadIndex: 1,
        });
      }
      if (s0.foldMargin * s1.foldMargin < 0) {
        results.push({
          theta: bisectRoot(t0, t1, s0.foldMargin, 'folded'),
          kind: 'folded',
          dyadIndex: 1,
        });
      }
    }

    results.sort((u, v) => u.theta - v.theta);
    const deduped: MechanismDeadPoint[] = [];
    for (const item of results) {
      const prev = deduped[deduped.length - 1];
      if (!prev || Math.abs(item.theta - prev.theta) > 1e-5 || prev.dyadIndex !== item.dyadIndex) {
        deduped.push(item);
      }
    }
    return deduped;
  }

  // Generic bracketing for Watt I, slider mechanisms, and actuator 4-bar
  const plan = createSolvePlan(mechanism);
  const results: MechanismDeadPoint[] = [];

  if (mechanism.type === 'watt1' || mechanism.type === 'sixbarSlider') {
    const loop1Params: FourBarParams = {
      O2: mechanism.params.O2,
      O4: mechanism.params.O4,
      a: mechanism.params.a,
      b: mechanism.params.b,
      c: mechanism.params.c,
      P: [0, 0],
      branch: mechanism.params.branches[0],
      theta0: mechanism.params.theta0,
    };
    for (const dp of findCrankLimitAngles(loop1Params)) {
      results.push({ ...dp, dyadIndex: 0 });
    }
  }

  const N = 360;
  const isActuator = plan.inputKind === 'actuator';
  const startVal = isActuator ? (plan.actuatorBounds?.[0] ?? 10) : 0;
  const endVal = isActuator ? (plan.actuatorBounds?.[1] ?? 100) : TWO_PI;
  const span = endVal - startVal;
  const step = span / N;

  let prev = executeSolvePlan(plan, startVal);
  for (let i = 1; i <= N; i++) {
    const t0 = startVal + (i - 1) * step;
    const t1 = startVal + i * step;
    const cur = executeSolvePlan(plan, isActuator ? t1 : i < N ? t1 : startVal);
    if (prev.assembled !== cur.assembled) {
      let lo = t0;
      let hi = t1;
      const loAssem = prev.assembled;
      const dyadIdx = prev.assembled ? (cur.failedDyad === 1 ? 1 : 0) : prev.failedDyad === 1 ? 1 : 0;
      for (let iter = 0; iter < 30; iter++) {
        const mid = 0.5 * (lo + hi);
        const mRes = executeSolvePlan(plan, mid);
        if (mRes.assembled === loAssem) lo = mid;
        else hi = mid;
      }
      const root = isActuator ? 0.5 * (lo + hi) : normalizeAngleRad(0.5 * (lo + hi));
      if (!results.some((r) => Math.abs(r.theta - root) < 1e-4 && r.dyadIndex === dyadIdx)) {
        results.push({ theta: root, kind: 'extended', dyadIndex: dyadIdx });
      }
    }
    prev = cur;
  }

  results.sort((u, v) => u.theta - v.theta);
  return results;
}

/**
 * Generic sweep using a compiled SolvePlan (handles Watt I, sliders, and linear actuators).
 */
function sweepCompiledMechanism(
  mechanism: MechanismConfig,
  numSamples: number,
  mode: 'crank' | 'circuit',
): MechanismSweepResult {
  const plan = createSolvePlan(mechanism);
  const topo = getTopologyForMechanism(mechanism);
  const isActuator = plan.inputKind === 'actuator';
  const traceId = plan.traceJoint;

  const thetas = new Float64Array(numSamples);
  const px = new Float64Array(numSamples);
  const py = new Float64Array(numSamples);
  const jointTracks: Record<string, { x: Float64Array; y: Float64Array }> = {};
  for (const jid of topo.movingJoints) {
    if (jid === traceId) {
      jointTracks[jid] = { x: px, y: py };
    } else {
      jointTracks[jid] = { x: new Float64Array(numSamples), y: new Float64Array(numSamples) };
    }
  }

  const dyadCount = topo.dyadLabels.length;
  const mu: Float64Array[] = Array.from({ length: dyadCount }, () => new Float64Array(numSamples));
  const sliderCount = topo.sliderJoints?.length ?? 0;
  const pressureAngles: Float64Array[] = Array.from(
    { length: sliderCount },
    () => new Float64Array(numSamples),
  );
  const sliderPositions: Float64Array[] = Array.from(
    { length: sliderCount },
    () => new Float64Array(numSamples),
  );
  const assembled = new Uint8Array(numSamples);
  const failedDyad = new Uint8Array(numSamples);

  const defaultBranches = getMechanismBranches(mechanism);
  const branches: Int8Array[] = defaultBranches.map(() => new Int8Array(numSamples));

  const theta0 = getMechanismTheta0(mechanism);
  const actMin = plan.actuatorBounds?.[0] ?? 10;
  const actMax = plan.actuatorBounds?.[1] ?? 100;
  const step = isActuator
    ? numSamples > 1
      ? (actMax - actMin) / (numSamples - 1)
      : 0
    : TWO_PI / numSamples;

  let allAssembled = true;

  // Pre-build joint coordinate lookup (ground constants vs moving Float64Arrays)
  const gPos = plan.groundJoints;
  const steps = plan.steps;
  const stepCount = steps.length;
  const movingJoints = topo.movingJoints;
  const movingCount = movingJoints.length;

  // Newton branch-continuation state
  let prevNewtonJoints: Record<string, Vec2> | undefined;
  let prev2NewtonJoints: Record<string, Vec2> | undefined;
  let prevDetJ: number | undefined;
  let maxResidualMm: number | undefined;
  const singularityAngles: number[] = [];

  for (let i = 0; i < numSamples; i++) {
    const q = isActuator ? actMin + i * step : theta0 + i * step;
    const qNorm = isActuator ? q : normalizeAngleRad(q);
    thetas[i] = qNorm;
    for (let b = 0; b < defaultBranches.length; b++) {
      branches[b]![i] = defaultBranches[b]!;
    }

    // Initialize moving tracks to NaN for this sample
    for (let m = 0; m < movingCount; m++) {
      const tr = jointTracks[movingJoints[m]!]!;
      tr.x[i] = NaN;
      tr.y[i] = NaN;
    }
    for (let d = 0; d < dyadCount; d++) mu[d]![i] = NaN;
    for (let s = 0; s < sliderCount; s++) {
      pressureAngles[s]![i] = NaN;
      sliderPositions[s]![i] = NaN;
    }

    let ok = true;
    let dyadIdx = 0;
    let sliderIdx = 0;
    let failCode = 0;

    for (let sIdx = 0; sIdx < stepCount; sIdx++) {
      const st = steps[sIdx]!;

      if (st.kind === 'newton') {
        // Gather currently known joints for this sample
        const knownNow: Record<string, Vec2> = {};
        for (const [gid, gpt] of Object.entries(gPos)) {
          knownNow[gid] = gpt;
        }
        for (let m = 0; m < movingCount; m++) {
          const mid = movingJoints[m]!;
          const tr = jointTracks[mid]!;
          const mx = tr.x[i]!;
          const my = tr.y[i]!;
          if (Number.isFinite(mx) && Number.isFinite(my)) {
            knownNow[mid] = [mx, my];
          }
        }

        // Build linear extrapolation predictor when two prior consecutive poses exist
        let seedForStep = prevNewtonJoints;
        if (prevNewtonJoints && prev2NewtonJoints) {
          const pred: Record<string, Vec2> = {};
          for (const uid of st.unknownJoints) {
            const p1 = prevNewtonJoints[uid];
            const p2 = prev2NewtonJoints[uid];
            if (p1 && p2) {
              pred[uid] = [2 * p1[0] - p2[0], 2 * p1[1] - p2[1]];
            } else if (p1) {
              pred[uid] = p1;
            }
          }
          seedForStep = pred;
        }

        let res = solveNewtonGroup(st, knownNow, seedForStep);
        if (!res.assembled && prevNewtonJoints && seedForStep !== prevNewtonJoints) {
          res = solveNewtonGroup(st, knownNow, prevNewtonJoints);
        }
        if (!res.assembled) {
          ok = false;
          failCode = dyadIdx === 0 ? 1 : 2;
          prev2NewtonJoints = undefined;
          break;
        }

        for (const [jid, pt] of Object.entries(res.joints)) {
          const tr = jointTracks[jid];
          if (tr) {
            tr.x[i] = pt[0];
            tr.y[i] = pt[1];
          }
        }

        maxResidualMm =
          maxResidualMm === undefined
            ? res.maxResidualMm
            : Math.max(maxResidualMm, res.maxResidualMm);

        if (prevDetJ !== undefined && prevDetJ * res.detJ < 0) {
          singularityAngles.push(qNorm);
        }
        prevDetJ = res.detJ;
        prev2NewtonJoints = prevNewtonJoints;
        prevNewtonJoints = res.joints;
        dyadIdx++;
        continue;
      }

      const outTr = jointTracks[st.out];
      if (!outTr) continue;

      if (st.kind === 'crank') {
        const piv = gPos[st.pivot]!;
        outTr.x[i] = piv[0] + st.length * Math.cos(q);
        outTr.y[i] = piv[1] + st.length * Math.sin(q);
      } else if (st.kind === 'actuator') {
        const p1 = gPos[st.basePivot]!;
        const p2 = gPos[st.armPivot]!;
        const res = solveRRDyad(p1[0], p1[1], p2[0], p2[1], q, st.armLength, st.branch);
        if (!res.assembled) {
          ok = false;
          failCode = dyadIdx === 0 ? 1 : 2;
          break;
        }
        outTr.x[i] = res.x;
        outTr.y[i] = res.y;
        if (dyadIdx < dyadCount) mu[dyadIdx]![i] = res.mu;
        dyadIdx++;
      } else if (st.kind === 'dyad') {
        const g1 = gPos[st.j1];
        const g2 = gPos[st.j2];
        const p1x = g1 ? g1[0] : jointTracks[st.j1]!.x[i]!;
        const p1y = g1 ? g1[1] : jointTracks[st.j1]!.y[i]!;
        const p2x = g2 ? g2[0] : jointTracks[st.j2]!.x[i]!;
        const p2y = g2 ? g2[1] : jointTracks[st.j2]!.y[i]!;
        const res = solveRRDyad(p1x, p1y, p2x, p2y, st.L1, st.L2, st.branch);
        if (!res.assembled) {
          ok = false;
          failCode = dyadIdx === 0 ? 1 : 2;
          break;
        }
        outTr.x[i] = res.x;
        outTr.y[i] = res.y;
        if (dyadIdx < dyadCount) mu[dyadIdx]![i] = res.mu;
        dyadIdx++;
      } else if (st.kind === 'rrp') {
        const g1 = gPos[st.j1];
        const p1x = g1 ? g1[0] : jointTracks[st.j1]!.x[i]!;
        const p1y = g1 ? g1[1] : jointTracks[st.j1]!.y[i]!;
        const res = solveRRPDyad(
          p1x,
          p1y,
          st.guideOrigin[0],
          st.guideOrigin[1],
          st.guideDir[0],
          st.guideDir[1],
          st.L1,
          st.branch,
        );
        if (!res.assembled) {
          ok = false;
          failCode = dyadIdx === 0 ? 1 : 2;
          break;
        }
        outTr.x[i] = res.x;
        outTr.y[i] = res.y;
        if (dyadIdx < dyadCount) mu[dyadIdx]![i] = res.mu;
        if (sliderIdx < sliderCount) {
          pressureAngles[sliderIdx]![i] = res.pressureAngle;
          sliderPositions[sliderIdx]![i] = res.s;
        }
        dyadIdx++;
        sliderIdx++;
      } else if (st.kind === 'rpr') {
        const g1 = gPos[st.j1];
        const g2 = gPos[st.j2];
        const p1x = g1 ? g1[0] : jointTracks[st.j1]!.x[i]!;
        const p1y = g1 ? g1[1] : jointTracks[st.j1]!.y[i]!;
        const p2x = g2 ? g2[0] : jointTracks[st.j2]!.x[i]!;
        const p2y = g2 ? g2[1] : jointTracks[st.j2]!.y[i]!;
        const res = solveRPRDyad(p1x, p1y, p2x, p2y, st.offset);
        if (!res.assembled) {
          ok = false;
          failCode = dyadIdx === 0 ? 1 : 2;
          break;
        }
        outTr.x[i] = res.x;
        outTr.y[i] = res.y;
        if (dyadIdx < dyadCount) mu[dyadIdx]![i] = res.mu;
        if (sliderIdx < sliderCount) {
          pressureAngles[sliderIdx]![i] = res.pressureAngle;
          sliderPositions[sliderIdx]![i] = res.s;
        }
        dyadIdx++;
        sliderIdx++;
      } else if (st.kind === 'prr') {
        const g1 = gPos[st.j1];
        const gg1 = gPos[st.guideJ1];
        const gg2 = gPos[st.guideJ2];
        const p1x = g1 ? g1[0] : jointTracks[st.j1]!.x[i]!;
        const p1y = g1 ? g1[1] : jointTracks[st.j1]!.y[i]!;
        const gj1x = gg1 ? gg1[0] : jointTracks[st.guideJ1]!.x[i]!;
        const gj1y = gg1 ? gg1[1] : jointTracks[st.guideJ1]!.y[i]!;
        const gj2x = gg2 ? gg2[0] : jointTracks[st.guideJ2]!.x[i]!;
        const gj2y = gg2 ? gg2[1] : jointTracks[st.guideJ2]!.y[i]!;
        const res = solvePRRDyad(
          p1x,
          p1y,
          gj1x,
          gj1y,
          gj2x,
          gj2y,
          st.localOrigin[0],
          st.localOrigin[1],
          st.localAngleRad,
          st.L1,
          st.branch,
        );
        if (!res.assembled) {
          ok = false;
          failCode = dyadIdx === 0 ? 1 : 2;
          break;
        }
        outTr.x[i] = res.x;
        outTr.y[i] = res.y;
        if (dyadIdx < dyadCount) mu[dyadIdx]![i] = res.mu;
        if (sliderIdx < sliderCount) {
          pressureAngles[sliderIdx]![i] = res.pressureAngle;
          sliderPositions[sliderIdx]![i] = res.s;
        }
        dyadIdx++;
        sliderIdx++;
      } else {
        // rigid
        const g1 = gPos[st.j1];
        const g2 = gPos[st.j2];
        const p1x = g1 ? g1[0] : jointTracks[st.j1]!.x[i]!;
        const p1y = g1 ? g1[1] : jointTracks[st.j1]!.y[i]!;
        const p2x = g2 ? g2[0] : jointTracks[st.j2]!.x[i]!;
        const p2y = g2 ? g2[1] : jointTracks[st.j2]!.y[i]!;
        const dx = p2x - p1x;
        const dy = p2y - p1y;
        const len = Math.hypot(dx, dy);
        if (len <= 1e-12) {
          outTr.x[i] = p1x;
          outTr.y[i] = p1y;
        } else {
          const invLen = 1 / len;
          const ex = dx * invLen;
          const ey = dy * invLen;
          outTr.x[i] = p1x + st.u * ex - st.v * ey;
          outTr.y[i] = p1y + st.u * ey + st.v * ex;
        }
      }
    }

    assembled[i] = ok ? 1 : 0;
    failedDyad[i] = failCode;
    if (!ok) allAssembled = false;
  }

  return {
    type: mechanism.type,
    inputKind: plan.inputKind,
    sampleCount: numSamples,
    mode,
    thetas,
    px,
    py,
    jointTracks,
    mu,
    ...(sliderCount > 0 ? { pressureAngles, sliderPositions } : {}),
    assembled,
    failedDyad,
    branches,
    isClosedCircuit: !isActuator && allAssembled,
    ...(maxResidualMm !== undefined ? { maxResidualMm } : {}),
    ...(singularityAngles.length > 0 ? { singularityAngles } : {}),
  };
}

/**
 * Sweep any supported mechanism across 360 degrees (crank mode) or its full closed circuit (circuit mode),
 * or across [minLength, maxLength] for actuator-driven mechanisms.
 */
export function sweepMechanism(
  mechanism: MechanismConfig,
  options: SweepOptions = {},
): MechanismSweepResult {
  const numSamples = Math.max(16, Math.floor(options.numSamples ?? 720));
  const mode = options.mode ?? 'crank';

  if (mechanism.type === 'fourbar') {
    const sw = sweepFourBar(mechanism.params, { numSamples, mode });
    const failedDyad = new Uint8Array(sw.sampleCount);
    for (let i = 0; i < sw.sampleCount; i++) {
      failedDyad[i] = sw.assembled[i] === 1 ? 0 : 1;
    }
    return {
      type: 'fourbar',
      inputKind: 'rotary',
      sampleCount: sw.sampleCount,
      mode: sw.mode,
      thetas: sw.thetas,
      px: sw.px,
      py: sw.py,
      jointTracks: {
        A: { x: sw.ax, y: sw.ay },
        B: { x: sw.bx, y: sw.by },
        P: { x: sw.px, y: sw.py },
      },
      mu: [sw.mu],
      assembled: sw.assembled,
      failedDyad,
      branches: [sw.branches],
      isClosedCircuit: sw.isClosedCircuit,
    };
  }

  if (mechanism.type !== 'watt2' && mechanism.type !== 'stephenson3') {
    return sweepCompiledMechanism(mechanism, numSamples, mode);
  }

  // 6-bar fast-path sweep (Watt II or Stephenson III)
  const isWatt2 = mechanism.type === 'watt2';
  const jMidName = isWatt2 ? 'E' : 'C';
  const jOutName = isWatt2 ? 'F' : 'D';

  // Circuit mode for 6-bars: if there are limit angles, trace forward + reverse between limits,
  // flipping the limiting dyad's branch at the boundary.
  if (mode === 'circuit') {
    const limits = findMechanismLimitAngles(mechanism);
    if (limits.length >= 2) {
      let bestStart = 0;
      let bestEnd = 0;
      let flipDyad = 0;
      let found = false;

      for (let i = 0; i < limits.length; i++) {
        const limA = limits[i]!;
        const limB = limits[(i + 1) % limits.length]!;
        const tStart = limA.theta;
        let tEnd = limB.theta;
        if (tEnd <= tStart) tEnd += TWO_PI;
        const mid = 0.5 * (tStart + tEnd);
        const test = solveMechanismPose(mechanism, mid);
        if (test.assembled) {
          bestStart = tStart;
          bestEnd = tEnd;
          flipDyad = limB.dyadIndex;
          found = true;
          break;
        }
      }

      if (found) {
        const half = Math.floor(numSamples / 2);
        const total = half * 2;
        const thetas = new Float64Array(total);
        const ax = new Float64Array(total);
        const ay = new Float64Array(total);
        const bx = new Float64Array(total);
        const by = new Float64Array(total);
        const mx = new Float64Array(total);
        const my = new Float64Array(total);
        const ox = new Float64Array(total);
        const oy = new Float64Array(total);
        const px = new Float64Array(total);
        const py = new Float64Array(total);
        const mu1 = new Float64Array(total);
        const mu2 = new Float64Array(total);
        const assembled = new Uint8Array(total);
        const failedDyad = new Uint8Array(total);
        const b1 = new Int8Array(total);
        const b2 = new Int8Array(total);

        const baseB1 = mechanism.params.branches[0];
        const baseB2 = mechanism.params.branches[1];
        const revB1: Branch = flipDyad === 0 ? (baseB1 === 1 ? -1 : 1) : baseB1;
        const revB2: Branch = flipDyad === 1 ? (baseB2 === 1 ? -1 : 1) : baseB2;
        const span = bestEnd - bestStart;

        for (let i = 0; i < total; i++) {
          const isForward = i < half;
          const frac = isForward ? i / half : 1 - (i - half) / half;
          const theta = bestStart + frac * span;
          const s1: Branch = isForward ? baseB1 : revB1;
          const s2: Branch = isForward ? baseB2 : revB2;

          thetas[i] = normalizeAngleRad(theta);
          b1[i] = s1;
          b2[i] = s2;

          const pose = solveMechanismPose(mechanism, theta, [s1, s2]);
          ax[i] = pose.joints['A']![0];
          ay[i] = pose.joints['A']![1];
          bx[i] = pose.joints['B']![0];
          by[i] = pose.joints['B']![1];
          mx[i] = pose.joints[jMidName]![0];
          my[i] = pose.joints[jMidName]![1];
          ox[i] = pose.joints[jOutName]![0];
          oy[i] = pose.joints[jOutName]![1];
          px[i] = pose.joints['P']![0];
          py[i] = pose.joints['P']![1];
          mu1[i] = pose.mu[0]!;
          mu2[i] = pose.mu[1]!;
          assembled[i] = pose.assembled ? 1 : 0;
          failedDyad[i] = pose.failedDyad === -1 ? 0 : pose.failedDyad === 0 ? 1 : 2;
        }

        return {
          type: mechanism.type,
          inputKind: 'rotary',
          sampleCount: total,
          mode: 'circuit',
          thetas,
          px,
          py,
          jointTracks: {
            A: { x: ax, y: ay },
            B: { x: bx, y: by },
            [jMidName]: { x: mx, y: my },
            [jOutName]: { x: ox, y: oy },
            P: { x: px, y: py },
          },
          mu: [mu1, mu2],
          assembled,
          failedDyad,
          branches: [b1, b2],
          isClosedCircuit: true,
        };
      }
    }
  }

  // Crank-driven 360-degree sweep for 6-bar (zero-allocation inner loop)
  const thetas = new Float64Array(numSamples);
  const ax = new Float64Array(numSamples);
  const ay = new Float64Array(numSamples);
  const bx = new Float64Array(numSamples);
  const by = new Float64Array(numSamples);
  const mx = new Float64Array(numSamples);
  const my = new Float64Array(numSamples);
  const ox = new Float64Array(numSamples);
  const oy = new Float64Array(numSamples);
  const px = new Float64Array(numSamples);
  const py = new Float64Array(numSamples);
  const mu1 = new Float64Array(numSamples);
  const mu2 = new Float64Array(numSamples);
  const assembled = new Uint8Array(numSamples);
  const failedDyad = new Uint8Array(numSamples);
  const b1 = new Int8Array(numSamples);
  const b2 = new Int8Array(numSamples);

  const p = mechanism.params;
  const o2x = p.O2[0];
  const o2y = p.O2[1];
  const o4x = p.O4[0];
  const o4y = p.O4[1];
  const o6x = p.O6[0];
  const o6y = p.O6[1];
  const a = p.a;
  const b = p.b;
  const c = p.c;
  const bSq = b * b;
  const cSq = c * c;
  const inv2bc = 1 / (2 * b * c);
  const maxBC = Math.max(b, c);
  const invB = b > 1e-12 ? 1 / b : 0;
  const invC = c > 1e-12 ? 1 / c : 0;

  const L2_1 = isWatt2 ? mechanism.params.e : mechanism.params.d2;
  const L2_2 = p.f;
  const L2_1Sq = L2_1 * L2_1;
  const L2_2Sq = L2_2 * L2_2;
  const inv2L2 = 1 / (2 * L2_1 * L2_2);
  const maxL2 = Math.max(L2_1, L2_2);
  const invL2_1 = L2_1 > 1e-12 ? 1 / L2_1 : 0;

  const midU = isWatt2 ? mechanism.params.E[0] : mechanism.params.C[0];
  const midV = isWatt2 ? mechanism.params.E[1] : mechanism.params.C[1];
  const pu = p.P[0];
  const pv = p.P[1];
  const sigma1 = p.branches[0];
  const sigma2 = p.branches[1];
  const theta0 = p.theta0;

  const step = TWO_PI / numSamples;
  let allAssembled = true;

  for (let i = 0; i < numSamples; i++) {
    const theta = theta0 + i * step;
    thetas[i] = normalizeAngleRad(theta);
    b1[i] = sigma1;
    b2[i] = sigma2;

    const curAx = o2x + a * Math.cos(theta);
    const curAy = o2y + a * Math.sin(theta);
    ax[i] = curAx;
    ay[i] = curAy;

    // Dyad 1: (A, O4; b, c) -> B
    const dx1 = o4x - curAx;
    const dy1 = o4y - curAy;
    const d1Sq = dx1 * dx1 + dy1 * dy1;
    const d1 = Math.sqrt(d1Sq);

    if (d1 <= 1e-12 || b <= 0 || c <= 0) {
      assembled[i] = 0;
      failedDyad[i] = 1;
      bx[i] = by[i] = mx[i] = my[i] = ox[i] = oy[i] = px[i] = py[i] = mu1[i] = mu2[i] = NaN;
      allAssembled = false;
      continue;
    }

    const x1 = (bSq - cSq + d1Sq) / (2 * d1);
    let h1Sq = bSq - x1 * x1;
    const sc1 = d1 > maxBC ? d1 : maxBC;
    if (h1Sq < -1e-9 * sc1 * sc1) {
      assembled[i] = 0;
      failedDyad[i] = 1;
      bx[i] = by[i] = mx[i] = my[i] = ox[i] = oy[i] = px[i] = py[i] = mu1[i] = mu2[i] = NaN;
      allAssembled = false;
      continue;
    }
    if (h1Sq < 0) h1Sq = 0;

    const h1 = Math.sqrt(h1Sq);
    const invD1 = 1 / d1;
    const e1x = dx1 * invD1;
    const e1y = dy1 * invD1;
    const curBx = curAx + x1 * e1x - sigma1 * h1 * e1y;
    const curBy = curAy + x1 * e1y + sigma1 * h1 * e1x;
    bx[i] = curBx;
    by[i] = curBy;

    let cosMu1 = (bSq + cSq - d1Sq) * inv2bc;
    if (cosMu1 > 1) cosMu1 = 1;
    else if (cosMu1 < -1) cosMu1 = -1;
    mu1[i] = Math.acos(cosMu1);

    // Rigid intermediate point: E on O4->B (Watt II) or C on A->B (Stephenson III)
    let curMx: number;
    let curMy: number;
    if (isWatt2) {
      const rx = (curBx - o4x) * invC;
      const ry = (curBy - o4y) * invC;
      curMx = o4x + midU * rx - midV * ry;
      curMy = o4y + midU * ry + midV * rx;
    } else {
      const cx = (curBx - curAx) * invB;
      const cy = (curBy - curAy) * invB;
      curMx = curAx + midU * cx - midV * cy;
      curMy = curAy + midU * cy + midV * cx;
    }
    mx[i] = curMx;
    my[i] = curMy;

    // Dyad 2: (M, O6; L2_1, L2_2) -> F or D
    const dx2 = o6x - curMx;
    const dy2 = o6y - curMy;
    const d2Sq = dx2 * dx2 + dy2 * dy2;
    const d2Len = Math.sqrt(d2Sq);

    if (d2Len <= 1e-12 || L2_1 <= 0 || L2_2 <= 0) {
      assembled[i] = 0;
      failedDyad[i] = 2;
      ox[i] = oy[i] = px[i] = py[i] = mu2[i] = NaN;
      allAssembled = false;
      continue;
    }

    const x2 = (L2_1Sq - L2_2Sq + d2Sq) / (2 * d2Len);
    let h2Sq = L2_1Sq - x2 * x2;
    const sc2 = d2Len > maxL2 ? d2Len : maxL2;
    if (h2Sq < -1e-9 * sc2 * sc2) {
      assembled[i] = 0;
      failedDyad[i] = 2;
      ox[i] = oy[i] = px[i] = py[i] = mu2[i] = NaN;
      allAssembled = false;
      continue;
    }
    if (h2Sq < 0) h2Sq = 0;

    const h2 = Math.sqrt(h2Sq);
    const invD2 = 1 / d2Len;
    const e2x = dx2 * invD2;
    const e2y = dy2 * invD2;
    const curOx = curMx + x2 * e2x - sigma2 * h2 * e2y;
    const curOy = curMy + x2 * e2y + sigma2 * h2 * e2x;

    assembled[i] = 1;
    failedDyad[i] = 0;
    ox[i] = curOx;
    oy[i] = curOy;

    let cosMu2 = (L2_1Sq + L2_2Sq - d2Sq) * inv2L2;
    if (cosMu2 > 1) cosMu2 = 1;
    else if (cosMu2 < -1) cosMu2 = -1;
    mu2[i] = Math.acos(cosMu2);

    // Rigid trace point P on M -> Out
    const pex = (curOx - curMx) * invL2_1;
    const pey = (curOy - curMy) * invL2_1;
    px[i] = curMx + pu * pex - pv * pey;
    py[i] = curMy + pu * pey + pv * pex;
  }

  return {
    type: mechanism.type,
    inputKind: 'rotary',
    sampleCount: numSamples,
    mode: 'crank',
    thetas,
    px,
    py,
    jointTracks: {
      A: { x: ax, y: ay },
      B: { x: bx, y: by },
      [jMidName]: { x: mx, y: my },
      [jOutName]: { x: ox, y: oy },
      P: { x: px, y: py },
    },
    mu: [mu1, mu2],
    assembled,
    failedDyad,
    branches: [b1, b2],
    isClosedCircuit: allAssembled,
  };
}
