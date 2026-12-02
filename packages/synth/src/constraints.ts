import type {
  ActuatorFourBarParams,
  Bounds2D,
  Branch,
  FourBarParams,
  GroundPivotId,
  InvertedSliderCrankParams,
  MechanismConfig,
  MechanismType,
  PivotConstraint,
  ResampledTarget,
  SixBarSliderParams,
  SliderCrankParams,
  Stephenson3Params,
  TargetPath,
  Watt1Params,
  Watt2Params,
} from '@linkage-studio/core';
import type { ConstraintWarning, SearchBounds, SynthesisConstraints } from './types.js';

export const FOURBAR_DIM = 9;
export const WATT1_DIM = 15;
export const WATT2_DIM = 15;
export const STEPHENSON3_DIM = 15;
export const SLIDER_CRANK_DIM = 9;
export const INVERTED_SLIDER_DIM = 8;
export const SIXBAR_SLIDER_DIM = 15;
export const ACTUATOR_FOURBAR_DIM = 13;

export function dimForMechanismType(type: MechanismType): number {
  switch (type) {
    case 'fourbar':
      return FOURBAR_DIM;
    case 'watt1':
    case 'watt1Ternary':
    case 'watt2':
    case 'watt2Ternary':
    case 'stephenson1':
    case 'stephenson2A':
    case 'stephenson2B':
    case 'stephenson3':
    case 'stephenson3B':
      return WATT1_DIM;
    case 'sliderCrank':
      return SLIDER_CRANK_DIM;
    case 'invertedSliderCrank':
      return INVERTED_SLIDER_DIM;
    case 'sixbarSlider':
      return SIXBAR_SLIDER_DIM;
    case 'actuatorFourBar':
      return ACTUATOR_FOURBAR_DIM;
    case 'custom':
      return FOURBAR_DIM;
  }
}

export function branchCountForMechanismType(type: MechanismType): number {
  switch (type) {
    case 'fourbar':
    case 'sliderCrank':
    case 'invertedSliderCrank':
    case 'stephenson2A':
    case 'stephenson2B':
    case 'stephenson3B':
    case 'custom':
      return 1;
    case 'watt1':
    case 'watt1Ternary':
    case 'watt2':
    case 'watt2Ternary':
    case 'stephenson1':
    case 'stephenson3':
    case 'sixbarSlider':
    case 'actuatorFourBar':
      return 2;
  }
}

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
 * Pack Watt1Params into a 15D Float64Array:
 * [O2x, O2y, O4x, O4y, a, b, c, Cu, Cv, Eu, Ev, e, f, Pu, Pv]
 */
export function watt1ToVector(p: Watt1Params, out?: Float64Array): Float64Array {
  const v = out ?? new Float64Array(WATT1_DIM);
  v[0] = p.O2[0];
  v[1] = p.O2[1];
  v[2] = p.O4[0];
  v[3] = p.O4[1];
  v[4] = p.a;
  v[5] = p.b;
  v[6] = p.c;
  v[7] = p.C[0];
  v[8] = p.C[1];
  v[9] = p.E[0];
  v[10] = p.E[1];
  v[11] = p.e;
  v[12] = p.f;
  v[13] = p.P[0];
  v[14] = p.P[1];
  return v;
}

export function vectorToWatt1(
  v: Float64Array,
  branches: readonly Branch[],
  theta0 = 0,
): Watt1Params {
  return {
    O2: [v[0]!, v[1]!],
    O4: [v[2]!, v[3]!],
    a: v[4]!,
    b: v[5]!,
    c: v[6]!,
    C: [v[7]!, v[8]!],
    E: [v[9]!, v[10]!],
    e: v[11]!,
    f: v[12]!,
    P: [v[13]!, v[14]!],
    branches: [branches[0] ?? 1, branches[1] ?? 1],
    theta0,
  };
}

/**
 * Pack Watt2Params into a 15D Float64Array:
 * [O2x, O2y, O4x, O4y, O6x, O6y, a, b, c, Eu, Ev, e, f, Pu, Pv]
 */
export function watt2ToVector(p: Watt2Params, out?: Float64Array): Float64Array {
  const v = out ?? new Float64Array(WATT2_DIM);
  v[0] = p.O2[0];
  v[1] = p.O2[1];
  v[2] = p.O4[0];
  v[3] = p.O4[1];
  v[4] = p.O6[0];
  v[5] = p.O6[1];
  v[6] = p.a;
  v[7] = p.b;
  v[8] = p.c;
  v[9] = p.E[0];
  v[10] = p.E[1];
  v[11] = p.e;
  v[12] = p.f;
  v[13] = p.P[0];
  v[14] = p.P[1];
  return v;
}

