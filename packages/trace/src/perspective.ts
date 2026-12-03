import type { Vec2 } from '@linkage-studio/core';
import type { PerspectiveCorners, RgbaImage } from './types.js';

/**
 * Downscale an RGBA image so its longer dimension is at most `maxLongSide` pixels.
 * Returns the original image unchanged if already within bounds.
 */
export function downscaleImage(img: RgbaImage, maxLongSide = 2000): RgbaImage {
  const { width, height, data } = img;
  const longSide = Math.max(width, height);
  if (longSide <= maxLongSide || maxLongSide <= 0) {
    return img;
  }

  const scale = maxLongSide / longSide;
  const outW = Math.max(1, Math.round(width * scale));
  const outH = Math.max(1, Math.round(height * scale));
  const out = new Uint8ClampedArray(outW * outH * 4);

  const sxRatio = width / outW;
  const syRatio = height / outH;

  for (let y = 0; y < outH; y++) {
    const sy = (y + 0.5) * syRatio - 0.5;
    const y0 = Math.max(0, Math.min(height - 1, Math.floor(sy)));
    const y1 = Math.min(height - 1, y0 + 1);
    const fy = Math.max(0, sy - y0);
    const invFy = 1 - fy;

    for (let x = 0; x < outW; x++) {
      const sx = (x + 0.5) * sxRatio - 0.5;
      const x0 = Math.max(0, Math.min(width - 1, Math.floor(sx)));
      const x1 = Math.min(width - 1, x0 + 1);
      const fx = Math.max(0, sx - x0);
      const invFx = 1 - fx;

      const w00 = invFx * invFy;
      const w10 = fx * invFy;
      const w01 = invFx * fy;
      const w11 = fx * fy;

      const i00 = (y0 * width + x0) * 4;
      const i10 = (y0 * width + x1) * 4;
      const i01 = (y1 * width + x0) * 4;
      const i11 = (y1 * width + x1) * 4;
      const dst = (y * outW + x) * 4;

      out[dst] = Math.round(
        data[i00]! * w00 + data[i10]! * w10 + data[i01]! * w01 + data[i11]! * w11,
      );
      out[dst + 1] = Math.round(
        data[i00 + 1]! * w00 + data[i10 + 1]! * w10 + data[i01 + 1]! * w01 + data[i11 + 1]! * w11,
      );
      out[dst + 2] = Math.round(
        data[i00 + 2]! * w00 + data[i10 + 2]! * w10 + data[i01 + 2]! * w01 + data[i11 + 2]! * w11,
      );
      out[dst + 3] = Math.round(
        data[i00 + 3]! * w00 + data[i10 + 3]! * w10 + data[i01 + 3]! * w01 + data[i11 + 3]! * w11,
      );
    }
  }

  return { width: outW, height: outH, data: out };
}

/**
 * Solve a 3x3 projective homography H (returned as 9-element row-major Float64Array, H[8] = 1)
 * mapping 4 source points `src` to 4 destination points `dst`.
 */
export function computeHomography(
  src: readonly [Vec2, Vec2, Vec2, Vec2],
  dst: readonly [Vec2, Vec2, Vec2, Vec2],
): Float64Array {
  // 8x8 linear system A * h = b for h = [h0, h1, h2, h3, h4, h5, h6, h7]
  const A: number[][] = [];
  const b: number[] = [];

  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i]!;
    const [u, v] = dst[i]!;
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }

  // Gaussian elimination with partial pivoting
  const n = 8;
  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let pivotVal = Math.abs(A[col]![col]!);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(A[r]![col]!);
      if (v > pivotVal) {
        pivotVal = v;
        pivotRow = r;
      }
    }
    if (pivotVal < 1e-12) {
      throw new Error('Degenerate perspective corners (collinear points)');
    }
    if (pivotRow !== col) {
      const tmpRow = A[col]!;
      A[col] = A[pivotRow]!;
      A[pivotRow] = tmpRow;
      const tmpB = b[col]!;
      b[col] = b[pivotRow]!;
      b[pivotRow] = tmpB;
    }

    const diag = A[col]![col]!;
    for (let r = col + 1; r < n; r++) {
      const factor = A[r]![col]! / diag;
      if (factor === 0) continue;
      for (let c = col; c < n; c++) {
        A[r]![c] = A[r]![c]! - factor * A[col]![c]!;
      }
      b[r] = b[r]! - factor * b[col]!;
    }
  }

  const h = new Float64Array(9);
  h[8] = 1;
  for (let r = n - 1; r >= 0; r--) {
    let sum = b[r]!;
    for (let c = r + 1; c < n; c++) {
      sum -= A[r]![c]! * h[c]!;
    }
    h[r] = sum / A[r]![r]!;
  }
  return h;
}

