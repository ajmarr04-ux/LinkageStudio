import { mechanismToGraph } from './compiler.js';
import type {
  AnalysisSeriesId,
  Branch,
  LinkInertiaProps,
  LinkTorqueLoad,
  LoadAnchor,
  MechanismConfig,
  MechanismJointId,
  MovingLinkId,
  PhysicalJointOverride,
  PhysicalLinkConfig,
  PointForceLoad,
  SessionAnalysis,
  SessionConstraints,
  SessionDocument,
  SessionDocumentV1,
  SessionLoads,
  SessionMechanism,
  SessionPhysical,
  SessionTarget,
  SpringLoad,
  Unit,
  Vec2,
} from './types.js';
import { G_STANDARD } from './units.js';

const VALID_JOINT_IDS = new Set<string>(['O2', 'O4', 'O6', 'A', 'B', 'C', 'D', 'E', 'F', 'S', 'P']);
const VALID_MOVING_LINKS = new Set<string>([
  'crank',
  'coupler1',
  'rocker1',
  'coupler2',
  'rocker2',
  'slider',
  'actuator',
]);
const VALID_SERIES_IDS = new Set<string>([
  'traceSpeed',
  'traceAccel',
  'linkOmega',
  'linkAlpha',
  'torqueTotal',
  'torqueLoad',
  'torqueSpring',
  'torqueGravity',
  'torqueInertia',
  'mechanicalAdvantage',
]);

function isFiniteNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function parseVec2(v: unknown, label: string): Vec2 {
  if (!Array.isArray(v) || v.length !== 2 || !isFiniteNum(v[0]) || !isFiniteNum(v[1])) {
    throw new Error(`Invalid Vec2 for ${label}`);
  }
  return [v[0], v[1]];
}

function parsePositive(v: unknown, label: string): number {
  if (!isFiniteNum(v) || v <= 0) {
    throw new Error(`Invalid positive length for ${label}`);
  }
  return v;
}

function parseFinite(v: unknown, label: string): number {
  if (!isFiniteNum(v)) {
    throw new Error(`Invalid number for ${label}`);
  }
  return v;
}

function parseBranch(v: unknown, label: string): Branch {
  if (v !== 1 && v !== -1) {
    throw new Error(`Invalid branch flag for ${label} (expected 1 or -1)`);
  }
  return v;
}

function parseLoadAnchor(raw: unknown): LoadAnchor | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (o['kind'] === 'joint' && typeof o['jointId'] === 'string' && VALID_JOINT_IDS.has(o['jointId'])) {
    return { kind: 'joint', jointId: o['jointId'] as MechanismJointId };
  }
  if (
    o['kind'] === 'linkPoint' &&
    typeof o['linkId'] === 'string' &&
    VALID_MOVING_LINKS.has(o['linkId']) &&
    Array.isArray(o['local']) &&
    o['local'].length === 2 &&
    isFiniteNum(o['local'][0]) &&
    isFiniteNum(o['local'][1])
  ) {
    return {
      kind: 'linkPoint',
      linkId: o['linkId'] as MovingLinkId,
      local: [o['local'][0], o['local'][1]],
    };
  }
  if (
    o['kind'] === 'world' &&
    Array.isArray(o['point']) &&
    o['point'].length === 2 &&
    isFiniteNum(o['point'][0]) &&
    isFiniteNum(o['point'][1])
  ) {
    return { kind: 'world', point: [o['point'][0], o['point'][1]] };
  }
  return null;
}

function parseAngleWindow(raw: unknown): [number, number] | null {
  if (
    Array.isArray(raw) &&
    raw.length === 2 &&
    isFiniteNum(raw[0]) &&
    isFiniteNum(raw[1])
  ) {
    return [raw[0], raw[1]];
  }
  return null;
}

function hasAnyLoads(loads: SessionLoads): boolean {
  return (
    loads.forces.length > 0 ||
    loads.torques.length > 0 ||
    loads.springs.length > 0 ||
    loads.gravityEnabled ||
    loads.inertiaEnabled ||
    Object.keys(loads.linkInertias).length > 0
  );
}

/**
 * Pure migration function converting any v1 (`linkage-studio/1`) SessionDocument
 * into a v2 (`linkage-studio/2`) SessionDocument with its compiled MechanismGraph.
 */
export function migrateSessionV1ToV2(v1: SessionDocumentV1): SessionDocument {
  const m = v1.mechanism;
  let config: MechanismConfig;
  let mechV2: SessionMechanism & { graph?: ReturnType<typeof mechanismToGraph> };

  if (m.type === 'fourbar') {
    config = {
      type: 'fourbar',
      params: {
        O2: [m.params.O2[0], m.params.O2[1]],
        O4: [m.params.O4[0], m.params.O4[1]],
        a: m.params.a,
        b: m.params.b,
        c: m.params.c,
        P: [m.params.P[0], m.params.P[1]],
        branch: m.branches[0],
        theta0: m.theta0,
      },
    };
    mechV2 = {
      type: 'fourbar',
      params: {
        O2: [m.params.O2[0], m.params.O2[1]],
        O4: [m.params.O4[0], m.params.O4[1]],
        a: m.params.a,
        b: m.params.b,
        c: m.params.c,
        P: [m.params.P[0], m.params.P[1]],
      },
      branches: [m.branches[0]],
      theta0: m.theta0,
      graph: mechanismToGraph(config),
    };
  } else if (m.type === 'watt2') {
    config = {
      type: 'watt2',
      params: {
        O2: [m.params.O2[0], m.params.O2[1]],
        O4: [m.params.O4[0], m.params.O4[1]],
        O6: [m.params.O6[0], m.params.O6[1]],
        a: m.params.a,
        b: m.params.b,
        c: m.params.c,
        E: [m.params.E[0], m.params.E[1]],
        e: m.params.e,
        f: m.params.f,
        P: [m.params.P[0], m.params.P[1]],
        branches: [m.branches[0], m.branches[1]],
        theta0: m.theta0,
      },
    };
    mechV2 = {
      type: 'watt2',
      params: {
        O2: [m.params.O2[0], m.params.O2[1]],
        O4: [m.params.O4[0], m.params.O4[1]],
        O6: [m.params.O6[0], m.params.O6[1]],
        a: m.params.a,
        b: m.params.b,
        c: m.params.c,
        E: [m.params.E[0], m.params.E[1]],
        e: m.params.e,
        f: m.params.f,
        P: [m.params.P[0], m.params.P[1]],
      },
      branches: [m.branches[0], m.branches[1]],
      theta0: m.theta0,
      graph: mechanismToGraph(config),
    };
  } else {
    config = {
      type: 'stephenson3',
      params: {
        O2: [m.params.O2[0], m.params.O2[1]],
        O4: [m.params.O4[0], m.params.O4[1]],
        O6: [m.params.O6[0], m.params.O6[1]],
        a: m.params.a,
        b: m.params.b,
        c: m.params.c,
        C: [m.params.C[0], m.params.C[1]],
        d2: m.params.d2,
        f: m.params.f,
        P: [m.params.P[0], m.params.P[1]],
        branches: [m.branches[0], m.branches[1]],
        theta0: m.theta0,
      },
    };
    mechV2 = {
      type: 'stephenson3',
      params: {
        O2: [m.params.O2[0], m.params.O2[1]],
        O4: [m.params.O4[0], m.params.O4[1]],
        O6: [m.params.O6[0], m.params.O6[1]],
        a: m.params.a,
        b: m.params.b,
        c: m.params.c,
        C: [m.params.C[0], m.params.C[1]],
        d2: m.params.d2,
        f: m.params.f,
        P: [m.params.P[0], m.params.P[1]],
      },
      branches: [m.branches[0], m.branches[1]],
      theta0: m.theta0,
      graph: mechanismToGraph(config),
    };
  }

  return {
    schema: 'linkage-studio/2',
    units: v1.units,
    mechanism: mechV2,
    ...(v1.target ? { target: v1.target } : {}),
    ...(v1.constraints ? { constraints: v1.constraints } : {}),
    ...(v1.loads ? { loads: v1.loads } : {}),
    ...(v1.analysis ? { analysis: v1.analysis } : {}),
    ...(v1.view ? { view: v1.view } : {}),
  };
}

/**
 * Serialize a MechanismConfig and workspace settings into the versioned SessionDocument (schema v2) format.
 */
