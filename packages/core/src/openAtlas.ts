import type { MechanismType } from './types.js';
import { atlasCodeToMechanismType, mechanismTypeToAtlasCode } from './atlasFormat.js';

export const OPEN_ATLAS_MAGIC = 0x544f534c; // 'LSOT' little-endian
export const OPEN_ATLAS_VERSION = 1;
export const OPEN_ATLAS_HEADER_BYTES = 16;
export const OPEN_HIST_BINS = 16;
export const OPEN_ENTRY_BYTES = 17; // 16-bin curvature histogram + 1 byte total absolute turning
export const TURNING_DCT_DIM = 16;

const PI = Math.PI;
const TWO_PI = 2 * Math.PI;

/**
 * Maximum total absolute turning represented by byte 16 (radians).
 * Values above this clamp to 255.
 */
const MAX_TOTAL_TURNING_RAD = 8 * PI;

/**
 * Maximum turning in any single curvature bin represented by uint8 (radians).
 */
const MAX_BIN_TURNING_RAD = 4 * PI;

/**
 * Normalized curvature threshold |kappa| * L below which a segment counts as "flat" (bin 0).
 */
const FLAT_NORM_CURVATURE = 1.5;

/**
 * Log-spaced normalized curvature |kappa| * L bounds for bins 1..15.
 * Covers [0.5, 64+] smoothly.
 */
const LOG_K_MIN = Math.log(0.5);
const LOG_K_MAX = Math.log(64.0);
const LOG_K_INV_SPAN = 14 / (LOG_K_MAX - LOG_K_MIN);

export interface OpenAtlasData {
  readonly version: number;
  readonly mechanismType: MechanismType;
  readonly seed: number;
  readonly count: number;
  readonly entryBytes: number;
  /** Length = count * 17: [bin0..bin15, totalTurning] per atlas entry */
  readonly descriptors: Uint8Array;
}

function wrapDeltaPi(d: number): number {
  let r = d;
  while (r > PI) r -= TWO_PI;
  while (r < -PI) r += TWO_PI;
  return r;
}

/**
 * Compute unwrapped tangent angle (turning function) along an arc-length-resampled curve.
 *
 * - For open curves (closed = false): writes N samples into `outTheta` (tangent of segment i
 *   for i = 0..N-2, and repeats N-2 at N-1), with mean subtracted so it is invariant to
 *   translation, scale, and rotation.
 * - For closed curves (closed = true): writes N unwrapped samples into `outTheta` (or 2*N
 *   continuous unwrapped samples if `outTheta.length >= 2 * n`), NOT mean-subtracted so
 *   sub-arc windows can subtract their own local window mean via prefix sums.
 *
 * Returns the total absolute turning integral (sum of |dTheta|) over one traversal.
 */
export function computeTurningFunction(
  x: Float64Array,
  y: Float64Array,
  n: number,
  closed: boolean,
  outTheta: Float64Array,
): number {
  if (n < 2) {
    if (n === 1) outTheta[0] = 0;
    return 0;
  }

  if (!closed) {
    let prevAngle = Math.atan2(y[1]! - y[0]!, x[1]! - x[0]!);
    let unwrapped = prevAngle;
    outTheta[0] = unwrapped;
    let sum = unwrapped;
    let totalAbsTurn = 0;

    for (let i = 1; i < n - 1; i++) {
      const dx = x[i + 1]! - x[i]!;
      const dy = y[i + 1]! - y[i]!;
      const ang = dx * dx + dy * dy > 1e-18 ? Math.atan2(dy, dx) : prevAngle;
      const d = wrapDeltaPi(ang - prevAngle);
      unwrapped += d;
      totalAbsTurn += Math.abs(d);
      prevAngle = ang;
      outTheta[i] = unwrapped;
      sum += unwrapped;
    }

    outTheta[n - 1] = unwrapped;
    sum += unwrapped;
    const mean = sum / n;
    for (let i = 0; i < n; i++) {
      outTheta[i] = outTheta[i]! - mean;
    }
    return totalAbsTurn;
  }

  // Closed curve: N segments i -> (i + 1) % n
  const outLen = outTheta.length >= 2 * n ? 2 * n : n;
  let prevAngle = Math.atan2(y[1 % n]! - y[0]!, x[1 % n]! - x[0]!);
  let unwrapped = prevAngle;
  outTheta[0] = unwrapped;
  let totalAbsTurn = 0;

  for (let i = 1; i < outLen; i++) {
    const i0 = i % n;
    const i1 = (i + 1) % n;
    const dx = x[i1]! - x[i0]!;
    const dy = y[i1]! - y[i0]!;
    const ang = dx * dx + dy * dy > 1e-18 ? Math.atan2(dy, dx) : prevAngle;
    const d = wrapDeltaPi(ang - prevAngle);
    unwrapped += d;
    if (i <= n) {
      totalAbsTurn += Math.abs(d);
    }
    prevAngle = ang;
    outTheta[i] = unwrapped;
  }

  return totalAbsTurn;
}