/**
 * Unpack a 15D Float64Array back into Watt2Params.
 */
export function vectorToWatt2(
  v: Float64Array,
  branches: readonly Branch[],
  theta0 = 0,
): Watt2Params {
  return {
    O2: [v[0]!, v[1]!],
    O4: [v[2]!, v[3]!],
    O6: [v[4]!, v[5]!],
    a: v[6]!,
    b: v[7]!,
    c: v[8]!,
    E: [v[9]!, v[10]!],
    e: v[11]!,
    f: v[12]!,
    P: [v[13]!, v[14]!],
    branches: [branches[0] ?? 1, branches[1] ?? 1],
    theta0,
  };
}

/**
 * Pack Stephenson3Params into a 15D Float64Array:
 * [O2x, O2y, O4x, O4y, O6x, O6y, a, b, c, Cu, Cv, d2, f, Pu, Pv]
 */
export function stephenson3ToVector(p: Stephenson3Params, out?: Float64Array): Float64Array {
  const v = out ?? new Float64Array(STEPHENSON3_DIM);
  v[0] = p.O2[0];
  v[1] = p.O2[1];
  v[2] = p.O4[0];
  v[3] = p.O4[1];
  v[4] = p.O6[0];
  v[5] = p.O6[1];
  v[6] = p.a;
  v[7] = p.b;
  v[8] = p.c;
  v[9] = p.C[0];
  v[10] = p.C[1];
  v[11] = p.d2;
  v[12] = p.f;
  v[13] = p.P[0];
  v[14] = p.P[1];
  return v;
}

/**
 * Unpack a 15D Float64Array back into Stephenson3Params.
 */
export function vectorToStephenson3(
  v: Float64Array,
  branches: readonly Branch[],
  theta0 = 0,
): Stephenson3Params {
  return {
    O2: [v[0]!, v[1]!],
    O4: [v[2]!, v[3]!],
    O6: [v[4]!, v[5]!],
    a: v[6]!,
    b: v[7]!,
    c: v[8]!,
    C: [v[9]!, v[10]!],
    d2: v[11]!,
    f: v[12]!,
    P: [v[13]!, v[14]!],
    branches: [branches[0] ?? 1, branches[1] ?? 1],
    theta0,
  };
}

export function sliderCrankToVector(p: SliderCrankParams, out?: Float64Array): Float64Array {
  const v = out ?? new Float64Array(SLIDER_CRANK_DIM);
  v[0] = p.O2[0];
  v[1] = p.O2[1];
  v[2] = p.a;
  v[3] = p.b;
  v[4] = p.guideOrigin[0];
  v[5] = p.guideOrigin[1];
  v[6] = p.guideAngleRad;
  v[7] = p.P[0];
  v[8] = p.P[1];
  return v;
}

export function vectorToSliderCrank(
  v: Float64Array,
  branch: Branch,
  theta0 = 0,
): SliderCrankParams {
  return {
    O2: [v[0]!, v[1]!],
    a: v[2]!,
    b: v[3]!,
    guideOrigin: [v[4]!, v[5]!],
    guideAngleRad: v[6]!,
    P: [v[7]!, v[8]!],
    branch,
    theta0,
  };
}

export function invertedSliderToVector(
  p: InvertedSliderCrankParams,
  out?: Float64Array,
): Float64Array {
  const v = out ?? new Float64Array(INVERTED_SLIDER_DIM);
  v[0] = p.O2[0];
  v[1] = p.O2[1];
  v[2] = p.O4[0];
  v[3] = p.O4[1];
  v[4] = p.a;
  v[5] = p.slotLength;
  v[6] = p.P[0];
  v[7] = p.P[1];
  return v;
}

export function vectorToInvertedSlider(v: Float64Array, theta0 = 0): InvertedSliderCrankParams {
  return {
    O2: [v[0]!, v[1]!],
    O4: [v[2]!, v[3]!],
    a: v[4]!,
    slotLength: v[5]!,
    P: [v[6]!, v[7]!],
    theta0,
  };
}

