import { describe, expect, it } from 'vitest';
import {
  createErrorScratch,
  decodeMechanismAtlasBinary,
  defaultTargetPlacement,
  degToRad,
  encodeMechanismAtlasBinary,
  evaluateOpenCurveError,
  evaluatePrecisionPointsError,
  evaluateTimedCurveError,
  getMechanismPresetById,
  packTwoBranches,
  parseSession,
  preprocessTarget,
  radToDeg,
  serializeSession,
  SIGNATURE_DIM,
  solveFourBarPointFast,
  solveStephenson3PointFast,
  solveWatt2PointFast,
  STEPHENSON3_ATLAS_PARAM_COUNT,
  sweepFourBarFast,
  sweepMechanism,
  sweepStephenson3Fast,
  sweepWatt2Fast,
  transformStephenson3,
  transformWatt2,
  unpackTwoBranches,
  WATT2_ATLAS_PARAM_COUNT,
  type FastFourBarSweepOut,
  type TargetPath,
  type Vec2,
} from '../src/index.js';

function emptySweepOut(): FastFourBarSweepOut {
  return { assembled: false, assembledCount: 0, minMu: 0, minX: 0, maxX: 0, minY: 0, maxY: 0 };
}

describe('Milestone 4 core kinematics & metrics', () => {
  it('sweepWatt2Fast and solveWatt2PointFast match sweepMechanism to < 1e-9', () => {
    const preset = getMechanismPresetById('watt2-series')!;
    if (preset.mechanism.type !== 'watt2') throw new Error('Expected watt2');
    const p = preset.mechanism.params;
    const n = 256;
    const ref = sweepMechanism(preset.mechanism, { numSamples: n });
    const outPx = new Float64Array(n);
    const outPy = new Float64Array(n);
    const sweepOut = emptySweepOut();

    const ok = sweepWatt2Fast(
      p.O2[0], p.O2[1], p.O4[0], p.O4[1], p.O6[0], p.O6[1],
      p.a, p.b, p.c, p.E[0], p.E[1], p.e, p.f, p.P[0], p.P[1],
      p.branches[0], p.branches[1], n, outPx, outPy, sweepOut, true,
    );
    expect(ok).toBe(true);
    expect(sweepOut.assembled).toBe(true);

    const pt = new Float64Array(2);
    for (let i = 0; i < n; i++) {
      expect(Math.hypot(outPx[i]! - ref.px[i]!, outPy[i]! - ref.py[i]!)).toBeLessThan(1e-9);
      const ptOk = solveWatt2PointFast(
        p.O2[0], p.O2[1], p.O4[0], p.O4[1], p.O6[0], p.O6[1],
        p.a, p.b, p.c, p.E[0], p.E[1], p.e, p.f, p.P[0], p.P[1],
        p.branches[0], p.branches[1], ref.thetas[i]!, pt,
      );
      expect(ptOk).toBe(true);
      expect(Math.hypot(pt[0]! - ref.px[i]!, pt[1]! - ref.py[i]!)).toBeLessThan(1e-9);
    }
  });

  it('sweepStephenson3Fast and solveStephenson3PointFast match sweepMechanism to < 1e-9', () => {
    const preset = getMechanismPresetById('stephenson3-path')!;
    if (preset.mechanism.type !== 'stephenson3') throw new Error('Expected stephenson3');
    const p = preset.mechanism.params;
    const n = 256;
    const ref = sweepMechanism(preset.mechanism, { numSamples: n });
    const outPx = new Float64Array(n);
    const outPy = new Float64Array(n);
    const sweepOut = emptySweepOut();

    const ok = sweepStephenson3Fast(
      p.O2[0], p.O2[1], p.O4[0], p.O4[1], p.O6[0], p.O6[1],
      p.a, p.b, p.c, p.C[0], p.C[1], p.d2, p.f, p.P[0], p.P[1],
      p.branches[0], p.branches[1], n, outPx, outPy, sweepOut, true,
    );
    expect(ok).toBe(true);

    const pt = new Float64Array(2);
    for (let i = 0; i < n; i++) {
      expect(Math.hypot(outPx[i]! - ref.px[i]!, outPy[i]! - ref.py[i]!)).toBeLessThan(1e-9);
      const ptOk = solveStephenson3PointFast(
        p.O2[0], p.O2[1], p.O4[0], p.O4[1], p.O6[0], p.O6[1],
        p.a, p.b, p.c, p.C[0], p.C[1], p.d2, p.f, p.P[0], p.P[1],
        p.branches[0], p.branches[1], ref.thetas[i]!, pt,
      );
      expect(ptOk).toBe(true);
      expect(Math.hypot(pt[0]! - ref.px[i]!, pt[1]! - ref.py[i]!)).toBeLessThan(1e-9);
    }
  });

  it('transformWatt2 and transformStephenson3 preserve exact curve under 2D similarity', () => {
    const scale = 1.6;
    const rot = 0.7;
    const tx = 25;
    const ty = -14;
    const c = Math.cos(rot) * scale;
    const s = Math.sin(rot) * scale;

    const wPreset = getMechanismPresetById('watt2-series')!;
    if (wPreset.mechanism.type !== 'watt2') throw new Error('Expected watt2');
    const wRef = sweepMechanism(wPreset.mechanism, { numSamples: 72 });
    const wTrans = transformWatt2(wPreset.mechanism.params, scale, rot, tx, ty);
    const wNew = sweepMechanism({ type: 'watt2', params: wTrans }, { numSamples: 72 });
    for (let i = 0; i < 72; i++) {
      const ex = tx + c * wRef.px[i]! - s * wRef.py[i]!;
      const ey = ty + s * wRef.px[i]! + c * wRef.py[i]!;
      // Note: theta0 shifts by rot, so crank angle theta + rot matches
      const pt = new Float64Array(2);
      solveWatt2PointFast(
        wTrans.O2[0], wTrans.O2[1], wTrans.O4[0], wTrans.O4[1], wTrans.O6[0], wTrans.O6[1],
        wTrans.a, wTrans.b, wTrans.c, wTrans.E[0], wTrans.E[1], wTrans.e, wTrans.f,
        wTrans.P[0], wTrans.P[1], wTrans.branches[0], wTrans.branches[1],
        wRef.thetas[i]! + rot, pt,
      );
      expect(Math.hypot(pt[0]! - ex, pt[1]! - ey)).toBeLessThan(1e-8);
    }
    expect(wNew.assembled[0]).toBe(1);

    const sPreset = getMechanismPresetById('stephenson3-path')!;
    if (sPreset.mechanism.type !== 'stephenson3') throw new Error('Expected stephenson3');
    const sRef = sweepMechanism(sPreset.mechanism, { numSamples: 72 });
    const sTrans = transformStephenson3(sPreset.mechanism.params, scale, rot, tx, ty);
    for (let i = 0; i < 72; i++) {
      const ex = tx + c * sRef.px[i]! - s * sRef.py[i]!;
      const ey = ty + s * sRef.px[i]! + c * sRef.py[i]!;
      const pt = new Float64Array(2);
      solveStephenson3PointFast(
        sTrans.O2[0], sTrans.O2[1], sTrans.O4[0], sTrans.O4[1], sTrans.O6[0], sTrans.O6[1],
        sTrans.a, sTrans.b, sTrans.c, sTrans.C[0], sTrans.C[1], sTrans.d2, sTrans.f,
        sTrans.P[0], sTrans.P[1], sTrans.branches[0], sTrans.branches[1],
        sRef.thetas[i]! + rot, pt,
      );
      expect(Math.hypot(pt[0]! - ex, pt[1]! - ey)).toBeLessThan(1e-8);
    }
  });

  it('evaluateOpenCurveError matches a sub-arc of a known coupler curve with near-zero RMS', () => {
    const preset = getMechanismPresetById('crank-rocker')!;
    if (preset.mechanism.type !== 'fourbar') throw new Error('Expected fourbar');
    const p = preset.mechanism.params;
    const sc = createErrorScratch(128, 256);
    const out = emptySweepOut();
    sweepFourBarFast(
      p.O2[0], p.O2[1], p.O4[0], p.O4[1], p.a, p.b, p.c, p.P[0], p.P[1], p.branch,
      256, sc.sweepPx, sc.sweepPy, out, true,
    );

    // Extract an open sub-arc from sample 40..130 (~35% of cycle)
    const arcPts: Vec2[] = [];
    for (let i = 40; i <= 130; i++) {
      arcPts.push([sc.sweepPx[i]!, sc.sweepPy[i]!]);
    }
    const target: TargetPath = {
      closed: false,
      points: arcPts,
      placement: defaultTargetPlacement(),
    };
    const resampled = preprocessTarget(target);
    const err = evaluateOpenCurveError(
      sc.sweepPx, sc.sweepPy, 256, resampled, target.placement, sc, true, 'either',
    );
    expect(err.rmsMm).toBeLessThan(0.2);
    expect(err.deviations?.length).toBe(64);
  });

  it('evaluateTimedCurveError recovers unknown phase offset theta0 within 0.1 deg', () => {
    const preset = getMechanismPresetById('crank-rocker')!;
    if (preset.mechanism.type !== 'fourbar') throw new Error('Expected fourbar');
    const p = preset.mechanism.params;
    const trueTheta0Deg = 67.5;
    const trueTheta0 = degToRad(trueTheta0Deg);
    const pt = new Float64Array(2);
    const solvePt = (th: number, outPt: Float64Array) =>
      solveFourBarPointFast(p.O2[0], p.O2[1], p.O4[0], p.O4[1], p.a, p.b, p.c, p.P[0], p.P[1], p.branch, th, outPt);

    const relDegs = [0, 75, 160, 250];
    const pins = relDegs.map((d) => {
      solvePt(trueTheta0 + degToRad(d), pt);
      return { x: pt[0]!, y: pt[1]!, thetaRad: degToRad(d) };
    });

    const res = evaluateTimedCurveError(pins, solvePt, 'ccw', false, 0, 0.5, pt);
    expect(res.assembled).toBe(true);
    expect(res.maxMm).toBeLessThan(0.05);
    expect(Math.abs(radToDeg(res.theta0Rad) - trueTheta0Deg)).toBeLessThan(0.1);
  });

  it('evaluatePrecisionPointsError matches ordered points on curve to < 0.05 mm', () => {
    const preset = getMechanismPresetById('crank-rocker')!;
    if (preset.mechanism.type !== 'fourbar') throw new Error('Expected fourbar');
    const p = preset.mechanism.params;
    const sc = createErrorScratch(128, 256);
    const out = emptySweepOut();
    sweepFourBarFast(
      p.O2[0], p.O2[1], p.O4[0], p.O4[1], p.a, p.b, p.c, p.P[0], p.P[1], p.branch,
      256, sc.sweepPx, sc.sweepPy, out, true,
    );

    const indices = [15, 65, 125, 190, 235];
    const pts = indices.map((idx) => ({ x: sc.sweepPx[idx]!, y: sc.sweepPy[idx]! }));
    const res = evaluatePrecisionPointsError(pts, sc.sweepPx, sc.sweepPy, 256, 'ccw', 0.05);
    expect(res.maxMm).toBeLessThan(0.01);
    expect(res.violationMm).toBe(0);
  });

  it('encodes and decodes Watt II and Stephenson III atlas binaries losslessly', () => {
    const count = 4;
    for (const type of ['watt2', 'stephenson3'] as const) {
      const pCount = type === 'watt2' ? WATT2_ATLAS_PARAM_COUNT : STEPHENSON3_ATLAS_PARAM_COUNT;
      const sigs = new Uint8Array(count * SIGNATURE_DIM);
      const params = new Float32Array(count * pCount);
      const branches = new Int8Array(count);
      for (let i = 0; i < count; i++) {
        for (let k = 0; k < SIGNATURE_DIM; k++) sigs[i * SIGNATURE_DIM + k] = (i * 17 + k * 9) & 255;
        for (let k = 0; k < pCount; k++) params[i * pCount + k] = 0.25 + k * 0.15 + i * 0.1;
        branches[i] = packTwoBranches(i % 2 === 0 ? 1 : -1, i < 2 ? 1 : -1);
      }
      const bin = encodeMechanismAtlasBinary(type, sigs, params, branches, 12345);
      const ab = (bin.buffer as ArrayBuffer).slice(bin.byteOffset, bin.byteOffset + bin.byteLength);
      const dec = decodeMechanismAtlasBinary(ab);
      expect(dec.mechanismType).toBe(type);
      expect(dec.count).toBe(count);
      expect(dec.paramCount).toBe(pCount);
      expect(dec.seed).toBe(12345);
      expect(Array.from(dec.signatures)).toEqual(Array.from(sigs));
      for (let i = 0; i < count; i++) {
        expect(unpackTwoBranches(dec.branches[i]!)).toEqual(unpackTwoBranches(branches[i]!));
      }
    }
  });

  it('round-trips Milestone 4 target timing, precision points, and constraints through SessionDocument', () => {
    const preset = getMechanismPresetById('watt2-series')!;
    const doc = serializeSession(
      preset.mechanism,
      'mm',
      { center: [50, 20], zoom: 2.5 },
      {
        closed: false,
        points: [[10, 20], [30, 40], [50, 30]],
        timing: [{ index: 0, theta: 0 }, { index: 2, theta: 120 }],
        precision: [{ point: [15, 25], theta: 30 }, { point: [45, 35] }],
        placement: { position: 'fixed', rotation: 'free', scale: 'fixed' },
      },
      {
        fullRotation: true,
        crankDirection: 'ccw',
        minTransmissionAngleDeg: 35,
        minTransmissionAngleHard: true,
        timingHard: true,
        timingToleranceMm: 0.4,
        lockTheta0: true,
        theta0Deg: 45,
        precisionToleranceMm: 0.05,
        pivotConstraints: {
          O2: { kind: 'fixed', point: [0, 0] },
          O4: { kind: 'region', box: [[60, -20], [100, 20]] },
          O6: { kind: 'region', box: [[120, -10], [180, 40]] },
        },
      },
    );
    const parsed = parseSession(JSON.parse(JSON.stringify(doc)));
    expect(parsed.target?.timing).toEqual([{ index: 0, theta: 0 }, { index: 2, theta: 120 }]);
    expect(parsed.target?.precision).toEqual([{ point: [15, 25], theta: 30 }, { point: [45, 35] }]);
    expect(parsed.constraints?.crankDirection).toBe('ccw');
    expect(parsed.constraints?.minTransmissionAngleHard).toBe(true);
    expect(parsed.constraints?.lockTheta0).toBe(true);
    expect(parsed.constraints?.theta0Deg).toBe(45);
    expect(parsed.constraints?.pivotConstraints?.O2).toEqual({ kind: 'fixed', point: [0, 0] });
    expect(parsed.constraints?.pivotConstraints?.O6).toEqual({
      kind: 'region',
      box: [[120, -10], [180, 40]],
    });
  });
});
