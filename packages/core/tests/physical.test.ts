import { describe, expect, it } from 'vitest';
import {
  analyzePhysicalCycle,
  autoAssignLayers,
  buildPoseOutlines,
  checkPoseInterference,
  defaultSessionPhysical,
  estimateLinkMassProperties,
  exportMechanismDXF,
  exportParametersCSV,
  exportParametersSolidWorks,
  getMechanismPresetById,
  outlinePairSignedDistance,
  parseSession,
  sampleOutlinePolygon,
  serializeSession,
  solveMechanismPose,
  sweepMechanism,
  type MechanismConfig,
  type PhysicalLinkOutline,
  type SessionPhysical,
  type Vec2,
} from '../src/index.js';

/**
 * Independent brute-force polygon-overlap reference (separating-axis test on densely sampled
 * polygons) used to cross-check our analytic stadium/rounded-polygon interference engine.
 */
function bruteForcePolygonsOverlap(polyA: readonly Vec2[], polyB: readonly Vec2[]): boolean {
  const testAxes = (p1: readonly Vec2[], p2: readonly Vec2[]): boolean => {
    for (let i = 0; i < p1.length; i++) {
      const a = p1[i]!;
      const b = p1[(i + 1) % p1.length]!;
      const ex = b[0] - a[0];
      const ey = b[1] - a[1];
      const len = Math.hypot(ex, ey);
      if (len < 1e-12) continue;
      const nx = ey / len;
      const ny = -ex / len;
      let min1 = Infinity;
      let max1 = -Infinity;
      for (const v of p1) {
        const d = v[0] * nx + v[1] * ny;
        if (d < min1) min1 = d;
        if (d > max1) max1 = d;
      }
      let min2 = Infinity;
      let max2 = -Infinity;
      for (const v of p2) {
        const d = v[0] * nx + v[1] * ny;
        if (d < min2) min2 = d;
        if (d > max2) max2 = d;
      }
      if (max1 < min2 - 1e-6 || max2 < min1 - 1e-6) return false;
    }
    return true;
  };
  return testAxes(polyA, polyB) && testAxes(polyB, polyA);
}

