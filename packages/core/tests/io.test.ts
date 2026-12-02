import { describe, expect, it } from 'vitest';
import {
  MECHANISM_PRESETS,
  analyzeMechanism,
  degToRad,
  encodeGif,
  exportMechanismDXF,
  exportMechanismSVG,
  exportParameterTable,
  exportSweepCSV,
  getMechanismPresetById,
  parseSession,
  serializeSession,
  sessionToMechanism,
  solveMechanismPose,
  sweepMechanism,
} from '../src/index.js';

async function deflateBase64Url(str: string): Promise<string> {
  const bytes = new TextEncoder().encode(str);
  const cs = new CompressionStream('deflate-raw');
  const writer = cs.writable.getWriter();
  await writer.write(bytes);
  await writer.close();
  const reader = cs.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      total += value.length;
    }
  }
  const merged = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    merged.set(c, off);
    off += c.length;
  }
  return Buffer.from(merged).toString('base64url');
}

async function inflateBase64Url(b64u: string): Promise<string> {
  const buf = new Uint8Array(Buffer.from(b64u, 'base64url'));
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  await writer.write(buf);
  await writer.close();
  const reader = ds.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      total += value.length;
    }
  }
  const merged = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    merged.set(c, off);
    off += c.length;
  }
  return new TextDecoder().decode(merged);
}

describe('Session serialization & share-link round-trip', () => {
  it('round-trips every built-in preset losslessly through JSON and deflate-raw base64url', async () => {
    for (const preset of MECHANISM_PRESETS) {
      const doc = serializeSession(preset.mechanism, 'mm', { center: [50, 20], zoom: 3.2 });
      const encoded = await deflateBase64Url(JSON.stringify(doc));
      expect(encoded.length).toBeLessThan(600);

      const decodedJson = await inflateBase64Url(encoded);
      const parsed = parseSession(JSON.parse(decodedJson));
      expect(parsed).toEqual(doc);

      const restored = sessionToMechanism(parsed);
      expect(restored).toEqual(preset.mechanism);
    }
  });

  it('rejects malformed or unsupported session documents', () => {
    expect(() => parseSession(null)).toThrow(/JSON object/i);
    expect(() => parseSession({ schema: 'linkage-studio/99' })).toThrow(/Unsupported session schema/i);
    expect(() =>
      parseSession({
        schema: 'linkage-studio/1',
        units: 'cm',
        mechanism: {},
      }),
    ).toThrow(/Invalid units/i);
    expect(() =>
      parseSession({
        schema: 'linkage-studio/1',
        units: 'mm',
        mechanism: {
          type: 'fourbar',
          params: { O2: [0, 0], O4: [80, 0], a: -5, b: 70, c: 60, P: [35, 22] },
          branches: [1],
          theta0: 0,
        },
      }),
    ).toThrow(/positive length/i);
  });
});