export function sixbarSliderToVector(p: SixBarSliderParams, out?: Float64Array): Float64Array {
  const v = out ?? new Float64Array(SIXBAR_SLIDER_DIM);
  v[0] = p.O2[0];
  v[1] = p.O2[1];
  v[2] = p.O4[0];
  v[3] = p.O4[1];
  v[4] = p.a;
  v[5] = p.b;
  v[6] = p.c;
  v[7] = p.E[0];
  v[8] = p.E[1];
  v[9] = p.e;
  v[10] = p.guideOrigin[0];
  v[11] = p.guideOrigin[1];
  v[12] = p.guideAngleRad;
  v[13] = p.P[0];
  v[14] = p.P[1];
  return v;
}

export function vectorToSixbarSlider(
  v: Float64Array,
  branches: readonly Branch[],
  theta0 = 0,
): SixBarSliderParams {
  return {
    O2: [v[0]!, v[1]!],
    O4: [v[2]!, v[3]!],
    a: v[4]!,
    b: v[5]!,
    c: v[6]!,
    E: [v[7]!, v[8]!],
    e: v[9]!,
    guideOrigin: [v[10]!, v[11]!],
    guideAngleRad: v[12]!,
    P: [v[13]!, v[14]!],
    branches: [branches[0] ?? 1, branches[1] ?? 1],
    theta0,
  };
}

export function actuatorFourBarToVector(
  p: ActuatorFourBarParams,
  out?: Float64Array,
): Float64Array {
  const v = out ?? new Float64Array(ACTUATOR_FOURBAR_DIM);
  v[0] = p.O2[0];
  v[1] = p.O2[1];
  v[2] = p.O4[0];
  v[3] = p.O4[1];
  v[4] = p.O6[0];
  v[5] = p.O6[1];
  v[6] = p.a;
  v[7] = p.b;
  v[8] = p.c;
  v[9] = p.P[0];
  v[10] = p.P[1];
  v[11] = p.minLength;
  v[12] = p.maxLength;
  return v;
}

export function vectorToActuatorFourBar(
  v: Float64Array,
  branches: readonly Branch[],
): ActuatorFourBarParams {
  const l1 = Math.min(v[11]!, v[12]!);
  const l2 = Math.max(v[11]!, v[12]!);
  return {
    O2: [v[0]!, v[1]!],
    O4: [v[2]!, v[3]!],
    O6: [v[4]!, v[5]!],
    a: v[6]!,
    b: v[7]!,
    c: v[8]!,
    P: [v[9]!, v[10]!],
    minLength: l1,
    maxLength: Math.max(l1 + 1, l2),
    branches: [branches[0] ?? 1, branches[1] ?? 1],
  };
}

export function mechanismToVector(mech: MechanismConfig, out?: Float64Array): Float64Array {
  switch (mech.type) {
    case 'fourbar':
      return fourBarToVector(mech.params, out);
    case 'watt1':
    case 'watt1Ternary':
    case 'stephenson1':
      return watt1ToVector(mech.params, out);
    case 'watt2':
    case 'watt2Ternary':
      return watt2ToVector(mech.params, out);
    case 'stephenson3':
      return stephenson3ToVector(mech.params, out);
    case 'stephenson3B': {
      const p = mech.params;
      const v = out ?? new Float64Array(STEPHENSON3_DIM);
      v[0] = p.O2[0]; v[1] = p.O2[1];
      v[2] = p.O4[0]; v[3] = p.O4[1];
      v[4] = p.O6[0]; v[5] = p.O6[1];
      v[6] = p.a; v[7] = p.b; v[8] = p.c;
      v[9] = p.C[0]; v[10] = p.C[1];
      v[11] = p.d2; v[12] = p.f;
      v[13] = p.P[0]; v[14] = p.P[1];
      return v;
    }
    case 'stephenson2A': {
      const p = mech.params;
      const v = out ?? new Float64Array(WATT1_DIM);
      v[0] = p.O2[0]; v[1] = p.O2[1];
      v[2] = p.O4[0]; v[3] = p.O4[1];
      v[4] = p.a; v[5] = p.b; v[6] = p.c;
      v[7] = p.C[0]; v[8] = p.C[1];
      v[9] = p.E[0]; v[10] = p.E[1];
      v[11] = p.d2; v[12] = p.f;
      v[13] = p.P[0]; v[14] = p.P[1];
      return v;
    }
    case 'stephenson2B': {
      const p = mech.params;
      const v = out ?? new Float64Array(WATT1_DIM);
      v[0] = p.O2[0]; v[1] = p.O2[1];
      v[2] = p.O4[0]; v[3] = p.O4[1];
      v[4] = p.a; v[5] = p.b; v[6] = p.d2;
      v[7] = p.C[0]; v[8] = p.C[1];
      v[9] = p.E[0]; v[10] = p.E[1];
      v[11] = p.c; v[12] = p.e;
      v[13] = p.P[0]; v[14] = p.P[1];
      return v;
    }
    case 'sliderCrank':
      return sliderCrankToVector(mech.params, out);
    case 'invertedSliderCrank':
      return invertedSliderToVector(mech.params, out);
    case 'sixbarSlider':
      return sixbarSliderToVector(mech.params, out);
    case 'actuatorFourBar':
      return actuatorFourBarToVector(mech.params, out);
    case 'custom':
      return out ?? new Float64Array(FOURBAR_DIM);
  }
}

