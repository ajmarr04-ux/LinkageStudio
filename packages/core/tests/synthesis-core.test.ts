import { describe, expect, it } from 'vitest';
import {
  circularCrossCorrelationFromSpectra,
  computeTargetShapeSignature,
  createErrorScratch,
  defaultTargetPlacement,
  dxfToTarget,
  evaluateCatmullRom,
  evaluateClosedCurveError,
  evaluateFourBarAgainstTarget,
  exportMechanismDXF,
  fftInPlace,
  freehandToSplineControlPoints,
  getFFTPlan,
  parseCSVTarget,
  parseDXF,
  parseJSONTarget,
  parseSession,
  preprocessTarget,
  FOURBAR_PRESETS,
  serializeSession,
  solveMechanismPose,
  sweepFourBarFast,
  sweepMechanism,
  transformTargetPoints,
  type FastFourBarSweepOut,
  type MechanismConfig,
  type Vec2,
} from '../src/index.js';

describe('FFT & circular cross-correlation', () => {
  it('round-trips complex signals to < 1e-12 error and satisfies Parseval', () => {
    const n = 128;
    const plan = getFFTPlan(n);
    const re = new Float64Array(n);
    const im = new Float64Array(n);
    let timeEnergy = 0;
    for (let i = 0; i < n; i++) {
      re[i] = Math.cos((2 * Math.PI * 3 * i) / n) + 0.4 * Math.sin((2 * Math.PI * 7 * i) / n);
      im[i] = Math.sin((2 * Math.PI * 2 * i) / n) - 0.3 * Math.cos((2 * Math.PI * 5 * i) / n);
      timeEnergy += re[i]! * re[i]! + im[i]! * im[i]!;
    }
    const origRe = new Float64Array(re);
    const origIm = new Float64Array(im);

    fftInPlace(re, im, plan, false);
    let freqEnergy = 0;
    for (let i = 0; i < n; i++) {
      freqEnergy += re[i]! * re[i]! + im[i]! * im[i]!;
    }
    expect(Math.abs(freqEnergy / n - timeEnergy)).toBeLessThan(1e-10);

    fftInPlace(re, im, plan, true);
    let maxErr = 0;
    for (let i = 0; i < n; i++) {
      maxErr = Math.max(maxErr, Math.abs(re[i]! - origRe[i]!), Math.abs(im[i]! - origIm[i]!));
    }
    expect(maxErr).toBeLessThan(1e-12);
  });

  it('matches direct circular cross-correlation for all cyclic shifts', () => {
    const n = 64;
    const plan = getFFTPlan(n);
    const wRe = new Float64Array(n);
    const wIm = new Float64Array(n);
    const zRe = new Float64Array(n);
    const zIm = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      wRe[i] = Math.cos((2 * Math.PI * i) / n) + 0.25 * Math.cos((6 * Math.PI * i) / n);
      wIm[i] = 0.7 * Math.sin((2 * Math.PI * i) / n);
      const shifted = (i + 13) % n;
      zRe[i] = Math.cos((2 * Math.PI * shifted) / n) + 0.25 * Math.cos((6 * Math.PI * shifted) / n);
      zIm[i] = 0.7 * Math.sin((2 * Math.PI * shifted) / n);
    }
    const wSpecRe = new Float64Array(wRe);
    const wSpecIm = new Float64Array(wIm);
    const zSpecRe = new Float64Array(zRe);
    const zSpecIm = new Float64Array(zIm);
    fftInPlace(wSpecRe, wSpecIm, plan, false);
    fftInPlace(zSpecRe, zSpecIm, plan, false);

    const outRe = new Float64Array(n);
    const outIm = new Float64Array(n);
    circularCrossCorrelationFromSpectra(wSpecRe, wSpecIm, zSpecRe, zSpecIm, outRe, outIm, plan);

    for (let s = 0; s < n; s++) {
      let directRe = 0;
      let directIm = 0;
      for (let k = 0; k < n; k++) {
        const idx = (k + s) % n;
        // conj(w[k+s]) * z[k]
        directRe += wRe[idx]! * zRe[k]! + wIm[idx]! * zIm[k]!;
        directIm += wRe[idx]! * zIm[k]! - wIm[idx]! * zRe[k]!;
      }
      expect(Math.abs(outRe[s]! - directRe)).toBeLessThan(1e-9);
      expect(Math.abs(outIm[s]! - directIm)).toBeLessThan(1e-9);
    }
  });
});

