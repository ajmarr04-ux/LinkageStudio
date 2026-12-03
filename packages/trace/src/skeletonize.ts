/**
 * Zhang-Suen 1-pixel morphological skeletonization optimized with an active-foreground
 * pixel list so 2000x2000 images thin in ~50-200 ms instead of scanning every pixel each pass.
 *
 * Neighbor indexing around pixel P1 = (x, y):
 *   P9 P2 P3
 *   P8 P1 P4
 *   P7 P6 P5
 */
export function zhangSuenThinning(
  binary: Uint8Array,
  width: number,
  height: number,
  maxIterations = 120,
): Uint8Array {
  const skel = new Uint8Array(binary);
  if (width < 3 || height < 3) return skel;

  // Clear 1-px border so neighbor lookups never go out of bounds
  for (let x = 0; x < width; x++) {
    skel[x] = 0;
    skel[(height - 1) * width + x] = 0;
  }
  for (let y = 0; y < height; y++) {
    skel[y * width] = 0;
    skel[y * width + (width - 1)] = 0;
  }

  // Build initial active foreground pixel list
  let activeCount = 0;
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      if (skel[row + x] === 1) activeCount++;
    }
  }
  if (activeCount === 0) return skel;

  let active = new Int32Array(activeCount);
  let nextActive = new Int32Array(activeCount);
  const toRemove = new Int32Array(activeCount);

  let ai = 0;
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const idx = row + x;
      if (skel[idx] === 1) active[ai++] = idx;
    }
  }

  const w = width;

  for (let iter = 0; iter < maxIterations; iter++) {
    let anyChanged = false;

    for (let step = 0; step < 2; step++) {
      let remCount = 0;
      let nextCount = 0;

      for (let i = 0; i < activeCount; i++) {
        const idx = active[i]!;
        if (skel[idx] === 0) continue;

        const p2 = skel[idx - w]!;
        const p3 = skel[idx - w + 1]!;
        const p4 = skel[idx + 1]!;
        const p5 = skel[idx + w + 1]!;
        const p6 = skel[idx + w]!;
        const p7 = skel[idx + w - 1]!;
        const p8 = skel[idx - 1]!;
        const p9 = skel[idx - w - 1]!;

        const neighbors = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
        if (neighbors < 2 || neighbors > 6) {
          nextActive[nextCount++] = idx;
          continue;
        }

        // Count 0 -> 1 transitions in clockwise order P2..P9..P2
        const transitions =
          (p2 === 0 && p3 === 1 ? 1 : 0) +
          (p3 === 0 && p4 === 1 ? 1 : 0) +
          (p4 === 0 && p5 === 1 ? 1 : 0) +
          (p5 === 0 && p6 === 1 ? 1 : 0) +
          (p6 === 0 && p7 === 1 ? 1 : 0) +
          (p7 === 0 && p8 === 1 ? 1 : 0) +
          (p8 === 0 && p9 === 1 ? 1 : 0) +
          (p9 === 0 && p2 === 1 ? 1 : 0);

        if (transitions !== 1) {
          nextActive[nextCount++] = idx;
          continue;
        }

        const cond =
          step === 0
            ? p2 * p4 * p6 === 0 && p4 * p6 * p8 === 0
            : p2 * p4 * p8 === 0 && p2 * p6 * p8 === 0;

        if (cond) {
          toRemove[remCount++] = idx;
        } else {
          nextActive[nextCount++] = idx;
        }
      }

      if (remCount > 0) {
        anyChanged = true;
        for (let r = 0; r < remCount; r++) {
          skel[toRemove[r]!] = 0;
        }
      }

      // Swap active buffers
      const tmp = active;
      active = nextActive;
      nextActive = tmp;
      activeCount = nextCount;
    }

    if (!anyChanged || activeCount === 0) break;
  }

  return skel;
}
