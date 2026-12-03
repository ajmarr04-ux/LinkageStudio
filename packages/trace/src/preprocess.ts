import type { RgbaImage } from './types.js';

/**
 * Convert an RGBA image to 8-bit luma grayscale (composite transparent pixels over white).
 */
export function toGrayscale(img: RgbaImage): Uint8Array {
  const { width, height, data } = img;
  const n = width * height;
  const gray = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const off = i << 2;
    const a = data[off + 3]! / 255;
    const r = data[off]! * a + 255 * (1 - a);
    const g = data[off + 1]! * a + 255 * (1 - a);
    const b = data[off + 2]! * a + 255 * (1 - a);
    gray[i] = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
  }
  return gray;
}

/**
 * Fast O(W*H) separable box blur (2 passes approximate a smooth Gaussian).
 */
export function boxBlurSeparable(
  gray: Uint8Array,
  width: number,
  height: number,
  radius: number,
): Uint8Array {
  const r = Math.max(0, Math.floor(radius));
  if (r === 0 || width < 2 || height < 2) {
    return new Uint8Array(gray);
  }

  const tmp = new Uint8Array(width * height);
  const out = new Uint8Array(width * height);
  const diam = 2 * r + 1;

  // Horizontal pass
  for (let y = 0; y < height; y++) {
    const rowOff = y * width;
    let sum = 0;
    for (let k = -r; k <= r; k++) {
      const cx = k < 0 ? 0 : k >= width ? width - 1 : k;
      sum += gray[rowOff + cx]!;
    }
    tmp[rowOff] = Math.round(sum / diam);
    for (let x = 1; x < width; x++) {
      const addX = x + r >= width ? width - 1 : x + r;
      const remX = x - r - 1 < 0 ? 0 : x - r - 1;
      sum += gray[rowOff + addX]! - gray[rowOff + remX]!;
      tmp[rowOff + x] = Math.round(sum / diam);
    }
  }

  // Vertical pass
  for (let x = 0; x < width; x++) {
    let sum = 0;
    for (let k = -r; k <= r; k++) {
      const cy = k < 0 ? 0 : k >= height ? height - 1 : k;
      sum += tmp[cy * width + x]!;
    }
    out[x] = Math.round(sum / diam);
    for (let y = 1; y < height; y++) {
      const addY = y + r >= height ? height - 1 : y + r;
      const remY = y - r - 1 < 0 ? 0 : y - r - 1;
      sum += tmp[addY * width + x]! - tmp[remY * width + x]!;
      out[y * width + x] = Math.round(sum / diam);
    }
  }

  return out;
}

/**
 * O(W*H) adaptive local-mean thresholding using a 2D integral image (summed-area table).
 * Handles uneven phone-photo lighting and shading cleanly.
 *
 * Output is a binary Uint8Array (1 = foreground stroke, 0 = background).
 */
export function adaptiveThresholdIntegral(
  gray: Uint8Array,
  width: number,
  height: number,
  windowRadius = 15,
  thresholdBias = 12,
  invert = false,
): Uint8Array {
  const r = Math.max(2, Math.floor(windowRadius));
  const stride = width + 1;
  // Float64Array avoids any 32-bit overflow up to 2000x2000*255 (~1e9)
  const integral = new Float64Array(stride * (height + 1));

  for (let y = 0; y < height; y++) {
    let rowSum = 0;
    const srcRow = y * width;
    const dstRow = (y + 1) * stride;
    const prevRow = y * stride;
    for (let x = 0; x < width; x++) {
      rowSum += gray[srcRow + x]!;
      integral[dstRow + x + 1] = integral[prevRow + x + 1]! + rowSum;
    }
  }

  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const y0 = y - r < 0 ? 0 : y - r;
    const y1 = y + r >= height ? height - 1 : y + r;
    const r0 = y0 * stride;
    const r1 = (y1 + 1) * stride;
    const dy = y1 - y0 + 1;
    const dstRow = y * width;

    for (let x = 0; x < width; x++) {
      const x0 = x - r < 0 ? 0 : x - r;
      const x1 = x + r >= width ? width - 1 : x + r;
      const area = dy * (x1 - x0 + 1);
      const sum =
        integral[r1 + x1 + 1]! -
        integral[r0 + x1 + 1]! -
        integral[r1 + x0]! +
        integral[r0 + x0]!;
      const localMean = sum / area;
      const val = gray[dstRow + x]!;

      const isFg = invert
        ? val > localMean + thresholdBias
        : val < localMean - thresholdBias;
      out[dstRow + x] = isFg ? 1 : 0;
    }
  }

  return out;
}

/**
 * Apply 3x3 morphological dilation (steps > 0) or erosion (steps < 0) to adjust line thickness.
 */
export function morphAdjust(
  binary: Uint8Array,
  width: number,
  height: number,
  thicknessDelta: number,
): Uint8Array {
  const steps = Math.max(-3, Math.min(3, Math.round(thicknessDelta)));
  if (steps === 0) return binary;

  let cur = binary;
  const dilate = steps > 0;
  const count = Math.abs(steps);

  for (let s = 0; s < count; s++) {
    const next = new Uint8Array(width * height);
    for (let y = 1; y < height - 1; y++) {
      const row = y * width;
      for (let x = 1; x < width - 1; x++) {
        const idx = row + x;
        if (dilate) {
          next[idx] =
            cur[idx]! |
            cur[idx - 1]! |
            cur[idx + 1]! |
            cur[idx - width]! |
            cur[idx + width]! |
            cur[idx - width - 1]! |
            cur[idx - width + 1]! |
            cur[idx + width - 1]! |
            cur[idx + width + 1]!;
        } else {
          next[idx] =
            cur[idx]! &
            cur[idx - 1]! &
            cur[idx + 1]! &
            cur[idx - width]! &
            cur[idx + width]! &
            cur[idx - width - 1]! &
            cur[idx - width + 1]! &
            cur[idx + width - 1]! &
            cur[idx + width + 1]!;
        }
      }
    }
    cur = next;
  }

  return cur;
}