export function vectorToMechanism(
  type: MechanismType,
  v: Float64Array,
  branches: readonly Branch[],
  theta0 = 0,
): MechanismConfig {
  switch (type) {
    case 'fourbar':
      return { type: 'fourbar', params: vectorToFourBar(v, branches[0] ?? 1, theta0) };
    case 'watt1':
      return { type: 'watt1', params: vectorToWatt1(v, branches, theta0) };
    case 'watt1Ternary':
      return { type: 'watt1Ternary', params: vectorToWatt1(v, branches, theta0) };
    case 'watt2':
      return { type: 'watt2', params: vectorToWatt2(v, branches, theta0) };
    case 'watt2Ternary':
      return { type: 'watt2Ternary', params: vectorToWatt2(v, branches, theta0) };
    case 'stephenson1':
      return { type: 'stephenson1', params: vectorToWatt1(v, branches, theta0) };
    case 'stephenson2A':
      return {
        type: 'stephenson2A',
        params: {
          O2: [v[0]!, v[1]!],
          O4: [v[2]!, v[3]!],
          a: v[4]!,
          b: v[5]!,
          c: v[6]!,
          C: [v[7]!, v[8]!],
          E: [v[9]!, v[10]!],
          d2: v[11]!,
          f: v[12]!,
          P: [v[13]!, v[14]!],
          theta0,
        },
      };
    case 'stephenson2B':
      return {
        type: 'stephenson2B',
        params: {
          O2: [v[0]!, v[1]!],
          O4: [v[2]!, v[3]!],
          a: v[4]!,
          b: v[5]!,
          d2: v[6]!,
          C: [v[7]!, v[8]!],
          E: [v[9]!, v[10]!],
          c: v[11]!,
          e: v[12]!,
          P: [v[13]!, v[14]!],
          theta0,
        },
      };
    case 'stephenson3':
      return { type: 'stephenson3', params: vectorToStephenson3(v, branches, theta0) };
    case 'stephenson3B':
      return {
        type: 'stephenson3B',
        params: {
          O2: [v[0]!, v[1]!],
          O4: [v[2]!, v[3]!],
          O6: [v[4]!, v[5]!],
          a: v[6]!,
          b: v[7]!,
          c: v[8]!,
          C: [v[9]!, v[10]!],
          d2: v[11]!,
          f: v[12]!,
          P: [v[13]!, v[14]!],
          theta0,
        },
      };
    case 'sliderCrank':
      return { type: 'sliderCrank', params: vectorToSliderCrank(v, branches[0] ?? 1, theta0) };
    case 'invertedSliderCrank':
      return { type: 'invertedSliderCrank', params: vectorToInvertedSlider(v, theta0) };
    case 'sixbarSlider':
      return { type: 'sixbarSlider', params: vectorToSixbarSlider(v, branches, theta0) };
    case 'actuatorFourBar':
      return { type: 'actuatorFourBar', params: vectorToActuatorFourBar(v, branches) };
    case 'custom':
      return { type: 'fourbar', params: vectorToFourBar(v, branches[0] ?? 1, theta0) };
  }
}

