import type { Bounds2D, Vec2 } from '@linkage-studio/core';
import type { TracedCurve } from './types.js';

// 4-connected neighbors first, then 8-connected diagonals
const DX = [1, -1, 0, 0, 1, -1, 1, -1];
const DY = [0, 0, 1, -1, 1, -1, -1, 1];
const STEP_LEN = [1, 1, 1, 1, Math.SQRT2, Math.SQRT2, Math.SQRT2, Math.SQRT2];

function countNeighbors8(skel: Uint8Array, idx: number, w: number): number {
  return (
    skel[idx + 1]! +
    skel[idx - 1]! +
    skel[idx + w]! +
    skel[idx - w]! +
    skel[idx + w + 1]! +
    skel[idx - w - 1]! +
    skel[idx - w + 1]! +
    skel[idx + w - 1]!
  );
}

function getNeighbors8(skel: Uint8Array, idx: number, w: number, out: number[]): number {
  out.length = 0;
  for (let d = 0; d < 8; d++) {
    const nIdx = idx + DX[d]! + DY[d]! * w;
    if (skel[nIdx] === 1) out.push(nIdx);
  }
  return out.length;
}

/**
 * Remove short spurs (branches terminating at a degree-1 endpoint and meeting a junction
 * within `minSpurLengthPx`). Mutates a copy of `skeleton` and returns the pruned mask.
 */
export function pruneSkeletonSpurs(
  skeleton: Uint8Array,
  width: number,
  height: number,
  minSpurLengthPx = 12,
): Uint8Array {
  const skel = new Uint8Array(skeleton);
  if (minSpurLengthPx <= 0 || width < 3 || height < 3) return skel;

  const nbrs: number[] = [];

  for (let pass = 0; pass < 8; pass++) {
    let prunedAny = false;

    for (let y = 1; y < height - 1; y++) {
      const row = y * width;
      for (let x = 1; x < width - 1; x++) {
        const startIdx = row + x;
        if (skel[startIdx] !== 1) continue;
        if (countNeighbors8(skel, startIdx, width) !== 1) continue;

        // Walk from endpoint until junction (deg >= 3), another endpoint, or length >= threshold
        const branch: number[] = [startIdx];
        let prev = -1;
        let cur = startIdx;
        let len = 0;
        let hitJunction = false;

        while (len < minSpurLengthPx) {
          getNeighbors8(skel, cur, width, nbrs);
          let next = -1;
          for (let i = 0; i < nbrs.length; i++) {
            const cand = nbrs[i]!;
            if (cand !== prev) {
              next = cand;
              break;
            }
          }
          if (next === -1) break;

          const nx = next % width;
          const ny = (next - nx) / width;
          const cx = cur % width;
          const cy = (cur - cx) / width;
          len += Math.hypot(nx - cx, ny - cy);

          const nextDeg = countNeighbors8(skel, next, width);
          if (nextDeg >= 3) {
            hitJunction = true;
            break;
          }
          if (nextDeg <= 1) {
            // Isolated tiny fragment, not a spur off a junction
            break;
          }
          branch.push(next);
          prev = cur;
          cur = next;
        }

        if (hitJunction && len < minSpurLengthPx) {
          for (let i = 0; i < branch.length; i++) {
            skel[branch[i]!] = 0;
          }
          prunedAny = true;
        }
      }
    }

    if (!prunedAny) break;
  }

  // Exact topology-preserving 8-connected simple-pixel cleanup:
  // A pixel with >= 2 neighbors is redundant if its 8-neighbors form a single 8-connected
  // component (so removing it cannot disconnect any two neighbors). This eliminates all
  // diagonal stair-step L-corners and 1-px T-junction bumps.
  for (let pass = 0; pass < 4; pass++) {
    let removedAny = false;
    for (let y = 1; y < height - 1; y++) {
      const row = y * width;
      for (let x = 1; x < width - 1; x++) {
        const idx = row + x;
        if (skel[idx] !== 1) continue;

        const mask =
          (skel[idx - width]! << 0) |
          (skel[idx - width + 1]! << 1) |
          (skel[idx + 1]! << 2) |
          (skel[idx + width + 1]! << 3) |
          (skel[idx + width]! << 4) |
          (skel[idx + width - 1]! << 5) |
          (skel[idx - 1]! << 6) |
          (skel[idx - width - 1]! << 7);

        if (IS_SIMPLE_8[mask] === 1) {
          skel[idx] = 0;
          removedAny = true;
        }
      }
    }
    if (!removedAny) break;
  }

  return skel;
}

