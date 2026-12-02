import { evalLinkPointKinematics } from './derivatives.js';
import { getMechanismTopology, getTopologyForMechanism } from './plan.js';
import { solveRigidPoint } from './solver.js';
import type {
  AnalysisSummary,
  KinematicsSweepResult,
  KineticsSweepResult,
  LoadAnchor,
  MechanismConfig,
  MechanismPose,
  MechanismSweepResult,
  MechanismType,
  MovingLinkId,
  SessionLoads,
  Vec2,
} from './types.js';
import { G_STANDARD, normalizeAngleRad, radToDeg, rpmToRadPerSec } from './units.js';

export function defaultSessionLoads(): SessionLoads {
  return {
    forces: [],
    torques: [],
    springs: [],
    gravityEnabled: false,
    gravityVec: [0, -G_STANDARD],
    inertiaEnabled: false,
    linkInertias: {},
  };
}

export function getMovingLinksForMechanism(
  type: MechanismType,
): Array<{ id: MovingLinkId; label: string; j1: string; j2: string }> {
  const topo = getMechanismTopology(type);
  const out: Array<{ id: MovingLinkId; label: string; j1: string; j2: string }> = [];
  for (const link of topo.links) {
    if (link.group !== 'ground') {
      out.push({ id: link.group, label: link.label, j1: link.j1, j2: link.j2 });
    }
  }
  return out;
}

/**
 * Default centre of gravity (CG) in link local frame (u along j1->j2, v perp CCW) in mm.
 * Binary links use midpoint [L/2, 0]; ternary links use triangle centroid [(L + u3)/3, v3/3].
 */