/**
 * Compute a 16-term DCT-II of a mean-subtracted turning function, quantized to uint8 [0..255].
 * Compact invariant signature for open curves.
 */
export function computeTurningFunctionDCT16(
  theta: Float64Array,
  n: number,
  out?: Uint8Array,
): Uint8Array {
  const dst = out ?? new Uint8Array(TURNING_DCT_DIM);
  const invN = n > 0 ? 1 / n : 1;
  const scale = Math.sqrt(2 * invN);

  for (let k = 0; k < TURNING_DCT_DIM; k++) {
    let sum = 0;
    const freq = (PI * (k + 1)) * invN;
    for (let i = 0; i < n; i++) {
      sum += theta[i]! * Math.cos(freq * (i + 0.5));
    }
    const coeff = sum * scale;
    // Compress signed coefficient (-inf, +inf) -> [0, 255] centered at 128
    const compressed = coeff / (1 + Math.abs(coeff) * 0.35);
    const q = Math.round(128 + compressed * 44);
    dst[k] = q < 0 ? 0 : q > 255 ? 255 : q;
  }
  return dst;
}

/**
 * Compute the 17-byte Tier-1 curvature-budget descriptor for an arc-length-resampled curve:
 * - Byte 0: fraction of arc length with low normalized curvature (|kappa|*L < 1.5), quantized 0..255
 * - Bytes 1..15: 15 log-spaced normalized-curvature bins accumulating local turning |dTheta|
 * - Byte 16: total absolute turning integral sum(|dTheta|), quantized 0..255
 *
 * Because a sub-arc of fraction f <= 1 has |kappa|*L_sub = f * (|kappa|*L_parent) <= |kappa|*L_parent,
 * the upper-tail cumulative turning of any true sub-arc is bounded by its parent curve's upper tail.
 */
export function computeCurveCurvatureDescriptor(
  x: Float64Array,
  y: Float64Array,
  n: number,
  closed: boolean,
  out: Uint8Array,
  offset = 0,
): void {
  for (let b = 0; b < OPEN_ENTRY_BYTES; b++) {
    out[offset + b] = 0;
  }
  if (n < 3) return;

  const segCount = closed ? n : n - 1;
  let totalLen = 0;
  for (let i = 0; i < segCount; i++) {
    const i1 = closed ? (i + 1) % n : i + 1;
    totalLen += Math.hypot(x[i1]! - x[i]!, y[i1]! - y[i]!);
  }
  if (totalLen <= 1e-9) return;

  const bins = new Float64Array(OPEN_HIST_BINS);
  const turnCount = closed ? n : n - 2;
  let totalAbsTurn = 0;
  let flatLen = 0;

  let prevDx = x[1]! - x[0]!;
  let prevDy = y[1]! - y[0]!;
  let prevLen = Math.hypot(prevDx, prevDy);
  let prevAng = Math.atan2(prevDy, prevDx);

  for (let t = 0; t < turnCount; t++) {
    const idxCurr = closed ? (t + 1) % n : t + 1;
    const idxNext = closed ? (t + 2) % n : t + 2;
    const dx = x[idxNext]! - x[idxCurr]!;
    const dy = y[idxNext]! - y[idxCurr]!;
    const curLen = Math.hypot(dx, dy);
    const curAng = curLen > 1e-12 ? Math.atan2(dy, dx) : prevAng;

    const absTurn = Math.abs(wrapDeltaPi(curAng - prevAng));
    const localDs = 0.5 * (prevLen + curLen);
    const normK = localDs > 1e-12 ? (absTurn / localDs) * totalLen : 0;

    totalAbsTurn += absTurn;
    if (normK < FLAT_NORM_CURVATURE) {
      flatLen += localDs;
    }

    if (absTurn > 1e-9) {
      let binIdx: number;
      if (normK <= 0.5) {
        binIdx = 1;
      } else if (normK >= 64.0) {
        binIdx = 15;
      } else {
        binIdx = 1 + Math.floor((Math.log(normK) - LOG_K_MIN) * LOG_K_INV_SPAN);
        if (binIdx < 1) binIdx = 1;
        if (binIdx > 15) binIdx = 15;
      }
      bins[binIdx] = bins[binIdx]! + absTurn;
    }

    prevDx = dx;
    prevDy = dy;
    prevLen = curLen;
    prevAng = curAng;
  }

  // Byte 0: flat arc fraction [0..1] -> [0..255]
  const flatFrac = Math.min(1, flatLen / totalLen);
  out[offset] = Math.round(flatFrac * 255);

  // Bytes 1..15: turning per curvature bin [0..4*pi] -> [0..255]
  const binScale = 255 / MAX_BIN_TURNING_RAD;
  for (let b = 1; b < OPEN_HIST_BINS; b++) {
    const q = Math.round(bins[b]! * binScale);
    out[offset + b] = q > 255 ? 255 : q;
  }

  // Byte 16: total absolute turning [0..8*pi] -> [0..255]
  const totalQ = Math.round((totalAbsTurn / MAX_TOTAL_TURNING_RAD) * 255);
  out[offset + 16] = totalQ > 255 ? 255 : totalQ;
}

