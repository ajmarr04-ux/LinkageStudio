import { describe, expect, it } from 'vitest';
import {
  computeCurveCurvatureDescriptor,
  computeTurningFunction,
  computeTurningFunctionDCT16,
  decodeOpenAtlasBinary,
  encodeOpenAtlasBinary,
  OPEN_ATLAS_MAGIC,
  OPEN_ENTRY_BYTES,
  resampleFloat64CurveArcLength,
  TURNING_DCT_DIM,
} from '../src/index.js';

function makeArcPoints(n: number, radius: number, startAngle: number, sweepAngle: number, tx = 0, ty = 0) {
  const x = new Float64Array(n);
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const t = startAngle + (sweepAngle * i) / (n - 1);
    x[i] = tx + radius * Math.cos(t);
    y[i] = ty + radius * Math.sin(t);
  }
  return { x, y };
}

describe('Open-target turning function, curvature descriptor & LSOT binary', () => {
  it('turning function is invariant to translation, rotation, and uniform scale', () => {
    const n = 64;
    const base = makeArcPoints(n, 50, 0.2, Math.PI * 1.1, 0, 0);
    const transformed = makeArcPoints(n, 175, 1.45, Math.PI * 1.1, -320, 840);

    const t1 = new Float64Array(n);
    const t2 = new Float64Array(n);
    const turn1 = computeTurningFunction(base.x, base.y, n, false, t1);
    const turn2 = computeTurningFunction(transformed.x, transformed.y, n, false, t2);

    expect(turn1).toBeCloseTo(turn2, 5);
    let maxDiff = 0;
    for (let i = 0; i < n; i++) {
      maxDiff = Math.max(maxDiff, Math.abs(t1[i]! - t2[i]!));
    }
    expect(maxDiff).toBeLessThan(1e-6);

    const dct1 = computeTurningFunctionDCT16(t1, n);
    const dct2 = computeTurningFunctionDCT16(t2, n);
    expect(dct1.length).toBe(TURNING_DCT_DIM);
    expect(Array.from(dct1)).toEqual(Array.from(dct2));
  });

  it('closed turning function unwraps continuously across 2 periods', () => {
    const n = 64;
    const x = new Float64Array(n);
    const y = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const a = (2 * Math.PI * i) / n;
      x[i] = Math.cos(a);
      y[i] = Math.sin(a);
    }
    const theta = new Float64Array(2 * n);
    const total = computeTurningFunction(x, y, n, true, theta);
    expect(total).toBeCloseTo(2 * Math.PI, 2);
    // Second period should shift by +2*pi without jumps
    expect(theta[n]! - theta[0]!).toBeCloseTo(2 * Math.PI, 4);
    for (let i = 1; i < 2 * n; i++) {
      expect(Math.abs(theta[i]! - theta[i - 1]!)).toBeLessThan(0.2);
    }
  });

  it('curvature descriptor respects sub-arc dominance and flat-line distinction', () => {
    const n = 128;
    // Closed circle
    const cx = new Float64Array(n);
    const cy = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const a = (2 * Math.PI * i) / n;
      cx[i] = 40 * Math.cos(a);
      cy[i] = 40 * Math.sin(a);
    }
    const circleDesc = new Uint8Array(OPEN_ENTRY_BYTES);
    computeCurveCurvatureDescriptor(cx, cy, n, true, circleDesc, 0);

    // Sub-arc of the same circle (120 deg)
    const arc = makeArcPoints(64, 40, 0, (2 * Math.PI) / 3);
    const arcDesc = new Uint8Array(OPEN_ENTRY_BYTES);
    computeCurveCurvatureDescriptor(arc.x, arc.y, 64, false, arcDesc, 0);

    // Sub-arc total turning must not exceed parent circle's total turning
    expect(arcDesc[16]!).toBeLessThanOrEqual(circleDesc[16]!);

    // Straight line should have high flat fraction (bin 0) and ~0 total turning
    const lx = new Float64Array(64);
    const ly = new Float64Array(64);
    for (let i = 0; i < 64; i++) {
      lx[i] = i * 2;
      ly[i] = i * 0.5;
    }
    const lineDesc = new Uint8Array(OPEN_ENTRY_BYTES);
    computeCurveCurvatureDescriptor(lx, ly, 64, false, lineDesc, 0);
    expect(lineDesc[0]!).toBeGreaterThan(240);
    expect(lineDesc[16]!).toBe(0);
    expect(circleDesc[0]!).toBe(0);
  });

  it('encodes and decodes LSOT open-atlas binary round-trip', () => {
    const count = 4;
    const descriptors = new Uint8Array(count * OPEN_ENTRY_BYTES);
    for (let i = 0; i < descriptors.length; i++) {
      descriptors[i] = (i * 37) & 0xff;
    }

    const bin = encodeOpenAtlasBinary('fourbar', descriptors, count, 123456);
    const view = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
    expect(view.getUint32(0, true)).toBe(OPEN_ATLAS_MAGIC);

    const decoded = decodeOpenAtlasBinary(
      bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength) as ArrayBuffer,
    );
    expect(decoded.mechanismType).toBe('fourbar');
    expect(decoded.count).toBe(count);
    expect(decoded.seed).toBe(123456);
    expect(decoded.entryBytes).toBe(OPEN_ENTRY_BYTES);
    expect(Array.from(decoded.descriptors)).toEqual(Array.from(descriptors));
  });

  it('rejects corrupt or truncated LSOT buffers', () => {
    const bad = new Uint8Array(20);
    expect(() => decodeOpenAtlasBinary(bad.buffer as ArrayBuffer)).toThrow(/magic/i);

    const valid = encodeOpenAtlasBinary('watt2', new Uint8Array(2 * OPEN_ENTRY_BYTES), 2, 7);
    const truncated = valid.slice(0, 20);
    expect(() =>
      decodeOpenAtlasBinary(
        truncated.buffer.slice(
          truncated.byteOffset,
          truncated.byteOffset + truncated.byteLength,
        ) as ArrayBuffer,
      ),
    ).toThrow(/truncated/i);
  });

  it('handles arc-length resampled open curves cleanly', () => {
    const rawX = new Float64Array(40);
    const rawY = new Float64Array(40);
    for (let i = 0; i < 40; i++) {
      const t = i / 39;
      rawX[i] = t * 100;
      rawY[i] = 25 * Math.sin(t * Math.PI * 2);
    }
    const resX = new Float64Array(64);
    const resY = new Float64Array(64);
    const cum = new Float64Array(41);
    const len = resampleFloat64CurveArcLength(rawX, rawY, 40, 64, false, resX, resY, cum);
    expect(len).toBeGreaterThan(100);
    const desc = new Uint8Array(OPEN_ENTRY_BYTES);
    computeCurveCurvatureDescriptor(resX, resY, 64, false, desc);
    expect(desc[16]!).toBeGreaterThan(10);
  });
});