export function serializeSession(
  mechanism: MechanismConfig,
  units: Unit,
  view?: { center: Vec2; zoom: number },
  target?: SessionTarget,
  constraints?: SessionConstraints,
  loads?: SessionLoads,
  analysis?: SessionAnalysis,
  physical?: SessionPhysical,
): SessionDocument {
  const extras: Partial<
    Pick<SessionDocument, 'view' | 'target' | 'constraints' | 'loads' | 'analysis' | 'physical'>
  > = {};
  if (view) {
    extras.view = { center: [view.center[0], view.center[1]], zoom: view.zoom };
  }
  if (target) {
    extras.target = {
      closed: target.closed,
      ...(target.source ? { source: target.source } : {}),
      ...(target.controlPoints
        ? { controlPoints: target.controlPoints.map((p) => [p[0], p[1]] as Vec2) }
        : {}),
      points: target.points.map((p) => [p[0], p[1]] as Vec2),
      ...(target.timing && target.timing.length > 0 ? { timing: target.timing } : {}),
      ...(target.precision && target.precision.length > 0 ? { precision: target.precision } : {}),
      ...(target.precisionMode && target.precisionMode !== 'tolerance'
        ? { precisionMode: target.precisionMode }
        : {}),
      ...(target.placement ? { placement: { ...target.placement } } : {}),
    };
  }
  if (constraints) {
    extras.constraints = { ...constraints };
  }
  if (loads && hasAnyLoads(loads)) {
    extras.loads = {
      forces: loads.forces.map((f) => ({
        ...f,
        vector: [f.vector[0], f.vector[1]],
        ...(f.angleWindowDeg ? { angleWindowDeg: [f.angleWindowDeg[0], f.angleWindowDeg[1]] } : {}),
      })),
      torques: loads.torques.map((t) => ({
        ...t,
        ...(t.angleWindowDeg ? { angleWindowDeg: [t.angleWindowDeg[0], t.angleWindowDeg[1]] } : {}),
      })),
      springs: loads.springs.map((s) => ({ ...s })),
      gravityEnabled: loads.gravityEnabled,
      gravityVec: [loads.gravityVec[0], loads.gravityVec[1]],
      inertiaEnabled: loads.inertiaEnabled,
      linkInertias: { ...loads.linkInertias },
    };
  }
  if (analysis) {
    extras.analysis = {
      rpm: analysis.rpm,
      ...(analysis.showVelocityVectors !== undefined
        ? { showVelocityVectors: analysis.showVelocityVectors }
        : {}),
      ...(analysis.velocityScale !== undefined ? { velocityScale: analysis.velocityScale } : {}),
      ...(analysis.selectedSeries ? { selectedSeries: [...analysis.selectedSeries] } : {}),
    };
  }
  if (physical) {
    extras.physical = {
      ...(physical.enabled !== undefined ? { enabled: physical.enabled } : {}),
      pinDiameterMm: physical.pinDiameterMm,
      bossDiameterMm: physical.bossDiameterMm,
      ...(physical.defaultBarWidthMm !== undefined
        ? { defaultBarWidthMm: physical.defaultBarWidthMm }
        : {}),
      ...(physical.defaultThicknessMm !== undefined
        ? { defaultThicknessMm: physical.defaultThicknessMm }
        : {}),
      ...(physical.defaultDensityKgM3 !== undefined
        ? { defaultDensityKgM3: physical.defaultDensityKgM3 }
        : {}),
      minClearanceMm: physical.minClearanceMm,
      ...(physical.groundLayer !== undefined ? { groundLayer: physical.groundLayer } : {}),
      ...(physical.groundPlate !== undefined
        ? {
            groundPlate: physical.groundPlate
              ? physical.groundPlate.map((pt) => [pt[0], pt[1]] as Vec2)
              : null,
          }
        : {}),
      ...(physical.jointOverrides && Object.keys(physical.jointOverrides).length > 0
        ? {
            jointOverrides: Object.fromEntries(
              Object.entries(physical.jointOverrides).map(([k, v]) => [k, { ...v }]),
            ),
          }
        : {}),
      ...(physical.links && Object.keys(physical.links).length > 0
        ? {
            links: Object.fromEntries(
              Object.entries(physical.links).map(([k, v]) => [k, { ...v }]),
            ),
          }
        : {}),
    };
  }

  let sessionMech: SessionMechanism;

  switch (mechanism.type) {
    case 'fourbar': {
      const p = mechanism.params;
      sessionMech = {
        type: 'fourbar',
        params: {
          O2: [p.O2[0], p.O2[1]],
          O4: [p.O4[0], p.O4[1]],
          a: p.a,
          b: p.b,
          c: p.c,
          P: [p.P[0], p.P[1]],
        },
        branches: [p.branch],
        theta0: p.theta0,
      };
      break;
    }
    case 'watt1': {
      const p = mechanism.params;
      sessionMech = {
        type: 'watt1',
        params: {
          O2: [p.O2[0], p.O2[1]],
          O4: [p.O4[0], p.O4[1]],
          a: p.a,
          b: p.b,
          c: p.c,
          C: [p.C[0], p.C[1]],
          E: [p.E[0], p.E[1]],
          e: p.e,
          f: p.f,
          P: [p.P[0], p.P[1]],
        },
        branches: [p.branches[0], p.branches[1]],
        theta0: p.theta0,
      };
      break;
    }
    case 'watt2': {
      const p = mechanism.params;
      sessionMech = {
        type: 'watt2',
        params: {
          O2: [p.O2[0], p.O2[1]],
          O4: [p.O4[0], p.O4[1]],
          O6: [p.O6[0], p.O6[1]],
          a: p.a,
          b: p.b,
          c: p.c,
          E: [p.E[0], p.E[1]],
          e: p.e,
          f: p.f,
          P: [p.P[0], p.P[1]],
        },
        branches: [p.branches[0], p.branches[1]],
        theta0: p.theta0,
      };
      break;
    }
    case 'stephenson3': {
      const p = mechanism.params;
      sessionMech = {
        type: 'stephenson3',
        params: {
          O2: [p.O2[0], p.O2[1]],
          O4: [p.O4[0], p.O4[1]],
          O6: [p.O6[0], p.O6[1]],
          a: p.a,
          b: p.b,
          c: p.c,
          C: [p.C[0], p.C[1]],
          d2: p.d2,
          f: p.f,
          P: [p.P[0], p.P[1]],
        },
        branches: [p.branches[0], p.branches[1]],
        theta0: p.theta0,
      };
      break;
    }
    case 'sliderCrank': {
      const p = mechanism.params;
      sessionMech = {
        type: 'sliderCrank',
        params: {
          O2: [p.O2[0], p.O2[1]],
          a: p.a,
          b: p.b,
          guideOrigin: [p.guideOrigin[0], p.guideOrigin[1]],
          guideAngleRad: p.guideAngleRad,
          P: [p.P[0], p.P[1]],
        },
        branches: [p.branch],
        theta0: p.theta0,
      };
      break;
    }
    case 'invertedSliderCrank': {
      const p = mechanism.params;
      sessionMech = {
        type: 'invertedSliderCrank',
        params: {
          O2: [p.O2[0], p.O2[1]],
          O4: [p.O4[0], p.O4[1]],
          a: p.a,
          slotLength: p.slotLength,
          P: [p.P[0], p.P[1]],
        },
        branches: [],
        theta0: p.theta0,
      };
      break;
    }
    case 'sixbarSlider': {
      const p = mechanism.params;
      sessionMech = {
        type: 'sixbarSlider',
        params: {
          O2: [p.O2[0], p.O2[1]],
          O4: [p.O4[0], p.O4[1]],
          a: p.a,
          b: p.b,
          c: p.c,
          E: [p.E[0], p.E[1]],
          e: p.e,
          guideOrigin: [p.guideOrigin[0], p.guideOrigin[1]],
          guideAngleRad: p.guideAngleRad,
          P: [p.P[0], p.P[1]],
        },
        branches: [p.branches[0], p.branches[1]],
        theta0: p.theta0,
      };
      break;
    }
    case 'actuatorFourBar': {
      const p = mechanism.params;
      sessionMech = {
        type: 'actuatorFourBar',
        params: {
          O2: [p.O2[0], p.O2[1]],
          O4: [p.O4[0], p.O4[1]],
          O6: [p.O6[0], p.O6[1]],
          a: p.a,
          b: p.b,
          c: p.c,
          P: [p.P[0], p.P[1]],
          minLength: p.minLength,
          maxLength: p.maxLength,
        },
        branches: [p.branches[0], p.branches[1]],
        theta0: 0,
      };
      break;
    }
    case 'watt1Ternary': {
      const p = mechanism.params;
      sessionMech = {
        type: 'watt1Ternary',
        params: {
          O2: [p.O2[0], p.O2[1]],
          O4: [p.O4[0], p.O4[1]],
          a: p.a,
          b: p.b,
          c: p.c,
          C: [p.C[0], p.C[1]],
          E: [p.E[0], p.E[1]],
          e: p.e,
          f: p.f,
          P: [p.P[0], p.P[1]],
        },
        branches: [p.branches[0], p.branches[1]],
        theta0: p.theta0,
      };
      break;
    }
    case 'watt2Ternary': {
      const p = mechanism.params;
      sessionMech = {
        type: 'watt2Ternary',
        params: {
          O2: [p.O2[0], p.O2[1]],
          O4: [p.O4[0], p.O4[1]],
          O6: [p.O6[0], p.O6[1]],
          a: p.a,
          b: p.b,
          c: p.c,
          E: [p.E[0], p.E[1]],
          e: p.e,
          f: p.f,
          P: [p.P[0], p.P[1]],
        },
        branches: [p.branches[0], p.branches[1]],
        theta0: p.theta0,
      };
      break;
    }
    case 'stephenson1': {
      const p = mechanism.params;
      sessionMech = {
        type: 'stephenson1',
        params: {
          O2: [p.O2[0], p.O2[1]],
          O4: [p.O4[0], p.O4[1]],
          a: p.a,
          b: p.b,
          c: p.c,
          C: [p.C[0], p.C[1]],
          E: [p.E[0], p.E[1]],
          e: p.e,
          f: p.f,
          P: [p.P[0], p.P[1]],
        },
        branches: [p.branches[0], p.branches[1]],
        theta0: p.theta0,
      };
      break;
    }
    case 'stephenson2A': {
      const p = mechanism.params;
      sessionMech = {
        type: 'stephenson2A',
        params: {
          O2: [p.O2[0], p.O2[1]],
          O4: [p.O4[0], p.O4[1]],
          a: p.a,
          C: [p.C[0], p.C[1]],
          b: p.b,
          c: p.c,
          d2: p.d2,
          E: [p.E[0], p.E[1]],
          f: p.f,
          P: [p.P[0], p.P[1]],
          ...(p.assemblySeed ? { assemblySeed: p.assemblySeed } : {}),
        },
        branches: [],
        theta0: p.theta0,
      };
      break;
    }
    case 'stephenson2B': {
      const p = mechanism.params;
      sessionMech = {
        type: 'stephenson2B',
        params: {
          O2: [p.O2[0], p.O2[1]],
          O4: [p.O4[0], p.O4[1]],
          a: p.a,
          b: p.b,
          C: [p.C[0], p.C[1]],
          d2: p.d2,
          E: [p.E[0], p.E[1]],
          c: p.c,
          e: p.e,
          P: [p.P[0], p.P[1]],
          ...(p.assemblySeed ? { assemblySeed: p.assemblySeed } : {}),
        },
        branches: [],
        theta0: p.theta0,
      };
      break;
    }
    case 'stephenson3B': {
      const p = mechanism.params;
      sessionMech = {
        type: 'stephenson3B',
        params: {
          O2: [p.O2[0], p.O2[1]],
          O4: [p.O4[0], p.O4[1]],
          O6: [p.O6[0], p.O6[1]],
          a: p.a,
          b: p.b,
          c: p.c,
          C: [p.C[0], p.C[1]],
          d2: p.d2,
          f: p.f,
          P: [p.P[0], p.P[1]],
          ...(p.assemblySeed ? { assemblySeed: p.assemblySeed } : {}),
        },
        branches: [],
        theta0: p.theta0,
      };
      break;
    }
    case 'custom': {
      const p = mechanism.params;
      sessionMech = {
        type: 'custom',
        params: {
          name: p.name,
          graph: structuredClone(p.graph),
          ...(p.assemblySeed ? { assemblySeed: p.assemblySeed } : {}),
        },
        branches: [...p.graph.branches],
        theta0: p.graph.input.kind === 'rotary' ? p.graph.input.theta0 : 0,
      };
      break;
    }
  }

  return {
    schema: 'linkage-studio/2',
    units,
    mechanism: sessionMech,
    ...extras,
  };
}

