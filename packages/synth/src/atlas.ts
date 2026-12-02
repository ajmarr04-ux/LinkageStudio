import {
  computeTargetShapeSignature,
  createErrorScratch,
  evaluateClosedCurveError,
  FOURBAR_ATLAS_PARAM_COUNT,
  resampleFloat64CurveArcLength,
  SIGNATURE_DIM,
  SIXBAR_ATLAS_PARAM_COUNT,
  STEPHENSON3_ATLAS_PARAM_COUNT,
  sweepFourBarFast,
  sweepMechanism,
  sweepStephenson3Fast,
  sweepWatt2Fast,
  transformMechanism,
  unpackTwoBranches,
  WATT2_ATLAS_PARAM_COUNT,
  type Branch,
  type FastFourBarSweepOut,
  type FourBarAtlasData,
  type FourBarParams,
  type MechanismAtlasData,
  type MechanismConfig,
  type MechanismType,
  type ResampledTarget,
  type Stephenson3Params,
  type TargetPlacement,
  type Watt2Params,
} from '@linkage-studio/core';
import { mechanismToVector } from './constraints.js';
import {
  createEmptyFitness,
  isBetterDeb,
  MechanismEvaluator,
  type FitnessResult,
} from './fitness.js';

export interface AtlasSeed {
  mechanism: MechanismConfig;
  vector: Float64Array;
  branches: Branch[];
  fitness: FitnessResult;
}

const FREE_SIMILARITY_PLACEMENT: TargetPlacement = {
  position: 'free',
  rotation: 'free',
  scale: 'free',
};

function normalizeAtlas(atlas: MechanismAtlasData | FourBarAtlasData): MechanismAtlasData {
  if ('mechanismType' in atlas) return atlas;
  return {
    version: atlas.version,
    mechanismType: 'fourbar',
    seed: atlas.seed,
    count: atlas.count,
    sigDim: atlas.sigDim,
    paramCount: FOURBAR_ATLAS_PARAM_COUNT,
    signatures: atlas.signatures,
    params: atlas.params,
    branches: atlas.branches,
  };
}

/**
 * Stage 1 — Atlas lookup for 4-bar, Watt II, or Stephenson III:
 * 1. Brute-force L2 scan over all 12-byte signatures (normal + mirrored) to find top K=500 matches.
 * 2. Compute exact closed-form similarity alignment via FFT cross-correlation for each match.
 * 3. Similarity-transform each normalized linkage onto the target.
 * 4. Evaluate under active constraints and return the best ~200 seeds (sorted by Deb's rules).
 */