/**
 * Precomputed 256-entry LUT: 1 iff the 8-neighborhood bitmask (bits 0..7 = N,NE,E,SE,S,SW,W,NW)
 * has >= 2 set bits AND all set bits form a single 8-connected component.
 */
const IS_SIMPLE_8: Uint8Array = (() => {
  const lut = new Uint8Array(256);
  const rx = [0, 1, 1, 1, 0, -1, -1, -1];
  const ry = [-1, -1, 0, 1, 1, 1, 0, -1];

  for (let mask = 0; mask < 256; mask++) {
    let count = 0;
    let first = -1;
    for (let b = 0; b < 8; b++) {
      if ((mask & (1 << b)) !== 0) {
        count++;
        if (first === -1) first = b;
      }
    }
    if (count < 2) continue;

    // BFS over set bits using 8-adjacency on the 3x3 ring
    let visited = 1 << first;
    const queue = [first];
    let reached = 1;
    while (queue.length > 0) {
      const u = queue.pop()!;
      for (let v = 0; v < 8; v++) {
        if ((mask & (1 << v)) === 0 || (visited & (1 << v)) !== 0) continue;
        if (Math.abs(rx[u]! - rx[v]!) <= 1 && Math.abs(ry[u]! - ry[v]!) <= 1) {
          visited |= 1 << v;
          reached++;
          queue.push(v);
        }
      }
    }
    if (reached === count) {
      lut[mask] = 1;
    }
  }
  return lut;
})();

export function pointInPolygon(pt: Vec2, polygon: readonly Vec2[]): boolean {
  if (polygon.length < 3) return true;
  const x = pt[0];
  const y = pt[1];
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i]![0];
    const yi = polygon[i]![1];
    const xj = polygon[j]![0];
    const yj = polygon[j]![1];
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function computeCurveBoundsAndLength(pts: readonly Vec2[], closed: boolean): {
  bounds: Bounds2D;
  lengthPx: number;
} {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let lengthPx = 0;

  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    if (p[0] < minX) minX = p[0];
    if (p[0] > maxX) maxX = p[0];
    if (p[1] < minY) minY = p[1];
    if (p[1] > maxY) maxY = p[1];
    if (i > 0) {
      const prev = pts[i - 1]!;
      lengthPx += Math.hypot(p[0] - prev[0], p[1] - prev[1]);
    }
  }
  if (closed && pts.length >= 3) {
    const first = pts[0]!;
    const last = pts[pts.length - 1]!;
    lengthPx += Math.hypot(first[0] - last[0], first[1] - last[1]);
  }
  return {
    bounds: {
      minX,
      maxX,
      minY,
      maxY,
      width: Math.max(0, maxX - minX),
      height: Math.max(0, maxY - minY),
    },
    lengthPx,
  };
}

/**
 * Walk a 1-px skeleton mask into ordered polylines, splitting at junctions (degree >= 3)
 * and pruning short spurs. Also extracts closed loops and supports optional lasso filtering.
 */
