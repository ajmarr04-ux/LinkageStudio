import { SIGNATURE_DIM } from './metrics.js';
import type { Branch, MechanismType } from './types.js';

export const ATLAS_MAGIC = 0x5441534c; // 'LSAT' little-endian
export const ATLAS_VERSION = 1;
export const ATLAS_HEADER_BYTES = 16;
export const FOURBAR_ATLAS_PARAM_COUNT = 5; // a, b, c, pu, pv
export const WATT2_ATLAS_PARAM_COUNT = 11; // o6x, o6y, a, b, c, eu, ev, e, f, pu, pv
export const STEPHENSON3_ATLAS_PARAM_COUNT = 11; // o6x, o6y, a, b, c, cu, cv, d2, f, pu, pv
export const SIXBAR_ATLAS_PARAM_COUNT = 11;

export function atlasParamCountForType(type: MechanismType): number {
  if (type === 'fourbar') return FOURBAR_ATLAS_PARAM_COUNT;
  if (type === 'watt2') return WATT2_ATLAS_PARAM_COUNT;
  if (type === 'stephenson3') return STEPHENSON3_ATLAS_PARAM_COUNT;
  return SIXBAR_ATLAS_PARAM_COUNT;
}

export function mechanismTypeToAtlasCode(type: MechanismType): number {
  switch (type) {
    case 'fourbar':
      return 0;
    case 'watt2':
      return 1;
    case 'stephenson3':
      return 2;
    case 'watt1':
      return 3;
    case 'watt1Ternary':
      return 4;
    case 'watt2Ternary':
      return 5;
    case 'stephenson1':
      return 6;
    case 'stephenson2A':
      return 7;
    case 'stephenson2B':
      return 8;
    case 'stephenson3B':
      return 9;
    default:
      return 2;
  }
}

export function atlasCodeToMechanismType(code: number): MechanismType {
  switch (code) {
    case 0:
      return 'fourbar';
    case 1:
      return 'watt2';
    case 2:
      return 'stephenson3';
    case 3:
      return 'watt1';
    case 4:
      return 'watt1Ternary';
    case 5:
      return 'watt2Ternary';
    case 6:
      return 'stephenson1';
    case 7:
      return 'stephenson2A';
    case 8:
      return 'stephenson2B';
    case 9:
      return 'stephenson3B';
    default:
      throw new Error(`Unsupported atlas mechanism code: ${code}`);
  }
}

export function packTwoBranches(b1: Branch, b2: Branch): number {
  return (b1 >= 0 ? 1 : 0) | (b2 >= 0 ? 2 : 0);
}

export function unpackTwoBranches(packed: number): [Branch, Branch] {
  return [(packed & 1) !== 0 ? 1 : -1, (packed & 2) !== 0 ? 1 : -1];
}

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

export interface MechanismAtlasData {
  readonly version: number;
  readonly mechanismType: MechanismType;
  readonly seed: number;
  readonly count: number;
  readonly sigDim: number;
  readonly paramCount: number;
  /** Length = count * sigDim */
  readonly signatures: Uint8Array;
  /** Length = count * paramCount */
  readonly params: Float32Array;
  /**
   * Length = count:
   * - fourbar: +1 or -1
   * - 6-bars: packed bits via packTwoBranches(b1, b2)
   */
  readonly branches: Int8Array;
}

export interface AtlasManifestEntry {
  version: number;
  mechanism: MechanismType;
  seed: number;
  count: number;
  file: string;
  rawBytes?: number;
  gzipBytes?: number;
  sha256?: string;
  openFile?: string;
  openRawBytes?: number;
  openGzipBytes?: number;
  openSha256?: string;
}