export function branchesOfMechanism(mech: MechanismConfig): Branch[] {
  switch (mech.type) {
    case 'fourbar':
    case 'sliderCrank':
      return [mech.params.branch];
    case 'invertedSliderCrank':
    case 'stephenson2A':
    case 'stephenson2B':
    case 'stephenson3B':
      return [1];
    case 'custom':
      return mech.params.graph.branches.length > 0 ? [...mech.params.graph.branches] : [1];
    case 'watt1':
    case 'watt1Ternary':
    case 'watt2':
    case 'watt2Ternary':
    case 'stephenson1':
    case 'stephenson3':
    case 'sixbarSlider':
    case 'actuatorFourBar':
      return [mech.params.branches[0], mech.params.branches[1]];
  }
}

function applyPivotBound(
  min: Float64Array,
  max: Float64Array,
  xIdx: number,
  yIdx: number,
  defaultMinX: number,
  defaultMaxX: number,
  defaultMinY: number,
  defaultMaxY: number,
  pc: PivotConstraint | undefined,
): void {
  if (!pc) {
    min[xIdx] = defaultMinX;
    max[xIdx] = defaultMaxX;
    min[yIdx] = defaultMinY;
    max[yIdx] = defaultMaxY;
    return;
  }
  if (pc.kind === 'fixed') {
    min[xIdx] = pc.point[0];
    max[xIdx] = pc.point[0];
    min[yIdx] = pc.point[1];
    max[yIdx] = pc.point[1];
    return;
  }
  min[xIdx] = pc.box.minX;
  max[xIdx] = pc.box.maxX;
  min[yIdx] = pc.box.minY;
  max[yIdx] = pc.box.maxY;
}

/**
 * Derive D-dimensional search bounds for any mechanism type from target extent and active constraints.
 */