describe('Exporters (DXF R12, SVG, CSV, Parameter Table)', () => {
  it('generates valid AutoCAD R12 DXF with LINKS, PIVOTS, CURVE, and TARGET layers', () => {
    for (const id of ['crank-rocker', 'watt2-series', 'stephenson3-path']) {
      const mech = getMechanismPresetById(id)!.mechanism;
      const pose = solveMechanismPose(mech, degToRad(30));
      const sweep = sweepMechanism(mech, { numSamples: 72, mode: 'crank' });
      const dxf = exportMechanismDXF(mech, pose, sweep);

      expect(dxf).toContain('AC1009');
      expect(dxf).toContain('\nLINKS\n');
      expect(dxf).toContain('\nPIVOTS\n');
      expect(dxf).toContain('\nCURVE\n');
      expect(dxf).toContain('\nTARGET\n');
      expect(dxf).toContain('\nPOLYLINE\n');
      expect(dxf).toContain('\nVERTEX\n');
      expect(dxf).toContain('\nSEQEND\n');
      expect(dxf.trimEnd().endsWith('EOF')).toBe(true);

      // Verify exact vertex count matches assembled samples
      const vertexMatches = dxf.match(/\nVERTEX\n/g) ?? [];
      expect(vertexMatches.length).toBe(72);
    }
  });

  it('splits DXF CURVE into open polylines when mechanism has unassembled ranges', () => {
    const mech = getMechanismPresetById('stephenson3-limit')!.mechanism;
    const pose = solveMechanismPose(mech, degToRad(0));
    const sweep = sweepMechanism(mech, { numSamples: 180, mode: 'crank' });
    const dxf = exportMechanismDXF(mech, pose, sweep);

    expect(dxf).toContain('\nPOLYLINE\n');
    const vertexMatches = dxf.match(/\nVERTEX\n/g) ?? [];
    expect(vertexMatches.length).toBeGreaterThan(20);
    expect(vertexMatches.length).toBeLessThan(180);
  });

  it('generates valid mm-scaled SVG with curve, links, and pivots', () => {
    const mech = getMechanismPresetById('watt2-series')!.mechanism;
    const pose = solveMechanismPose(mech, degToRad(40));
    const sweep = sweepMechanism(mech, { numSamples: 120, mode: 'crank' });
    const diag = analyzeMechanism(mech, sweep);
    const svg = exportMechanismSVG(mech, pose, sweep, {
      includeFootprint: true,
      footprint: diag.footprint,
      includeLabels: true,
    });

    expect(svg.startsWith('<?xml version="1.0"')).toBe(true);
    expect(svg).toMatch(/width="[0-9.]+mm"/);
    expect(svg).toMatch(/height="[0-9.]+mm"/);
    expect(svg).toContain('id="footprint"');
    expect(svg).toContain('id="curve"');
    expect(svg).toContain('id="links"');
    expect(svg).toContain('id="pivots"');
    expect(svg).toContain('>O6<');
    expect(svg.trimEnd().endsWith('</svg>')).toBe(true);
  });

  it('generates CSV with theta, trace point, all moving joints, and per-dyad transmission angles', () => {
    const mech = getMechanismPresetById('stephenson3-path')!.mechanism;
    const sweep = sweepMechanism(mech, { numSamples: 36, mode: 'crank' });
    const csv = exportSweepCSV(mech, sweep, 'mm');
    const lines = csv.trim().split('\n');

    expect(lines.length).toBe(37); // header + 36 rows
    expect(lines[0]).toBe(
      'theta_deg,assembled,Px_mm,Py_mm,Ax_mm,Ay_mm,Bx_mm,By_mm,Cx_mm,Cy_mm,Dx_mm,Dy_mm,mu1_deg,mu2_deg',
    );
    const firstRow = lines[1]!.split(',');
    expect(firstRow.length).toBe(14);
    expect(firstRow[1]).toBe('1');
  });

  it('generates Markdown and TSV parameter tables', () => {
    const mech = getMechanismPresetById('watt2-series')!.mechanism;
    const sweep = sweepMechanism(mech, { numSamples: 180, mode: 'crank' });
    const diag = analyzeMechanism(mech, sweep);

    const md = exportParameterTable(mech, diag, 'mm', 'markdown');
    expect(md).toContain('| Parameter | Value |');
    expect(md).toContain('| Mechanism | Watt II (6-Bar) |');
    expect(md).toContain('Transmission μ — Loop 2 (F)');

    const tsv = exportParameterTable(mech, diag, 'in', 'tsv');
    expect(tsv).toContain('Parameter\tValue');
    expect(tsv).toContain('Units\tin');
  });

  it('encodes valid animated GIF89a binary with loop extension and multiple frames', () => {
    const width = 24;
    const height = 16;
    const makeFrame = (r: number, g: number, b: number) => {
      const rgba = new Uint8ClampedArray(width * height * 4);
      for (let i = 0; i < width * height; i++) {
        const stripe = i % width < width / 2;
        rgba[i * 4] = stripe ? r : 250;
        rgba[i * 4 + 1] = stripe ? g : 251;
        rgba[i * 4 + 2] = stripe ? b : 252;
        rgba[i * 4 + 3] = 255;
      }
      return { rgba, delayCs: 5 };
    };

    const gif = encodeGif({
      width,
      height,
      frames: [makeFrame(29, 78, 216), makeFrame(217, 70, 38), makeFrame(4, 120, 87)],
      loop: 0,
    });

    // Header "GIF89a"
    const header = new TextDecoder().decode(gif.subarray(0, 6));
    expect(header).toBe('GIF89a');

    // Logical screen dimensions (little-endian)
    expect(gif[6]! | (gif[7]! << 8)).toBe(width);
    expect(gif[8]! | (gif[9]! << 8)).toBe(height);

    // Netscape 2.0 application extension
    const asLatin1 = Array.from(gif, (b) => String.fromCharCode(b)).join('');
    expect(asLatin1).toContain('NETSCAPE2.0');

    // Trailer byte 0x3B
    expect(gif[gif.length - 1]).toBe(0x3b);

    // Count Graphic Control Extensions (0x21 0xF9 0x04) == 3 frames
    let gceCount = 0;
    for (let i = 0; i < gif.length - 3; i++) {
      if (gif[i] === 0x21 && gif[i + 1] === 0xf9 && gif[i + 2] === 0x04) {
        gceCount++;
      }
    }
    expect(gceCount).toBe(3);
  });

  it('rejects invalid GIF inputs', () => {
    expect(() => encodeGif({ width: 0, height: 10, frames: [] })).toThrow();
    expect(() =>
      encodeGif({
        width: 4,
        height: 4,
        frames: [{ rgba: new Uint8ClampedArray(8), delayCs: 5 }],
      }),
    ).toThrow();
  });
});