export function traceSkeletonToPolylines(
  skeleton: Uint8Array,
  width: number,
  height: number,
  options: {
    minSpurLengthPx?: number;
    minCurveLengthPx?: number;
    lassoPolygon?: Vec2[] | null;
  } = {},
): TracedCurve[] {
  const minSpurLengthPx = options.minSpurLengthPx ?? 12;
  const minCurveLengthPx = options.minCurveLengthPx ?? 20;
  const lasso = options.lassoPolygon && options.lassoPolygon.length >= 3 ? options.lassoPolygon : null;

  const skel = pruneSkeletonSpurs(skeleton, width, height, minSpurLengthPx);

  // Compute degree map & collect endpoints / junctions
  const deg = new Uint8Array(width * height);
  const nodes: number[] = [];
  const allFg: number[] = [];

  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const idx = row + x;
      if (skel[idx] !== 1) continue;
      const d = countNeighbors8(skel, idx, width);
      deg[idx] = d;
      allFg.push(idx);
      if (d === 1 || d >= 3) {
        nodes.push(idx);
      }
    }
  }

  // Track visited edges using canonical pair key (minIdx * total + maxIdx) via BigInt or Map
  const visitedEdge = new Set<string>();
  const visitedPixel = new Uint8Array(width * height);
  const edgeKey = (a: number, b: number) => (a < b ? `${a}:${b}` : `${b}:${a}`);

  const rawCurves: Array<{ points: Vec2[]; closed: boolean }> = [];
  const nbrs: number[] = [];

  const toVec2 = (idx: number): Vec2 => {
    const x = idx % width;
    const y = (idx - x) / width;
    return [x, y];
  };

  // 1. Trace all paths starting from endpoints (deg 1) and junctions (deg >= 3)
  for (let ni = 0; ni < nodes.length; ni++) {
    const startIdx = nodes[ni]!;
    getNeighbors8(skel, startIdx, width, nbrs);

    for (let k = 0; k < nbrs.length; k++) {
      const firstNext = nbrs[k]!;
      const ek0 = edgeKey(startIdx, firstNext);
      if (visitedEdge.has(ek0)) continue;

      const pts: Vec2[] = [toVec2(startIdx)];
      visitedEdge.add(ek0);
      visitedPixel[startIdx] = 1;

      let prev = startIdx;
      let cur = firstNext;

      while (true) {
        pts.push(toVec2(cur));
        visitedPixel[cur] = 1;

        const d = deg[cur]!;
        if (d !== 2) {
          // Reached another endpoint or junction
          break;
        }

        // Continue along the single unvisited neighbor (preferring 4-connected)
        let next = -1;
        for (let dir = 0; dir < 8; dir++) {
          const cand = cur + DX[dir]! + DY[dir]! * width;
          if (skel[cand] === 1 && cand !== prev) {
            next = cand;
            break;
          }
        }
        if (next === -1) break;
        const ek = edgeKey(cur, next);
        if (visitedEdge.has(ek)) break;
        visitedEdge.add(ek);
        prev = cur;
        cur = next;
      }

      const isLoop = cur === startIdx && pts.length >= 6;
      rawCurves.push({ points: pts, closed: isLoop });
    }
  }

  // 2. Trace isolated closed loops (all pixels have degree 2, never reached from nodes)
  for (let fi = 0; fi < allFg.length; fi++) {
    const startIdx = allFg[fi]!;
    if (visitedPixel[startIdx] === 1 || deg[startIdx] !== 2) continue;

    const pts: Vec2[] = [toVec2(startIdx)];
    visitedPixel[startIdx] = 1;

    let prev = startIdx;
    let cur = -1;
    for (let dir = 0; dir < 8; dir++) {
      const cand = startIdx + DX[dir]! + DY[dir]! * width;
      if (skel[cand] === 1) {
        cur = cand;
        break;
      }
    }
    if (cur === -1) continue;

    while (cur !== startIdx && cur !== -1) {
      pts.push(toVec2(cur));
      visitedPixel[cur] = 1;

      let next = -1;
      for (let dir = 0; dir < 8; dir++) {
        const cand = cur + DX[dir]! + DY[dir]! * width;
        if (skel[cand] === 1 && cand !== prev) {
          if (cand === startIdx && pts.length >= 4) {
            next = startIdx;
            break;
          }
          if (visitedPixel[cand] === 0) {
            next = cand;
            break;
          }
        }
      }
      prev = cur;
      cur = next;
    }

    if (pts.length >= 6) {
      rawCurves.push({ points: pts, closed: cur === startIdx });
    }
  }

  // Filter by length & lasso, compute metadata, sort descending by length
  const curves: TracedCurve[] = [];
  for (const rc of rawCurves) {
    if (rc.points.length < 3) continue;
    const { bounds, lengthPx } = computeCurveBoundsAndLength(rc.points, rc.closed);
    if (lengthPx < minCurveLengthPx) continue;

    if (lasso) {
      let insideCount = 0;
      const step = Math.max(1, Math.floor(rc.points.length / 20));
      let sampled = 0;
      for (let i = 0; i < rc.points.length; i += step) {
        sampled++;
        if (pointInPolygon(rc.points[i]!, lasso)) insideCount++;
      }
      if (insideCount < Math.ceil(sampled * 0.4)) continue;
    }

    curves.push({
      id: 0,
      points: rc.points,
      lengthPx,
      closed: rc.closed,
      bounds,
    });
  }

  curves.sort((a, b) => b.lengthPx - a.lengthPx);

  return curves.map((c, idx) => ({
    ...c,
    id: idx,
  }));
}