export interface AtlasManifest {
  version: number;
  mechanism?: MechanismType;
  seed: number;
  count?: number;
  file?: string;
  sha256?: string;
  atlases?: Partial<Record<MechanismType, AtlasManifestEntry>>;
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
 * Encode any supported mechanism atlas (fourbar, watt2, stephenson3) into the compact LSAT binary format.
 */
export function encodeMechanismAtlasBinary(
  mechanismType: MechanismType,
  signatures: Uint8Array,
  params: Float32Array,
  branches: Int8Array,
  seed: number,
): Uint8Array {
  const count = branches.length;
  const paramCount = atlasParamCountForType(mechanismType);
  if (signatures.length !== count * SIGNATURE_DIM) {
    throw new Error('Atlas signatures length mismatch');
  }
  if (params.length !== count * paramCount) {
    throw new Error('Atlas params length mismatch');
  }

  const sigBytes = count * SIGNATURE_DIM;
  const paramBytes = count * paramCount * 2;
  const branchBytes = count;
  const totalBytes = ATLAS_HEADER_BYTES + sigBytes + paramBytes + branchBytes;

  const buffer = new ArrayBuffer(totalBytes);
  const view = new DataView(buffer);
  const u8 = new Uint8Array(buffer);

  view.setUint32(0, ATLAS_MAGIC, true);
  view.setUint16(4, ATLAS_VERSION, true);
  view.setUint8(6, mechanismTypeToAtlasCode(mechanismType));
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

  if (mechanismType === 'fourbar') {
    for (let i = 0; i < count; i++) {
      view.setInt8(offset + i, branches[i]! >= 0 ? 1 : -1);
    }
  } else {
    for (let i = 0; i < count; i++) {
      view.setInt8(offset + i, branches[i]! & 0x03);
    }
  }

  return u8;
}

/**
 * Decode an LSAT binary buffer for any supported mechanism type into a MechanismAtlasData structure.
 */
export function decodeMechanismAtlasBinary(buffer: ArrayBuffer): MechanismAtlasData {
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
  const mechCode = view.getUint8(6);
  const mechanismType = atlasCodeToMechanismType(mechCode);
  const paramCount = atlasParamCountForType(mechanismType);
  const sigDim = view.getUint8(7);
  const count = view.getUint32(8, true);
  const seed = view.getUint32(12, true);

  const sigBytes = count * sigDim;
  const paramBytes = count * paramCount * 2;
  const expectedBytes = ATLAS_HEADER_BYTES + sigBytes + paramBytes + count;
  if (buffer.byteLength < expectedBytes) {
    throw new Error(
      `Atlas binary truncated: expected ${expectedBytes} bytes, got ${buffer.byteLength}`,
    );
  }

  let offset = ATLAS_HEADER_BYTES;
  const signatures = new Uint8Array(buffer.slice(offset, offset + sigBytes));
  offset += sigBytes;

  const params = new Float32Array(count * paramCount);
  for (let i = 0; i < params.length; i++) {
    params[i] = decodeFloat16(view.getUint16(offset + i * 2, true));
  }
  offset += paramBytes;

  const branches = new Int8Array(count);
  if (mechanismType === 'fourbar') {
    for (let i = 0; i < count; i++) {
      branches[i] = (view.getInt8(offset + i) >= 0 ? 1 : -1) as Branch;
    }
  } else {
    for (let i = 0; i < count; i++) {
      branches[i] = view.getInt8(offset + i) & 0x03;
    }
  }

  return {
    version,
    mechanismType,
    seed,
    count,
    sigDim,
    paramCount,
    signatures,
    params,
    branches,
  };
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
  return encodeMechanismAtlasBinary('fourbar', signatures, params, branches, seed);
}

/**
 * Decode an LSAT binary buffer into a FourBarAtlasData structure.
 */
export function decodeFourBarAtlasBinary(buffer: ArrayBuffer): FourBarAtlasData {
  const data = decodeMechanismAtlasBinary(buffer);
  if (data.mechanismType !== 'fourbar') {
    throw new Error(`Expected fourbar atlas (0), got ${data.mechanismType}`);
  }
  return {
    version: data.version,
    seed: data.seed,
    count: data.count,
    sigDim: data.sigDim,
    signatures: data.signatures,
    params: data.params,
    branches: data.branches,
  };
}
