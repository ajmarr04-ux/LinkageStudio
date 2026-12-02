/**
 * In-house radix-2 Cooley-Tukey FFT for small power-of-two sizes (N <= 512).
 * Operates in-place on Float64Array buffers with precomputed twiddle tables
 * so hot synthesis loops perform zero heap allocations.
 */

export interface FFTPlan {
  readonly n: number;
  readonly bitRev: Uint16Array;
  /** cos(-2*pi*k/n) for k = 0..n/2-1 */
  readonly cos: Float64Array;
  /** sin(-2*pi*k/n) for k = 0..n/2-1 */
  readonly sin: Float64Array;
}

const planCache = new Map<number, FFTPlan>();

export function isPowerOfTwo(n: number): boolean {
  return n >= 2 && (n & (n - 1)) === 0;
}

/**
 * Retrieve (or build and cache) a radix-2 FFT plan for length n.
 */
export function getFFTPlan(n: number): FFTPlan {
  if (!isPowerOfTwo(n)) {
    throw new Error(`FFT size must be a power of 2 >= 2, got ${n}`);
  }
  const cached = planCache.get(n);
  if (cached) return cached;

  const bits = Math.round(Math.log2(n));
  const bitRev = new Uint16Array(n);
  for (let i = 0; i < n; i++) {
    let x = i;
    let r = 0;
    for (let b = 0; b < bits; b++) {
      r = (r << 1) | (x & 1);
      x >>>= 1;
    }
    bitRev[i] = r;
  }

  const half = n >>> 1;
  const cos = new Float64Array(half);
  const sin = new Float64Array(half);
  const step = (-2 * Math.PI) / n;
  for (let k = 0; k < half; k++) {
    const angle = step * k;
    cos[k] = Math.cos(angle);
    sin[k] = Math.sin(angle);
  }

  const plan: FFTPlan = { n, bitRev, cos, sin };
  planCache.set(n, plan);
  return plan;
}

/**
 * In-place forward (inverse = false) or inverse (inverse = true, scaled by 1/n)
 * complex radix-2 FFT on (re, im) of length plan.n.
 */
export function fftInPlace(
  re: Float64Array,
  im: Float64Array,
  plan: FFTPlan,
  inverse = false,
): void {
  const n = plan.n;
  const bitRev = plan.bitRev;

  // Bit-reversal permutation
  for (let i = 0; i < n; i++) {
    const j = bitRev[i]!;
    if (j > i) {
      const tr = re[i]!;
      re[i] = re[j]!;
      re[j] = tr;
      const ti = im[i]!;
      im[i] = im[j]!;
      im[j] = ti;
    }
  }

  const cosTable = plan.cos;
  const sinTable = plan.sin;
  const sinSign = inverse ? -1 : 1;

  for (let len = 2; len <= n; len <<= 1) {
    const half = len >>> 1;
    const stride = n / len;
    for (let i = 0; i < n; i += len) {
      let twIdx = 0;
      for (let j = 0; j < half; j++) {
        const wr = cosTable[twIdx]!;
        const wi = sinSign * sinTable[twIdx]!;
        twIdx += stride;

        const uIdx = i + j;
        const vIdx = uIdx + half;
        const vr = re[vIdx]!;
        const vi = im[vIdx]!;

        const tr = wr * vr - wi * vi;
        const ti = wr * vi + wi * vr;

        const ur = re[uIdx]!;
        const ui = im[uIdx]!;

        re[uIdx] = ur + tr;
        im[uIdx] = ui + ti;
        re[vIdx] = ur - tr;
        im[vIdx] = ui - ti;
      }
    }
  }

  if (inverse) {
    const invN = 1 / n;
    for (let i = 0; i < n; i++) {
      re[i] = re[i]! * invN;
      im[i] = im[i]! * invN;
    }
  }
}

/**
 * Compute circular cross-correlation C[s] = sum_{k=0}^{n-1} conj(w[(k + s) mod n]) * z[k]
 * for all cyclic shifts s = 0..n-1 using precomputed spectra W = FFT(w) and Z = FFT(z).
 *
 * Algebra:
 *   C[s] = sum_k conj(w[k+s]) * z[k]
 *        = (1/N) sum_m (conj(W[m]) * Z[m]) * exp(-i * 2*pi*m*s / N)
 *        = conj( IFFT( W * conj(Z) ) )[s]  -- or directly:
 *   Let P[m] = conj(W[m]) * Z[m], then:
 *     (1/N) * FFT_forward(P)[s] = sum_k conj(w[(k+s)%N]) * z[k]
 *
 * Writes real and imaginary parts of C[s] into outRe and outIm (length n).
 */
export function circularCrossCorrelationFromSpectra(
  wRe: Float64Array,
  wIm: Float64Array,
  zRe: Float64Array,
  zIm: Float64Array,
  outRe: Float64Array,
  outIm: Float64Array,
  plan: FFTPlan,
): void {
  const n = plan.n;
  for (let m = 0; m < n; m++) {
    const wr = wRe[m]!;
    const wi = wIm[m]!;
    const zr = zRe[m]!;
    const zi = zIm[m]!;
    // conj(W[m]) * Z[m] = (wr - i*wi) * (zr + i*zi)
    outRe[m] = wr * zr + wi * zi;
    outIm[m] = wr * zi - wi * zr;
  }
  // Forward FFT computes sum_m P[m] * exp(-i 2pi m s / n); divide by n
  fftInPlace(outRe, outIm, plan, false);
  const invN = 1 / n;
  for (let s = 0; s < n; s++) {
    outRe[s] = outRe[s]! * invN;
    outIm[s] = outIm[s]! * invN;
  }
}
