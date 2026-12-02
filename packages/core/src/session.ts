import type {
  Branch,
  MechanismConfig,
  SessionDocument,
  Unit,
  Vec2,
} from './types.js';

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

function parseBranch(v: unknown, label: string): Branch {
  if (v !== 1 && v !== -1) {
    throw new Error(`Invalid branch flag for ${label} (expected 1 or -1)`);
  }
  return v;
}

/**
 * Serialize a MechanismConfig and workspace settings into the versioned SessionDocument format.
 */
export function serializeSession(
  mechanism: MechanismConfig,
  units: Unit,
  view?: { center: Vec2; zoom: number },
): SessionDocument {
  const viewField = view
    ? { center: [view.center[0], view.center[1]] as Vec2, zoom: view.zoom }
    : undefined;

  if (mechanism.type === 'fourbar') {
    const p = mechanism.params;
    return {
      schema: 'linkage-studio/1',
      units,
      mechanism: {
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
      },
      ...(viewField ? { view: viewField } : {}),
    };
  }

  if (mechanism.type === 'watt2') {
    const p = mechanism.params;
    return {
      schema: 'linkage-studio/1',
      units,
      mechanism: {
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
      },
      ...(viewField ? { view: viewField } : {}),
    };
  }

  const p = mechanism.params;
  return {
    schema: 'linkage-studio/1',
    units,
    mechanism: {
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
    },
    ...(viewField ? { view: viewField } : {}),
  };
}

/**
 * Validate and parse an unknown JSON value into a SessionDocument.
 * Throws a descriptive Error if invalid.
 */
export function parseSession(raw: unknown): SessionDocument {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Session must be a JSON object');
  }
  const obj = raw as Record<string, unknown>;
  if (obj['schema'] !== 'linkage-studio/1') {
    throw new Error(`Unsupported session schema: ${String(obj['schema'])}`);
  }

  const units: Unit = obj['units'] === 'in' ? 'in' : obj['units'] === 'mm' ? 'mm' : (() => {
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

  if (type === 'fourbar') {
    const b0 = parseBranch(branchesRaw[0], 'branches[0]');
    return {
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
    };
  }

  if (type === 'watt2') {
    const b0 = parseBranch(branchesRaw[0], 'branches[0]');
    const b1 = parseBranch(branchesRaw[1], 'branches[1]');
    return {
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
    };
  }

  if (type === 'stephenson3') {
    const b0 = parseBranch(branchesRaw[0], 'branches[0]');
    const b1 = parseBranch(branchesRaw[1], 'branches[1]');
    return {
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
    };
  }

  throw new Error(`Unsupported mechanism type: ${String(type)}`);
}

/**
 * Convert a validated SessionDocument back into a MechanismConfig.
 */
export function sessionToMechanism(doc: SessionDocument): MechanismConfig {
  const m = doc.mechanism;
  if (m.type === 'fourbar') {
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
  }
  if (m.type === 'watt2') {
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
  }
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
}