/**
 * Encode an open-target curvature-budget atlas binary (LSOT format).
 */
export function encodeOpenAtlasBinary(
  mechanismType: MechanismType,
  descriptors: Uint8Array,
  count: number,
  seed: number,
): Uint8Array {
  if (descriptors.length !== count * OPEN_ENTRY_BYTES) {
    throw new Error('Open atlas descriptors length mismatch');
  }
  const totalBytes = OPEN_ATLAS_HEADER_BYTES + descriptors.length;
  const buffer = new ArrayBuffer(totalBytes);
  const view = new DataView(buffer);
  const u8 = new Uint8Array(buffer);

  view.setUint32(0, OPEN_ATLAS_MAGIC, true);
  view.setUint16(4, OPEN_ATLAS_VERSION, true);
  view.setUint8(6, mechanismTypeToAtlasCode(mechanismType));
  view.setUint8(7, OPEN_ENTRY_BYTES);
  view.setUint32(8, count, true);
  view.setUint32(12, seed >>> 0, true);

  u8.set(descriptors, OPEN_ATLAS_HEADER_BYTES);
  return u8;
}

/**
 * Decode an LSOT binary buffer into OpenAtlasData.
 */
export function decodeOpenAtlasBinary(buffer: ArrayBuffer): OpenAtlasData {
  if (buffer.byteLength < OPEN_ATLAS_HEADER_BYTES) {
    throw new Error('Open atlas binary too short');
  }
  const view = new DataView(buffer);
  const magic = view.getUint32(0, true);
  if (magic !== OPEN_ATLAS_MAGIC) {
    throw new Error(`Invalid open atlas magic: 0x${magic.toString(16)}`);
  }
  const version = view.getUint16(4, true);
  if (version !== OPEN_ATLAS_VERSION) {
    throw new Error(`Unsupported open atlas version: ${version}`);
  }
  const mechCode = view.getUint8(6);
  const mechanismType = atlasCodeToMechanismType(mechCode);
  const entryBytes = view.getUint8(7);
  if (entryBytes !== OPEN_ENTRY_BYTES) {
    throw new Error(`Unsupported open atlas entry size: ${entryBytes}`);
  }
  const count = view.getUint32(8, true);
  const seed = view.getUint32(12, true);

  const expectedBytes = OPEN_ATLAS_HEADER_BYTES + count * entryBytes;
  if (buffer.byteLength < expectedBytes) {
    throw new Error(
      `Open atlas binary truncated: expected ${expectedBytes} bytes, got ${buffer.byteLength}`,
    );
  }

  const descriptors = new Uint8Array(buffer.slice(OPEN_ATLAS_HEADER_BYTES, expectedBytes));
  return {
    version,
    mechanismType,
    seed,
    count,
    entryBytes,
    descriptors,
  };
}