export function getDefaultLinkCentroidLocal(
  mechanism: MechanismConfig,
  linkId: MovingLinkId,
): Vec2 {
  if (mechanism.type === 'custom') {
    const link = mechanism.params.graph.links.find((l) => l.group === linkId);
    const L = link?.lengths?.[0]?.[2] ?? 0;
    return [L * 0.5, 0];
  }
  if (linkId === 'crank') {
    if (mechanism.type === 'watt1Ternary' || mechanism.type === 'watt2Ternary') {
      return [(mechanism.params.c + mechanism.params.E[0]) / 3, mechanism.params.E[1] / 3];
    }
    if (mechanism.type === 'stephenson1' || mechanism.type === 'stephenson2A') {
      return [(mechanism.params.a + mechanism.params.C[0]) / 3, mechanism.params.C[1] / 3];
    }
    if (mechanism.type === 'stephenson3B') return [mechanism.params.f * 0.5, 0];
    return [mechanism.params.a * 0.5, 0];
  }
  if (linkId === 'coupler1') {
    if (mechanism.type === 'fourbar' || mechanism.type === 'sliderCrank' || mechanism.type === 'actuatorFourBar') {
      return [(mechanism.params.b + mechanism.params.P[0]) / 3, mechanism.params.P[1] / 3];
    }
    if (
      mechanism.type === 'stephenson3' ||
      mechanism.type === 'stephenson3B' ||
      mechanism.type === 'watt1' ||
      mechanism.type === 'watt1Ternary'
    ) {
      return [(mechanism.params.b + mechanism.params.C[0]) / 3, mechanism.params.C[1] / 3];
    }
    if (mechanism.type === 'stephenson2B') {
      return [(mechanism.params.d2 + mechanism.params.E[0]) / 3, mechanism.params.E[1] / 3];
    }
    if (
      mechanism.type === 'watt2' ||
      mechanism.type === 'watt2Ternary' ||
      mechanism.type === 'stephenson1' ||
      mechanism.type === 'stephenson2A' ||
      mechanism.type === 'sixbarSlider'
    ) {
      return [mechanism.params.b * 0.5, 0];
    }
    return [0, 0];
  }
  if (linkId === 'rocker1') {
    if (
      mechanism.type === 'watt2' ||
      mechanism.type === 'watt1' ||
      mechanism.type === 'stephenson1' ||
      mechanism.type === 'sixbarSlider'
    ) {
      return [(mechanism.params.c + mechanism.params.E[0]) / 3, mechanism.params.E[1] / 3];
    }
    if (mechanism.type === 'stephenson2B') {
      return [(mechanism.params.b + mechanism.params.C[0]) / 3, mechanism.params.C[1] / 3];
    }
    if (mechanism.type === 'watt1Ternary' || mechanism.type === 'watt2Ternary' || mechanism.type === 'stephenson3B') {
      return [mechanism.params.a * 0.5, 0];
    }
    if (mechanism.type === 'invertedSliderCrank') {
      return [
        (mechanism.params.slotLength + mechanism.params.P[0]) / 3,
        mechanism.params.P[1] / 3,
      ];
    }
    if (
      mechanism.type === 'fourbar' ||
      mechanism.type === 'stephenson3' ||
      mechanism.type === 'stephenson2A' ||
      mechanism.type === 'actuatorFourBar'
    ) {
      return [mechanism.params.c * 0.5, 0];
    }
    return [0, 0];
  }
  if (linkId === 'coupler2') {
    if (
      mechanism.type === 'watt2' ||
      mechanism.type === 'watt2Ternary' ||
      mechanism.type === 'watt1' ||
      mechanism.type === 'watt1Ternary' ||
      mechanism.type === 'stephenson1' ||
      mechanism.type === 'sixbarSlider'
    ) {
      return [(mechanism.params.e + mechanism.params.P[0]) / 3, mechanism.params.P[1] / 3];
    }
    if (mechanism.type === 'stephenson3' || mechanism.type === 'stephenson3B') {
      return [(mechanism.params.d2 + mechanism.params.P[0]) / 3, mechanism.params.P[1] / 3];
    }
    if (mechanism.type === 'stephenson2A') {
      return [(mechanism.params.d2 + mechanism.params.E[0]) / 3, mechanism.params.E[1] / 3];
    }
    if (mechanism.type === 'stephenson2B') {
      return [mechanism.params.c * 0.5, 0];
    }
  }
  if (linkId === 'rocker2') {
    if (
      mechanism.type === 'watt2' ||
      mechanism.type === 'watt2Ternary' ||
      mechanism.type === 'watt1' ||
      mechanism.type === 'watt1Ternary' ||
      mechanism.type === 'stephenson1' ||
      mechanism.type === 'stephenson2A' ||
      mechanism.type === 'stephenson3'
    ) {
      return [mechanism.params.f * 0.5, 0];
    }
    if (mechanism.type === 'stephenson2B') return [mechanism.params.e * 0.5, 0];
    if (mechanism.type === 'stephenson3B') return [mechanism.params.c * 0.5, 0];
  }
  if (linkId === 'actuator' && mechanism.type === 'actuatorFourBar') {
    return [(mechanism.params.minLength + mechanism.params.maxLength) * 0.25, 0];
  }
  return [0, 0];
}

/**
 * Check whether crank angle theta (radians) lies inside an optional [startDeg, endDeg] window.
 * Supports wrap-around windows (e.g. [300, 60] means 300..360 U 0..60).
 */
export function isAngleInWindow(
  thetaRad: number,
  windowDeg: [number, number] | null | undefined,
): boolean {
  if (!windowDeg) return true;
  const deg = radToDeg(normalizeAngleRad(thetaRad));
  const start = ((windowDeg[0] % 360) + 360) % 360;
  const end = ((windowDeg[1] % 360) + 360) % 360;
  if (Math.abs(end - start) < 1e-9) return true;
  if (start < end) {
    return deg >= start && deg <= end;
  }
  return deg >= start || deg <= end;
}

/**
 * Resolve the world position of a LoadAnchor at a single MechanismPose (for canvas rendering).
 */
export function resolveAnchorPositionAtPose(
  mechanism: MechanismConfig,
  pose: MechanismPose,
  anchor: LoadAnchor,
): Vec2 | null {
  if (anchor.kind === 'world') {
    return [anchor.point[0], anchor.point[1]];
  }
  if (anchor.kind === 'joint') {
    const pt = pose.joints[anchor.jointId];
    if (!pt || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) return null;
    return [pt[0], pt[1]];
  }
  const topo = getTopologyForMechanism(mechanism);
  const link = topo.links.find((l) => l.group === anchor.linkId);
  if (!link) return null;
  const p1 = pose.joints[link.j1];
  const p2 = pose.joints[link.j2];
  if (!p1 || !p2 || !Number.isFinite(p1[0]) || !Number.isFinite(p2[0])) return null;
  return solveRigidPoint(p1[0], p1[1], p2[0], p2[1], anchor.local[0], anchor.local[1]);
}

