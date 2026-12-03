import { describe, expect, it } from 'vitest';
import {
  MECHANISM_PRESETS,
  analyzeMechanism,
  analyzePhysicalCycle,
  dedupePoints,
  defaultSessionLoads,
  defaultSessionPhysical,
  defaultTargetPlacement,
  dxfToTarget,
  evaluateCatmullRom,
  evaluateKineticsSweep,
  freehandToSplineControlPoints,
  parseCSVTarget,
  parseDXF,
  parseJSONTarget,
  preprocessTarget,
  simplifyTargetPoints,
  solveMechanismPose,
  sweepKinematics,
  sweepMechanism,
  type MechanismConfig,
  type TargetPath,
  type Vec2,
} from '../src/index.js';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Deep-clone a mechanism config and mutate numeric length/coord parameters according to a strategy.
 */
function mutateMechanism(
  base: MechanismConfig,
  rand: () => number,
  mode: 'random' | 'collinear' | 'nearZero' | 'extremeRatio' | 'nonGrashof',
): MechanismConfig {
  const clone = structuredClone(base) as MechanismConfig;
  const params = clone.params as unknown as Record<string, unknown>;

  const mutateObj = (obj: Record<string, unknown>) => {
    for (const [k, v] of Object.entries(obj)) {
      if (k === 'branch' || k === 'branch2' || k === 'thetaDeg' || k === 'stroke' || k === 'slideAngleDeg' || k === 'gammaDeg') {
        continue;
      }
      if (typeof v === 'number') {
        if (mode === 'nearZero') {
          obj[k] = rand() < 0.4 ? 1e-4 : Math.max(0.05, v * (0.01 + rand() * 0.1));
        } else if (mode === 'extremeRatio') {
          obj[k] = rand() < 0.35 ? 1000 : rand() < 0.5 ? 1 : v * (0.1 + rand() * 5);
        } else if (mode === 'nonGrashof') {
          obj[k] = Math.max(1, v * (0.2 + rand() * 3.5));
        } else {
          // random
          const factor = 0.05 + rand() * 4.0;
          obj[k] = Math.max(0.1, Math.abs(v) * factor + (rand() < 0.1 ? 0.001 : 0));
        }
      } else if (Array.isArray(v) && v.length === 2 && typeof v[0] === 'number' && typeof v[1] === 'number') {
        if (mode === 'collinear') {
          obj[k] = [(rand() - 0.5) * 400, 0];
        } else if (mode === 'nearZero') {
          obj[k] = [(rand() - 0.5) * 0.01, (rand() - 0.5) * 0.01];
        } else if (mode === 'extremeRatio') {
          obj[k] = [(rand() - 0.5) * 2000, (rand() - 0.5) * 2000];
        } else {
          obj[k] = [(rand() - 0.5) * 300, (rand() - 0.5) * 300];
        }
      }
    }
  };

  if (clone.type !== 'custom') {
    mutateObj(params);
    if (clone.type === 'actuatorFourBar') {
      const p = clone.params;
      if (p.minLength > p.maxLength) {
        const tmp = p.minLength;
        p.minLength = p.maxLength;
        p.maxLength = tmp + 10;
      }
    }
  }
  return clone;
}