/**
 * Join one or more selected candidate curves into a single continuous polyline,
 * automatically orienting each segment to minimize endpoint jumps.
 */
export function joinSelectedCurves(
  curves: readonly TracedCurve[],
  selectedIds: readonly number[],
): { points: Vec2[]; closed: boolean } {
  const picked = selectedIds
    .map((id) => curves.find((c) => c.id === id))
    .filter((c): c is TracedCurve => c !== undefined && c.points.length >= 2);

  if (picked.length === 0) {
    return { points: [], closed: false };
  }
  if (picked.length === 1) {
    return {
      points: picked[0]!.points.map((p) => [p[0], p[1]] as Vec2),
      closed: picked[0]!.closed,
    };
  }

  // Start with first segment; orient it towards the second segment
  const firstPts = picked[0]!.points;
  const secondPts = picked[1]!.points;
  const fStart = firstPts[0]!;
  const fEnd = firstPts[firstPts.length - 1]!;
  const sStart = secondPts[0]!;
  const sEnd = secondPts[secondPts.length - 1]!;

  const dEnd = Math.min(
    Math.hypot(fEnd[0] - sStart[0], fEnd[1] - sStart[1]),
    Math.hypot(fEnd[0] - sEnd[0], fEnd[1] - sEnd[1]),
  );
  const dStart = Math.min(
    Math.hypot(fStart[0] - sStart[0], fStart[1] - sStart[1]),
    Math.hypot(fStart[0] - sEnd[0], fStart[1] - sEnd[1]),
  );

  const merged: Vec2[] =
    dStart < dEnd
      ? [...firstPts].reverse().map((p) => [p[0], p[1]] as Vec2)
      : firstPts.map((p) => [p[0], p[1]] as Vec2);

  for (let i = 1; i < picked.length; i++) {
    const seg = picked[i]!.points;
    const tail = merged[merged.length - 1]!;
    const segStart = seg[0]!;
    const segEnd = seg[seg.length - 1]!;
    const distToStart = Math.hypot(tail[0] - segStart[0], tail[1] - segStart[1]);
    const distToEnd = Math.hypot(tail[0] - segEnd[0], tail[1] - segEnd[1]);
    const ordered = distToEnd < distToStart ? [...seg].reverse() : seg;
    const startOffset =
      Math.hypot(tail[0] - ordered[0]![0], tail[1] - ordered[0]![1]) < 1.5 ? 1 : 0;
    for (let j = startOffset; j < ordered.length; j++) {
      merged.push([ordered[j]![0], ordered[j]![1]]);
    }
  }

  // Detect if joined endpoints meet closely
  const totalLen = computeCurveBoundsAndLength(merged, false).lengthPx;
  const gap = Math.hypot(
    merged[0]![0] - merged[merged.length - 1]![0],
    merged[0]![1] - merged[merged.length - 1]![1],
  );
  const closed = totalLen > 0 && gap <= Math.max(4, totalLen * 0.025);
  return { points: merged, closed };
}

export { STEP_LEN };