interface GroundMap {
  [jointId: string]: Vec2;
}

function getGroundMap(mechanism: MechanismConfig): GroundMap {
  switch (mechanism.type) {
    case 'fourbar':
    case 'watt1':
    case 'watt1Ternary':
    case 'stephenson1':
    case 'stephenson2A':
    case 'stephenson2B':
    case 'invertedSliderCrank':
    case 'sixbarSlider':
      return { O2: mechanism.params.O2, O4: mechanism.params.O4 };
    case 'sliderCrank':
      return { O2: mechanism.params.O2 };
    case 'watt2':
    case 'watt2Ternary':
    case 'stephenson3':
    case 'stephenson3B':
    case 'actuatorFourBar':
      return { O2: mechanism.params.O2, O4: mechanism.params.O4, O6: mechanism.params.O6 };
    case 'custom': {
      const map: GroundMap = {};
      for (const j of mechanism.params.graph.joints) {
        if (j.ground && j.pos) map[j.id] = j.pos;
      }
      return map;
    }
  }
}

type ResolvedAnchor =
  | { kind: 'static'; x: number; y: number }
  | {
      kind: 'joint';
      px: Float64Array;
      py: Float64Array;
      vx: Float64Array;
      vy: Float64Array;
      ax: Float64Array;
      ay: Float64Array;
    }
  | {
      kind: 'linkPoint';
      g1: boolean;
      g1x: number;
      g1y: number;
      j1px: Float64Array | null;
      j1py: Float64Array | null;
      j1vx: Float64Array | null;
      j1vy: Float64Array | null;
      j1ax: Float64Array | null;
      j1ay: Float64Array | null;
      g2: boolean;
      g2x: number;
      g2y: number;
      j2px: Float64Array | null;
      j2py: Float64Array | null;
      omega: Float64Array;
      alpha: Float64Array;
      u: number;
      v: number;
    };

function compileAnchor(
  anchor: LoadAnchor,
  groundMap: GroundMap,
  linkDefMap: Map<MovingLinkId, { j1: string; j2: string }>,
  sweep: MechanismSweepResult,
  kinematics: KinematicsSweepResult,
): ResolvedAnchor | null {
  if (anchor.kind === 'world') {
    return { kind: 'static', x: anchor.point[0], y: anchor.point[1] };
  }
  if (anchor.kind === 'joint') {
    const g = groundMap[anchor.jointId];
    if (g) {
      return { kind: 'static', x: g[0], y: g[1] };
    }
    const posTr = sweep.jointTracks[anchor.jointId];
    const kinTr = kinematics.jointTracks[anchor.jointId];
    if (!posTr || !kinTr) return null;
    return {
      kind: 'joint',
      px: posTr.x,
      py: posTr.y,
      vx: kinTr.vx,
      vy: kinTr.vy,
      ax: kinTr.ax,
      ay: kinTr.ay,
    };
  }
  const def = linkDefMap.get(anchor.linkId);
  const linkKin = kinematics.linkTracks[anchor.linkId];
  if (!def || !linkKin) return null;
  const g1 = groundMap[def.j1];
  const g2 = groundMap[def.j2];
  const p1 = g1 ? null : sweep.jointTracks[def.j1] ?? null;
  const k1 = g1 ? null : kinematics.jointTracks[def.j1] ?? null;
  const p2 = g2 ? null : sweep.jointTracks[def.j2] ?? null;
  if ((!g1 && (!p1 || !k1)) || (!g2 && !p2)) return null;
  return {
    kind: 'linkPoint',
    g1: Boolean(g1),
    g1x: g1 ? g1[0] : 0,
    g1y: g1 ? g1[1] : 0,
    j1px: p1 ? p1.x : null,
    j1py: p1 ? p1.y : null,
    j1vx: k1 ? k1.vx : null,
    j1vy: k1 ? k1.vy : null,
    j1ax: k1 ? k1.ax : null,
    j1ay: k1 ? k1.ay : null,
    g2: Boolean(g2),
    g2x: g2 ? g2[0] : 0,
    g2y: g2 ? g2[1] : 0,
    j2px: p2 ? p2.x : null,
    j2py: p2 ? p2.y : null,
    omega: linkKin.omega,
    alpha: linkKin.alpha,
    u: anchor.local[0],
    v: anchor.local[1],
  };
}