export function deriveSearchBoundsForMechanism(
  mechanismType: MechanismType,
  target: ResampledTarget,
  constraints: SynthesisConstraints,
): SearchBounds {
  const dim = dimForMechanismType(mechanismType);
  const min = new Float64Array(dim);
  const max = new Float64Array(dim);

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

  const pc = constraints.pivotConstraints ?? {};
  const lMin = Math.max(0.5, constraints.minLinkLength);
  const defaultLMax = Math.max(diag * 4, lMin * 4);
  const lMax =
    constraints.maxLinkLength !== null
      ? Math.max(lMin + 0.5, Math.min(constraints.maxLinkLength, defaultLMax))
      : defaultLMax;
  const pLim = constraints.maxLinkLength !== null ? constraints.maxLinkLength : lMax;

  if (mechanismType === 'fourbar') {
    applyPivotBound(min, max, 0, 1, pMinX, pMaxX, pMinY, pMaxY, pc.O2);
    applyPivotBound(min, max, 2, 3, pMinX, pMaxX, pMinY, pMaxY, pc.O4);
    min[4] = lMin;
    max[4] = lMax;
    min[5] = lMin;
    max[5] = lMax;
    min[6] = lMin;
    max[6] = lMax;
    min[7] = -pLim;
    max[7] = pLim;
    min[8] = -pLim;
    max[8] = pLim;
    return { min, max };
  }

  if (mechanismType === 'sliderCrank') {
    applyPivotBound(min, max, 0, 1, pMinX, pMaxX, pMinY, pMaxY, pc.O2);
    min[2] = lMin;
    max[2] = lMax;
    min[3] = lMin;
    max[3] = lMax;
    min[4] = pMinX;
    max[4] = pMaxX;
    min[5] = pMinY;
    max[5] = pMaxY;
    min[6] = -Math.PI;
    max[6] = Math.PI;
    min[7] = -pLim;
    max[7] = pLim;
    min[8] = -pLim;
    max[8] = pLim;
    return { min, max };
  }

  if (mechanismType === 'invertedSliderCrank') {
    applyPivotBound(min, max, 0, 1, pMinX, pMaxX, pMinY, pMaxY, pc.O2);
    applyPivotBound(min, max, 2, 3, pMinX, pMaxX, pMinY, pMaxY, pc.O4);
    min[4] = lMin;
    max[4] = lMax;
    min[5] = lMin;
    max[5] = lMax;
    min[6] = -pLim;
    max[6] = pLim;
    min[7] = -pLim;
    max[7] = pLim;
    return { min, max };
  }

  if (mechanismType === 'actuatorFourBar') {
    applyPivotBound(min, max, 0, 1, pMinX, pMaxX, pMinY, pMaxY, pc.O2);
    applyPivotBound(min, max, 2, 3, pMinX, pMaxX, pMinY, pMaxY, pc.O4);
    applyPivotBound(min, max, 4, 5, pMinX, pMaxX, pMinY, pMaxY, pc.O6);
    min[6] = lMin;
    max[6] = lMax;
    min[7] = lMin;
    max[7] = lMax;
    min[8] = lMin;
    max[8] = lMax;
    min[9] = -pLim;
    max[9] = pLim;
    min[10] = -pLim;
    max[10] = pLim;
    if (constraints.actuatorBoundsMm) {
      min[11] = constraints.actuatorBoundsMm[0];
      max[11] = constraints.actuatorBoundsMm[0];
      min[12] = constraints.actuatorBoundsMm[1];
      max[12] = constraints.actuatorBoundsMm[1];
    } else {
      min[11] = lMin;
      max[11] = lMax * 0.6;
      min[12] = lMin * 2;
      max[12] = lMax;
    }
    return { min, max };
  }

  if (
    mechanismType === 'watt1' ||
    mechanismType === 'watt1Ternary' ||
    mechanismType === 'stephenson1' ||
    mechanismType === 'stephenson2A' ||
    mechanismType === 'stephenson2B'
  ) {
    applyPivotBound(min, max, 0, 1, pMinX, pMaxX, pMinY, pMaxY, pc.O2);
    applyPivotBound(min, max, 2, 3, pMinX, pMaxX, pMinY, pMaxY, pc.O4);
    min[4] = lMin;
    max[4] = lMax;
    min[5] = lMin;
    max[5] = lMax;
    min[6] = lMin;
    max[6] = lMax;
    min[7] = -pLim;
    max[7] = pLim;
    min[8] = -pLim;
    max[8] = pLim;
    min[9] = -pLim;
    max[9] = pLim;
    min[10] = -pLim;
    max[10] = pLim;
    min[11] = lMin;
    max[11] = lMax;
    min[12] = lMin;
    max[12] = lMax;
    min[13] = -pLim;
    max[13] = pLim;
    min[14] = -pLim;
    max[14] = pLim;
    return { min, max };
  }

  if (mechanismType === 'sixbarSlider') {
    applyPivotBound(min, max, 0, 1, pMinX, pMaxX, pMinY, pMaxY, pc.O2);
    applyPivotBound(min, max, 2, 3, pMinX, pMaxX, pMinY, pMaxY, pc.O4);
    min[4] = lMin;
    max[4] = lMax;
    min[5] = lMin;
    max[5] = lMax;
    min[6] = lMin;
    max[6] = lMax;
    min[7] = -pLim;
    max[7] = pLim;
    min[8] = -pLim;
    max[8] = pLim;
    min[9] = lMin;
    max[9] = lMax;
    min[10] = pMinX;
    max[10] = pMaxX;
    min[11] = pMinY;
    max[11] = pMaxY;
    min[12] = -Math.PI;
    max[12] = Math.PI;
    min[13] = -pLim;
    max[13] = pLim;
    min[14] = -pLim;
    max[14] = pLim;
    return { min, max };
  }

  // Watt II & Stephenson III: 15D
  // [O2x, O2y, O4x, O4y, O6x, O6y, a, b, c, E/Cu, E/Cv, e/d2, f, Pu, Pv]
  applyPivotBound(min, max, 0, 1, pMinX, pMaxX, pMinY, pMaxY, pc.O2);
  applyPivotBound(min, max, 2, 3, pMinX, pMaxX, pMinY, pMaxY, pc.O4);
  applyPivotBound(min, max, 4, 5, pMinX, pMaxX, pMinY, pMaxY, pc.O6);

  // a, b, c
  min[6] = lMin;
  max[6] = lMax;
  min[7] = lMin;
  max[7] = lMax;
  min[8] = lMin;
  max[8] = lMax;

  // Drive point E (Watt II) or C (Stephenson III)
  min[9] = -pLim;
  max[9] = pLim;
  min[10] = -pLim;
  max[10] = pLim;

  // Loop 2 bar lengths (e, f) or (d2, f)
  min[11] = lMin;
  max[11] = lMax;
  min[12] = lMin;
  max[12] = lMax;

  // Trace point P(u, v)
  min[13] = -pLim;
  max[13] = pLim;
  min[14] = -pLim;
  max[14] = pLim;

  return { min, max };
}

/**
 * Backward-compatible 4-bar search bounds helper.
 */
export function deriveSearchBounds(
  target: ResampledTarget,
  constraints: SynthesisConstraints,
): SearchBounds {
  return deriveSearchBoundsForMechanism('fourbar', target, constraints);
}

