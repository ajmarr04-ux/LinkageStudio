import { SIGNATURE_DIM } from './metrics.js';
import type { Branch } from './types.js';

export const ATLAS_MAGIC = 0x5441534c; // 'LSAT' little-endian
export const ATLAS_VERSION = 1;
export const ATLAS_HEADER_BYTES = 16;
export const FOURBAR_ATLAS_PARAM_COUNT = 5; // a, b, c, pu, pv

export interface FourBarAtlasData {
  readonly version: number;
  readonly seed: number;
  readonly count: number;
  readonly sigDim: number;
  /** Length = count * sigDim */
  readonly signatures: Uint8Array;
  /** Length = count * 5: [a, b, c, pu, pv] decoded to float32 for fast Stage 1 access */
  readonly params: Float32Array;
  /** Length = count: +1 or -1 */
  readonly branches: Int8Array;
}

export interface AtlasManifest {
  version: number;
  mechanism: 'fourbar';
  seed: number;
  count: number;
  file: string;
  sha256?: string;
}

const f32View = new Float32Array(1);
const u32View = new Uint32Array(f32View.buffer);

/**
 * Encode a JS number into IEEE-754 binary16 (float16) stored in a uint16.
 */
export function encodeFloat16(val: number): number {
  f32View[0] = val;
  const x = u32View[0]!;
  const sign = (x >>> 16) & 0x8000;
  const exp = ((x >>> 23) & 0xff) - 127 + 15;
  let mant = x & 0x007fffff;

  if (exp <= 0) {
    if (exp < -10) return sign;
    mant = (mant | 0x00800000) >>> (1 - exp);
    return sign | ((mant + 0x00001000) >>> 13);
  }
  if (exp >= 31) {
    return sign | 0x7c00; // Inf
  }
  return sign | (exp << 10) | ((mant + 0x00001000) >>> 13);
}

/**
 * Decode an IEEE-754 binary16 (uint16) back into a JS number.
 */
export function decodeFloat16(h: number): number {
  const sign = (h & 0x8000) !== 0 ? -1 : 1;
  const exp = (h >>> 10) & 0x1f;
  const mant = h & 0x03ff;

  if (exp === 0) {
    if (mant === 0) return sign * 0;
    return sign * Math.pow(2, -14) * (mant / 1024);
  }
  if (exp === 31) {
    return mant === 0 ? sign * Infinity : NaN;
  }
  return sign * Math.pow(2, exp - 15) * (1 + mant / 1024);
}

/**
 * Encode a 4-bar atlas into the compact LSAT binary format.
 */
export function encodeFourBarAtlasBinary(
  signatures: Uint8Array,
  params: Float32Array,
  branches: Int8Array,
  seed: number,
): Uint8Array {
  const count = branches.length;
  if (signatures.length !== count * SIGNATURE_DIM) {
    throw new Error('Atlas signatures length mismatch');
  }
  if (params.length !== count * FOURBAR_ATLAS_PARAM_COUNT) {
    throw new Error('Atlas params length mismatch');
  }

  const sigBytes = count * SIGNATURE_DIM;
  const paramBytes = count * FOURBAR_ATLAS_PARAM_COUNT * 2;
  const branchBytes = count;
  const totalBytes = ATLAS_HEADER_BYTES + sigBytes + paramBytes + branchBytes;

  const buffer = new ArrayBuffer(totalBytes);
  const view = new DataView(buffer);
  const u8 = new Uint8Array(buffer);

  view.setUint32(0, ATLAS_MAGIC, true);
  view.setUint16(4, ATLAS_VERSION, true);
  view.setUint8(6, 0); // fourbar
  view.setUint8(7, SIGNATURE_DIM);
  view.setUint32(8, count, true);
  view.setUint32(12, seed >>> 0, true);

  let offset = ATLAS_HEADER_BYTES;
  u8.set(signatures, offset);
  offset += sigBytes;

  for (let i = 0; i < params.length; i++) {
    view.setUint16(offset + i * 2, encodeFloat16(params[i]!), true);
  }
  offset += paramBytes;

  for (let i = 0; i < count; i++) {
    view.setInt8(offset + i, branches[i]! >= 0 ? 1 : -1);
  }

  return u8;
}

/**
 * Decode an LSAT binary buffer into a FourBarAtlasData structure.
 */
export function decodeFourBarAtlasBinary(buffer: ArrayBuffer): FourBarAtlasData {
  if (buffer.byteLength < ATLAS_HEADER_BYTES) {
    throw new Error('Atlas binary too short');
  }
  const view = new DataView(buffer);
  const magic = view.getUint32(0, true);
  if (magic !== ATLAS_MAGIC) {
    throw new Error(`Invalid atlas magic: 0x${magic.toString(16)}`);
  }
  const version = view.getUint16(4, true);
  if (version !== ATLAS_VERSION) {
    throw new Error(`Unsupported atlas version: ${version}`);
  }
  const mechType = view.getUint8(6);
  if (mechType !== 0) {
    throw new Error(`Expected fourbar atlas (0), got ${mechType}`);
  }
  const sigDim = view.getUint8(7);
  const count = view.getUint32(8, true);
  const seed = view.getUint32(12, true);

  const sigBytes = count * sigDim;
  const paramBytes = count * FOURBAR_ATLAS_PARAM_COUNT * 2;
  const expectedBytes = ATLAS_HEADER_BYTES + sigBytes + paramBytes + count;
  if (buffer.byteLength < expectedBytes) {
    throw new Error(`Atlas binary truncated: expected ${expectedBytes} bytes, got ${buffer.byteLength}`);
  }

  let offset = ATLAS_HEADER_BYTES;
  const signatures = new Uint8Array(buffer.slice(offset, offset + sigBytes));
  offset += sigBytes;

  const params = new Float32Array(count * FOURBAR_ATLAS_PARAM_COUNT);
  for (let i = 0; i < params.length; i++) {
    params[i] = decodeFloat16(view.getUint16(offset + i * 2, true));
  }
  offset += paramBytes;

  const branches = new Int8Array(count);
  for (let i = 0; i < count; i++) {
    branches[i] = (view.getInt8(offset + i) >= 0 ? 1 : -1) as Branch;
  }

  return {
    version,
    seed,
    count,
    sigDim,
    signatures,
    params,
    branches,
  };
}