function evalResolvedAnchor(
  ra: ResolvedAnchor,
  i: number,
  outPos: Vec2,
  outVel: Vec2,
  outAcc: Vec2,
): boolean {
  if (ra.kind === 'static') {
    outPos[0] = ra.x;
    outPos[1] = ra.y;
    outVel[0] = 0;
    outVel[1] = 0;
    outAcc[0] = 0;
    outAcc[1] = 0;
    return true;
  }
  if (ra.kind === 'joint') {
    const px = ra.px[i]!;
    const vx = ra.vx[i]!;
    if (!Number.isFinite(px) || !Number.isFinite(vx)) return false;
    outPos[0] = px;
    outPos[1] = ra.py[i]!;
    outVel[0] = vx;
    outVel[1] = ra.vy[i]!;
    outAcc[0] = ra.ax[i]!;
    outAcc[1] = ra.ay[i]!;
    return true;
  }
  const j1x = ra.g1 ? ra.g1x : ra.j1px![i]!;
  const j1y = ra.g1 ? ra.g1y : ra.j1py![i]!;
  const j1vx = ra.g1 ? 0 : ra.j1vx![i]!;
  const j1vy = ra.g1 ? 0 : ra.j1vy![i]!;
  const j1ax = ra.g1 ? 0 : ra.j1ax![i]!;
  const j1ay = ra.g1 ? 0 : ra.j1ay![i]!;
  const j2x = ra.g2 ? ra.g2x : ra.j2px![i]!;
  const j2y = ra.g2 ? ra.g2y : ra.j2py![i]!;
  const om = ra.omega[i]!;
  if (!Number.isFinite(j1x) || !Number.isFinite(j2x) || !Number.isFinite(om)) return false;
  evalLinkPointKinematics(
    j1x,
    j1y,
    j1vx,
    j1vy,
    j1ax,
    j1ay,
    j2x,
    j2y,
    om,
    ra.alpha[i]!,
    ra.u,
    ra.v,
    outPos,
    outVel,
    outAcc,
  );
  return true;
}

/**
 * Evaluate quasi-static virtual-work input effort (torque in N·m for rotary inputs,
 * or force in N for linear actuator inputs), split into load, spring, gravity, and inertia parts,
 * plus mechanical advantage, scaled trace-point speed/acceleration, and summary peak/RMS metrics.
 */
