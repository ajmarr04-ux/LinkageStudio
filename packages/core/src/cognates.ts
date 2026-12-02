import type { Branch, FourBarParams, Vec2 } from './types.js';
import { solveFourBarPose } from './solver.js';

function cMul(ar: number, ai: number, br: number, bi: number): Vec2 {
  return [ar * br - ai * bi, ar * bi + ai * br];
}

/**
 * Compute the two analytical Roberts-Chebyshev cognates of a 4-bar linkage.
 * Both cognates trace the exact same coupler curve as the original linkage.
 * Returns up to 2 cognates (fewer if the coupler triangle is degenerate, e.g. P=A or P=B).
 */
export function computeCognates(params: FourBarParams): FourBarParams[] {
  const { O2, O4, a, b, c, P } = params;
  if (b <= 1e-12) return [];

  // Complex coupler ratio w = (P - A) / (B - A) = (u + i*v) / b
  const wr = P[0] / b;
  const wi = P[1] / b;
  const wMag = Math.hypot(wr, wi);

  // w' = 1 - w
  const wpr = 1 - wr;
  const wpi = -wi;
  const wpMag = Math.hypot(wpr, wpi);

  // Find a reference assembled pose of the original linkage to determine exact matching branches
  let refPose = solveFourBarPose(params, params.theta0);
  if (!refPose.assembled) {
    for (let i = 1; i < 72; i++) {
      const candidate = solveFourBarPose(params, params.theta0 + (i * Math.PI * 2) / 72);
      if (candidate.assembled && candidate.h > 1e-5) {
        refPose = candidate;
        break;
      }
    }
  }
  if (!refPose.assembled) return [];

  // Ground vector z_g = O4 - O2
  const zgx = O4[0] - O2[0];
  const zgy = O4[1] - O2[1];

  // Third fixed pivot O6 = O2 + w * (O4 - O2)
  const wZg = cMul(wr, wi, zgx, zgy);
  const O6: Vec2 = [O2[0] + wZg[0], O2[1] + wZg[1]];

  // Reference link vectors
  const zax = refPose.A[0] - O2[0];
  const zay = refPose.A[1] - O2[1];
  const zbx = refPose.B[0] - refPose.A[0];
  const zby = refPose.B[1] - refPose.A[1];
  const zcx = refPose.B[0] - O4[0];
  const zcy = refPose.B[1] - O4[1];

  const cognates: FourBarParams[] = [];

  // Cognate 1 (Left): ground O2 -> O6
  if (wMag > 1e-7) {
    const a1 = wMag * b;
    const b1 = wMag * a;
    const c1 = wMag * c;
    // u1 + i*v1 = (conj(w) / |w|) * a
    const u1 = (wr / wMag) * a;
    const v1 = (-wi / wMag) * a;

    // At reference pose: A1 = O2 + w * z_b, B1 = O6 + w * z_c
    const wZb = cMul(wr, wi, zbx, zby);
    const wZc = cMul(wr, wi, zcx, zcy);
    const theta1 = Math.atan2(wZb[1], wZb[0]);
    const expectedB1x = O6[0] + wZc[0];
    const expectedB1y = O6[1] + wZc[1];

    const base1: FourBarParams = {
      O2: [O2[0], O2[1]],
      O4: [O6[0], O6[1]],
      a: a1,
      b: b1,
      c: c1,
      P: [u1, v1],
      branch: 1,
      theta0: params.theta0,
    };

    const pPlus = solveFourBarPose(base1, theta1, 1);
    const pMinus = solveFourBarPose(base1, theta1, -1);
    const errPlus = pPlus.assembled
      ? Math.hypot(pPlus.B[0] - expectedB1x, pPlus.B[1] - expectedB1y)
      : Infinity;
    const errMinus = pMinus.assembled
      ? Math.hypot(pMinus.B[0] - expectedB1x, pMinus.B[1] - expectedB1y)
      : Infinity;
    const branch1: Branch = errPlus <= errMinus ? 1 : -1;

    cognates.push({ ...base1, branch: branch1 });
  }

  // Cognate 2 (Right): ground O4 -> O6
  if (wpMag > 1e-7) {
    const a2 = wpMag * b;
    const b2 = wpMag * c;
    const c2 = wpMag * a;
    // u2 + i*v2 = (conj(w') / |w'|) * c
    const u2 = (wpr / wpMag) * c;
    const v2 = (-wpi / wpMag) * c;

    // At reference pose: A2 = O4 - w' * z_b, B2 = O6 + w' * z_a
    const wpZb = cMul(wpr, wpi, zbx, zby);
    const wpZa = cMul(wpr, wpi, zax, zay);
    const theta2 = Math.atan2(-wpZb[1], -wpZb[0]);
    const expectedB2x = O6[0] + wpZa[0];
    const expectedB2y = O6[1] + wpZa[1];

    const base2: FourBarParams = {
      O2: [O4[0], O4[1]],
      O4: [O6[0], O6[1]],
      a: a2,
      b: b2,
      c: c2,
      P: [u2, v2],
      branch: 1,
      theta0: params.theta0,
    };

    const pPlus = solveFourBarPose(base2, theta2, 1);
    const pMinus = solveFourBarPose(base2, theta2, -1);
    const errPlus = pPlus.assembled
      ? Math.hypot(pPlus.B[0] - expectedB2x, pPlus.B[1] - expectedB2y)
      : Infinity;
    const errMinus = pMinus.assembled
      ? Math.hypot(pMinus.B[0] - expectedB2x, pMinus.B[1] - expectedB2y)
      : Infinity;
    const branch2: Branch = errPlus <= errMinus ? 1 : -1;

    cognates.push({ ...base2, branch: branch2 });
  }

  return cognates;
}