/**
 * Compute hard constraint violation for a ground pivot against its PivotConstraint (0 if satisfied).
 */
export function computePivotViolation(
  x: number,
  y: number,
  pc: PivotConstraint | undefined,
): number {
  if (!pc) return 0;
  if (pc.kind === 'fixed') {
    const d = Math.hypot(x - pc.point[0], y - pc.point[1]);
    return d > 1e-6 ? d : 0;
  }
  let v = 0;
  if (x < pc.box.minX) v += pc.box.minX - x;
  if (x > pc.box.maxX) v += x - pc.box.maxX;
  if (y < pc.box.minY) v += pc.box.minY - y;
  if (y > pc.box.maxY) v += y - pc.box.maxY;
  return v;
}

/**
 * Detect overly tight or contradictory constraint combinations for UI warnings.
 */
export function validateConstraintsAgainstTarget(
  target: ResampledTarget | null,
  constraints: SynthesisConstraints,
  rawTarget?: TargetPath | null,
  mechanismTypes: readonly MechanismType[] = ['fourbar'],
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

  // Classical precision-point theory warning for 4-bar
  const precCount = rawTarget?.precision?.length ?? 0;
  const timedPrecCount = rawTarget?.precision?.filter((p) => p.theta !== undefined).length ?? 0;
  if (mechanismTypes.includes('fourbar')) {
    if (timedPrecCount > 5) {
      warnings.push({
        code: 'precision-timed-limit',
        message: `Classical 4-bar theory allows at most 5 timed precision points (${timedPrecCount} specified); an exact fit is generally impossible.`,
      });
    } else if (precCount > 9) {
      warnings.push({
        code: 'precision-untimed-limit',
        message: `Classical 4-bar theory allows at most 9 untimed precision points (${precCount} specified); an exact fit is generally impossible.`,
      });
    }
  }

  // Check pivot constraints against bounding box & Lmax/Lmin
  const pc = constraints.pivotConstraints ?? {};
  const activePivots: GroundPivotId[] = mechanismTypes.some((t) => t !== 'fourbar')
    ? ['O2', 'O4', 'O6']
    : ['O2', 'O4'];

  if (constraints.boundingBox) {
    const bb = constraints.boundingBox;
    for (const pid of activePivots) {
      const c = pc[pid];
      if (!c) continue;
      if (c.kind === 'fixed') {
        if (
          c.point[0] < bb.minX ||
          c.point[0] > bb.maxX ||
          c.point[1] < bb.minY ||
          c.point[1] > bb.maxY
        ) {
          warnings.push({
            code: `pivot-${pid}-outside-box`,
            message: `Locked pivot ${pid} lies outside the mechanism bounding box.`,
          });
        }
      } else {
        if (
          c.box.maxX < bb.minX ||
          c.box.minX > bb.maxX ||
          c.box.maxY < bb.minY ||
          c.box.minY > bb.maxY
        ) {
          warnings.push({
            code: `pivot-${pid}-disjoint-box`,
            message: `Pivot region for ${pid} does not overlap the mechanism bounding box.`,
          });
        }
      }
    }
  }

  if (pc.O2?.kind === 'fixed' && pc.O4?.kind === 'fixed') {
    const d = Math.hypot(pc.O4.point[0] - pc.O2.point[0], pc.O4.point[1] - pc.O2.point[1]);
    if (d < constraints.minLinkLength) {
      warnings.push({
        code: 'fixed-ground-too-short',
        message: `Distance between locked O2 and O4 (${d.toFixed(1)} mm) is below Lmin (${constraints.minLinkLength.toFixed(1)} mm).`,
      });
    }
    if (constraints.maxLinkLength !== null && d > constraints.maxLinkLength) {
      warnings.push({
        code: 'fixed-ground-too-long',
        message: `Distance between locked O2 and O4 (${d.toFixed(1)} mm) exceeds Lmax (${constraints.maxLinkLength.toFixed(1)} mm).`,
      });
    }
  }

  if (!target) return warnings;

  if (constraints.maxLinkLength !== null && constraints.maxLinkLength < target.diagonal * 0.5) {
    warnings.push({
      code: 'lmax-too-short',
      message: `Max link length (${constraints.maxLinkLength.toFixed(1)} mm) is less than half the target span (${target.diagonal.toFixed(1)} mm); the mechanism may not be able to reach the entire path.`,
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
