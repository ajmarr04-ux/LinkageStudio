/**
 * Pure TypeScript GIF89a animated image encoder.
 *
 * Uses a 5-bit RGB median-cut palette quantizer (256 colors) with an O(1)
 * lazily populated RGB555 lookup table and a fixed-buffer LZW compressor
 * (zero per-pixel allocations). Designed for crisp CAD/linkage animations.
 */

export interface GifFrameInput {
  /** RGBA pixel buffer of length width * height * 4. */
  rgba: Uint8ClampedArray | Uint8Array;
  /** Frame delay in centiseconds (1/100 s). Clamped to >= 2. */
  delayCs: number;
}

export interface GifEncodeOptions {
  width: number;
  height: number;
  frames: readonly GifFrameInput[];
  /** Netscape loop count. 0 = loop forever (default). Negative = no loop extension. */
  loop?: number;
}

class ByteWriter {
  private buf: Uint8Array;
  private len = 0;

  constructor(initialCapacity = 65536) {
    this.buf = new Uint8Array(initialCapacity);
  }

  private ensure(extra: number): void {
    const needed = this.len + extra;
    if (needed <= this.buf.length) return;
    let cap = this.buf.length;
    while (cap < needed) cap *= 2;
    const next = new Uint8Array(cap);
    next.set(this.buf.subarray(0, this.len));
    this.buf = next;
  }

  writeByte(b: number): void {
    this.ensure(1);
    this.buf[this.len++] = b & 0xff;
  }

  writeU16LE(v: number): void {
    this.ensure(2);
    this.buf[this.len++] = v & 0xff;
    this.buf[this.len++] = (v >>> 8) & 0xff;
  }

  writeBytes(bytes: ArrayLike<number>): void {
    this.ensure(bytes.length);
    for (let i = 0; i < bytes.length; i++) {
      this.buf[this.len++] = bytes[i]! & 0xff;
    }
  }

  writeAscii(str: string): void {
    this.ensure(str.length);
    for (let i = 0; i < str.length; i++) {
      this.buf[this.len++] = str.charCodeAt(i) & 0xff;
    }
  }

  toUint8Array(): Uint8Array {
    return this.buf.slice(0, this.len);
  }
}

interface ColorBucket {
  indices: number[];
  rMin: number;
  rMax: number;
  gMin: number;
  gMax: number;
  bMin: number;
  bMax: number;
  totalCount: number;
}

function makeBucket(indices: number[], hist: Uint32Array): ColorBucket {
  let rMin = 31;
  let rMax = 0;
  let gMin = 31;
  let gMax = 0;
  let bMin = 31;
  let bMax = 0;
  let totalCount = 0;

  for (let i = 0; i < indices.length; i++) {
    const idx = indices[i]!;
    const r = (idx >>> 10) & 31;
    const g = (idx >>> 5) & 31;
    const b = idx & 31;
    if (r < rMin) rMin = r;
    if (r > rMax) rMax = r;
    if (g < gMin) gMin = g;
    if (g > gMax) gMax = g;
    if (b < bMin) bMin = b;
    if (b > bMax) bMax = b;
    totalCount += hist[idx]!;
  }

  return { indices, rMin, rMax, gMin, gMax, bMin, bMax, totalCount };
}

/**
 * Build a 256-entry RGB palette (768 bytes) using median-cut over a 5-bit RGB histogram.
 */