describe('Target preprocessing, shape signatures & error metrics', () => {
  it('produces identical shape signatures under translation, rotation, scale, shift, and mirror', () => {
    const preset = FOURBAR_PRESETS[0]!;
    const mech: MechanismConfig = { type: 'fourbar', params: preset.params };
    const sweep = sweepMechanism(mech, { numSamples: 360 });
    const pts: Vec2[] = [];
    for (let i = 0; i < sweep.sampleCount; i++) {
      if (sweep.assembled[i] === 1) pts.push([sweep.px[i]!, sweep.py[i]!]);
    }

    const baseTarget = preprocessTarget({
      closed: true,
      points: pts,
      placement: defaultTargetPlacement(),
    });
    const baseSig = computeTargetShapeSignature(baseTarget, false);

    // Transform: translate (120, -45), rotate 1.23 rad, scale 2.7x, and cyclic shift
    const shifted = [...pts.slice(77), ...pts.slice(0, 77)];
    const transformed = transformTargetPoints(shifted, 120, -45, 1.23, 2.7);
    const transTarget = preprocessTarget({
      closed: true,
      points: transformed,
      placement: defaultTargetPlacement(),
    });
    const transSig = computeTargetShapeSignature(transTarget, false);

    let maxDiff = 0;
    for (let i = 0; i < baseSig.length; i++) {
      maxDiff = Math.max(maxDiff, Math.abs(baseSig[i]! - transSig[i]!));
    }
    expect(maxDiff).toBeLessThanOrEqual(2);

    // Reversed traversal matches mirrored signature
    const revTarget = preprocessTarget({
      closed: true,
      points: [...pts].reverse(),
      placement: defaultTargetPlacement(),
    });
    const revMirrorSig = computeTargetShapeSignature(revTarget, true);
    let maxMirrorDiff = 0;
    for (let i = 0; i < baseSig.length; i++) {
      maxMirrorDiff = Math.max(maxMirrorDiff, Math.abs(baseSig[i]! - revMirrorSig[i]!));
    }
    expect(maxMirrorDiff).toBeLessThanOrEqual(2);
  });

  it('evaluates zero error for a linkage against its own coupler curve (fixed and free)', () => {
    const preset = FOURBAR_PRESETS[0]!;
    const mech: MechanismConfig = { type: 'fourbar', params: preset.params };
    const sweep = sweepMechanism(mech, { numSamples: 360 });
    const pts: Vec2[] = [];
    for (let i = 0; i < sweep.sampleCount; i++) {
      if (sweep.assembled[i] === 1) pts.push([sweep.px[i]!, sweep.py[i]!]);
    }

    const target = preprocessTarget({
      closed: true,
      points: pts,
      placement: defaultTargetPlacement(),
    });

    const evalFixed = evaluateFourBarAgainstTarget(
      preset.params,
      target,
      defaultTargetPlacement(),
    );
    expect(evalFixed.assembled).toBe(true);
    expect(evalFixed.error).not.toBeNull();
    expect(evalFixed.error!.rmsMm).toBeLessThan(0.05);

    // Free similarity against transformed target
    const transformed = transformTargetPoints(pts, 50, -30, 0.7, 1.8);
    const freeTarget = preprocessTarget({
      closed: true,
      points: transformed,
      placement: { position: 'free', rotation: 'free', scale: 'free' },
    });
    const evalFree = evaluateFourBarAgainstTarget(
      preset.params,
      freeTarget,
      { position: 'free', rotation: 'free', scale: 'free' },
    );
    expect(evalFree.error!.rmsMm).toBeLessThan(0.1);
    expect(Math.abs(evalFree.error!.scale - 1.8)).toBeLessThan(0.02);
  });

  it('smooths freehand strokes into editable Catmull-Rom splines', () => {
    const noisyCircle: Vec2[] = [];
    for (let i = 0; i < 120; i++) {
      const a = (i / 120) * Math.PI * 2;
      const jitter = Math.sin(i * 17) * 0.6;
      noisyCircle.push([50 + (30 + jitter) * Math.cos(a), 40 + (30 + jitter) * Math.sin(a)]);
    }
    noisyCircle.push([noisyCircle[0]![0], noisyCircle[0]![1]]);
    const { controlPoints, closed } = freehandToSplineControlPoints(noisyCircle);
    expect(closed).toBe(true);
    expect(controlPoints.length).toBeGreaterThanOrEqual(4);
    expect(controlPoints.length).toBeLessThanOrEqual(24);
    const splinePts = evaluateCatmullRom(controlPoints, closed);
    expect(splinePts.length).toBeGreaterThan(40);
  });

  it('sweepFourBarFast matches sweepMechanism trace points', () => {
    const p = FOURBAR_PRESETS[0]!.params;
    const sc = createErrorScratch(128, 256);
    const out: FastFourBarSweepOut = {
      assembled: false,
      assembledCount: 0,
      minMu: 0,
      minX: 0,
      maxX: 0,
      minY: 0,
      maxY: 0,
    };
    const ok = sweepFourBarFast(
      p.O2[0],
      p.O2[1],
      p.O4[0],
      p.O4[1],
      p.a,
      p.b,
      p.c,
      p.P[0],
      p.P[1],
      p.branch,
      256,
      sc.sweepPx,
      sc.sweepPy,
      out,
      true,
    );
    expect(ok).toBe(true);
    const ref = sweepMechanism({ type: 'fourbar', params: p }, { numSamples: 256 });
    let maxDiff = 0;
    for (let i = 0; i < 256; i++) {
      maxDiff = Math.max(
        maxDiff,
        Math.hypot(sc.sweepPx[i]! - ref.px[i]!, sc.sweepPy[i]! - ref.py[i]!),
      );
    }
    expect(maxDiff).toBeLessThan(1e-9);
    // Verify evaluateClosedCurveError smoke
    const target = preprocessTarget({
      closed: true,
      points: Array.from({ length: 256 }, (_, i) => [ref.px[i]!, ref.py[i]!] as Vec2),
      placement: defaultTargetPlacement(),
    });
    const res = evaluateClosedCurveError(target.x, target.y, target, defaultTargetPlacement(), sc, true);
    expect(res.rmsMm).toBeLessThan(1e-9);
  });
});