export function applyHomography(H: Float64Array, x: number, y: number): Vec2 {
  const w = H[6]! * x + H[7]! * y + H[8]!;
  const invW = Math.abs(w) > 1e-12 ? 1 / w : 1;
  return [
    (H[0]! * x + H[1]! * y + H[2]!) * invW,
    (H[3]! * x + H[4]! * y + H[5]!) * invW,
  ];
}

/**
 * Warp the 4-corner perspective quad `[TL, TR, BR, BL]` from `img` into a rectangular
 * RGBA image using inverse homography + bilinear interpolation.
 */
export function warpPerspective(
  img: RgbaImage,
  corners: PerspectiveCorners,
  maxLongSide = 2000,
): RgbaImage {
  const [tl, tr, br, bl] = corners;
  const topW = Math.hypot(tr[0] - tl[0], tr[1] - tl[1]);
  const botW = Math.hypot(br[0] - bl[0], br[1] - bl[1]);
  const leftH = Math.hypot(bl[0] - tl[0], bl[1] - tl[1]);
  const rightH = Math.hypot(br[0] - tr[0], br[1] - tr[1]);

  let outW = Math.max(16, Math.round(Math.max(topW, botW)));
  let outH = Math.max(16, Math.round(Math.max(leftH, rightH)));
  const longSide = Math.max(outW, outH);
  if (longSide > maxLongSide) {
    const s = maxLongSide / longSide;
    outW = Math.max(16, Math.round(outW * s));
    outH = Math.max(16, Math.round(outH * s));
  }

  // Inverse homography: destination rectangle -> source quad
  const dstRect: [Vec2, Vec2, Vec2, Vec2] = [
    [0, 0],
    [outW - 1, 0],
    [outW - 1, outH - 1],
    [0, outH - 1],
  ];
  const Hinv = computeHomography(dstRect, corners);

  const { width, height, data } = img;
  const out = new Uint8ClampedArray(outW * outH * 4);
  const h0 = Hinv[0]!, h1 = Hinv[1]!, h2 = Hinv[2]!;
  const h3 = Hinv[3]!, h4 = Hinv[4]!, h5 = Hinv[5]!;
  const h6 = Hinv[6]!, h7 = Hinv[7]!, h8 = Hinv[8]!;

  for (let y = 0; y < outH; y++) {
    for (let x = 0; x < outW; x++) {
      const denom = h6 * x + h7 * y + h8;
      const sx = (h0 * x + h1 * y + h2) / denom;
      const sy = (h3 * x + h4 * y + h5) / denom;
      const dstIdx = (y * outW + x) * 4;

      if (sx < 0 || sy < 0 || sx > width - 1 || sy > height - 1) {
        out[dstIdx] = 255;
        out[dstIdx + 1] = 255;
        out[dstIdx + 2] = 255;
        out[dstIdx + 3] = 255;
        continue;
      }

      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const x1 = Math.min(width - 1, x0 + 1);
      const y1 = Math.min(height - 1, y0 + 1);
      const fx = sx - x0;
      const fy = sy - y0;
      const invFx = 1 - fx;
      const invFy = 1 - fy;

      const w00 = invFx * invFy;
      const w10 = fx * invFy;
      const w01 = invFx * fy;
      const w11 = fx * fy;

      const i00 = (y0 * width + x0) * 4;
      const i10 = (y0 * width + x1) * 4;
      const i01 = (y1 * width + x0) * 4;
      const i11 = (y1 * width + x1) * 4;

      out[dstIdx] = Math.round(
        data[i00]! * w00 + data[i10]! * w10 + data[i01]! * w01 + data[i11]! * w11,
      );
      out[dstIdx + 1] = Math.round(
        data[i00 + 1]! * w00 + data[i10 + 1]! * w10 + data[i01 + 1]! * w01 + data[i11 + 1]! * w11,
      );
      out[dstIdx + 2] = Math.round(
        data[i00 + 2]! * w00 + data[i10 + 2]! * w10 + data[i01 + 2]! * w01 + data[i11 + 2]! * w11,
      );
      out[dstIdx + 3] = 255;
    }
  }

  return { width: outW, height: outH, data: out };
}