/**
 * Validate and parse an unknown JSON value into a SessionDocument (schema v2).
 * Transparently migrates legacy `linkage-studio/1` documents via `migrateSessionV1ToV2`.
 * Throws a descriptive Error if invalid.
 */
export function parseSession(raw: unknown): SessionDocument {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Session must be a JSON object');
  }
  const obj = raw as Record<string, unknown>;
  const schema = obj['schema'];
  if (schema !== 'linkage-studio/1' && schema !== 'linkage-studio/2') {
    throw new Error(`Unsupported session schema: ${String(schema)}`);
  }

  const units: Unit =
    obj['units'] === 'in'
      ? 'in'
      : obj['units'] === 'mm'
        ? 'mm'
        : (() => {
            throw new Error(`Invalid units: ${String(obj['units'])}`);
          })();

  const mechRaw = obj['mechanism'];
  if (!mechRaw || typeof mechRaw !== 'object') {
    throw new Error('Missing mechanism object');
  }
  const mech = mechRaw as Record<string, unknown>;
  const type = mech['type'];
  const paramsRaw = mech['params'];
  if (!paramsRaw || typeof paramsRaw !== 'object') {
    throw new Error('Missing mechanism.params');
  }
  const pr = paramsRaw as Record<string, unknown>;
  const branchesRaw = mech['branches'];
  if (!Array.isArray(branchesRaw)) {
    throw new Error('Missing mechanism.branches array');
  }
  const theta0 = isFiniteNum(mech['theta0']) ? mech['theta0'] : 0;

  let view: { center: Vec2; zoom: number } | undefined;
  if (obj['view'] && typeof obj['view'] === 'object') {
    const vr = obj['view'] as Record<string, unknown>;
    if (Array.isArray(vr['center']) && isFiniteNum(vr['zoom']) && vr['zoom'] > 0) {
      view = {
        center: parseVec2(vr['center'], 'view.center'),
        zoom: vr['zoom'],
      };
    }
  }

  let target: SessionTarget | undefined;
  if (obj['target'] && typeof obj['target'] === 'object') {
    const tr = obj['target'] as Record<string, unknown>;
    if (Array.isArray(tr['points'])) {
      const pts: Vec2[] = [];
      for (let i = 0; i < tr['points'].length; i++) {
        pts.push(parseVec2(tr['points'][i], `target.points[${i}]`));
      }
      const ctrlRaw = tr['controlPoints'];
      let controlPoints: Vec2[] | undefined;
      if (Array.isArray(ctrlRaw)) {
        controlPoints = [];
        for (let i = 0; i < ctrlRaw.length; i++) {
          controlPoints.push(parseVec2(ctrlRaw[i], `target.controlPoints[${i}]`));
        }
      }
      const plRaw = tr['placement'];
      let placement: SessionTarget['placement'];
      if (plRaw && typeof plRaw === 'object') {
        const pObj = plRaw as Record<string, unknown>;
        placement = {
          position: pObj['position'] === 'free' ? 'free' : 'fixed',
          rotation: pObj['rotation'] === 'free' ? 'free' : 'fixed',
          scale: pObj['scale'] === 'free' ? 'free' : 'fixed',
        };
      }
      let timing: SessionTarget['timing'];
      if (Array.isArray(tr['timing'])) {
        timing = [];
        for (const item of tr['timing']) {
          if (item && typeof item === 'object') {
            const o = item as Record<string, unknown>;
            if (isFiniteNum(o['index']) && isFiniteNum(o['theta'])) {
              timing.push({ index: Math.max(0, Math.round(o['index'])), theta: o['theta'] });
            }
          }
        }
      }
      let precision: SessionTarget['precision'];
      if (Array.isArray(tr['precision'])) {
        precision = [];
        for (let i = 0; i < tr['precision'].length; i++) {
          const item = tr['precision'][i];
          if (item && typeof item === 'object') {
            const o = item as Record<string, unknown>;
            if (Array.isArray(o['point'])) {
              const pt = parseVec2(o['point'], `target.precision[${i}].point`);
              precision.push({
                point: pt,
                ...(isFiniteNum(o['theta']) ? { theta: o['theta'] } : {}),
                ...(isFiniteNum(o['phi']) ? { phi: o['phi'] } : {}),
              });
            }
          }
        }
      }
      const pmRaw = tr['precisionMode'];
      const precisionMode: SessionTarget['precisionMode'] =
        pmRaw === 'exact-path' || pmRaw === 'exact-guidance' || pmRaw === 'tolerance'
          ? pmRaw
          : undefined;
      target = {
        closed: tr['closed'] !== false,
        ...(typeof tr['source'] === 'string' ? { source: tr['source'] } : {}),
        ...(controlPoints ? { controlPoints } : {}),
        points: pts,
        ...(timing && timing.length > 0 ? { timing } : {}),
        ...(precision && precision.length > 0 ? { precision } : {}),
        ...(precisionMode ? { precisionMode } : {}),
        ...(placement ? { placement } : {}),
      };
    }
  }

  let constraints: SessionConstraints | undefined;
  if (obj['constraints'] && typeof obj['constraints'] === 'object') {
    const cr = obj['constraints'] as Record<string, unknown>;
    constraints = {};
    if (typeof cr['fullRotation'] === 'boolean') constraints.fullRotation = cr['fullRotation'];
    if (cr['crankDirection'] === 'cw' || cr['crankDirection'] === 'ccw' || cr['crankDirection'] === 'either') {
      constraints.crankDirection = cr['crankDirection'];
    }
    if (isFiniteNum(cr['minLinkLength']) && cr['minLinkLength'] > 0) {
      constraints.minLinkLength = cr['minLinkLength'];
    }
    if (cr['maxLinkLength'] === null) {
      constraints.maxLinkLength = null;
    } else if (isFiniteNum(cr['maxLinkLength']) && cr['maxLinkLength'] > 0) {
      constraints.maxLinkLength = cr['maxLinkLength'];
    } else if (isFiniteNum(cr['maxLink']) && cr['maxLink'] > 0) {
      constraints.maxLinkLength = cr['maxLink'];
    }
    if (isFiniteNum(cr['maxLengthRatio']) && cr['maxLengthRatio'] > 1) {
      constraints.maxLengthRatio = cr['maxLengthRatio'];
    }
    if (isFiniteNum(cr['minTransmissionAngleDeg']) && cr['minTransmissionAngleDeg'] >= 0) {
      constraints.minTransmissionAngleDeg = cr['minTransmissionAngleDeg'];
    }
    if (typeof cr['minTransmissionAngleHard'] === 'boolean') {
      constraints.minTransmissionAngleHard = cr['minTransmissionAngleHard'];
    }
    if (isFiniteNum(cr['maxPressureAngleDeg']) && cr['maxPressureAngleDeg'] > 0) {
      constraints.maxPressureAngleDeg = cr['maxPressureAngleDeg'];
    }
    if (cr['actuatorBoundsMm'] === null) {
      constraints.actuatorBoundsMm = null;
    } else if (
      Array.isArray(cr['actuatorBoundsMm']) &&
      cr['actuatorBoundsMm'].length === 2 &&
      isFiniteNum(cr['actuatorBoundsMm'][0]) &&
      isFiniteNum(cr['actuatorBoundsMm'][1]) &&
      cr['actuatorBoundsMm'][1] > cr['actuatorBoundsMm'][0]
    ) {
      constraints.actuatorBoundsMm = [cr['actuatorBoundsMm'][0], cr['actuatorBoundsMm'][1]];
    }
    const boxRaw = cr['boundingBox'] ?? cr['box'];
    if (boxRaw === null) {
      constraints.boundingBox = null;
    } else if (Array.isArray(boxRaw) && boxRaw.length === 2) {
      constraints.boundingBox = [
        parseVec2(boxRaw[0], 'constraints.boundingBox[0]'),
        parseVec2(boxRaw[1], 'constraints.boundingBox[1]'),
      ];
    }
    if (typeof cr['timingHard'] === 'boolean') constraints.timingHard = cr['timingHard'];
    if (isFiniteNum(cr['timingToleranceMm']) && cr['timingToleranceMm'] > 0) {
      constraints.timingToleranceMm = cr['timingToleranceMm'];
    }
    if (typeof cr['lockTheta0'] === 'boolean') constraints.lockTheta0 = cr['lockTheta0'];
    if (isFiniteNum(cr['theta0Deg'])) constraints.theta0Deg = cr['theta0Deg'];
    if (isFiniteNum(cr['precisionToleranceMm']) && cr['precisionToleranceMm'] > 0) {
      constraints.precisionToleranceMm = cr['precisionToleranceMm'];
    }
    if (cr['pivotConstraints'] && typeof cr['pivotConstraints'] === 'object') {
      const pcRaw = cr['pivotConstraints'] as Record<string, unknown>;
      const parsedPc: NonNullable<SessionConstraints['pivotConstraints']> = {};
      for (const pid of ['O2', 'O4', 'O6'] as const) {
        const entry = pcRaw[pid];
        if (!entry || typeof entry !== 'object') continue;
        const eo = entry as Record<string, unknown>;
        if (eo['kind'] === 'fixed' && Array.isArray(eo['point'])) {
          parsedPc[pid] = { kind: 'fixed', point: parseVec2(eo['point'], `constraints.pivotConstraints.${pid}.point`) };
        } else if (eo['kind'] === 'region' && Array.isArray(eo['box']) && eo['box'].length === 2) {
          parsedPc[pid] = {
            kind: 'region',
            box: [
              parseVec2(eo['box'][0], `constraints.pivotConstraints.${pid}.box[0]`),
              parseVec2(eo['box'][1], `constraints.pivotConstraints.${pid}.box[1]`),
            ],
          };
        }
      }
      if (Object.keys(parsedPc).length > 0) {
        constraints.pivotConstraints = parsedPc;
      }
    }
    if (cr['maxPeakTorqueNm'] === null) {
      constraints.maxPeakTorqueNm = null;
    } else if (isFiniteNum(cr['maxPeakTorqueNm']) && cr['maxPeakTorqueNm'] > 0) {
      constraints.maxPeakTorqueNm = cr['maxPeakTorqueNm'];
    }
    if (cr['maxPeakAccelMmS2'] === null) {
      constraints.maxPeakAccelMmS2 = null;
    } else if (isFiniteNum(cr['maxPeakAccelMmS2']) && cr['maxPeakAccelMmS2'] > 0) {
      constraints.maxPeakAccelMmS2 = cr['maxPeakAccelMmS2'];
    }
    if (typeof cr['noInterference'] === 'boolean') {
      constraints.noInterference = cr['noInterference'];
    }
    if (cr['minClearanceMm'] === null) {
      constraints.minClearanceMm = null;
    } else if (isFiniteNum(cr['minClearanceMm']) && cr['minClearanceMm'] >= 0) {
      constraints.minClearanceMm = cr['minClearanceMm'];
    }
  }

  let loads: SessionLoads | undefined;
  if (obj['loads'] && typeof obj['loads'] === 'object') {
    const lr = obj['loads'] as Record<string, unknown>;
    const forces: PointForceLoad[] = [];
    if (Array.isArray(lr['forces'])) {
      for (let i = 0; i < lr['forces'].length; i++) {
        const item = lr['forces'][i];
        if (!item || typeof item !== 'object') continue;
        const fo = item as Record<string, unknown>;
        const anchor = parseLoadAnchor(fo['anchor']);
        if (!anchor || !Array.isArray(fo['vector']) || fo['vector'].length !== 2) continue;
        if (!isFiniteNum(fo['vector'][0]) || !isFiniteNum(fo['vector'][1])) continue;
        forces.push({
          id: typeof fo['id'] === 'string' && fo['id'] ? fo['id'] : `force-${i + 1}`,
          name: typeof fo['name'] === 'string' ? fo['name'] : `Force ${i + 1}`,
          enabled: fo['enabled'] !== false,
          anchor,
          mode: fo['mode'] === 'path' ? 'path' : 'fixed',
          vector: [fo['vector'][0], fo['vector'][1]],
          angleWindowDeg: parseAngleWindow(fo['angleWindowDeg']),
        });
      }
    }
    const torques: LinkTorqueLoad[] = [];
    if (Array.isArray(lr['torques'])) {
      for (let i = 0; i < lr['torques'].length; i++) {
        const item = lr['torques'][i];
        if (!item || typeof item !== 'object') continue;
        const to = item as Record<string, unknown>;
        if (typeof to['linkId'] !== 'string' || !VALID_MOVING_LINKS.has(to['linkId'])) continue;
        if (!isFiniteNum(to['torqueNm'])) continue;
        torques.push({
          id: typeof to['id'] === 'string' && to['id'] ? to['id'] : `torque-${i + 1}`,
          name: typeof to['name'] === 'string' ? to['name'] : `Torque ${i + 1}`,
          enabled: to['enabled'] !== false,
          linkId: to['linkId'] as MovingLinkId,
          torqueNm: to['torqueNm'],
          angleWindowDeg: parseAngleWindow(to['angleWindowDeg']),
        });
      }
    }
    const springs: SpringLoad[] = [];
    if (Array.isArray(lr['springs'])) {
      for (let i = 0; i < lr['springs'].length; i++) {
        const item = lr['springs'][i];
        if (!item || typeof item !== 'object') continue;
        const so = item as Record<string, unknown>;
        const anchorA = parseLoadAnchor(so['anchorA']);
        const anchorB = parseLoadAnchor(so['anchorB']);
        if (!anchorA || !anchorB) continue;
        if (!isFiniteNum(so['stiffnessNPerMm']) || so['stiffnessNPerMm'] < 0) continue;
        if (!isFiniteNum(so['freeLengthMm']) || so['freeLengthMm'] < 0) continue;
        springs.push({
          id: typeof so['id'] === 'string' && so['id'] ? so['id'] : `spring-${i + 1}`,
          name: typeof so['name'] === 'string' ? so['name'] : `Spring ${i + 1}`,
          enabled: so['enabled'] !== false,
          anchorA,
          anchorB,
          stiffnessNPerMm: so['stiffnessNPerMm'],
          freeLengthMm: so['freeLengthMm'],
          ...(isFiniteNum(so['preloadN']) ? { preloadN: so['preloadN'] } : {}),
        });
      }
    }
    const linkInertias: Partial<Record<MovingLinkId, LinkInertiaProps>> = {};
    if (lr['linkInertias'] && typeof lr['linkInertias'] === 'object') {
      const liRaw = lr['linkInertias'] as Record<string, unknown>;
      for (const linkId of [
        'crank',
        'coupler1',
        'rocker1',
        'coupler2',
        'rocker2',
        'slider',
        'actuator',
      ] as const) {
        const entry = liRaw[linkId];
        if (!entry || typeof entry !== 'object') continue;
        const eo = entry as Record<string, unknown>;
        const massKg = isFiniteNum(eo['massKg']) && eo['massKg'] >= 0 ? eo['massKg'] : 0;
        const inertiaKgM2 =
          isFiniteNum(eo['inertiaKgM2']) && eo['inertiaKgM2'] >= 0 ? eo['inertiaKgM2'] : 0;
        const cgMode = eo['cgMode'] === 'custom' ? 'custom' : 'centroid';
        const cgLocal =
          Array.isArray(eo['cgLocal']) &&
          eo['cgLocal'].length === 2 &&
          isFiniteNum(eo['cgLocal'][0]) &&
          isFiniteNum(eo['cgLocal'][1])
            ? ([eo['cgLocal'][0], eo['cgLocal'][1]] as Vec2)
            : undefined;
        linkInertias[linkId] = {
          massKg,
          inertiaKgM2,
          cgMode,
          ...(cgLocal ? { cgLocal } : {}),
        };
      }
    }
    const gravityVec: Vec2 =
      Array.isArray(lr['gravityVec']) &&
      lr['gravityVec'].length === 2 &&
      isFiniteNum(lr['gravityVec'][0]) &&
      isFiniteNum(lr['gravityVec'][1])
        ? [lr['gravityVec'][0], lr['gravityVec'][1]]
        : [0, -G_STANDARD];

    loads = {
      forces,
      torques,
      springs,
      gravityEnabled: lr['gravityEnabled'] === true,
      gravityVec,
      inertiaEnabled: lr['inertiaEnabled'] === true,
      linkInertias,
    };
  }

  let analysis: SessionAnalysis | undefined;
  if (obj['analysis'] && typeof obj['analysis'] === 'object') {
    const ar = obj['analysis'] as Record<string, unknown>;
    const rpm = isFiniteNum(ar['rpm']) ? ar['rpm'] : 30;
    let selectedSeries: AnalysisSeriesId[] | undefined;
    if (Array.isArray(ar['selectedSeries'])) {
      const valid = ar['selectedSeries'].filter(
        (s): s is AnalysisSeriesId => typeof s === 'string' && VALID_SERIES_IDS.has(s),
      );
      if (valid.length > 0) selectedSeries = valid;
    }
    analysis = {
      rpm,
      ...(typeof ar['showVelocityVectors'] === 'boolean'
        ? { showVelocityVectors: ar['showVelocityVectors'] }
        : {}),
      ...(isFiniteNum(ar['velocityScale']) && ar['velocityScale'] > 0
        ? { velocityScale: ar['velocityScale'] }
        : {}),
      ...(selectedSeries ? { selectedSeries } : {}),
    };
  }

  let physical: SessionPhysical | undefined;
  if (obj['physical'] && typeof obj['physical'] === 'object') {
    const ph = obj['physical'] as Record<string, unknown>;
    const parsed: SessionPhysical = {
      ...(typeof ph['enabled'] === 'boolean' ? { enabled: ph['enabled'] } : {}),
      pinDiameterMm:
        isFiniteNum(ph['pinDiameterMm']) && ph['pinDiameterMm'] > 0 ? ph['pinDiameterMm'] : 6,
      bossDiameterMm:
        isFiniteNum(ph['bossDiameterMm']) && ph['bossDiameterMm'] > 0 ? ph['bossDiameterMm'] : 14,
      minClearanceMm:
        isFiniteNum(ph['minClearanceMm']) && ph['minClearanceMm'] >= 0 ? ph['minClearanceMm'] : 1,
    };
    if (isFiniteNum(ph['defaultBarWidthMm']) && ph['defaultBarWidthMm'] > 0) {
      parsed.defaultBarWidthMm = ph['defaultBarWidthMm'];
    }
    if (isFiniteNum(ph['defaultThicknessMm']) && ph['defaultThicknessMm'] > 0) {
      parsed.defaultThicknessMm = ph['defaultThicknessMm'];
    }
    if (isFiniteNum(ph['defaultDensityKgM3']) && ph['defaultDensityKgM3'] > 0) {
      parsed.defaultDensityKgM3 = ph['defaultDensityKgM3'];
    }
    if (isFiniteNum(ph['groundLayer']) && Number.isInteger(ph['groundLayer'])) {
      parsed.groundLayer = ph['groundLayer'];
    }
    if (ph['groundPlate'] === null) {
      parsed.groundPlate = null;
    } else if (Array.isArray(ph['groundPlate'])) {
      const pts: Vec2[] = [];
      for (const item of ph['groundPlate']) {
        if (Array.isArray(item) && item.length === 2 && isFiniteNum(item[0]) && isFiniteNum(item[1])) {
          pts.push([item[0], item[1]]);
        }
      }
      if (pts.length >= 3) {
        parsed.groundPlate = pts;
      }
    }
    if (ph['jointOverrides'] && typeof ph['jointOverrides'] === 'object') {
      const joOut: Partial<Record<MechanismJointId, PhysicalJointOverride>> = {};
      for (const [jid, val] of Object.entries(ph['jointOverrides'] as Record<string, unknown>)) {
        if (!VALID_JOINT_IDS.has(jid) || !val || typeof val !== 'object') continue;
        const vo = val as Record<string, unknown>;
        const entry: PhysicalJointOverride = {};
        if (isFiniteNum(vo['pinDiameterMm']) && vo['pinDiameterMm'] > 0) {
          entry.pinDiameterMm = vo['pinDiameterMm'];
        }
        if (isFiniteNum(vo['bossDiameterMm']) && vo['bossDiameterMm'] > 0) {
          entry.bossDiameterMm = vo['bossDiameterMm'];
        }
        if (Object.keys(entry).length > 0) {
          joOut[jid as MechanismJointId] = entry;
        }
      }
      if (Object.keys(joOut).length > 0) {
        parsed.jointOverrides = joOut;
      }
    }
    if (ph['links'] && typeof ph['links'] === 'object') {
      const linksOut: Partial<Record<MovingLinkId, PhysicalLinkConfig>> = {};
      for (const [lid, val] of Object.entries(ph['links'] as Record<string, unknown>)) {
        if (!VALID_MOVING_LINKS.has(lid) || !val || typeof val !== 'object') continue;
        const lo = val as Record<string, unknown>;
        if (!isFiniteNum(lo['layer']) || !Number.isInteger(lo['layer'])) continue;
        const entry: PhysicalLinkConfig = { layer: lo['layer'] };
        if (isFiniteNum(lo['barWidthMm']) && lo['barWidthMm'] > 0) {
          entry.barWidthMm = lo['barWidthMm'];
        }
        if (isFiniteNum(lo['filletRadiusMm']) && lo['filletRadiusMm'] >= 0) {
          entry.filletRadiusMm = lo['filletRadiusMm'];
        }
        if (isFiniteNum(lo['thicknessMm']) && lo['thicknessMm'] > 0) {
          entry.thicknessMm = lo['thicknessMm'];
        }
        if (isFiniteNum(lo['densityKgM3']) && lo['densityKgM3'] > 0) {
          entry.densityKgM3 = lo['densityKgM3'];
        }
        linksOut[lid as MovingLinkId] = entry;
      }
      if (Object.keys(linksOut).length > 0) {
        parsed.links = linksOut;
      }
    }
    physical = parsed;
  }

  const extras: Partial<
    Pick<SessionDocument, 'view' | 'target' | 'constraints' | 'loads' | 'analysis' | 'physical'>
  > = {
    ...(view ? { view } : {}),
    ...(target ? { target } : {}),
    ...(constraints ? { constraints } : {}),
    ...(loads ? { loads } : {}),
    ...(analysis ? { analysis } : {}),
    ...(physical ? { physical } : {}),
  };

  // Handle v1 documents by parsing v1 mechanism and delegating to migrateSessionV1ToV2
  if (schema === 'linkage-studio/1') {
    if (type === 'fourbar') {
      const b0 = parseBranch(branchesRaw[0], 'branches[0]');
      const v1Doc: SessionDocumentV1 = {
        schema: 'linkage-studio/1',
        units,
        mechanism: {
          type: 'fourbar',
          params: {
            O2: parseVec2(pr['O2'], 'O2'),
            O4: parseVec2(pr['O4'], 'O4'),
            a: parsePositive(pr['a'], 'a'),
            b: parsePositive(pr['b'], 'b'),
            c: parsePositive(pr['c'], 'c'),
            P: parseVec2(pr['P'], 'P'),
          },
          branches: [b0],
          theta0,
        },
        ...(view ? { view } : {}),
        ...(target ? { target } : {}),
        ...(constraints ? { constraints } : {}),
        ...(loads ? { loads } : {}),
        ...(analysis ? { analysis } : {}),
      };
      return migrateSessionV1ToV2(v1Doc);
    }
    if (type === 'watt2') {
      const b0 = parseBranch(branchesRaw[0], 'branches[0]');
      const b1 = parseBranch(branchesRaw[1], 'branches[1]');
      const v1Doc: SessionDocumentV1 = {
        schema: 'linkage-studio/1',
        units,
        mechanism: {
          type: 'watt2',
          params: {
            O2: parseVec2(pr['O2'], 'O2'),
            O4: parseVec2(pr['O4'], 'O4'),
            O6: parseVec2(pr['O6'], 'O6'),
            a: parsePositive(pr['a'], 'a'),
            b: parsePositive(pr['b'], 'b'),
            c: parsePositive(pr['c'], 'c'),
            E: parseVec2(pr['E'], 'E'),
            e: parsePositive(pr['e'], 'e'),
            f: parsePositive(pr['f'], 'f'),
            P: parseVec2(pr['P'], 'P'),
          },
          branches: [b0, b1],
          theta0,
        },
        ...(view ? { view } : {}),
        ...(target ? { target } : {}),
        ...(constraints ? { constraints } : {}),
        ...(loads ? { loads } : {}),
        ...(analysis ? { analysis } : {}),
      };
      return migrateSessionV1ToV2(v1Doc);
    }
    if (type === 'stephenson3') {
      const b0 = parseBranch(branchesRaw[0], 'branches[0]');
      const b1 = parseBranch(branchesRaw[1], 'branches[1]');
      const v1Doc: SessionDocumentV1 = {
        schema: 'linkage-studio/1',
        units,
        mechanism: {
          type: 'stephenson3',
          params: {
            O2: parseVec2(pr['O2'], 'O2'),
            O4: parseVec2(pr['O4'], 'O4'),
            O6: parseVec2(pr['O6'], 'O6'),
            a: parsePositive(pr['a'], 'a'),
            b: parsePositive(pr['b'], 'b'),
            c: parsePositive(pr['c'], 'c'),
            C: parseVec2(pr['C'], 'C'),
            d2: parsePositive(pr['d2'], 'd2'),
            f: parsePositive(pr['f'], 'f'),
            P: parseVec2(pr['P'], 'P'),
          },
          branches: [b0, b1],
          theta0,
        },
        ...(view ? { view } : {}),
        ...(target ? { target } : {}),
        ...(constraints ? { constraints } : {}),
        ...(loads ? { loads } : {}),
        ...(analysis ? { analysis } : {}),
      };
      return migrateSessionV1ToV2(v1Doc);
    }
    throw new Error(`Unsupported mechanism type in v1 session: ${String(type)}`);
  }

  // Schema v2 parsing for all 8 mechanism types
  let sessionMech: SessionMechanism;

  if (type === 'fourbar') {
    const b0 = parseBranch(branchesRaw[0], 'branches[0]');
    const params = {
      O2: parseVec2(pr['O2'], 'O2'),
      O4: parseVec2(pr['O4'], 'O4'),
      a: parsePositive(pr['a'], 'a'),
      b: parsePositive(pr['b'], 'b'),
      c: parsePositive(pr['c'], 'c'),
      P: parseVec2(pr['P'], 'P'),
    };
    sessionMech = { type: 'fourbar', params, branches: [b0], theta0 };
  } else if (type === 'watt1') {
    const b0 = parseBranch(branchesRaw[0], 'branches[0]');
    const b1 = parseBranch(branchesRaw[1], 'branches[1]');
    const params = {
      O2: parseVec2(pr['O2'], 'O2'),
      O4: parseVec2(pr['O4'], 'O4'),
      a: parsePositive(pr['a'], 'a'),
      b: parsePositive(pr['b'], 'b'),
      c: parsePositive(pr['c'], 'c'),
      C: parseVec2(pr['C'], 'C'),
      E: parseVec2(pr['E'], 'E'),
      e: parsePositive(pr['e'], 'e'),
      f: parsePositive(pr['f'], 'f'),
      P: parseVec2(pr['P'], 'P'),
    };
    sessionMech = { type: 'watt1', params, branches: [b0, b1], theta0 };
  } else if (type === 'watt2') {
    const b0 = parseBranch(branchesRaw[0], 'branches[0]');
    const b1 = parseBranch(branchesRaw[1], 'branches[1]');
    const params = {
      O2: parseVec2(pr['O2'], 'O2'),
      O4: parseVec2(pr['O4'], 'O4'),
      O6: parseVec2(pr['O6'], 'O6'),
      a: parsePositive(pr['a'], 'a'),
      b: parsePositive(pr['b'], 'b'),
      c: parsePositive(pr['c'], 'c'),
      E: parseVec2(pr['E'], 'E'),
      e: parsePositive(pr['e'], 'e'),
      f: parsePositive(pr['f'], 'f'),
      P: parseVec2(pr['P'], 'P'),
    };
    sessionMech = { type: 'watt2', params, branches: [b0, b1], theta0 };
  } else if (type === 'stephenson3') {
    const b0 = parseBranch(branchesRaw[0], 'branches[0]');
    const b1 = parseBranch(branchesRaw[1], 'branches[1]');
    const params = {
      O2: parseVec2(pr['O2'], 'O2'),
      O4: parseVec2(pr['O4'], 'O4'),
      O6: parseVec2(pr['O6'], 'O6'),
      a: parsePositive(pr['a'], 'a'),
      b: parsePositive(pr['b'], 'b'),
      c: parsePositive(pr['c'], 'c'),
      C: parseVec2(pr['C'], 'C'),
      d2: parsePositive(pr['d2'], 'd2'),
      f: parsePositive(pr['f'], 'f'),
      P: parseVec2(pr['P'], 'P'),
    };
    sessionMech = { type: 'stephenson3', params, branches: [b0, b1], theta0 };
  } else if (type === 'sliderCrank') {
    const b0 = parseBranch(branchesRaw[0], 'branches[0]');
    const params = {
      O2: parseVec2(pr['O2'], 'O2'),
      a: parsePositive(pr['a'], 'a'),
      b: parsePositive(pr['b'], 'b'),
      guideOrigin: parseVec2(pr['guideOrigin'], 'guideOrigin'),
      guideAngleRad: parseFinite(pr['guideAngleRad'], 'guideAngleRad'),
      P: parseVec2(pr['P'], 'P'),
    };
    sessionMech = { type: 'sliderCrank', params, branches: [b0], theta0 };
  } else if (type === 'invertedSliderCrank') {
    const params = {
      O2: parseVec2(pr['O2'], 'O2'),
      O4: parseVec2(pr['O4'], 'O4'),
      a: parsePositive(pr['a'], 'a'),
      slotLength: parsePositive(pr['slotLength'], 'slotLength'),
      P: parseVec2(pr['P'], 'P'),
    };
    sessionMech = { type: 'invertedSliderCrank', params, branches: [], theta0 };
  } else if (type === 'sixbarSlider') {
    const b0 = parseBranch(branchesRaw[0], 'branches[0]');
    const b1 = parseBranch(branchesRaw[1], 'branches[1]');
    const params = {
      O2: parseVec2(pr['O2'], 'O2'),
      O4: parseVec2(pr['O4'], 'O4'),
      a: parsePositive(pr['a'], 'a'),
      b: parsePositive(pr['b'], 'b'),
      c: parsePositive(pr['c'], 'c'),
      E: parseVec2(pr['E'], 'E'),
      e: parsePositive(pr['e'], 'e'),
      guideOrigin: parseVec2(pr['guideOrigin'], 'guideOrigin'),
      guideAngleRad: parseFinite(pr['guideAngleRad'], 'guideAngleRad'),
      P: parseVec2(pr['P'], 'P'),
    };
    sessionMech = { type: 'sixbarSlider', params, branches: [b0, b1], theta0 };
  } else if (type === 'actuatorFourBar') {
    const b0 = parseBranch(branchesRaw[0], 'branches[0]');
    const b1 = parseBranch(branchesRaw[1], 'branches[1]');
    const minLength = parsePositive(pr['minLength'], 'minLength');
    const maxLength = parsePositive(pr['maxLength'], 'maxLength');
    if (maxLength <= minLength) {
      throw new Error('actuatorFourBar requires maxLength > minLength');
    }
    const params = {
      O2: parseVec2(pr['O2'], 'O2'),
      O4: parseVec2(pr['O4'], 'O4'),
      O6: parseVec2(pr['O6'], 'O6'),
      a: parsePositive(pr['a'], 'a'),
      b: parsePositive(pr['b'], 'b'),
      c: parsePositive(pr['c'], 'c'),
      P: parseVec2(pr['P'], 'P'),
      minLength,
      maxLength,
    };
    sessionMech = {
      type: 'actuatorFourBar',
      params,
      branches: [b0, b1],
      theta0: 0,
    };
  } else if (type === 'watt1Ternary') {
    const b0 = parseBranch(branchesRaw[0], 'branches[0]');
    const b1 = parseBranch(branchesRaw[1], 'branches[1]');
    sessionMech = {
      type: 'watt1Ternary',
      params: {
        O2: parseVec2(pr['O2'], 'O2'),
        O4: parseVec2(pr['O4'], 'O4'),
        a: parsePositive(pr['a'], 'a'),
        b: parsePositive(pr['b'], 'b'),
        c: parsePositive(pr['c'], 'c'),
        C: parseVec2(pr['C'], 'C'),
        E: parseVec2(pr['E'], 'E'),
        e: parsePositive(pr['e'], 'e'),
        f: parsePositive(pr['f'], 'f'),
        P: parseVec2(pr['P'], 'P'),
      },
      branches: [b0, b1],
      theta0,
    };
  } else if (type === 'watt2Ternary') {
    const b0 = parseBranch(branchesRaw[0], 'branches[0]');
    const b1 = parseBranch(branchesRaw[1], 'branches[1]');
    sessionMech = {
      type: 'watt2Ternary',
      params: {
        O2: parseVec2(pr['O2'], 'O2'),
        O4: parseVec2(pr['O4'], 'O4'),
        O6: parseVec2(pr['O6'], 'O6'),
        a: parsePositive(pr['a'], 'a'),
        b: parsePositive(pr['b'], 'b'),
        c: parsePositive(pr['c'], 'c'),
        E: parseVec2(pr['E'], 'E'),
        e: parsePositive(pr['e'], 'e'),
        f: parsePositive(pr['f'], 'f'),
        P: parseVec2(pr['P'], 'P'),
      },
      branches: [b0, b1],
      theta0,
    };
  } else if (type === 'stephenson1') {
    const b0 = parseBranch(branchesRaw[0], 'branches[0]');
    const b1 = parseBranch(branchesRaw[1], 'branches[1]');
    sessionMech = {
      type: 'stephenson1',
      params: {
        O2: parseVec2(pr['O2'], 'O2'),
        O4: parseVec2(pr['O4'], 'O4'),
        a: parsePositive(pr['a'], 'a'),
        b: parsePositive(pr['b'], 'b'),
        c: parsePositive(pr['c'], 'c'),
        C: parseVec2(pr['C'], 'C'),
        E: parseVec2(pr['E'], 'E'),
        e: parsePositive(pr['e'], 'e'),
        f: parsePositive(pr['f'], 'f'),
        P: parseVec2(pr['P'], 'P'),
      },
      branches: [b0, b1],
      theta0,
    };
  } else if (type === 'stephenson2A') {
    const seedRaw = pr['assemblySeed'];
    const assemblySeed: Record<string, Vec2> | undefined =
      seedRaw && typeof seedRaw === 'object'
        ? Object.fromEntries(
            Object.entries(seedRaw as Record<string, unknown>).map(([k, v]) => [
              k,
              parseVec2(v, `assemblySeed.${k}`),
            ]),
          )
        : undefined;
    sessionMech = {
      type: 'stephenson2A',
      params: {
        O2: parseVec2(pr['O2'], 'O2'),
        O4: parseVec2(pr['O4'], 'O4'),
        a: parsePositive(pr['a'], 'a'),
        C: parseVec2(pr['C'], 'C'),
        b: parsePositive(pr['b'], 'b'),
        c: parsePositive(pr['c'], 'c'),
        d2: parsePositive(pr['d2'], 'd2'),
        E: parseVec2(pr['E'], 'E'),
        f: parsePositive(pr['f'], 'f'),
        P: parseVec2(pr['P'], 'P'),
        ...(assemblySeed ? { assemblySeed } : {}),
      },
      branches: [],
      theta0,
    };
  } else if (type === 'stephenson2B') {
    const seedRaw = pr['assemblySeed'];
    const assemblySeed: Record<string, Vec2> | undefined =
      seedRaw && typeof seedRaw === 'object'
        ? Object.fromEntries(
            Object.entries(seedRaw as Record<string, unknown>).map(([k, v]) => [
              k,
              parseVec2(v, `assemblySeed.${k}`),
            ]),
          )
        : undefined;
    sessionMech = {
      type: 'stephenson2B',
      params: {
        O2: parseVec2(pr['O2'], 'O2'),
        O4: parseVec2(pr['O4'], 'O4'),
        a: parsePositive(pr['a'], 'a'),
        b: parsePositive(pr['b'], 'b'),
        C: parseVec2(pr['C'], 'C'),
        d2: parsePositive(pr['d2'], 'd2'),
        E: parseVec2(pr['E'], 'E'),
        c: parsePositive(pr['c'], 'c'),
        e: parsePositive(pr['e'], 'e'),
        P: parseVec2(pr['P'], 'P'),
        ...(assemblySeed ? { assemblySeed } : {}),
      },
      branches: [],
      theta0,
    };
  } else if (type === 'stephenson3B') {
    const seedRaw = pr['assemblySeed'];
    const assemblySeed: Record<string, Vec2> | undefined =
      seedRaw && typeof seedRaw === 'object'
        ? Object.fromEntries(
            Object.entries(seedRaw as Record<string, unknown>).map(([k, v]) => [
              k,
              parseVec2(v, `assemblySeed.${k}`),
            ]),
          )
        : undefined;
    sessionMech = {
      type: 'stephenson3B',
      params: {
        O2: parseVec2(pr['O2'], 'O2'),
        O4: parseVec2(pr['O4'], 'O4'),
        O6: parseVec2(pr['O6'], 'O6'),
        a: parsePositive(pr['a'], 'a'),
        b: parsePositive(pr['b'], 'b'),
        c: parsePositive(pr['c'], 'c'),
        C: parseVec2(pr['C'], 'C'),
        d2: parsePositive(pr['d2'], 'd2'),
        f: parsePositive(pr['f'], 'f'),
        P: parseVec2(pr['P'], 'P'),
        ...(assemblySeed ? { assemblySeed } : {}),
      },
      branches: [],
      theta0,
    };
  } else if (type === 'custom') {
    if (!pr['graph'] || typeof pr['graph'] !== 'object') {
      throw new Error('Custom mechanism requires params.graph');
    }
    const seedRaw = pr['assemblySeed'];
    const assemblySeed: Record<string, Vec2> | undefined =
      seedRaw && typeof seedRaw === 'object'
        ? Object.fromEntries(
            Object.entries(seedRaw as Record<string, unknown>).map(([k, v]) => [
              k,
              parseVec2(v, `assemblySeed.${k}`),
            ]),
          )
        : undefined;
    sessionMech = {
      type: 'custom',
      params: {
        name: typeof pr['name'] === 'string' ? pr['name'] : 'Custom Mechanism',
        graph: pr['graph'] as import('./types.js').MechanismGraph,
        ...(assemblySeed ? { assemblySeed } : {}),
      },
      branches: branchesRaw.map((b, i) => parseBranch(b, `branches[${i}]`)),
      theta0,
    };
  } else {
    throw new Error(`Unsupported mechanism type: ${String(type)}`);
  }

  return {
    schema: 'linkage-studio/2',
    units,
    mechanism: sessionMech,
    ...extras,
  };
}

