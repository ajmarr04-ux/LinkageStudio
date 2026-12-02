import type {
  Bounds2D,
  Branch,
  FourBarParams,
  ResampledTarget,
} from '@linkage-studio/core';
import type { ConstraintWarning, SearchBounds, SynthesisConstraints } from './types.js';

export const FOURBAR_DIM = 9;

/**
 * Pack FourBarParams into a 9D Float64Array [O2x, O2y, O4x, O4y, a, b, c, Pu, Pv].
 */
export function fourBarToVector(p: FourBarParams, out?: Float64Array): Float64Array {
  const v = out ?? new Float64Array(FOURBAR_DIM);
  v[0] = p.O2[0];
  v[1] = p.O2[1];
  v[2] = p.O4[0];
  v[3] = p.O4[1];
  v[4] = p.a;
  v[5] = p.b;
  v[6] = p.c;
  v[7] = p.P[0];
  v[8] = p.P[1];
  return v;
}

/**
 * Unpack a 9D Float64Array back into FourBarParams.
 */
export function vectorToFourBar(v: Float64Array, branch: Branch, theta0 = 0): FourBarParams {
  return {
    O2: [v[0]!, v[1]!],
    O4: [v[2]!, v[3]!],
    a: v[4]!,
    b: v[5]!,
    c: v[6]!,
    P: [v[7]!, v[8]!],
    branch,
    theta0,
  };
}

/**
 * Derive 9D search bounds from target extent and active constraints.
 * Spec: pivots within 3x target extent (or bounding box); lengths in [Lmin, min(Lmax, 4x target diagonal)].
 */
export function deriveSearchBounds(
  target: ResampledTarget,
  constraints: SynthesisConstraints,
): SearchBounds {
  const min = new Float64Array(FOURBAR_DIM);
  const max = new Float64Array(FOURBAR_DIM);

  const diag = Math.max(target.diagonal, 10);
  const marginX = Math.max(target.bounds.width * 1.5, diag * 1.5);
  const marginY = Math.max(target.bounds.height * 1.5, diag * 1.5);

  let pMinX = target.bounds.minX - marginX;
  let pMaxX = target.bounds.maxX + marginX;
  let pMinY = target.bounds.minY - marginY;
  let pMaxY = target.bounds.maxY + marginY;

  if (constraints.boundingBox) {
    const bb = constraints.boundingBox;
    pMinX = bb.minX;
    pMaxX = bb.maxX;
    pMinY = bb.minY;
    pMaxY = bb.maxY;
  }

  // O2(x, y), O4(x, y)
  min[0] = pMinX;
  max[0] = pMaxX;
  min[1] = pMinY;
  max[1] = pMaxY;
  min[2] = pMinX;
  max[2] = pMaxX;
  min[3] = pMinY;
  max[3] = pMaxY;

  const lMin = Math.max(0.5, constraints.minLinkLength);
  const defaultLMax = Math.max(diag * 4, lMin * 4);
  const lMax =
    constraints.maxLinkLength !== null
      ? Math.max(lMin + 0.5, Math.min(constraints.maxLinkLength, defaultLMax))
      : defaultLMax;

  // a, b, c
  min[4] = lMin;
  max[4] = lMax;
  min[5] = lMin;
  max[5] = lMax;
  min[6] = lMin;
  max[6] = lMax;

  // P(u, v) in coupler frame
  const pLim = constraints.maxLinkLength !== null ? constraints.maxLinkLength : lMax;
  min[7] = -pLim;
  max[7] = pLim;
  min[8] = -pLim;
  max[8] = pLim;

  return { min, max };
}

/**
 * Detect overly tight or contradictory constraint combinations for UI warnings.
 */
export function validateConstraintsAgainstTarget(
  target: ResampledTarget | null,
  constraints: SynthesisConstraints,
): ConstraintWarning[] {
  const warnings: ConstraintWarning[] = [];

  if (
    constraints.maxLinkLength !== null &&
    constraints.maxLinkLength <= constraints.minLinkLength
  ) {
    warnings.push({
      code: 'lmax-le-lmin',
      message: `Max link length (${constraints.maxLinkLength.toFixed(1)} mm) must exceed min link length (${constraints.minLinkLength.toFixed(1)} mm).`,
    });
  }

  if (!target) return warnings;

  if (constraints.maxLinkLength !== null && constraints.maxLinkLength < target.diagonal * 0.5) {
    warnings.push({
      code: 'lmax-too-short',
      message: `Max link length (${constraints.maxLinkLength.toFixed(1)} mm) is less than half the target span (${target.diagonal.toFixed(1)} mm); a 4-bar may not be able to reach the entire path.`,
    });
  }

  if (constraints.boundingBox) {
    const bb = constraints.boundingBox;
    const tb = target.bounds;
    if (
      bb.minX > tb.minX + 1e-3 ||
      bb.maxX < tb.maxX - 1e-3 ||
      bb.minY > tb.minY + 1e-3 ||
      bb.maxY < tb.maxY - 1e-3
    ) {
      warnings.push({
        code: 'box-smaller-than-target',
        message: 'Mechanism bounding box does not enclose the entire target path.',
      });
    }
  }

  return warnings;
}

/**
 * Compute bounding box violation (sum of overflows in mm, 0 if fully enclosed).
 */
export function computeBoxViolation(
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  box: Bounds2D,
): number {
  let v = 0;
  if (minX < box.minX) v += box.minX - minX;
  if (maxX > box.maxX) v += maxX - box.maxX;
  if (minY < box.minY) v += box.minY - minY;
  if (maxY > box.maxY) v += maxY - box.maxY;
  return v;
}