function buildPalette(frames: readonly GifFrameInput[]): Uint8Array {
  const hist = new Uint32Array(32768);
  // Sample up to 6 evenly spaced frames for fast palette generation
  const step = Math.max(1, Math.floor(frames.length / 6));
  for (let f = 0; f < frames.length; f += step) {
    const rgba = frames[f]!.rgba;
    // Stride by 2 pixels on large frames to keep histogram fast
    const pixelStep = rgba.length > 400_000 ? 8 : 4;
    for (let i = 0; i < rgba.length; i += pixelStep) {
      const r5 = rgba[i]! >>> 3;
      const g5 = rgba[i + 1]! >>> 3;
      const b5 = rgba[i + 2]! >>> 3;
      hist[(r5 << 10) | (g5 << 5) | b5]!++;
    }
  }

  const nonZero: number[] = [];
  for (let i = 0; i < 32768; i++) {
    if (hist[i]! > 0) nonZero.push(i);
  }

  const palette = new Uint8Array(256 * 3);
  if (nonZero.length === 0) return palette;

  const buckets: ColorBucket[] = [makeBucket(nonZero, hist)];

  while (buckets.length < 256) {
    // Pick splittable bucket with largest channel range * log(count)
    let bestIdx = -1;
    let bestScore = -1;
    for (let i = 0; i < buckets.length; i++) {
      const b = buckets[i]!;
      if (b.indices.length < 2) continue;
      const span = Math.max(b.rMax - b.rMin, b.gMax - b.gMin, b.bMax - b.bMin);
      if (span === 0) continue;
      const score = span * Math.sqrt(b.totalCount);
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    if (bestIdx === -1) break;

    const bucket = buckets[bestIdx]!;
    const rSpan = bucket.rMax - bucket.rMin;
    const gSpan = bucket.gMax - bucket.gMin;
    const bSpan = bucket.bMax - bucket.bMin;

    if (rSpan >= gSpan && rSpan >= bSpan) {
      bucket.indices.sort((a, b) => ((a >>> 10) & 31) - ((b >>> 10) & 31));
    } else if (gSpan >= bSpan) {
      bucket.indices.sort((a, b) => ((a >>> 5) & 31) - ((b >>> 5) & 31));
    } else {
      bucket.indices.sort((a, b) => (a & 31) - (b & 31));
    }

    // Split at weighted median
    const half = bucket.totalCount / 2;
    let acc = 0;
    let split = 1;
    for (let i = 0; i < bucket.indices.length - 1; i++) {
      acc += hist[bucket.indices[i]!]!;
      split = i + 1;
      if (acc >= half) break;
    }

    const left = bucket.indices.slice(0, split);
    const right = bucket.indices.slice(split);
    buckets.splice(bestIdx, 1, makeBucket(left, hist), makeBucket(right, hist));
  }

  for (let i = 0; i < buckets.length && i < 256; i++) {
    const b = buckets[i]!;
    let rSum = 0;
    let gSum = 0;
    let bSum = 0;
    let weight = 0;
    for (let j = 0; j < b.indices.length; j++) {
      const idx = b.indices[j]!;
      const c = hist[idx]!;
      rSum += (((idx >>> 10) & 31) * 255) / 31 * c;
      gSum += (((idx >>> 5) & 31) * 255) / 31 * c;
      bSum += ((idx & 31) * 255) / 31 * c;
      weight += c;
    }
    const base = i * 3;
    if (weight > 0) {
      palette[base] = Math.round(rSum / weight);
      palette[base + 1] = Math.round(gSum / weight);
      palette[base + 2] = Math.round(bSum / weight);
    }
  }

  return palette;
}

function quantizeFrame(
  rgba: Uint8ClampedArray | Uint8Array,
  palette: Uint8Array,
  lut: Int16Array,
  out: Uint8Array,
): void {
  const nPixels = out.length;
  for (let p = 0; p < nPixels; p++) {
    const o = p << 2;
    const r = rgba[o]!;
    const g = rgba[o + 1]!;
    const b = rgba[o + 2]!;
    const key = ((r >>> 3) << 10) | ((g >>> 3) << 5) | (b >>> 3);
    let idx = lut[key]!;
    if (idx === -1) {
      let best = 0;
      let bestDist = Infinity;
      for (let c = 0; c < 256; c++) {
        const base = c * 3;
        const dr = r - palette[base]!;
        const dg = g - palette[base + 1]!;
        const db = b - palette[base + 2]!;
        const dist = dr * dr + dg * dg + db * db;
        if (dist < bestDist) {
          bestDist = dist;
          best = c;
          if (dist === 0) break;
        }
      }
      lut[key] = best;
      idx = best;
    }
    out[p] = idx;
  }
}

const HASH_SIZE = 8192;
const HASH_MASK = HASH_SIZE - 1;

/**
 * LZW-compress indexed 8-bit pixels into GIF sub-blocks.
 */
function writeLzwData(
  writer: ByteWriter,
  indices: Uint8Array,
  hashKeys: Int32Array,
  hashVals: Int16Array,
  subBlock: Uint8Array,
): void {
  const minCodeSize = 8;
  const clearCode = 1 << minCodeSize; // 256
  const eoiCode = clearCode + 1; // 257

  writer.writeByte(minCodeSize);

  let codeSize = minCodeSize + 1; // 9
  let nextCode = eoiCode + 1; // 258
  let bitBuf = 0;
  let bitCount = 0;
  let subLen = 0;

  hashKeys.fill(-1);

  const flushSubBlock = () => {
    if (subLen > 0) {
      writer.writeByte(subLen);
      for (let i = 0; i < subLen; i++) {
        writer.writeByte(subBlock[i]!);
      }
      subLen = 0;
    }
  };

  const emitCode = (code: number) => {
    bitBuf |= code << bitCount;
    bitCount += codeSize;
    while (bitCount >= 8) {
      subBlock[subLen++] = bitBuf & 0xff;
      if (subLen === 255) flushSubBlock();
      bitBuf >>>= 8;
      bitCount -= 8;
    }
  };

  emitCode(clearCode);

  if (indices.length > 0) {
    let prefix = indices[0]!;
    for (let i = 1; i < indices.length; i++) {
      const k = indices[i]!;
      const key = (prefix << 8) | k;
      let slot = ((prefix << 5) ^ k) & HASH_MASK;
      let found = -1;

      while (true) {
        const hk = hashKeys[slot]!;
        if (hk === -1) break;
        if (hk === key) {
          found = hashVals[slot]!;
          break;
        }
        slot = (slot + 1) & HASH_MASK;
      }

      if (found !== -1) {
        prefix = found;
      } else {
        emitCode(prefix);
        if (nextCode < 4096) {
          hashKeys[slot] = key;
          hashVals[slot] = nextCode;
          if (nextCode === 1 << codeSize && codeSize < 12) {
            codeSize++;
          }
          nextCode++;
        } else {
          emitCode(clearCode);
          hashKeys.fill(-1);
          codeSize = minCodeSize + 1;
          nextCode = eoiCode + 1;
        }
        prefix = k;
      }
    }
    emitCode(prefix);
  }

  emitCode(eoiCode);
  if (bitCount > 0) {
    subBlock[subLen++] = bitBuf & 0xff;
  }
  flushSubBlock();
  writer.writeByte(0x00); // Block terminator
}

/**
 * Encode a sequence of RGBA frames into a standards-compliant GIF89a Uint8Array.
 */
export function encodeGif(options: GifEncodeOptions): Uint8Array {
  const { width, height, frames, loop = 0 } = options;
  if (!Number.isInteger(width) || width <= 0 || width > 65535) {
    throw new Error(`Invalid GIF width: ${width}`);
  }
  if (!Number.isInteger(height) || height <= 0 || height > 65535) {
    throw new Error(`Invalid GIF height: ${height}`);
  }
  if (frames.length === 0) {
    throw new Error('Cannot encode GIF with 0 frames');
  }
  const expectedBytes = width * height * 4;
  for (let i = 0; i < frames.length; i++) {
    if (frames[i]!.rgba.length !== expectedBytes) {
      throw new Error(
        `Frame ${i} RGBA length (${frames[i]!.rgba.length}) does not match ${width}x${height}x4`,
      );
    }
  }

  const palette = buildPalette(frames);
  const lut = new Int16Array(32768).fill(-1);
  const indexed = new Uint8Array(width * height);
  const hashKeys = new Int32Array(HASH_SIZE);
  const hashVals = new Int16Array(HASH_SIZE);
  const subBlock = new Uint8Array(255);

  const writer = new ByteWriter(Math.max(65536, width * height * Math.min(frames.length, 4)));

  // 1. Header
  writer.writeAscii('GIF89a');

  // 2. Logical Screen Descriptor (256-color Global Color Table)
  writer.writeU16LE(width);
  writer.writeU16LE(height);
  writer.writeByte(0xf7); // GCT=1, CR=7, Sort=0, Size=7 (256 colors)
  writer.writeByte(0x00); // Background color index
  writer.writeByte(0x00); // Pixel aspect ratio

  // 3. Global Color Table (768 bytes)
  writer.writeBytes(palette);

  // 4. Netscape 2.0 Application Extension (looping)
  if (loop >= 0) {
    writer.writeBytes([0x21, 0xff, 0x0b]);
    writer.writeAscii('NETSCAPE2.0');
    writer.writeBytes([0x03, 0x01]);
    writer.writeU16LE(loop & 0xffff);
    writer.writeByte(0x00);
  }

  // 5. Frames
  for (let f = 0; f < frames.length; f++) {
    const frame = frames[f]!;
    const delayCs = Math.max(2, Math.min(65535, Math.round(frame.delayCs)));

    // Graphic Control Extension
    writer.writeBytes([0x21, 0xf9, 0x04, 0x04]);
    writer.writeU16LE(delayCs);
    writer.writeBytes([0x00, 0x00]);

    // Image Descriptor
    writer.writeByte(0x2c);
    writer.writeU16LE(0);
    writer.writeU16LE(0);
    writer.writeU16LE(width);
    writer.writeU16LE(height);
    writer.writeByte(0x00); // No local color table, not interlaced

    // Quantize + LZW compress
    quantizeFrame(frame.rgba, palette, lut, indexed);
    writeLzwData(writer, indexed, hashKeys, hashVals, subBlock);
  }

  // 6. Trailer
  writer.writeByte(0x3b);

  return writer.toUint8Array();
}
