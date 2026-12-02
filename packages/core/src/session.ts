import type {
  Branch,
  MechanismConfig,
  SessionConstraints,
  SessionDocument,
  SessionTarget,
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
  target?: SessionTarget,
  constraints?: SessionConstraints,
): SessionDocument {
  const extras: Partial<Pick<SessionDocument, 'view' | 'target' | 'constraints'>> = {};
  if (view) {
    extras.view = { center: [view.center[0], view.center[1]], zoom: view.zoom };
  }
  if (target) {
    extras.target = {
      closed: target.closed,
      ...(target.source ? { source: target.source } : {}),
      ...(target.controlPoints ? { controlPoints: target.controlPoints.map((p) => [p[0], p[1]] as Vec2) } : {}),
      points: target.points.map((p) => [p[0], p[1]] as Vec2),
      ...(target.timing && target.timing.length > 0 ? { timing: target.timing } : {}),
      ...(target.precision && target.precision.length > 0 ? { precision: target.precision } : {}),
      ...(target.placement ? { placement: { ...target.placement } } : {}),
    };
  }
  if (constraints) {
    extras.constraints = { ...constraints };
  }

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
      ...extras,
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
      ...extras,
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
    ...extras,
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
              });
            }
          }
        }
      }
      target = {
        closed: tr['closed'] !== false,
        ...(typeof tr['source'] === 'string' ? { source: tr['source'] } : {}),
        ...(controlPoints ? { controlPoints } : {}),
        points: pts,
        ...(timing && timing.length > 0 ? { timing } : {}),
        ...(precision && precision.length > 0 ? { precision } : {}),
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
  }

  const extras: Partial<Pick<SessionDocument, 'view' | 'target' | 'constraints'>> = {
    ...(view ? { view } : {}),
    ...(target ? { target } : {}),
    ...(constraints ? { constraints } : {}),
  };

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
      ...extras,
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
      ...extras,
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
      ...extras,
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
