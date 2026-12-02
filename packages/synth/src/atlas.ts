import {
  computeTargetShapeSignature,
  createErrorScratch,
  evaluateClosedCurveError,
  FOURBAR_ATLAS_PARAM_COUNT,
  resampleFloat64CurveArcLength,
  SIGNATURE_DIM,
  sweepFourBarFast,
  transformFourBar,
  type Branch,
  type FastFourBarSweepOut,
  type FourBarAtlasData,
  type FourBarParams,
  type ResampledTarget,
  type TargetPlacement,
} from '@linkage-studio/core';
import { fourBarToVector } from './constraints.js';
import { createEmptyFitness, FourBarEvaluator, isBetterDeb, type FitnessResult } from './fitness.js';

export interface AtlasSeed {
  params: FourBarParams;
  vector: Float64Array;
  branch: Branch;
  fitness: FitnessResult;
}

const FREE_SIMILARITY_PLACEMENT: TargetPlacement = {
  position: 'free',
  rotation: 'free',
  scale: 'free',
};

/**
 * Stage 1 — Atlas lookup:
 * 1. Brute-force L2 scan over all 12-byte signatures (normal + mirrored) to find top K=500 matches.
 * 2. Compute exact closed-form similarity alignment via FFT cross-correlation for each match.
 * 3. Similarity-transform each normalized 4-bar onto the target.
 * 4. Evaluate under active constraints and return the best ~200 seeds (sorted by Deb's rules).
 */
export function lookupAtlasSeeds(
  atlas: FourBarAtlasData,
  target: ResampledTarget,
  evaluator: FourBarEvaluator,
  topSignatureCount = 500,
  maxSeeds = 200,
): AtlasSeed[] {
  const count = atlas.count;
  if (count === 0 || !target.closed) return [];

  const sigNormal = computeTargetShapeSignature(target, false);
  const sigMirror = computeTargetShapeSignature(target, true);
  const sigs = atlas.signatures;

  // Maintain a simple bounded top-K list via max-heap (O(N log K), K=500)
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
      // Sift up (max-heap so root is largest distance)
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
      // Sift down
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

  // Exact alignment for each top-K signature match
  const scratch = createErrorScratch(target.n, 256);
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

  for (let h = 0; h < heapSize; h++) {
    const idx = heapIdx[h]!;
    const pOff = idx * FOURBAR_ATLAS_PARAM_COUNT;
    const a = paramsArr[pOff]!;
    const b = paramsArr[pOff + 1]!;
    const c = paramsArr[pOff + 2]!;
    const pu = paramsArr[pOff + 3]!;
    const pv = paramsArr[pOff + 4]!;
    const branch = (branchesArr[idx]! >= 0 ? 1 : -1) as Branch;

    const ok = sweepFourBarFast(
      0,
      0,
      1,
      0,
      a,
      b,
      c,
      pu,
      pv,
      branch,
      scratch.sweepCount,
      scratch.sweepPx,
      scratch.sweepPy,
      sweepOut,
      true,
    );
    if (!ok) continue;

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
    );

    if (!Number.isFinite(align.scale) || align.scale <= 1e-4 || align.scale > 1e5) continue;

    const baseParams: FourBarParams = {
      O2: [0, 0],
      O4: [1, 0],
      a,
      b,
      c,
      P: [pu, pv],
      branch,
      theta0: 0,
    };

    const aligned = transformFourBar(baseParams, align.scale, align.rotRad, align.tx, align.ty);
    const vec = fourBarToVector(aligned);
    const fit = createEmptyFitness();
    evaluator.evaluate(vec, branch, fit);

    seeds.push({
      params: aligned,
      vector: vec,
      branch,
      fitness: fit,
    });
  }

  seeds.sort((x, y) => (isBetterDeb(x.fitness, y.fitness) ? -1 : isBetterDeb(y.fitness, x.fitness) ? 1 : 0));
  return seeds.slice(0, maxSeeds);
}