describe('Core Fuzz & Stress Tests', () => {
  it('handles 500+ randomized and degenerate mechanism configs without crashes or NaN valid poses', () => {
    const rand = mulberry32(0x1337c0de);
    const modes: Array<'random' | 'collinear' | 'nearZero' | 'extremeRatio' | 'nonGrashof'> = [
      'random',
      'collinear',
      'nearZero',
      'extremeRatio',
      'nonGrashof',
    ];

    const presets = MECHANISM_PRESETS.filter((p) => p.mechanism.type !== 'custom');
    const loads = defaultSessionLoads();
    let tested = 0;
    const failures: string[] = [];

    for (let i = 0; i < 520; i++) {
      const preset = presets[i % presets.length]!;
      const mode = modes[i % modes.length]!;
      const mech = mutateMechanism(preset.mechanism, rand, mode);
      tested++;

      try {
        // 1. Single pose solve across several angles
        for (const deg of [0, 45, 137.5, 180, 270, 359.9]) {
          const pose = solveMechanismPose(mech, (deg * Math.PI) / 180);
          if (pose.assembled) {
            for (const [jName, pt] of Object.entries(pose.joints)) {
              if (!pt || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) {
                failures.push(`[${i}:${mech.type}:${mode}] solveMechanismPose assembled=true but joint ${jName} non-finite: ${JSON.stringify(pt)}`);
              }
            }
          }
        }

        // 2. Sweep (36 samples for speed across 520 configs)
        const sweep = sweepMechanism(mech, { numSamples: 36, mode: 'crank' });
        for (let k = 0; k < sweep.sampleCount; k++) {
          if (sweep.assembled[k] === 1) {
            if (!Number.isFinite(sweep.px[k]) || !Number.isFinite(sweep.py[k])) {
              failures.push(`[${i}:${mech.type}:${mode}] sweep assembled[${k}]=1 but px/py non-finite (${sweep.px[k]}, ${sweep.py[k]})`);
              break;
            }
          }
        }

        // 3. Diagnostics
        const diag = analyzeMechanism(mech, sweep);
        const anyAssembled = sweep.assembled.some((v) => v === 1);
        if (anyAssembled && diag.transmissionAngles.length > 0 && diag.transmissionAngles.some((t) => Number.isFinite(t.min))) {
          if (!Number.isFinite(diag.transmissionAngle.min) || !Number.isFinite(diag.transmissionAngle.max)) {
            failures.push(`[${i}:${mech.type}:${mode}] analyzeMechanism transmissionAngle non-finite: ${JSON.stringify(diag.transmissionAngle)}`);
          }
        }

        // 4. Kinematics & Kinetics (every 4th config to keep test fast)
        if (i % 4 === 0) {
          const kin = sweepKinematics(mech, sweep);
          const kinetics = evaluateKineticsSweep(mech, sweep, kin, loads, 60);
          if (!Number.isFinite(kinetics.summary.peakTorqueNm)) {
            failures.push(`[${i}:${mech.type}:${mode}] kinetics peakTorqueNm non-finite: ${kinetics.summary.peakTorqueNm}`);
          }
          if (!Number.isFinite(kinetics.summary.rmsTorqueNm)) {
            failures.push(`[${i}:${mech.type}:${mode}] kinetics rmsTorqueNm non-finite: ${kinetics.summary.rmsTorqueNm}`);
          }
          if (!Number.isFinite(kinetics.summary.peakSpeedMmS)) {
            failures.push(`[${i}:${mech.type}:${mode}] kinetics peakSpeedMmS non-finite: ${kinetics.summary.peakSpeedMmS}`);
          }
          if (!Number.isFinite(kinetics.summary.peakAccelMmS2)) {
            failures.push(`[${i}:${mech.type}:${mode}] kinetics peakAccelMmS2 non-finite: ${kinetics.summary.peakAccelMmS2}`);
          }
        }

        // 5. Physical cycle check (every 10th config)
        if (i % 10 === 0) {
          const phys = defaultSessionPhysical(mech.type);
          phys.enabled = true;
          const report = analyzePhysicalCycle(mech, phys, { numSamples: 36, refineContacts: false, sweep });
          if (Number.isNaN(report.minClearanceMm)) {
            failures.push(`[${i}:${mech.type}:${mode}] physical minClearanceMm is NaN`);
          }
        }
      } catch (err) {
        const stack = err instanceof Error ? err.stack?.split('\n').slice(0, 3).join(' | ') : String(err);
        failures.push(`[${i}:${mech.type}:${mode}] threw: ${stack}`);
      }
    }

    expect(tested).toBe(520);
    expect(failures, failures.slice(0, 10).join('\n')).toEqual([]);
  }, 30_000);

  it('handles degenerate targets (empty, 1-pt, 2-pt, duplicates, 0.1mm, 10000mm, NaN/Infinity) cleanly', () => {
    const cases: Array<{ name: string; points: Vec2[]; closed: boolean }> = [
      { name: 'empty', points: [], closed: false },
      { name: 'single-point', points: [[10, 20]], closed: false },
      { name: 'two-point-line', points: [[0, 0], [100, 0]], closed: false },
      { name: 'two-point-closed', points: [[0, 0], [100, 0]], closed: true },
      { name: 'all-duplicates', points: [[5, 5], [5, 5], [5, 5], [5, 5]], closed: true },
      { name: 'tiny-0.1mm', points: [[0, 0], [0.05, 0.02], [0.1, 0], [0.05, -0.02]], closed: true },
      { name: 'huge-10000mm', points: [[0, 0], [10000, 0], [10000, 10000], [0, 10000]], closed: true },
      { name: 'nan-first', points: [[Number.NaN, 0], [10, 0], [20, 10], [30, 0]], closed: false },
      { name: 'infinity-first', points: [[Number.POSITIVE_INFINITY, 0], [10, 0], [20, 10], [30, 0]], closed: false },
      { name: 'nan-interior', points: [[0, 0], [Number.NaN, Number.NaN], [20, 10], [30, 0]], closed: false },
      { name: 'all-nan', points: [[Number.NaN, Number.NaN], [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]], closed: true },
    ];

    const failures: string[] = [];

    for (const c of cases) {
      const target: TargetPath = {
        closed: c.closed,
        points: c.points,
        placement: defaultTargetPlacement(),
      };

      try {
        const deduped = dedupePoints(c.points);
        for (const p of deduped) {
          if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) {
            failures.push(`[${c.name}] dedupePoints returned non-finite point: ${JSON.stringify(p)}`);
          }
        }

        const res = preprocessTarget(target);
        if (
          !Number.isFinite(res.cx) ||
          !Number.isFinite(res.cy) ||
          !Number.isFinite(res.diagonal) ||
          !Number.isFinite(res.arcLength) ||
          !Number.isFinite(res.centeredEnergy) ||
          !Number.isFinite(res.rawEnergy)
        ) {
          failures.push(`[${c.name}] preprocessTarget returned non-finite scalar`);
        }
        for (let i = 0; i < res.n; i++) {
          if (
            !Number.isFinite(res.x[i]) ||
            !Number.isFinite(res.y[i]) ||
            !Number.isFinite(res.zRe[i]) ||
            !Number.isFinite(res.zIm[i])
          ) {
            failures.push(`[${c.name}] preprocessTarget returned non-finite array element at ${i}`);
            break;
          }
        }

        const fh = freehandToSplineControlPoints(c.points);
        for (const p of fh.controlPoints) {
          if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) {
            failures.push(`[${c.name}] freehandToSplineControlPoints returned non-finite point`);
            break;
          }
        }

        const cr = evaluateCatmullRom(deduped, c.closed);
        for (const p of cr) {
          if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) {
            failures.push(`[${c.name}] evaluateCatmullRom returned non-finite point`);
            break;
          }
        }

        const simp = simplifyTargetPoints(deduped, 16);
        for (const p of simp) {
          if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) {
            failures.push(`[${c.name}] simplifyTargetPoints returned non-finite point`);
            break;
          }
        }
      } catch (err) {
        failures.push(`[${c.name}] threw: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    expect(failures, failures.join('\n')).toEqual([]);
  });

  it('handles malformed CSV, JSON, and DXF imports without TypeErrors or NaN points', () => {
    const csvInputs = ['', '   ', 'a,b\nfoo,bar', 'NaN,Infinity\n1,2', '1\n2\n3', Array(5000).fill('1,2').join('\n')];
    for (const txt of csvInputs) {
      try {
        const res = parseCSVTarget(txt);
        for (const p of res.target.points) {
          expect(Number.isFinite(p[0]) && Number.isFinite(p[1])).toBe(true);
        }
      } catch (err) {
        expect(err).toBeInstanceOf(Error);
        expect(err).not.toBeInstanceOf(TypeError);
      }
    }

    const jsonInputs = ['', '{', 'null', '[]', '{"points":[[null,"x"]]}', '{"points":[[NaN,0]]}'];
    for (const txt of jsonInputs) {
      try {
        const res = parseJSONTarget(txt);
        for (const p of res.target.points) {
          expect(Number.isFinite(p[0]) && Number.isFinite(p[1])).toBe(true);
        }
      } catch (err) {
        expect(err).toBeInstanceOf(Error);
        expect(err).not.toBeInstanceOf(TypeError);
      }
    }

    const dxfInputs = ['', '0\nSECTION\n2\nENTITIES\n0\nLINE\n10\nNaN\n20\n0\n11\n10\n21\n0\n0\nENDSEC\n0\nEOF', 'garbage\n123\n456'];
    for (const txt of dxfInputs) {
      try {
        const parsed = parseDXF(txt);
        const res = dxfToTarget(parsed);
        for (const p of res.target.points) {
          expect(Number.isFinite(p[0]) && Number.isFinite(p[1])).toBe(true);
        }
      } catch (err) {
        expect(err).toBeInstanceOf(Error);
        expect(err).not.toBeInstanceOf(TypeError);
      }
    }
  });
});