export function lookupAtlasSeeds(
  rawAtlas: MechanismAtlasData | FourBarAtlasData,
  target: ResampledTarget,
  evaluator: MechanismEvaluator,
  topSignatureCount = 500,
  maxSeeds = 200,
): AtlasSeed[] {
  const atlas = normalizeAtlas(rawAtlas);
  const count = atlas.count;
  if (count === 0 || !target.closed) return [];
  if (atlas.mechanismType !== evaluator.mechanismType) return [];

  const sigNormal = computeTargetShapeSignature(target, false);
  const sigMirror = computeTargetShapeSignature(target, true);
  const sigs = atlas.signatures;

  const k = Math.min(topSignatureCount, count);
  const heapDist = new Int32Array(k);
  const heapIdx = new Int32Array(k);
  let heapSize = 0;

  const s0 = sigNormal[0]!, s1 = sigNormal[1]!, s2 = sigNormal[2]!, s3 = sigNormal[3]!;
  const s4 = sigNormal[4]!, s5 = sigNormal[5]!, s6 = sigNormal[6]!, s7 = sigNormal[7]!;
  const s8 = sigNormal[8]!, s9 = sigNormal[9]!, s10 = sigNormal[10]!, s11 = sigNormal[11]!;

  const m0 = sigMirror[0]!, m1 = sigMirror[1]!, m2 = sigMirror[2]!, m3 = sigMirror[3]!;
  const m4 = sigMirror[4]!, m5 = sigMirror[5]!, m6 = sigMirror[6]!, m7 = sigMirror[7]!;
  const m8 = sigMirror[8]!, m9 = sigMirror[9]!, m10 = sigMirror[10]!, m11 = sigMirror[11]!;

  for (let i = 0; i < count; i++) {
    const off = i * SIGNATURE_DIM;
    const v0 = sigs[off]!, v1 = sigs[off + 1]!, v2 = sigs[off + 2]!, v3 = sigs[off + 3]!;
    const v4 = sigs[off + 4]!, v5 = sigs[off + 5]!, v6 = sigs[off + 6]!, v7 = sigs[off + 7]!;
    const v8 = sigs[off + 8]!, v9 = sigs[off + 9]!, v10 = sigs[off + 10]!, v11 = sigs[off + 11]!;

    const dN =
      (v0 - s0) * (v0 - s0) + (v1 - s1) * (v1 - s1) + (v2 - s2) * (v2 - s2) +
      (v3 - s3) * (v3 - s3) + (v4 - s4) * (v4 - s4) + (v5 - s5) * (v5 - s5) +
      (v6 - s6) * (v6 - s6) + (v7 - s7) * (v7 - s7) + (v8 - s8) * (v8 - s8) +
      (v9 - s9) * (v9 - s9) + (v10 - s10) * (v10 - s10) + (v11 - s11) * (v11 - s11);

    const dM =
      (v0 - m0) * (v0 - m0) + (v1 - m1) * (v1 - m1) + (v2 - m2) * (v2 - m2) +
      (v3 - m3) * (v3 - m3) + (v4 - m4) * (v4 - m4) + (v5 - m5) * (v5 - m5) +
      (v6 - m6) * (v6 - m6) + (v7 - m7) * (v7 - m7) + (v8 - m8) * (v8 - m8) +
      (v9 - m9) * (v9 - m9) + (v10 - m10) * (v10 - m10) + (v11 - m11) * (v11 - m11);

    const dist = dN < dM ? dN : dM;

    if (heapSize < k) {
      let cur = heapSize++;
      heapDist[cur] = dist;
      heapIdx[cur] = i;
      while (cur > 0) {
        const parent = (cur - 1) >>> 1;
        if (heapDist[parent]! >= heapDist[cur]!) break;
        const td = heapDist[parent]!;
        const ti = heapIdx[parent]!;
        heapDist[parent] = heapDist[cur]!;
        heapIdx[parent] = heapIdx[cur]!;
        heapDist[cur] = td;
        heapIdx[cur] = ti;
        cur = parent;
      }
    } else if (dist < heapDist[0]!) {
      heapDist[0] = dist;
      heapIdx[0] = i;
      let cur = 0;
      for (;;) {
        const left = (cur << 1) + 1;
        if (left >= k) break;
        const right = left + 1;
        let largest = left;
        if (right < k && heapDist[right]! > heapDist[left]!) {
          largest = right;
        }
        if (heapDist[cur]! >= heapDist[largest]!) break;
        const td = heapDist[cur]!;
        const ti = heapIdx[cur]!;
        heapDist[cur] = heapDist[largest]!;
        heapIdx[cur] = heapIdx[largest]!;
        heapDist[largest] = td;
        heapIdx[largest] = ti;
        cur = largest;
      }
    }
  }

  const scratch = createErrorScratch(Math.max(128, target.n), 256);
  const sweepOut: FastFourBarSweepOut = {
    assembled: false,
    assembledCount: 0,
    minMu: 0,
    minX: 0,
    maxX: 0,
    minY: 0,
    maxY: 0,
  };

  const seeds: AtlasSeed[] = [];
  const paramsArr = atlas.params;
  const branchesArr = atlas.branches;
  const mechType: MechanismType = atlas.mechanismType;

  for (let h = 0; h < heapSize; h++) {
    const idx = heapIdx[h]!;
    let ok = false;
    let baseMech: MechanismConfig;
    let branches: Branch[];

    if (mechType === 'fourbar') {
      const pOff = idx * FOURBAR_ATLAS_PARAM_COUNT;
      const a = paramsArr[pOff]!;
      const b = paramsArr[pOff + 1]!;
      const c = paramsArr[pOff + 2]!;
      const pu = paramsArr[pOff + 3]!;
      const pv = paramsArr[pOff + 4]!;
      const branch = (branchesArr[idx]! >= 0 ? 1 : -1) as Branch;
      ok = sweepFourBarFast(
        0, 0, 1, 0, a, b, c, pu, pv, branch,
        scratch.sweepCount, scratch.sweepPx, scratch.sweepPy, sweepOut, true,
      );
      if (!ok) continue;
      const p: FourBarParams = {
        O2: [0, 0], O4: [1, 0], a, b, c, P: [pu, pv], branch, theta0: 0,
      };
      baseMech = { type: 'fourbar', params: p };
      branches = [branch];
    } else if (mechType === 'watt2') {
      const pOff = idx * WATT2_ATLAS_PARAM_COUNT;
      const o6x = paramsArr[pOff]!;
      const o6y = paramsArr[pOff + 1]!;
      const a = paramsArr[pOff + 2]!;
      const b = paramsArr[pOff + 3]!;
      const c = paramsArr[pOff + 4]!;
      const eu = paramsArr[pOff + 5]!;
      const ev = paramsArr[pOff + 6]!;
      const e = paramsArr[pOff + 7]!;
      const f = paramsArr[pOff + 8]!;
      const pu = paramsArr[pOff + 9]!;
      const pv = paramsArr[pOff + 10]!;
      const [b1, b2] = unpackTwoBranches(branchesArr[idx]!);
      ok = sweepWatt2Fast(
        0, 0, 1, 0, o6x, o6y, a, b, c, eu, ev, e, f, pu, pv, b1, b2,
        scratch.sweepCount, scratch.sweepPx, scratch.sweepPy, sweepOut, true,
      );
      if (!ok) continue;
      const p: Watt2Params = {
        O2: [0, 0], O4: [1, 0], O6: [o6x, o6y],
        a, b, c, E: [eu, ev], e, f, P: [pu, pv], branches: [b1, b2], theta0: 0,
      };
      baseMech = { type: 'watt2', params: p };
      branches = [b1, b2];
    } else if (mechType === 'stephenson3') {
      const pOff = idx * STEPHENSON3_ATLAS_PARAM_COUNT;
      const o6x = paramsArr[pOff]!;
      const o6y = paramsArr[pOff + 1]!;
      const a = paramsArr[pOff + 2]!;
      const b = paramsArr[pOff + 3]!;
      const c = paramsArr[pOff + 4]!;
      const cu = paramsArr[pOff + 5]!;
      const cv = paramsArr[pOff + 6]!;
      const d2 = paramsArr[pOff + 7]!;
      const f = paramsArr[pOff + 8]!;
      const pu = paramsArr[pOff + 9]!;
      const pv = paramsArr[pOff + 10]!;
      const [b1, b2] = unpackTwoBranches(branchesArr[idx]!);
      ok = sweepStephenson3Fast(
        0, 0, 1, 0, o6x, o6y, a, b, c, cu, cv, d2, f, pu, pv, b1, b2,
        scratch.sweepCount, scratch.sweepPx, scratch.sweepPy, sweepOut, true,
      );
      if (!ok) continue;
      const p: Stephenson3Params = {
        O2: [0, 0], O4: [1, 0], O6: [o6x, o6y],
        a, b, c, C: [cu, cv], d2, f, P: [pu, pv], branches: [b1, b2], theta0: 0,
      };
      baseMech = { type: 'stephenson3', params: p };
      branches = [b1, b2];
    } else {
      const pOff = idx * SIXBAR_ATLAS_PARAM_COUNT;
      const p0 = paramsArr[pOff]!;
      const p1 = paramsArr[pOff + 1]!;
      const p2 = paramsArr[pOff + 2]!;
      const p3 = paramsArr[pOff + 3]!;
      const p4 = paramsArr[pOff + 4]!;
      const p5 = paramsArr[pOff + 5]!;
      const p6 = paramsArr[pOff + 6]!;
      const p7 = paramsArr[pOff + 7]!;
      const p8 = paramsArr[pOff + 8]!;
      const p9 = paramsArr[pOff + 9]!;
      const p10 = paramsArr[pOff + 10]!;
      const [b1, b2] = unpackTwoBranches(branchesArr[idx]!);
      if (mechType === 'watt1') {
        baseMech = { type: 'watt1', params: { O2: [0, 0], O4: [1, 0], a: p0, b: p1, c: p2, C: [p3, p4], E: [p5, p6], e: p7, f: p8, P: [p9, p10], branches: [b1, b2], theta0: 0 } };
        branches = [b1, b2];
      } else if (mechType === 'watt1Ternary') {
        baseMech = { type: 'watt1Ternary', params: { O2: [0, 0], O4: [1, 0], a: p0, b: p1, c: p2, C: [p3, p4], E: [p5, p6], e: p7, f: p8, P: [p9, p10], branches: [b1, b2], theta0: 0 } };
        branches = [b1, b2];
      } else if (mechType === 'watt2Ternary') {
        baseMech = { type: 'watt2Ternary', params: { O2: [0, 0], O4: [1, 0], O6: [p0, p1], a: p2, b: p3, c: p4, E: [p5, p6], e: p7, f: p8, P: [p9, p10], branches: [b1, b2], theta0: 0 } };
        branches = [b1, b2];
      } else if (mechType === 'stephenson1') {
        baseMech = { type: 'stephenson1', params: { O2: [0, 0], O4: [1, 0], a: p0, b: p1, c: p2, C: [p3, p4], E: [p5, p6], e: p7, f: p8, P: [p9, p10], branches: [b1, b2], theta0: 0 } };
        branches = [b1, b2];
      } else if (mechType === 'stephenson2A') {
        baseMech = { type: 'stephenson2A', params: { O2: [0, 0], O4: [1, 0], a: p0, b: p1, c: p2, C: [p3, p4], E: [p5, p6], d2: p7, f: p8, P: [p9, p10], theta0: 0 } };
        branches = [1];
      } else if (mechType === 'stephenson2B') {
        baseMech = { type: 'stephenson2B', params: { O2: [0, 0], O4: [1, 0], a: p0, b: p1, d2: p2, C: [p3, p4], E: [p5, p6], c: p7, e: p8, P: [p9, p10], theta0: 0 } };
        branches = [1];
      } else if (mechType === 'stephenson3B') {
        baseMech = { type: 'stephenson3B', params: { O2: [0, 0], O4: [1, 0], O6: [p0, p1], a: p2, b: p3, c: p4, C: [p5, p6], d2: p7, f: p8, P: [p9, p10], theta0: 0 } };
        branches = [1];
      } else {
        continue;
      }
      const sw = sweepMechanism(baseMech, { numSamples: scratch.sweepCount, mode: 'crank' });
      if (!sw.isClosedCircuit) continue;
      scratch.sweepPx.set(sw.px);
      scratch.sweepPy.set(sw.py);
    }

    resampleFloat64CurveArcLength(
      scratch.sweepPx,
      scratch.sweepPy,
      scratch.sweepCount,
      target.n,
      true,
      scratch.resX,
      scratch.resY,
      scratch.cumLen,
    );

    const align = evaluateClosedCurveError(
      scratch.resX,
      scratch.resY,
      target,
      FREE_SIMILARITY_PLACEMENT,
      scratch,
      false,
      evaluator.constraints.crankDirection,
    );

    if (!Number.isFinite(align.scale) || align.scale <= 1e-4 || align.scale > 1e5) continue;

    const aligned = transformMechanism(baseMech, align.scale, align.rotRad, align.tx, align.ty);

    const vec = mechanismToVector(aligned);
    const fit = createEmptyFitness();
    evaluator.evaluate(vec, branches, fit);

    seeds.push({
      mechanism: aligned,
      vector: vec,
      branches,
      fitness: fit,
    });
  }

  seeds.sort((x, y) =>
    isBetterDeb(x.fitness, y.fitness) ? -1 : isBetterDeb(y.fitness, x.fitness) ? 1 : 0,
  );
  return seeds.slice(0, maxSeeds);
}