export function evaluateKineticsSweep(
  mechanism: MechanismConfig,
  sweep: MechanismSweepResult,
  kinematics: KinematicsSweepResult,
  loads: SessionLoads,
  rpm: number,
): KineticsSweepResult {
  const n = sweep.sampleCount;
  const isActuator = mechanism.type === 'actuatorFourBar';
  const inputKind = isActuator ? 'actuator' : 'rotary';
  // For rotary: omegaCrank is rad/s; for actuator: cycles/min * 2 * stroke = mm/s
  const actStroke =
    mechanism.type === 'actuatorFourBar'
      ? Math.max(1e-6, mechanism.params.maxLength - mechanism.params.minLength)
      : 1;
  const omegaCrank = isActuator ? (rpm / 60) * 2 * actStroke : rpmToRadPerSec(rpm);
  const absOmega = Math.abs(omegaCrank);
  const omegaSq = omegaCrank * omegaCrank;
  const crankLen =
    mechanism.type === 'custom'
      ? mechanism.params.graph.input.kind === 'rotary'
        ? mechanism.params.graph.input.length
        : mechanism.params.graph.input.armLength
      : mechanism.type === 'watt1Ternary' || mechanism.type === 'watt2Ternary'
        ? mechanism.params.c
        : mechanism.type === 'stephenson3B'
          ? mechanism.params.f
          : mechanism.params.a;

  // Virtual-work unit conversion factors:
  // Rotary (q = rad):   F(N) * dP/dq(mm/rad) * 1e-3 -> N·m; M(N·m) * dphi/dq(rad/rad) * 1 -> N·m
  // Actuator (q = mm):  F(N) * dP/dq(mm/mm) * 1    -> N;   M(N·m) * dphi/dq(rad/mm) * 1e3 -> N
  const forceScale = isActuator ? 1 : 1e-3;
  const torqueScale = isActuator ? 1e3 : 1;
  const transInertiaScale = isActuator ? 1e-3 : 1e-6;
  const rotInertiaScale = isActuator ? 1e3 : 1;

  const torqueLoad = new Float64Array(n);
  const torqueSpring = new Float64Array(n);
  const torqueGravity = new Float64Array(n);
  const torqueInertia = new Float64Array(n);
  const torqueTotal = new Float64Array(n);
  const mechanicalAdvantage = new Float64Array(n);
  const traceSpeedMmS = new Float64Array(n);
  const traceAccelMmS2 = new Float64Array(n);

  const groundMap = getGroundMap(mechanism);
  const topo = getTopologyForMechanism(mechanism);
  const movingLinks = topo.links
    .filter((l) => l.group !== 'ground')
    .map((l) => ({ id: l.group as MovingLinkId, label: l.label, j1: l.j1, j2: l.j2 }));
  const linkDefMap = new Map<MovingLinkId, { j1: string; j2: string }>();
  for (const ml of movingLinks) {
    linkDefMap.set(ml.id, { j1: ml.j1, j2: ml.j2 });
  }

  const compiledForces: Array<{
    anchor: ResolvedAnchor;
    isPath: boolean;
    vx: number;
    vy: number;
    windowDeg: [number, number] | null;
  }> = [];
  for (const f of loads.forces) {
    if (!f.enabled) continue;
    const anchor = compileAnchor(f.anchor, groundMap, linkDefMap, sweep, kinematics);
    if (!anchor) continue;
    compiledForces.push({
      anchor,
      isPath: f.mode === 'path',
      vx: f.vector[0],
      vy: f.vector[1],
      windowDeg: f.angleWindowDeg ?? null,
    });
  }

  const compiledTorques: Array<{
    omega: Float64Array;
    torqueNm: number;
    windowDeg: [number, number] | null;
  }> = [];
  for (const t of loads.torques) {
    if (!t.enabled) continue;
    const lt = kinematics.linkTracks[t.linkId];
    if (!lt) continue;
    compiledTorques.push({
      omega: lt.omega,
      torqueNm: t.torqueNm,
      windowDeg: t.angleWindowDeg ?? null,
    });
  }

  const compiledSprings: Array<{
    anchorA: ResolvedAnchor;
    anchorB: ResolvedAnchor;
    k: number;
    L0: number;
    preload: number;
  }> = [];
  for (const s of loads.springs) {
    if (!s.enabled) continue;
    const anchorA = compileAnchor(s.anchorA, groundMap, linkDefMap, sweep, kinematics);
    const anchorB = compileAnchor(s.anchorB, groundMap, linkDefMap, sweep, kinematics);
    if (!anchorA || !anchorB) continue;
    compiledSprings.push({
      anchorA,
      anchorB,
      k: s.stiffnessNPerMm,
      L0: s.freeLengthMm,
      preload: s.preloadN ?? 0,
    });
  }

  const getLinkLen = (linkId: MovingLinkId): number => {
    if (mechanism.type === 'custom') {
      const lk = mechanism.params.graph.links.find((l) => l.group === linkId);
      return lk?.lengths?.[0]?.[2] ?? 1;
    }
    if (linkId === 'crank') return crankLen;
    if (linkId === 'coupler1') {
      if (mechanism.type === 'invertedSliderCrank') return 1;
      if (mechanism.type === 'stephenson2B') return mechanism.params.d2;
      return mechanism.params.b;
    }
    if (linkId === 'rocker1') {
      if (mechanism.type === 'invertedSliderCrank') return mechanism.params.slotLength;
      if (mechanism.type === 'sliderCrank') return 1;
      if (
        mechanism.type === 'watt1Ternary' ||
        mechanism.type === 'watt2Ternary' ||
        mechanism.type === 'stephenson3B'
      ) {
        return mechanism.params.a;
      }
      if (mechanism.type === 'stephenson2B') return mechanism.params.b;
      return mechanism.params.c;
    }
    if (linkId === 'coupler2') {
      if (
        mechanism.type === 'watt2' ||
        mechanism.type === 'watt2Ternary' ||
        mechanism.type === 'watt1' ||
        mechanism.type === 'watt1Ternary' ||
        mechanism.type === 'stephenson1' ||
        mechanism.type === 'sixbarSlider'
      ) {
        return mechanism.params.e;
      }
      if (
        mechanism.type === 'stephenson3' ||
        mechanism.type === 'stephenson3B' ||
        mechanism.type === 'stephenson2A'
      ) {
        return mechanism.params.d2;
      }
      if (mechanism.type === 'stephenson2B') return mechanism.params.c;
      return 1;
    }
    if (linkId === 'rocker2') {
      if (
        mechanism.type === 'watt2' ||
        mechanism.type === 'watt2Ternary' ||
        mechanism.type === 'watt1' ||
        mechanism.type === 'watt1Ternary' ||
        mechanism.type === 'stephenson1' ||
        mechanism.type === 'stephenson2A' ||
        mechanism.type === 'stephenson3'
      ) {
        return mechanism.params.f;
      }
      if (mechanism.type === 'stephenson2B') return mechanism.params.e;
      if (mechanism.type === 'stephenson3B') return mechanism.params.c;
      return 1;
    }
    if (linkId === 'actuator' && mechanism.type === 'actuatorFourBar') {
      return 0.5 * (mechanism.params.minLength + mechanism.params.maxLength);
    }
    return 1;
  };

  const compiledInertias: Array<{
    massKg: number;
    inertiaKgM2: number;
    g1: boolean;
    g1x: number;
    g1y: number;
    j1px: Float64Array | null;
    j1py: Float64Array | null;
    j1vx: Float64Array | null;
    j1vy: Float64Array | null;
    j1ax: Float64Array | null;
    j1ay: Float64Array | null;
    g2: boolean;
    g2x: number;
    g2y: number;
    j2px: Float64Array | null;
    j2py: Float64Array | null;
    omega: Float64Array;
    alpha: Float64Array;
    uInvL: number;
    vInvL: number;
  }> = [];

  if (loads.gravityEnabled || loads.inertiaEnabled) {
    for (const ml of movingLinks) {
      const props = loads.linkInertias[ml.id];
      if (!props) continue;
      if (props.massKg <= 0 && props.inertiaKgM2 <= 0) continue;
      const def = linkDefMap.get(ml.id);
      const lt = kinematics.linkTracks[ml.id];
      if (!def || !lt) continue;
      const cgLocal =
        props.cgMode === 'custom' && props.cgLocal
          ? props.cgLocal
          : getDefaultLinkCentroidLocal(mechanism, ml.id);
      const linkLen = Math.max(1e-9, getLinkLen(ml.id));
      const g1 = groundMap[def.j1];
      const g2 = groundMap[def.j2];
      const p1 = g1 ? null : sweep.jointTracks[def.j1] ?? null;
      const k1 = g1 ? null : kinematics.jointTracks[def.j1] ?? null;
      const p2 = g2 ? null : sweep.jointTracks[def.j2] ?? null;
      if ((!g1 && (!p1 || !k1)) || (!g2 && !p2)) continue;
      compiledInertias.push({
        massKg: Math.max(0, props.massKg),
        inertiaKgM2: Math.max(0, props.inertiaKgM2),
        g1: Boolean(g1),
        g1x: g1 ? g1[0] : 0,
        g1y: g1 ? g1[1] : 0,
        j1px: p1 ? p1.x : null,
        j1py: p1 ? p1.y : null,
        j1vx: k1 ? k1.vx : null,
        j1vy: k1 ? k1.vy : null,
        j1ax: k1 ? k1.ax : null,
        j1ay: k1 ? k1.ay : null,
        g2: Boolean(g2),
        g2x: g2 ? g2[0] : 0,
        g2y: g2 ? g2[1] : 0,
        j2px: p2 ? p2.x : null,
        j2py: p2 ? p2.y : null,
        omega: lt.omega,
        alpha: lt.alpha,
        uInvL: cgLocal[0] / linkLen,
        vInvL: cgLocal[1] / linkLen,
      });
    }
  }

  const gx = loads.gravityVec[0];
  const gy = loads.gravityVec[1];

  // Reusable scratch vectors (zero inner-loop allocations)
  const posA: Vec2 = [0, 0];
  const velA: Vec2 = [0, 0];
  const accA: Vec2 = [0, 0];
  const posB: Vec2 = [0, 0];
  const velB: Vec2 = [0, 0];
  const accB: Vec2 = [0, 0];

  let peakTorqueAbs = -1;
  let peakTorqueNm = 0;
  let peakTorqueTheta = 0;
  let torqueSqSum = 0;
  let peakSpeedMmS = 0;
  let peakSpeedTheta = 0;
  let peakAccelMmS2 = 0;
  let peakAccelTheta = 0;
  let singularCount = 0;
  let assembledCount = 0;
  let validCount = 0;

  const assembled = sweep.assembled;
  const singular = kinematics.singular;
  const thetas = sweep.thetas;
  const traceSpdPerRad = kinematics.traceSpeedPerRad;
  const traceAccPerRad2 = kinematics.traceAccelPerRad2;

  for (let i = 0; i < n; i++) {
    if (assembled[i] === 1) assembledCount++;
    if (singular[i] === 1) singularCount++;

    if (assembled[i] !== 1 || singular[i] === 1) {
      torqueLoad[i] = NaN;
      torqueSpring[i] = NaN;
      torqueGravity[i] = NaN;
      torqueInertia[i] = NaN;
      torqueTotal[i] = NaN;
      mechanicalAdvantage[i] = NaN;
      traceSpeedMmS[i] = NaN;
      traceAccelMmS2[i] = NaN;
      continue;
    }

    const theta = thetas[i]!;
    const vPerRad = traceSpdPerRad[i]!;
    const aPerRad2 = traceAccPerRad2[i]!;
    const spd = vPerRad * absOmega;
    const acc = aPerRad2 * omegaSq;
    traceSpeedMmS[i] = spd;
    traceAccelMmS2[i] = acc;

    // Mechanical advantage: rotary = a / |dP/dtheta|; actuator = 1 / |dP/dl|
    mechanicalAdvantage[i] = vPerRad > 1e-9 ? (isActuator ? 1 : crankLen) / vPerRad : NaN;

    let tLoad = 0;
    let tSpring = 0;
    let tGrav = 0;
    let tInert = 0;

    // 1. Point forces
    for (let fIdx = 0; fIdx < compiledForces.length; fIdx++) {
      const f = compiledForces[fIdx]!;
      if (!isActuator && f.windowDeg !== null && !isAngleInWindow(theta, f.windowDeg)) continue;
      if (!evalResolvedAnchor(f.anchor, i, posA, velA, accA)) continue;

      let fx = 0;
      let fy = 0;
      if (!f.isPath) {
        fx = f.vx;
        fy = f.vy;
      } else {
        const vMag = Math.sqrt(velA[0] * velA[0] + velA[1] * velA[1]);
        if (vMag > 1e-12) {
          const invVMag = 1 / vMag;
          const tx = velA[0] * invVMag;
          const ty = velA[1] * invVMag;
          fx = f.vx * tx - f.vy * ty;
          fy = f.vx * ty + f.vy * tx;
        }
      }

      tLoad -= (fx * velA[0] + fy * velA[1]) * forceScale;
    }

    // 2. Link torques
    for (let tIdx = 0; tIdx < compiledTorques.length; tIdx++) {
      const tq = compiledTorques[tIdx]!;
      if (!isActuator && tq.windowDeg !== null && !isAngleInWindow(theta, tq.windowDeg)) continue;
      const om = tq.omega[i]!;
      if (Number.isFinite(om)) {
        tLoad -= tq.torqueNm * om * torqueScale;
      }
    }

    // 3. Linear springs
    for (let sIdx = 0; sIdx < compiledSprings.length; sIdx++) {
      const sp = compiledSprings[sIdx]!;
      if (
        !evalResolvedAnchor(sp.anchorA, i, posA, velA, accA) ||
        !evalResolvedAnchor(sp.anchorB, i, posB, velB, accB)
      ) {
        continue;
      }
      const dx = posB[0] - posA[0];
      const dy = posB[1] - posA[1];
      const len = Math.sqrt(dx * dx + dy * dy);
      if (len <= 1e-9) continue;

      const fMag = sp.k * (len - sp.L0) + sp.preload;
      const dLdQ = (dx * (velB[0] - velA[0]) + dy * (velB[1] - velA[1])) / len;
      tSpring += fMag * dLdQ * forceScale;
    }

    // 4. Gravity & Inertia
    for (let mIdx = 0; mIdx < compiledInertias.length; mIdx++) {
      const e = compiledInertias[mIdx]!;
      const j1x = e.g1 ? e.g1x : e.j1px![i]!;
      const j1y = e.g1 ? e.g1y : e.j1py![i]!;
      const j2x = e.g2 ? e.g2x : e.j2px![i]!;
      const j2y = e.g2 ? e.g2y : e.j2py![i]!;
      const dx = j2x - j1x;
      const dy = j2y - j1y;
      const rx = e.uInvL * dx - e.vInvL * dy;
      const ry = e.uInvL * dy + e.vInvL * dx;
      const om = e.omega[i]!;
      const al = e.alpha[i]!;
      const j1vx = e.g1 ? 0 : e.j1vx![i]!;
      const j1vy = e.g1 ? 0 : e.j1vy![i]!;
      const gvx = j1vx - om * ry;
      const gvy = j1vy + om * rx;

      if (loads.gravityEnabled && e.massKg > 0) {
        tGrav -= e.massKg * (gx * gvx + gy * gvy) * forceScale;
      }
      if (loads.inertiaEnabled && omegaSq > 0) {
        const j1ax = e.g1 ? 0 : e.j1ax![i]!;
        const j1ay = e.g1 ? 0 : e.j1ay![i]!;
        const omSq = om * om;
        const gax = j1ax - al * ry - omSq * rx;
        const gay = j1ay + al * rx - omSq * ry;
        const transTerm = e.massKg * (gvx * gax + gvy * gay) * transInertiaScale;
        const rotTerm = e.inertiaKgM2 * om * al * rotInertiaScale;
        tInert += omegaSq * (transTerm + rotTerm);
      }
    }

    const tTot = tLoad + tSpring + tGrav + tInert;
    torqueLoad[i] = tLoad;
    torqueSpring[i] = tSpring;
    torqueGravity[i] = tGrav;
    torqueInertia[i] = tInert;
    torqueTotal[i] = tTot;

    validCount++;
    torqueSqSum += tTot * tTot;

    const absT = Math.abs(tTot);
    if (absT > peakTorqueAbs) {
      peakTorqueAbs = absT;
      peakTorqueNm = tTot;
      peakTorqueTheta = theta;
    }
    if (spd > peakSpeedMmS) {
      peakSpeedMmS = spd;
      peakSpeedTheta = theta;
    }
    if (acc > peakAccelMmS2) {
      peakAccelMmS2 = acc;
      peakAccelTheta = theta;
    }
  }

  const summary: AnalysisSummary = {
    inputKind,
    peakTorqueNm: validCount > 0 ? peakTorqueNm : 0,
    peakTorqueTheta,
    rmsTorqueNm: validCount > 0 ? Math.sqrt(torqueSqSum / validCount) : 0,
    peakSpeedMmS,
    peakSpeedTheta,
    peakAccelMmS2,
    peakAccelTheta,
    singularCount,
    assembledCount,
  };

  return {
    inputKind,
    sampleCount: n,
    rpm,
    omegaCrank,
    torqueLoad,
    torqueSpring,
    torqueGravity,
    torqueInertia,
    torqueTotal,
    mechanicalAdvantage,
    traceSpeedMmS,
    traceAccelMmS2,
    summary,
  };
}