/**
 * Convert a validated SessionDocument back into a MechanismConfig.
 */
export function sessionToMechanism(doc: SessionDocument): MechanismConfig {
  const m = doc.mechanism;
  switch (m.type) {
    case 'fourbar':
      return {
        type: 'fourbar',
        params: {
          O2: [m.params.O2[0], m.params.O2[1]],
          O4: [m.params.O4[0], m.params.O4[1]],
          a: m.params.a,
          b: m.params.b,
          c: m.params.c,
          P: [m.params.P[0], m.params.P[1]],
          branch: m.branches[0],
          theta0: m.theta0,
        },
      };
    case 'watt1':
      return {
        type: 'watt1',
        params: {
          O2: [m.params.O2[0], m.params.O2[1]],
          O4: [m.params.O4[0], m.params.O4[1]],
          a: m.params.a,
          b: m.params.b,
          c: m.params.c,
          C: [m.params.C[0], m.params.C[1]],
          E: [m.params.E[0], m.params.E[1]],
          e: m.params.e,
          f: m.params.f,
          P: [m.params.P[0], m.params.P[1]],
          branches: [m.branches[0], m.branches[1]],
          theta0: m.theta0,
        },
      };
    case 'watt2':
      return {
        type: 'watt2',
        params: {
          O2: [m.params.O2[0], m.params.O2[1]],
          O4: [m.params.O4[0], m.params.O4[1]],
          O6: [m.params.O6[0], m.params.O6[1]],
          a: m.params.a,
          b: m.params.b,
          c: m.params.c,
          E: [m.params.E[0], m.params.E[1]],
          e: m.params.e,
          f: m.params.f,
          P: [m.params.P[0], m.params.P[1]],
          branches: [m.branches[0], m.branches[1]],
          theta0: m.theta0,
        },
      };
    case 'stephenson3':
      return {
        type: 'stephenson3',
        params: {
          O2: [m.params.O2[0], m.params.O2[1]],
          O4: [m.params.O4[0], m.params.O4[1]],
          O6: [m.params.O6[0], m.params.O6[1]],
          a: m.params.a,
          b: m.params.b,
          c: m.params.c,
          C: [m.params.C[0], m.params.C[1]],
          d2: m.params.d2,
          f: m.params.f,
          P: [m.params.P[0], m.params.P[1]],
          branches: [m.branches[0], m.branches[1]],
          theta0: m.theta0,
        },
      };
    case 'sliderCrank':
      return {
        type: 'sliderCrank',
        params: {
          O2: [m.params.O2[0], m.params.O2[1]],
          a: m.params.a,
          b: m.params.b,
          guideOrigin: [m.params.guideOrigin[0], m.params.guideOrigin[1]],
          guideAngleRad: m.params.guideAngleRad,
          P: [m.params.P[0], m.params.P[1]],
          branch: m.branches[0],
          theta0: m.theta0,
        },
      };
    case 'invertedSliderCrank':
      return {
        type: 'invertedSliderCrank',
        params: {
          O2: [m.params.O2[0], m.params.O2[1]],
          O4: [m.params.O4[0], m.params.O4[1]],
          a: m.params.a,
          slotLength: m.params.slotLength,
          P: [m.params.P[0], m.params.P[1]],
          theta0: m.theta0,
        },
      };
    case 'sixbarSlider':
      return {
        type: 'sixbarSlider',
        params: {
          O2: [m.params.O2[0], m.params.O2[1]],
          O4: [m.params.O4[0], m.params.O4[1]],
          a: m.params.a,
          b: m.params.b,
          c: m.params.c,
          E: [m.params.E[0], m.params.E[1]],
          e: m.params.e,
          guideOrigin: [m.params.guideOrigin[0], m.params.guideOrigin[1]],
          guideAngleRad: m.params.guideAngleRad,
          P: [m.params.P[0], m.params.P[1]],
          branches: [m.branches[0], m.branches[1]],
          theta0: m.theta0,
        },
      };
    case 'actuatorFourBar':
      return {
        type: 'actuatorFourBar',
        params: {
          O2: [m.params.O2[0], m.params.O2[1]],
          O4: [m.params.O4[0], m.params.O4[1]],
          O6: [m.params.O6[0], m.params.O6[1]],
          a: m.params.a,
          b: m.params.b,
          c: m.params.c,
          P: [m.params.P[0], m.params.P[1]],
          minLength: m.params.minLength,
          maxLength: m.params.maxLength,
          branches: [m.branches[0], m.branches[1]],
        },
      };
    case 'watt1Ternary':
      return {
        type: 'watt1Ternary',
        params: {
          ...m.params,
          branches: [m.branches[0], m.branches[1]],
          theta0: m.theta0,
        },
      };
    case 'watt2Ternary':
      return {
        type: 'watt2Ternary',
        params: {
          ...m.params,
          branches: [m.branches[0], m.branches[1]],
          theta0: m.theta0,
        },
      };
    case 'stephenson1':
      return {
        type: 'stephenson1',
        params: {
          ...m.params,
          branches: [m.branches[0], m.branches[1]],
          theta0: m.theta0,
        },
      };
    case 'stephenson2A':
      return {
        type: 'stephenson2A',
        params: {
          ...m.params,
          theta0: m.theta0,
        },
      };
    case 'stephenson2B':
      return {
        type: 'stephenson2B',
        params: {
          ...m.params,
          theta0: m.theta0,
        },
      };
    case 'stephenson3B':
      return {
        type: 'stephenson3B',
        params: {
          ...m.params,
          theta0: m.theta0,
        },
      };
    case 'custom':
      return {
        type: 'custom',
        params: {
          name: m.params.name,
          graph: structuredClone(m.params.graph),
          ...(m.params.assemblySeed ? { assemblySeed: m.params.assemblySeed } : {}),
        },
      };
  }
}