describe('CSV, JSON, and DXF importers + DXF round-trip', () => {
  it('parses CSV with and without theta column', () => {
    const csvNoTheta = `x,y\n0,0\n10,0\n10,10\n0,10\n0,0`;
    const r1 = parseCSVTarget(csvNoTheta);
    expect(r1.hasTiming).toBe(false);
    expect(r1.target.closed).toBe(true);
    expect(r1.target.points.length).toBe(5);

    const csvWithTheta = `x,y,theta\n0,0,0\n10,5,90\n20,0,180`;
    const r2 = parseCSVTarget(csvWithTheta);
    expect(r2.hasTiming).toBe(true);
    expect(r2.target.timing?.length).toBe(3);
    expect(r2.target.timing?.[1]?.theta).toBe(90);
  });

  it('parses JSON array and structured object targets', () => {
    const j1 = parseJSONTarget(JSON.stringify([[0, 0], [20, 0], [20, 20], [0, 20], [0, 0]]));
    expect(j1.target.closed).toBe(true);
    expect(j1.pointCount).toBe(5);

    const j2 = parseJSONTarget(
      JSON.stringify({ closed: false, points: [{ x: 1, y: 2, theta: 15 }, { x: 5, y: 8, theta: 60 }] }),
    );
    expect(j2.target.closed).toBe(false);
    expect(j2.hasTiming).toBe(true);
  });

  it('round-trips exported DXF CURVE and TARGET layers cleanly', () => {
    const preset = FOURBAR_PRESETS[0]!;
    const mech: MechanismConfig = { type: 'fourbar', params: preset.params };
    const pose = solveMechanismPose(mech, 0);
    const sweep = sweepMechanism(mech, { numSamples: 180 });
    const targetPts: Vec2[] = [
      [10, 20],
      [60, 20],
      [60, 60],
      [10, 60],
    ];
    const dxf = exportMechanismDXF(mech, pose, sweep, {
      target: { points: targetPts, closed: true },
    });

    const parsed = parseDXF(dxf);
    expect(parsed.layers).toContain('CURVE');
    expect(parsed.layers).toContain('TARGET');

    const { target: importedCurve, layer: curveLayer } = dxfToTarget(parsed, { layer: 'CURVE' });
    expect(curveLayer).toBe('CURVE');
    expect(importedCurve.closed).toBe(true);
    expect(importedCurve.points.length).toBeGreaterThan(100);

    // Compare imported curve against original sweep via closed error metric
    const tPre = preprocessTarget(importedCurve);
    const evalRes = evaluateFourBarAgainstTarget(preset.params, tPre, defaultTargetPlacement());
    expect(evalRes.error!.rmsMm).toBeLessThan(0.05);

    // Default layer prefers TARGET when present
    const { layer: defaultLayer, target: importedTarget } = dxfToTarget(parsed);
    expect(defaultLayer).toBe('TARGET');
    expect(importedTarget.closed).toBe(true);
  });

  it('parses DXF LWPOLYLINE, ARC, and SPLINE entities', () => {
    const sampleDxf = [
      '0', 'SECTION', '2', 'ENTITIES',
      '0', 'LWPOLYLINE', '8', 'SKETCH', '70', '1',
      '10', '0', '20', '0',
      '10', '50', '20', '0', '42', '0.5',
      '10', '50', '20', '50',
      '10', '0', '20', '50',
      '0', 'ARC', '8', 'ARCS', '10', '0', '20', '0', '40', '25', '50', '0', '51', '180',
      '0', 'SPLINE', '8', 'SPL', '70', '0', '71', '3',
      '10', '0', '20', '0',
      '10', '20', '20', '40',
      '10', '60', '20', '40',
      '10', '80', '20', '0',
      '0', 'ENDSEC', '0', 'EOF',
    ].join('\n');

    const parsed = parseDXF(sampleDxf);
    expect(parsed.layers).toEqual(expect.arrayContaining(['SKETCH', 'ARCS', 'SPL']));
    const sketch = dxfToTarget(parsed, { layer: 'SKETCH' });
    expect(sketch.target.closed).toBe(true);
    expect(sketch.target.points.length).toBeGreaterThan(5); // bulge expanded

    const arc = dxfToTarget(parsed, { layer: 'ARCS' });
    expect(arc.target.closed).toBe(false);
    expect(arc.target.points.length).toBeGreaterThan(10);

    const spl = dxfToTarget(parsed, { layer: 'SPL' });
    expect(spl.target.points.length).toBeGreaterThan(20);
  });

  it('serializes and parses target and constraints in SessionDocument', () => {
    const mech: MechanismConfig = { type: 'fourbar', params: FOURBAR_PRESETS[0]!.params };
    const doc = serializeSession(
      mech,
      'mm',
      { center: [40, 20], zoom: 2 },
      {
        closed: true,
        source: 'spline',
        controlPoints: [[0, 0], [30, 0], [30, 30], [0, 30]],
        points: [[0, 0], [30, 0], [30, 30], [0, 30]],
        placement: { position: 'free', rotation: 'fixed', scale: 'free' },
      },
      {
        fullRotation: true,
        maxLinkLength: 150,
        boundingBox: [[-50, -50], [200, 150]],
      },
    );
    const reparsed = parseSession(JSON.parse(JSON.stringify(doc)));
    expect(reparsed.target?.closed).toBe(true);
    expect(reparsed.target?.placement?.position).toBe('free');
    expect(reparsed.constraints?.maxLinkLength).toBe(150);
    expect(reparsed.constraints?.boundingBox).toEqual([[-50, -50], [200, 150]]);
  });
});