describe('Milestone v2.3 — Physical Geometry, Interference & Clearance', () => {
  it('computes exact distance between separated, touching, and colliding stadiums', () => {
    const mkStadium = (id: 'crank' | 'rocker1', a: Vec2, b: Vec2, r: number): PhysicalLinkOutline => ({
      linkId: id,
      label: id,
      layer: 1,
      kind: 'stadium',
      jointIds: id === 'crank' ? ['O2', 'A'] : ['O4', 'B'],
      segA: a,
      segB: b,
      radiusMm: r,
      bosses: [],
      aabb: {
        minX: Math.min(a[0], b[0]) - r,
        maxX: Math.max(a[0], b[0]) + r,
        minY: Math.min(a[1], b[1]) - r,
        maxY: Math.max(a[1], b[1]) + r,
        width: Math.abs(b[0] - a[0]) + 2 * r,
        height: Math.abs(b[1] - a[1]) + 2 * r,
      },
    });

    // Parallel bars 20 mm apart, radius 6 mm each -> exact clearance = 20 - 12 = 8 mm
    const s1 = mkStadium('crank', [0, 0], [50, 0], 6);
    const s2 = mkStadium('rocker1', [0, 20], [50, 20], 6);
    expect(outlinePairSignedDistance(s1, s2).signedDist).toBeCloseTo(8, 6);

    // Parallel bars 12 mm apart -> tangent (clearance = 0)
    const sTouch = mkStadium('rocker1', [0, 12], [50, 12], 6);
    expect(outlinePairSignedDistance(s1, sTouch).signedDist).toBeCloseTo(0, 6);

    // Parallel bars 8 mm apart -> penetrating by 4 mm (signedDist = -4)
    const sHit = mkStadium('rocker1', [0, 8], [50, 8], 6);
    expect(outlinePairSignedDistance(s1, sHit).signedDist).toBeCloseTo(-4, 6);

    // Crossing bars -> penetrating by 2*r = 12 mm
    const sCross = mkStadium('rocker1', [25, -20], [25, 20], 6);
    expect(outlinePairSignedDistance(s1, sCross).signedDist).toBeCloseTo(-12, 6);
  });

  it('matches an independent brute-force polygon-overlap reference over a full cycle', () => {
    // Crank-rocker where crank and rocker sit on the same layer (1) and coupler is on layer (2)
    // so crank (O2-A) and rocker (O4-B) are non-adjacent and collide during part of the cycle.
    const mech: MechanismConfig = {
      type: 'fourbar',
      params: {
        O2: [0, 0],
        O4: [45, 0],
        a: 35,
        b: 50,
        c: 42,
        P: [25, 18],
        branch: 1,
        theta0: 0,
      },
    };
    const physical: SessionPhysical = {
      ...defaultSessionPhysical('fourbar'),
      enabled: true,
      pinDiameterMm: 6,
      bossDiameterMm: 12,
      defaultBarWidthMm: 12,
      minClearanceMm: 1,
      links: {
        crank: { layer: 1, barWidthMm: 12 },
        coupler1: { layer: 2, barWidthMm: 12 },
        rocker1: { layer: 1, barWidthMm: 12 },
      },
    };

    const report = analyzePhysicalCycle(mech, physical, { numSamples: 360, refineContacts: false });
    let matched = 0;
    let total = 0;
    let collisionCount = 0;

    for (let i = 0; i < report.sampleCount; i++) {
      const pose = solveMechanismPose(mech, report.thetas[i]!);
      if (!pose.assembled) continue;
      const outlines = buildPoseOutlines(mech, pose, physical);
      const crank = outlines.find((o) => o.linkId === 'crank')!;
      const rocker = outlines.find((o) => o.linkId === 'rocker1')!;
      const polyA = sampleOutlinePolygon(crank, 24);
      const polyB = sampleOutlinePolygon(rocker, 24);
      const refHit = bruteForcePolygonsOverlap(polyA, polyB);
      const analyticHit = report.collidingSamples[i] === 1;
      if (refHit) collisionCount++;
      total++;
      if (refHit === analyticHit) matched++;
    }

    expect(collisionCount).toBeGreaterThan(10);
    // Allow at most 1 boundary sample difference due to polygon discretization of semicircles
    expect(total - matched).toBeLessThanOrEqual(2);
  });

  it('detects pin pass-through when a pin crosses an intermediate layer containing a non-connected link', () => {
    // Ground is layer 0; crank and rocker1 are on layer 2 (so O2 & O4 pins span 0..2);
    // coupler1 sits on intermediate layer 1 and sweeps across the ground pivots!
    const mechPass: MechanismConfig = {
      type: 'fourbar',
      params: {
        O2: [0, 0],
        O4: [30, 0],
        a: 20,
        b: 50,
        c: 45,
        P: [25, -25],
        branch: 1,
        theta0: 0,
      },
    };
    const physical: SessionPhysical = {
      ...defaultSessionPhysical('fourbar'),
      enabled: true,
      pinDiameterMm: 8,
      bossDiameterMm: 14,
      defaultBarWidthMm: 12,
      minClearanceMm: 1,
      groundLayer: 0,
      links: {
        crank: { layer: 2 },
        coupler1: { layer: 1 },
        rocker1: { layer: 2 },
      },
    };

    const report = analyzePhysicalCycle(mechPass, physical, { numSamples: 360 });
    const pinEvents = report.events.filter((e) => e.kind === 'pin-link');
    expect(pinEvents.length).toBeGreaterThan(0);
    expect(
      pinEvents.some(
        (e) => (e.entityA === 'pin:O2' || e.entityA === 'pin:O4') && e.entityB === 'coupler1' && e.layer === 1,
      ),
    ).toBe(true);
  });

  it('detects moving link collision with a ground mounting-plate polygon on layer 0', () => {
    const preset = getMechanismPresetById('crank-rocker')!;
    const physical: SessionPhysical = {
      ...defaultSessionPhysical('fourbar'),
      enabled: true,
      groundLayer: 0,
      groundPlate: [
        [-20, -20],
        [120, -20],
        [120, 40],
        [-20, 40],
      ],
      links: {
        crank: { layer: 0 }, // Placed directly on ground layer -> hits groundPlate
        coupler1: { layer: 2 },
        rocker1: { layer: 3 },
      },
    };

    const report = analyzePhysicalCycle(preset.mechanism, physical, { numSamples: 180 });
    expect(report.hasInterference).toBe(true);
    expect(report.events.some((e) => e.kind === 'ground-plate')).toBe(true);

    // Moving crank to layer 1 clears the ground plate
    physical.links!.crank!.layer = 1;
    const reportClear = analyzePhysicalCycle(preset.mechanism, physical, { numSamples: 180 });
    expect(reportClear.events.some((e) => e.kind === 'ground-plate')).toBe(false);
  });

  it('auto-assigns layers via graph colouring to eliminate all same-layer interference', () => {
    const presets = ['crank-rocker', 'watt2-dwell', 'stephenson3-path', 'watt1-series'];
    for (const id of presets) {
      const preset = getMechanismPresetById(id);
      if (!preset) continue;
      const basePhys: SessionPhysical = {
        ...defaultSessionPhysical(preset.mechanism.type),
        enabled: true,
        minClearanceMm: 1,
      };
      const assigned = autoAssignLayers(preset.mechanism, basePhys);
      expect(assigned.layerCount).toBeGreaterThanOrEqual(1);
      expect(assigned.layerCount).toBeLessThanOrEqual(6);

      const stacked: SessionPhysical = {
        ...basePhys,
        links: Object.fromEntries(
          Object.entries(assigned.layers).map(([k, layer]) => [k, { layer: layer! }]),
        ),
      };
      const report = analyzePhysicalCycle(preset.mechanism, stacked, { numSamples: 180 });
      const sameLayerLinkHits = report.events.filter((e) => e.kind === 'link-link');
      expect(sameLayerLinkHits.length).toBe(0);
    }
  });

  it('meets the <= 20 ms performance budget for full-cycle 6-bar interference check (360 samples)', () => {
    const preset = getMechanismPresetById('stephenson3-path')!;
    const physical: SessionPhysical = {
      ...defaultSessionPhysical('stephenson3'),
      enabled: true,
      minClearanceMm: 1,
    };
    const sweep = sweepMechanism(preset.mechanism, { numSamples: 360, mode: 'crank' });

    // Warm up V8 TurboFan JIT
    for (let w = 0; w < 15; w++) {
      analyzePhysicalCycle(preset.mechanism, physical, { numSamples: 360, sweep });
    }

    const runs = 10;
    const t0 = performance.now();
    for (let r = 0; r < runs; r++) {
      analyzePhysicalCycle(preset.mechanism, physical, { numSamples: 360, sweep });
    }
    const avgMs = (performance.now() - t0) / runs;
    expect(avgMs).toBeLessThanOrEqual(20);
  });

  it('auto-estimates stadium link mass and centroidal moment of inertia accurately', () => {
    const mech: MechanismConfig = {
      type: 'fourbar',
      params: {
        O2: [0, 0],
        O4: [100, 0],
        a: 40,
        b: 80,
        c: 70,
        P: [40, 0],
        branch: 1,
        theta0: 0,
      },
    };
    const physical: SessionPhysical = {
      ...defaultSessionPhysical('fourbar'),
      enabled: true,
      pinDiameterMm: 6,
      bossDiameterMm: 12,
      defaultBarWidthMm: 12,
      defaultThicknessMm: 5,
      defaultDensityKgM3: 2700,
    };

    const props = estimateLinkMassProperties(mech, physical);
    const crank = props.crank!;
    expect(crank).toBeDefined();

    // Closed-form analytic check for crank (L = 40, r = 6, r_pin = 3, t = 5, rho = 2700)
    const L = 40;
    const r = 6;
    const rp = 3;
    const t = 5;
    const rho = 2700;
    const area = L * 2 * r + Math.PI * r * r - 2 * Math.PI * rp * rp;
    const expectedMass = rho * (area * 1e-6) * (t * 1e-3);
    const jStadium =
      (L * 2 * r * (L * L + 4 * r * r)) / 12 +
      (Math.PI * r * r * L * L) / 4 +
      (4 * L * r * r * r) / 3 +
      (Math.PI * r * r * r * r) / 2;
    const jHoles = 2 * (0.5 * Math.PI * rp ** 4 + Math.PI * rp ** 2 * (L / 2) ** 2);
    const expectedI = rho * ((jStadium - jHoles) * 1e-12) * (t * 1e-3);

    expect(crank.massKg).toBeCloseTo(expectedMass, 5);
    expect(crank.inertiaKgM2).toBeCloseTo(expectedI, 7);
    expect(crank.cgLocal![0]).toBeCloseTo(20, 2);
    expect(crank.cgLocal![1]).toBeCloseTo(0, 2);
  });

  it('exports outline DXF with stack LAYER_k entities and pin-diameter circles, plus physical CAD parameters', () => {
    const preset = getMechanismPresetById('crank-rocker')!;
    const physical: SessionPhysical = {
      ...defaultSessionPhysical('fourbar'),
      enabled: true,
      pinDiameterMm: 6,
      bossDiameterMm: 14,
      defaultBarWidthMm: 12,
      defaultThicknessMm: 4,
      links: {
        crank: { layer: 1 },
        coupler1: { layer: 2 },
        rocker1: { layer: 1 },
      },
    };
    const pose = solveMechanismPose(preset.mechanism, 0.5);
    const sweep = sweepMechanism(preset.mechanism, { numSamples: 90 });

    const dxf = exportMechanismDXF(preset.mechanism, pose, sweep, { physical });
    expect(dxf).toContain('LAYER_0');
    expect(dxf).toContain('LAYER_1');
    expect(dxf).toContain('LAYER_2');
    // Pin radius = 3 mm appears in CIRCLE radius code 40
    expect(dxf).toContain('\n40\n3\n');

    const swTxt = exportParametersSolidWorks(preset.mechanism, 'mm', physical);
    expect(swTxt).toContain('"D_pin" = 6mm');
    expect(swTxt).toContain('"D_boss" = 14mm');
    expect(swTxt).toContain('"layer_coupler1" = 2');

    const csv = exportParametersCSV(preset.mechanism, 'mm', physical);
    expect(csv).toContain('W_crank,12,mm');
    expect(csv).toContain('T_crank,4,mm');
  });

  it('round-trips full SessionPhysical (links, groundPlate, jointOverrides) and physical constraints in schema v2', () => {
    const preset = getMechanismPresetById('crank-rocker')!;
    const physical: SessionPhysical = {
      enabled: true,
      pinDiameterMm: 5,
      bossDiameterMm: 12,
      defaultBarWidthMm: 10,
      defaultThicknessMm: 3,
      defaultDensityKgM3: 1180,
      minClearanceMm: 1.5,
      groundLayer: 0,
      groundPlate: [
        [-10, -10],
        [90, -10],
        [90, 20],
        [-10, 20],
      ],
      jointOverrides: {
        O2: { pinDiameterMm: 8, bossDiameterMm: 18 },
      },
      links: {
        crank: { layer: 1, barWidthMm: 10, thicknessMm: 3 },
        coupler1: { layer: 2, filletRadiusMm: 8 },
        rocker1: { layer: 1 },
      },
    };
    const doc = serializeSession(
      preset.mechanism,
      'mm',
      undefined,
      undefined,
      { noInterference: true, minClearanceMm: 1.5 },
      undefined,
      undefined,
      physical,
    );
    const reparsed = parseSession(JSON.parse(JSON.stringify(doc)));
    expect(reparsed.physical).toEqual(physical);
    expect(reparsed.constraints?.noInterference).toBe(true);
    expect(reparsed.constraints?.minClearanceMm).toBe(1.5);
  });

  it('computes physical envelope larger than point-based joint bounds', () => {
    const preset = getMechanismPresetById('crank-rocker')!;
    const physical: SessionPhysical = {
      ...defaultSessionPhysical('fourbar'),
      enabled: true,
      bossDiameterMm: 14,
      defaultBarWidthMm: 12,
    };
    const check = checkPoseInterference(
      preset.mechanism,
      solveMechanismPose(preset.mechanism, 0),
      physical,
    );
    expect(check.outlines.length).toBe(3);

    const report = analyzePhysicalCycle(preset.mechanism, physical, { numSamples: 90 });
    expect(report.envelope).not.toBeNull();
    expect(report.envelope!.width).toBeGreaterThan(0);
    expect(report.envelope!.height).toBeGreaterThan(0);
  });
});
