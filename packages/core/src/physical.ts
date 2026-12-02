import { createSolvePlan, executeSolvePlan, getMechanismTopology } from './plan.js';
import { solveMechanismPose, sweepMechanism } from './solver.js';
import type {
  AngleRange,
  Bounds2D,
  CycleInterferenceEvent,
  InterferenceKind,
  LinkInertiaProps,
  MechanismConfig,
  MechanismJointId,
  MechanismPose,
  MechanismSweepResult,
  MechanismType,
  MovingLinkId,
  PhysicalBossCircle,
  PhysicalCycleReport,
  PhysicalLinkConfig,
  PhysicalLinkOutline,
  PoseClearanceInfo,
  PoseInterferenceItem,
  PosePhysicalCheck,
  SessionPhysical,
  SolvePlan,
  Vec2,
} from './types.js';

export interface MaterialPreset {
  id: string;
  name: string;
  densityKgM3: number;
}

export const MATERIAL_PRESETS: readonly MaterialPreset[] = [
  { id: 'al6061', name: 'Aluminium 6061', densityKgM3: 2700 },
  { id: 'steel1018', name: 'Steel 1018', densityKgM3: 7850 },
  { id: 'acrylic', name: 'Acrylic (PMMA)', densityKgM3: 1180 },
  { id: 'delrin', name: 'Delrin (POM)', densityKgM3: 1410 },
  { id: 'pla', name: 'PLA (3D Print)', densityKgM3: 1240 },
  { id: 'mdf', name: 'Laser MDF / Cardboard', densityKgM3: 750 },
];

export const DEFAULT_PIN_DIAMETER_MM = 6;
export const DEFAULT_BOSS_DIAMETER_MM = 14;
export const DEFAULT_BAR_WIDTH_MM = 12;
export const DEFAULT_THICKNESS_MM = 4;
export const DEFAULT_DENSITY_KG_M3 = 2700;
export const DEFAULT_MIN_CLEARANCE_MM = 1;

/**
 * Default physical geometry configuration (Option A: disabled by default; when enabled,
 * ground sits on layer 0 and all moving links start on layer 1 so same-layer overlaps
 * are immediately visible until stacked or auto-assigned).
 */
export function defaultSessionPhysical(type?: MechanismType): SessionPhysical {
  const links: Partial<Record<MovingLinkId, PhysicalLinkConfig>> = {};
  if (type) {
    const topo = getMechanismTopology(type);
    for (const link of topo.links) {
      if (link.group !== 'ground') {
        links[link.group as MovingLinkId] = { layer: 1 };
      }
    }
  }
  return {
    enabled: false,
    pinDiameterMm: DEFAULT_PIN_DIAMETER_MM,
    bossDiameterMm: DEFAULT_BOSS_DIAMETER_MM,
    defaultBarWidthMm: DEFAULT_BAR_WIDTH_MM,
    defaultThicknessMm: DEFAULT_THICKNESS_MM,
    defaultDensityKgM3: DEFAULT_DENSITY_KG_M3,
    minClearanceMm: DEFAULT_MIN_CLEARANCE_MM,
    groundLayer: 0,
    groundPlate: null,
    links,
  };
}

/**
 * Ensure `physical.links` has an entry (defaulting to layer 1) for every moving link of `type`.
 */
export function normalizePhysicalForMechanism(
  physical: SessionPhysical,
  type: MechanismType,
): SessionPhysical {
  const topo = getMechanismTopology(type);
  const nextLinks: Partial<Record<MovingLinkId, PhysicalLinkConfig>> = { ...(physical.links ?? {}) };
  for (const link of topo.links) {
    if (link.group !== 'ground') {
      const id = link.group as MovingLinkId;
      if (!nextLinks[id]) {
        nextLinks[id] = { layer: 1 };
      }
    }
  }
  return {
    ...physical,
    defaultBarWidthMm: physical.defaultBarWidthMm ?? DEFAULT_BAR_WIDTH_MM,
    defaultThicknessMm: physical.defaultThicknessMm ?? DEFAULT_THICKNESS_MM,
    defaultDensityKgM3: physical.defaultDensityKgM3 ?? DEFAULT_DENSITY_KG_M3,
    groundLayer: physical.groundLayer ?? 0,
    links: nextLinks,
  };
}

export function getJointPinRadius(physical: SessionPhysical, jointId: MechanismJointId): number {
  const d = physical.jointOverrides?.[jointId]?.pinDiameterMm ?? physical.pinDiameterMm;
  return Math.max(0.25, d * 0.5);
}

export function getJointBossRadius(physical: SessionPhysical, jointId: MechanismJointId): number {
  const d = physical.jointOverrides?.[jointId]?.bossDiameterMm ?? physical.bossDiameterMm;
  return Math.max(getJointPinRadius(physical, jointId) + 0.5, d * 0.5);
}

export function getLinkLayer(physical: SessionPhysical, linkId: MovingLinkId): number {
  return physical.links?.[linkId]?.layer ?? 1;
}

export function getLinkBarWidth(physical: SessionPhysical, linkId: MovingLinkId): number {
  return Math.max(1, physical.links?.[linkId]?.barWidthMm ?? physical.defaultBarWidthMm ?? DEFAULT_BAR_WIDTH_MM);
}

export function getLinkThickness(physical: SessionPhysical, linkId: MovingLinkId): number {
  return Math.max(0.2, physical.links?.[linkId]?.thicknessMm ?? physical.defaultThicknessMm ?? DEFAULT_THICKNESS_MM);
}

export function getLinkDensity(physical: SessionPhysical, linkId: MovingLinkId): number {
  return Math.max(50, physical.links?.[linkId]?.densityKgM3 ?? physical.defaultDensityKgM3 ?? DEFAULT_DENSITY_KG_M3);
}

// ---------------------------------------------------------------------------
// 2D Computational Geometry Helpers (Exact Distance & SAT)
// ---------------------------------------------------------------------------

interface DistResult {
  signedDist: number;
  pAx: number;
  pAy: number;
  pBx: number;
  pBy: number;
}

function polygonSignedArea(verts: readonly Vec2[]): number {
  let sum = 0;
  const n = verts.length;
  for (let i = 0; i < n; i++) {
    const a = verts[i]!;
    const b = verts[(i + 1) % n]!;
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return sum * 0.5;
}

export function ensureCCW(verts: readonly Vec2[]): Vec2[] {
  const copy = verts.map((v) => [v[0], v[1]] as Vec2);
  if (copy.length >= 3 && polygonSignedArea(copy) < 0) {
    copy.reverse();
  }
  return copy;
}

function isConvexCCW(verts: readonly Vec2[]): boolean {
  const n = verts.length;
  if (n < 3) return false;
  for (let i = 0; i < n; i++) {
    const a = verts[i]!;
    const b = verts[(i + 1) % n]!;
    const c = verts[(i + 2) % n]!;
    const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (cross < -1e-9) return false;
  }
  return true;
}

function pointInTriangle(px: number, py: number, a: Vec2, b: Vec2, c: Vec2): boolean {
  const c1 = (b[0] - a[0]) * (py - a[1]) - (b[1] - a[1]) * (px - a[0]);
  const c2 = (c[0] - b[0]) * (py - b[1]) - (c[1] - b[1]) * (px - b[0]);
  const c3 = (a[0] - c[0]) * (py - c[1]) - (a[1] - c[1]) * (px - c[0]);
  return c1 >= -1e-9 && c2 >= -1e-9 && c3 >= -1e-9;
}

/**
 * Simple ear-clipping triangulation for arbitrary simple CCW polygons (used for non-convex ground plates).
 */
function triangulateCCW(verts: readonly Vec2[]): Vec2[][] {
  if (verts.length < 3) return [];
  if (verts.length === 3 || isConvexCCW(verts)) {
    return [verts as Vec2[]];
  }
  const indices = verts.map((_, i) => i);
  const tris: Vec2[][] = [];
  let guard = verts.length * verts.length + 10;

  while (indices.length > 3 && guard-- > 0) {
    let earFound = false;
    const m = indices.length;
    for (let i = 0; i < m; i++) {
      const prev = verts[indices[(i - 1 + m) % m]!]!;
      const curr = verts[indices[i]!]!;
      const next = verts[indices[(i + 1) % m]!]!;
      const cross = (curr[0] - prev[0]) * (next[1] - curr[1]) - (curr[1] - prev[1]) * (next[0] - curr[0]);
      if (cross <= 1e-9) continue;

      let containsAny = false;
      for (let j = 0; j < m; j++) {
        if (j === i || j === (i - 1 + m) % m || j === (i + 1) % m) continue;
        const test = verts[indices[j]!]!;
        if (pointInTriangle(test[0], test[1], prev, curr, next)) {
          containsAny = true;
          break;
        }
      }
      if (!containsAny) {
        tris.push([prev, curr, next]);
        indices.splice(i, 1);
        earFound = true;
        break;
      }
    }
    if (!earFound) break;
  }
  if (indices.length === 3) {
    tris.push([verts[indices[0]!]!, verts[indices[1]!]!, verts[indices[2]!]!]);
  }
  return tris;
}

function closestPointOnSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): { dist: number; qx: number; qy: number } {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  let t = 0;
  if (lenSq > 1e-18) {
    t = ((px - ax) * dx + (py - ay) * dy) / lenSq;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
  }
  const qx = ax + t * dx;
  const qy = ay + t * dy;
  return { dist: Math.hypot(px - qx, py - qy), qx, qy };
}

/**
 * Exact closest points and distance between two line segments AB and CD.
 * Returns dist = 0 if segments intersect.
 */
function closestPointsSegmentSegment(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
): DistResult {
  const ux = bx - ax;
  const uy = by - ay;
  const vx = dx - cx;
  const vy = dy - cy;
  const wx = ax - cx;
  const wy = ay - cy;

  const a = ux * ux + uy * uy;
  const b = ux * vx + uy * vy;
  const c = vx * vx + vy * vy;
  const d = ux * wx + uy * wy;
  const e = vx * wx + vy * wy;
  const D = a * c - b * b;

  let sN = 0;
  let sD = D;
  let tN = 0;
  let tD = D;

  if (D < 1e-14) {
    sN = 0;
    sD = 1;
    tN = e;
    tD = c;
  } else {
    sN = b * e - c * d;
    tN = a * e - b * d;
    if (sN < 0) {
      sN = 0;
      tN = e;
      tD = c;
    } else if (sN > sD) {
      sN = sD;
      tN = e + b;
      tD = c;
    }
  }

  if (tN < 0) {
    tN = 0;
    if (-d < 0) {
      sN = 0;
    } else if (-d > a) {
      sN = sD;
    } else {
      sN = -d;
      sD = a;
    }
  } else if (tN > tD) {
    tN = tD;
    if (-d + b < 0) {
      sN = 0;
    } else if (-d + b > a) {
      sN = sD;
    } else {
      sN = -d + b;
      sD = a;
    }
  }

  const sc = Math.abs(sN) < 1e-14 || Math.abs(sD) < 1e-14 ? 0 : sN / sD;
  const tc = Math.abs(tN) < 1e-14 || Math.abs(tD) < 1e-14 ? 0 : tN / tD;

  const pAx = ax + sc * ux;
  const pAy = ay + sc * uy;
  const pBx = cx + tc * vx;
  const pBy = cy + tc * vy;
  return {
    signedDist: Math.hypot(pAx - pBx, pAy - pBy),
    pAx,
    pAy,
    pBx,
    pBy,
  };
}

function pointToConvexPolygonSignedDist(
  px: number,
  py: number,
  verts: readonly Vec2[],
): { signedDist: number; qx: number; qy: number } {
  const n = verts.length;
  let inside = true;
  let bestDist = Infinity;
  let bestQx = verts[0]![0];
  let bestQy = verts[0]![1];

  for (let i = 0; i < n; i++) {
    const a = verts[i]!;
    const b = verts[(i + 1) % n]!;
    const ex = b[0] - a[0];
    const ey = b[1] - a[1];
    const cross = ex * (py - a[1]) - ey * (px - a[0]);
    if (cross < -1e-9) inside = false;
    const cp = closestPointOnSegment(px, py, a[0], a[1], b[0], b[1]);
    if (cp.dist < bestDist) {
      bestDist = cp.dist;
      bestQx = cp.qx;
      bestQy = cp.qy;
    }
  }
  return {
    signedDist: inside ? -bestDist : bestDist,
    qx: bestQx,
    qy: bestQy,
  };
}

function projectPolyOnAxis(verts: readonly Vec2[], nx: number, ny: number): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < verts.length; i++) {
    const v = verts[i]!;
    const p = v[0] * nx + v[1] * ny;
    if (p < min) min = p;
    if (p > max) max = p;
  }
  return [min, max];
}

/**
 * Exact signed distance between two CCW convex polygons.
 * Positive when separated, negative (penetration depth) when overlapping.
 */
function convexPolygonDistance(vertsA: readonly Vec2[], vertsB: readonly Vec2[]): DistResult {
  // 1. SAT overlap check
  let minOverlap = Infinity;
  let separated = false;

  const checkAxes = (poly: readonly Vec2[]) => {
    const n = poly.length;
    for (let i = 0; i < n; i++) {
      const a = poly[i]!;
      const b = poly[(i + 1) % n]!;
      const ex = b[0] - a[0];
      const ey = b[1] - a[1];
      const len = Math.hypot(ex, ey);
      if (len < 1e-12) continue;
      // Outward normal for CCW polygon
      const nx = ey / len;
      const ny = -ex / len;
      const [minA, maxA] = projectPolyOnAxis(vertsA, nx, ny);
      const [minB, maxB] = projectPolyOnAxis(vertsB, nx, ny);
      const overlap = Math.min(maxA, maxB) - Math.max(minA, minB);
      if (overlap < 0) {
        separated = true;
        return;
      }
      if (overlap < minOverlap) {
        minOverlap = overlap;
      }
    }
  };

  checkAxes(vertsA);
  if (!separated) checkAxes(vertsB);

  if (!separated) {
    // Representative contact point: midpoint of centroids
    let cAx = 0;
    let cAy = 0;
    for (const v of vertsA) {
      cAx += v[0];
      cAy += v[1];
    }
    cAx /= vertsA.length;
    cAy /= vertsA.length;
    let cBx = 0;
    let cBy = 0;
    for (const v of vertsB) {
      cBx += v[0];
      cBy += v[1];
    }
    cBx /= vertsB.length;
    cBy /= vertsB.length;
    const mx = (cAx + cBx) * 0.5;
    const my = (cAy + cBy) * 0.5;
    return {
      signedDist: -minOverlap,
      pAx: mx,
      pAy: my,
      pBx: mx,
      pBy: my,
    };
  }

  // 2. Separated: exact min vertex-to-edge distance
  let bestDist = Infinity;
  let pAx = 0;
  let pAy = 0;
  let pBx = 0;
  let pBy = 0;

  for (let i = 0; i < vertsA.length; i++) {
    const v = vertsA[i]!;
    for (let j = 0; j < vertsB.length; j++) {
      const b1 = vertsB[j]!;
      const b2 = vertsB[(j + 1) % vertsB.length]!;
      const cp = closestPointOnSegment(v[0], v[1], b1[0], b1[1], b2[0], b2[1]);
      if (cp.dist < bestDist) {
        bestDist = cp.dist;
        pAx = v[0];
        pAy = v[1];
        pBx = cp.qx;
        pBy = cp.qy;
      }
    }
  }
  for (let i = 0; i < vertsB.length; i++) {
    const v = vertsB[i]!;
    for (let j = 0; j < vertsA.length; j++) {
      const a1 = vertsA[j]!;
      const a2 = vertsA[(j + 1) % vertsA.length]!;
      const cp = closestPointOnSegment(v[0], v[1], a1[0], a1[1], a2[0], a2[1]);
      if (cp.dist < bestDist) {
        bestDist = cp.dist;
        pAx = cp.qx;
        pAy = cp.qy;
        pBx = v[0];
        pBy = v[1];
      }
    }
  }
  return { signedDist: bestDist, pAx, pAy, pBx, pBy };
}

function segmentToConvexPolygonDistance(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  verts: readonly Vec2[],
): DistResult {
  const segPoly: Vec2[] = [
    [ax, ay],
    [bx, by],
  ];
  // SAT on polygon edges + segment normal
  let minOverlap = Infinity;
  let separated = false;

  for (let i = 0; i < verts.length; i++) {
    const p1 = verts[i]!;
    const p2 = verts[(i + 1) % verts.length]!;
    const ex = p2[0] - p1[0];
    const ey = p2[1] - p1[1];
    const len = Math.hypot(ex, ey);
    if (len < 1e-12) continue;
    const nx = ey / len;
    const ny = -ex / len;
    const [minP, maxP] = projectPolyOnAxis(verts, nx, ny);
    const s0 = ax * nx + ay * ny;
    const s1 = bx * nx + by * ny;
    const minS = Math.min(s0, s1);
    const maxS = Math.max(s0, s1);
    const overlap = Math.min(maxP, maxS) - Math.max(minP, minS);
    if (overlap < 0) {
      separated = true;
      break;
    }
    if (overlap < minOverlap) minOverlap = overlap;
  }

  if (!separated) {
    const sx = bx - ax;
    const sy = by - ay;
    const sLen = Math.hypot(sx, sy);
    if (sLen > 1e-12) {
      const nx = -sy / sLen;
      const ny = sx / sLen;
      const [minP, maxP] = projectPolyOnAxis(verts, nx, ny);
      const sVal = ax * nx + ay * ny;
      const overlap = Math.min(maxP, sVal) - Math.max(minP, sVal);
      if (overlap < 0) {
        separated = true;
      } else if (overlap < minOverlap) {
        minOverlap = overlap;
      }
    }
  }

  if (!separated) {
    const mx = (ax + bx) * 0.5;
    const my = (ay + by) * 0.5;
    return {
      signedDist: -minOverlap,
      pAx: mx,
      pAy: my,
      pBx: mx,
      pBy: my,
    };
  }

  // Separated: min of segment endpoints vs polygon edges & polygon vertices vs segment
  let bestDist = Infinity;
  let pAx = ax;
  let pAy = ay;
  let pBx = verts[0]![0];
  let pBy = verts[0]![1];

  for (const [px, py] of segPoly) {
    for (let i = 0; i < verts.length; i++) {
      const v1 = verts[i]!;
      const v2 = verts[(i + 1) % verts.length]!;
      const cp = closestPointOnSegment(px, py, v1[0], v1[1], v2[0], v2[1]);
      if (cp.dist < bestDist) {
        bestDist = cp.dist;
        pAx = px;
        pAy = py;
        pBx = cp.qx;
        pBy = cp.qy;
      }
    }
  }
  for (let i = 0; i < verts.length; i++) {
    const v = verts[i]!;
    const cp = closestPointOnSegment(v[0], v[1], ax, ay, bx, by);
    if (cp.dist < bestDist) {
      bestDist = cp.dist;
      pAx = cp.qx;
      pAy = cp.qy;
      pBx = v[0];
      pBy = v[1];
    }
  }
  return { signedDist: bestDist, pAx, pAy, pBx, pBy };
}

function aabbMinDistance(a: Bounds2D, b: Bounds2D): number {
  const dx = a.maxX < b.minX ? b.minX - a.maxX : b.maxX < a.minX ? a.minX - b.maxX : 0;
  const dy = a.maxY < b.minY ? b.minY - a.maxY : b.maxY < a.minY ? a.minY - b.maxY : 0;
  return Math.hypot(dx, dy);
}

// ---------------------------------------------------------------------------
// Outline Construction
// ---------------------------------------------------------------------------

function computeAABB(points: readonly Vec2[], pad: number, bosses: readonly PhysicalBossCircle[]): Bounds2D {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p[0] - pad < minX) minX = p[0] - pad;
    if (p[0] + pad > maxX) maxX = p[0] + pad;
    if (p[1] - pad < minY) minY = p[1] - pad;
    if (p[1] + pad > maxY) maxY = p[1] + pad;
  }
  for (const b of bosses) {
    if (b.center[0] - b.bossRadiusMm < minX) minX = b.center[0] - b.bossRadiusMm;
    if (b.center[0] + b.bossRadiusMm > maxX) maxX = b.center[0] + b.bossRadiusMm;
    if (b.center[1] - b.bossRadiusMm < minY) minY = b.center[1] - b.bossRadiusMm;
    if (b.center[1] + b.bossRadiusMm > maxY) maxY = b.center[1] + b.bossRadiusMm;
  }
  return {
    minX,
    maxX,
    minY,
    maxY,
    width: Math.max(0, maxX - minX),
    height: Math.max(0, maxY - minY),
  };
}

/**
 * Compute pin layer spans [minLayer, maxLayer] for every joint in the mechanism.
 */
export function computePinSpans(
  type: MechanismType,
  physical: SessionPhysical,
): Record<string, [number, number]> {
  const topo = getMechanismTopology(type);
  const groundLayer = physical.groundLayer ?? 0;
  const spans: Record<string, [number, number]> = {};

  const touch = (jid: string, layer: number) => {
    const existing = spans[jid];
    if (!existing) {
      spans[jid] = [layer, layer];
    } else {
      if (layer < existing[0]) existing[0] = layer;
      if (layer > existing[1]) existing[1] = layer;
    }
  };

  for (const gj of topo.groundJoints) {
    touch(gj, groundLayer);
  }
  for (const link of topo.links) {
    if (link.group === 'ground') continue;
    const layer = getLinkLayer(physical, link.group as MovingLinkId);
    touch(link.j1, layer);
    touch(link.j2, layer);
  }
  for (const tri of topo.triangles) {
    const layer = getLinkLayer(physical, tri.group as MovingLinkId);
    touch(tri.j1, layer);
    touch(tri.j2, layer);
    touch(tri.j3, layer);
  }

  return spans;
}

/**
 * Build physical link outlines for a single assembled mechanism pose.
 */
export function buildPoseOutlines(
  mechanism: MechanismConfig,
  pose: MechanismPose,
  physical: SessionPhysical,
): PhysicalLinkOutline[] {
  if (!pose.assembled) return [];
  const topo = getMechanismTopology(mechanism.type);
  const outlines: PhysicalLinkOutline[] = [];

  for (const link of topo.links) {
    if (link.group === 'ground') continue;
    const linkId = link.group as MovingLinkId;
    const layer = getLinkLayer(physical, linkId);
    const barW = getLinkBarWidth(physical, linkId);
    const barR = barW * 0.5;
    let tri: (typeof topo.triangles)[number] | undefined;
    for (let ti = 0; ti < topo.triangles.length; ti++) {
      if (topo.triangles[ti]!.group === link.group) {
        tri = topo.triangles[ti];
        break;
      }
    }

    if (tri) {
      const p1 = pose.joints[tri.j1];
      const p2 = pose.joints[tri.j2];
      const p3 = pose.joints[tri.j3];
      if (
        !p1 ||
        !p2 ||
        !p3 ||
        !Number.isFinite(p1[0]) ||
        !Number.isFinite(p2[0]) ||
        !Number.isFinite(p3[0])
      ) {
        continue;
      }
      const jointIds: MechanismJointId[] = [tri.j1, tri.j2, tri.j3];
      const bosses: PhysicalBossCircle[] = jointIds.map((jid) => ({
        jointId: jid,
        center: [pose.joints[jid]![0], pose.joints[jid]![1]],
        pinRadiusMm: getJointPinRadius(physical, jid),
        bossRadiusMm: getJointBossRadius(physical, jid),
      }));
      const maxBossR = Math.max(...bosses.map((b) => b.bossRadiusMm));
      const filletR = Math.max(
        1,
        physical.links?.[linkId]?.filletRadiusMm ?? Math.max(barR, maxBossR),
      );
      const rawVerts: Vec2[] = [
        [p1[0], p1[1]],
        [p2[0], p2[1]],
        [p3[0], p3[1]],
      ];
      const area = Math.abs(polygonSignedArea(rawVerts));
      if (area < 1e-4) {
        // Collinear ternary link: represent as stadium between the two farthest points
        const d12 = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
        const d23 = Math.hypot(p3[0] - p2[0], p3[1] - p2[1]);
        const d31 = Math.hypot(p1[0] - p3[0], p1[1] - p3[1]);
        let segA: Vec2 = [p1[0], p1[1]];
        let segB: Vec2 = [p2[0], p2[1]];
        if (d23 >= d12 && d23 >= d31) {
          segA = [p2[0], p2[1]];
          segB = [p3[0], p3[1]];
        } else if (d31 >= d12 && d31 >= d23) {
          segA = [p3[0], p3[1]];
          segB = [p1[0], p1[1]];
        }
        outlines.push({
          linkId,
          label: link.label,
          layer,
          kind: 'stadium',
          jointIds,
          segA,
          segB,
          radiusMm: filletR,
          bosses,
          aabb: computeAABB([segA, segB], filletR, bosses),
        });
      } else {
        const verts = ensureCCW(rawVerts);
        outlines.push({
          linkId,
          label: link.label,
          layer,
          kind: 'roundedPolygon',
          jointIds,
          radiusMm: filletR,
          vertices: verts,
          bosses,
          aabb: computeAABB(verts, filletR, bosses),
        });
      }
    } else {
      const p1 = pose.joints[link.j1];
      const p2 = pose.joints[link.j2];
      if (!p1 || !p2 || !Number.isFinite(p1[0]) || !Number.isFinite(p2[0])) continue;
      const jointIds: MechanismJointId[] = [link.j1, link.j2];
      const bosses: PhysicalBossCircle[] = jointIds.map((jid) => ({
        jointId: jid,
        center: [pose.joints[jid]![0], pose.joints[jid]![1]],
        pinRadiusMm: getJointPinRadius(physical, jid),
        bossRadiusMm: getJointBossRadius(physical, jid),
      }));
      const segA: Vec2 = [p1[0], p1[1]];
      const segB: Vec2 = [p2[0], p2[1]];
      outlines.push({
        linkId,
        label: link.label,
        layer,
        kind: 'stadium',
        jointIds,
        segA,
        segB,
        radiusMm: barR,
        bosses,
        aabb: computeAABB([segA, segB], barR, bosses),
      });
    }
  }

  // Optional ground mounting plate on groundLayer
  if (physical.groundPlate && physical.groundPlate.length >= 3) {
    const verts = ensureCCW(physical.groundPlate);
    const groundLayer = physical.groundLayer ?? 0;
    const groundBosses: PhysicalBossCircle[] = [];
    for (const gj of topo.groundJoints) {
      const pt = pose.joints[gj];
      if (!pt || !Number.isFinite(pt[0])) continue;
      groundBosses.push({
        jointId: gj,
        center: [pt[0], pt[1]],
        pinRadiusMm: getJointPinRadius(physical, gj),
        bossRadiusMm: getJointBossRadius(physical, gj),
      });
    }
    outlines.push({
      linkId: 'groundPlate',
      label: 'Ground Plate',
      layer: groundLayer,
      kind: 'roundedPolygon',
      jointIds: [...topo.groundJoints],
      radiusMm: 0,
      vertices: verts,
      bosses: groundBosses,
      aabb: computeAABB(verts, 0, []),
    });
  }

  return outlines;
}

/**
 * Sample a closed CCW polygon boundary for a PhysicalLinkOutline (for DXF export, Canvas, or brute-force tests).
 */
export function sampleOutlinePolygon(outline: PhysicalLinkOutline, arcSteps = 16): Vec2[] {
  if (outline.kind === 'stadium' && outline.segA && outline.segB) {
    const [ax, ay] = outline.segA;
    const [bx, by] = outline.segB;
    const r = outline.radiusMm;
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy);
    const pts: Vec2[] = [];
    if (len < 1e-9) {
      const total = arcSteps * 2;
      for (let i = 0; i < total; i++) {
        const ang = (i / total) * Math.PI * 2;
        pts.push([ax + r * Math.cos(ang), ay + r * Math.sin(ang)]);
      }
      return pts;
    }
    const baseAng = Math.atan2(dy, dx);
    // Right semicircle around B from baseAng - pi/2 to baseAng + pi/2
    for (let i = 0; i <= arcSteps; i++) {
      const ang = baseAng - Math.PI * 0.5 + (i / arcSteps) * Math.PI;
      pts.push([bx + r * Math.cos(ang), by + r * Math.sin(ang)]);
    }
    // Left semicircle around A from baseAng + pi/2 to baseAng + 3*pi/2
    for (let i = 0; i <= arcSteps; i++) {
      const ang = baseAng + Math.PI * 0.5 + (i / arcSteps) * Math.PI;
      pts.push([ax + r * Math.cos(ang), ay + r * Math.sin(ang)]);
    }
    return pts;
  }

  if (outline.vertices && outline.vertices.length >= 3) {
    const verts = outline.vertices;
    const r = outline.radiusMm;
    if (r <= 1e-6) {
      return verts.map((v) => [v[0], v[1]] as Vec2);
    }
    // Rounded convex hull (Minkowski sum with disk of radius r)
    const pts: Vec2[] = [];
    const n = verts.length;
    const cornerSteps = Math.max(4, Math.round(arcSteps / 2));
    for (let i = 0; i < n; i++) {
      const prev = verts[(i - 1 + n) % n]!;
      const curr = verts[i]!;
      const next = verts[(i + 1) % n]!;
      // Outward normals of incoming edge (prev->curr) and outgoing edge (curr->next)
      const inDx = curr[0] - prev[0];
      const inDy = curr[1] - prev[1];
      const outDx = next[0] - curr[0];
      const outDy = next[1] - curr[1];
      const aStart = Math.atan2(-inDx, inDy);
      let aEnd = Math.atan2(-outDx, outDy);
      while (aEnd < aStart) aEnd += Math.PI * 2;
      const span = aEnd - aStart;
      const steps = Math.max(2, Math.ceil((span / Math.PI) * cornerSteps));
      for (let s = 0; s <= steps; s++) {
        const ang = aStart + (s / steps) * span;
        pts.push([curr[0] + r * Math.cos(ang), curr[1] + r * Math.sin(ang)]);
      }
    }
    return pts;
  }

  return [];
}

// ---------------------------------------------------------------------------
// Pairwise Outline & Pin Distance Evaluation
// ---------------------------------------------------------------------------

function circleVsOutlineDistance(
  cx: number,
  cy: number,
  cr: number,
  outline: PhysicalLinkOutline,
): DistResult {
  if (outline.kind === 'stadium' && outline.segA && outline.segB) {
    const cp = closestPointOnSegment(
      cx,
      cy,
      outline.segA[0],
      outline.segA[1],
      outline.segB[0],
      outline.segB[1],
    );
    let best: DistResult = {
      signedDist: cp.dist - cr - outline.radiusMm,
      pAx: cx,
      pAy: cy,
      pBx: cp.qx,
      pBy: cp.qy,
    };
    for (const boss of outline.bosses) {
      if (boss.bossRadiusMm > outline.radiusMm + 1e-6) {
        const d = Math.hypot(cx - boss.center[0], cy - boss.center[1]) - cr - boss.bossRadiusMm;
        if (d < best.signedDist) {
          best = {
            signedDist: d,
            pAx: cx,
            pAy: cy,
            pBx: boss.center[0],
            pBy: boss.center[1],
          };
        }
      }
    }
    return best;
  }

  if (outline.vertices && outline.vertices.length >= 3) {
    const tris = triangulateCCW(outline.vertices);
    let best: DistResult = {
      signedDist: Infinity,
      pAx: cx,
      pAy: cy,
      pBx: cx,
      pBy: cy,
    };
    for (const tri of tris) {
      const res = pointToConvexPolygonSignedDist(cx, cy, tri);
      const sd = res.signedDist - cr - outline.radiusMm;
      if (sd < best.signedDist) {
        best = { signedDist: sd, pAx: cx, pAy: cy, pBx: res.qx, pBy: res.qy };
      }
    }
    return best;
  }

  return { signedDist: Infinity, pAx: cx, pAy: cy, pBx: cx, pBy: cy };
}

function trimSegmentAwayFromJoint(
  segA: Vec2,
  segB: Vec2,
  jointPos: Vec2,
  trimMm: number,
): [Vec2, Vec2] | null {
  const dA = Math.hypot(segA[0] - jointPos[0], segA[1] - jointPos[1]);
  const dB = Math.hypot(segB[0] - jointPos[0], segB[1] - jointPos[1]);
  const isA = dA <= dB;
  const start = isA ? segA : segB;
  const end = isA ? segB : segA;
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const len = Math.hypot(dx, dy);
  if (len <= trimMm + 1e-6) return null;
  const t = trimMm / len;
  return [
    [start[0] + dx * t, start[1] + dy * t],
    [end[0], end[1]],
  ];
}

/**
 * Compute exact signed distance between two link outlines on the same layer.
 * If they share a revolute joint J, the shared boss region around J is exempted per spec.
 */
export function outlinePairSignedDistance(
  a: PhysicalLinkOutline,
  b: PhysicalLinkOutline,
): DistResult {
  // Find any shared joint (excluding groundPlate vs moving links — groundPlate checks full overlap)
  let sharedJoint: MechanismJointId | null = null;
  if (a.linkId !== 'groundPlate' && b.linkId !== 'groundPlate') {
    for (const ja of a.jointIds) {
      if (b.jointIds.includes(ja)) {
        sharedJoint = ja;
        break;
      }
    }
  }

  // Case 1: Shared joint exemption
  if (sharedJoint !== null) {
    const bossA = a.bosses.find((x) => x.jointId === sharedJoint);
    const bossB = b.bosses.find((x) => x.jointId === sharedJoint);
    const sharedPos = bossA?.center ?? bossB?.center;
    const sharedBossR = Math.max(bossA?.bossRadiusMm ?? 0, bossB?.bossRadiusMm ?? 0);
    if (sharedPos) {
      if (a.kind === 'stadium' && b.kind === 'stadium' && a.segA && a.segB && b.segA && b.segB) {
        const trimA = trimSegmentAwayFromJoint(a.segA, a.segB, sharedPos, sharedBossR + a.radiusMm);
        const trimB = trimSegmentAwayFromJoint(b.segA, b.segB, sharedPos, sharedBossR + b.radiusMm);
        if (!trimA || !trimB) {
          return {
            signedDist: Infinity,
            pAx: sharedPos[0],
            pAy: sharedPos[1],
            pBx: sharedPos[0],
            pBy: sharedPos[1],
          };
        }
        const res = closestPointsSegmentSegment(
          trimA[0][0],
          trimA[0][1],
          trimA[1][0],
          trimA[1][1],
          trimB[0][0],
          trimB[0][1],
          trimB[1][0],
          trimB[1][1],
        );
        return {
          signedDist: res.signedDist - (a.radiusMm + b.radiusMm),
          pAx: res.pAx,
          pAy: res.pAy,
          pBx: res.pBx,
          pBy: res.pBy,
        };
      }

      // One stadium + one roundedPolygon sharing a joint: trim stadium away from sharedPos and
      // check against the polygon's non-shared opposite edge.
      if (
        (a.kind === 'stadium' && b.kind === 'roundedPolygon') ||
        (b.kind === 'stadium' && a.kind === 'roundedPolygon')
      ) {
        const stad = a.kind === 'stadium' ? a : b;
        const poly = a.kind === 'roundedPolygon' ? a : b;
        if (stad.segA && stad.segB && poly.vertices && poly.vertices.length >= 3) {
          const trimS = trimSegmentAwayFromJoint(
            stad.segA,
            stad.segB,
            sharedPos,
            sharedBossR + stad.radiusMm,
          );
          if (!trimS) {
            return {
              signedDist: Infinity,
              pAx: sharedPos[0],
              pAy: sharedPos[1],
              pBx: sharedPos[0],
              pBy: sharedPos[1],
            };
          }
          // Non-shared vertices of the ternary triangle
          const otherVerts = poly.vertices.filter(
            (v) => Math.hypot(v[0] - sharedPos[0], v[1] - sharedPos[1]) > 1e-4,
          );
          if (otherVerts.length === 2) {
            const res = closestPointsSegmentSegment(
              trimS[0][0],
              trimS[0][1],
              trimS[1][0],
              trimS[1][1],
              otherVerts[0]![0],
              otherVerts[0]![1],
              otherVerts[1]![0],
              otherVerts[1]![1],
            );
            return {
              signedDist: res.signedDist - (stad.radiusMm + poly.radiusMm),
              pAx: res.pAx,
              pAy: res.pAy,
              pBx: res.pBx,
              pBy: res.pBy,
            };
          }
        }
      }

      // Two ternary links sharing a joint: check opposite edges against each other
      if (
        a.kind === 'roundedPolygon' &&
        b.kind === 'roundedPolygon' &&
        a.vertices &&
        b.vertices
      ) {
        const otherA = a.vertices.filter(
          (v) => Math.hypot(v[0] - sharedPos[0], v[1] - sharedPos[1]) > 1e-4,
        );
        const otherB = b.vertices.filter(
          (v) => Math.hypot(v[0] - sharedPos[0], v[1] - sharedPos[1]) > 1e-4,
        );
        if (otherA.length === 2 && otherB.length === 2) {
          const res = closestPointsSegmentSegment(
            otherA[0]![0],
            otherA[0]![1],
            otherA[1]![0],
            otherA[1]![1],
            otherB[0]![0],
            otherB[0]![1],
            otherB[1]![0],
            otherB[1]![1],
          );
          return {
            signedDist: res.signedDist - (a.radiusMm + b.radiusMm),
            pAx: res.pAx,
            pAy: res.pAy,
            pBx: res.pBx,
            pBy: res.pBy,
          };
        }
      }
    }
  }

  // Case 2: Non-adjacent outlines (full exact check)
  let best: DistResult = {
    signedDist: Infinity,
    pAx: 0,
    pAy: 0,
    pBx: 0,
    pBy: 0,
  };

  if (a.kind === 'stadium' && b.kind === 'stadium' && a.segA && a.segB && b.segA && b.segB) {
    const core = closestPointsSegmentSegment(
      a.segA[0],
      a.segA[1],
      a.segB[0],
      a.segB[1],
      b.segA[0],
      b.segA[1],
      b.segB[0],
      b.segB[1],
    );
    best = {
      signedDist: core.signedDist - (a.radiusMm + b.radiusMm),
      pAx: core.pAx,
      pAy: core.pAy,
      pBx: core.pBx,
      pBy: core.pBy,
    };
  } else if (
    (a.kind === 'stadium' && b.kind === 'roundedPolygon') ||
    (b.kind === 'stadium' && a.kind === 'roundedPolygon')
  ) {
    const stad = a.kind === 'stadium' ? a : b;
    const poly = a.kind === 'roundedPolygon' ? a : b;
    if (stad.segA && stad.segB && poly.vertices && poly.vertices.length >= 3) {
      const tris = triangulateCCW(poly.vertices);
      for (const tri of tris) {
        const res = segmentToConvexPolygonDistance(
          stad.segA[0],
          stad.segA[1],
          stad.segB[0],
          stad.segB[1],
          tri,
        );
        const sd = res.signedDist - (stad.radiusMm + poly.radiusMm);
        if (sd < best.signedDist) {
          best =
            a.kind === 'stadium'
              ? { signedDist: sd, pAx: res.pAx, pAy: res.pAy, pBx: res.pBx, pBy: res.pBy }
              : { signedDist: sd, pAx: res.pBx, pAy: res.pBy, pBx: res.pAx, pBy: res.pAy };
        }
      }
    }
  } else if (
    a.kind === 'roundedPolygon' &&
    b.kind === 'roundedPolygon' &&
    a.vertices &&
    b.vertices
  ) {
    const trisA = triangulateCCW(a.vertices);
    const trisB = triangulateCCW(b.vertices);
    for (const tA of trisA) {
      for (const tB of trisB) {
        const res = convexPolygonDistance(tA, tB);
        const sd = res.signedDist - (a.radiusMm + b.radiusMm);
        if (sd < best.signedDist) {
          best = { signedDist: sd, pAx: res.pAx, pAy: res.pAy, pBx: res.pBx, pBy: res.pBy };
        }
      }
    }
  }

  // Also check oversized endpoint boss circles (when bossRadius > barRadius)
  if (a.linkId !== 'groundPlate' && b.linkId !== 'groundPlate') {
    for (const boss of a.bosses) {
      if (boss.bossRadiusMm > a.radiusMm + 1e-6) {
        const res = circleVsOutlineDistance(boss.center[0], boss.center[1], boss.bossRadiusMm, b);
        if (res.signedDist < best.signedDist) best = res;
      }
    }
    for (const boss of b.bosses) {
      if (boss.bossRadiusMm > b.radiusMm + 1e-6) {
        const res = circleVsOutlineDistance(boss.center[0], boss.center[1], boss.bossRadiusMm, a);
        if (res.signedDist < best.signedDist) {
          best = {
            signedDist: res.signedDist,
            pAx: res.pBx,
            pAy: res.pBy,
            pBx: res.pAx,
            pBy: res.pAy,
          };
        }
      }
    }
  }

  return best;
}

// ---------------------------------------------------------------------------
// Single-Pose & Full-Cycle Interference / Clearance Analysis
// ---------------------------------------------------------------------------

/**
 * Evaluate interference, pin pass-through, ground-plate contact, and minimum clearance
 * at a single mechanism pose.
 */
export function checkPoseInterference(
  mechanism: MechanismConfig,
  pose: MechanismPose,
  physical: SessionPhysical,
  precomputedPinSpans?: Record<string, [number, number]>,
): PosePhysicalCheck {
  const outlines = buildPoseOutlines(mechanism, pose, physical);
  const pinSpans = precomputedPinSpans ?? computePinSpans(mechanism.type, physical);
  const items: PoseInterferenceItem[] = [];
  let minClearance: PoseClearanceInfo | null = null;
  const minClearanceThreshold = physical.minClearanceMm;

  const recordClearance = (
    sd: number,
    entityA: string,
    entityB: string,
    layer: number,
    pAx: number,
    pAy: number,
    pBx: number,
    pBy: number,
  ) => {
    if (!Number.isFinite(sd)) return;
    if (!minClearance || sd < minClearance.minClearanceMm) {
      minClearance = {
        minClearanceMm: sd,
        entityA,
        entityB,
        layer,
        pointA: [pAx, pAy],
        pointB: [pBx, pBy],
        belowThreshold: sd < minClearanceThreshold - 1e-6,
      };
    }
  };

  // 1. Same-layer outline pairs (link-link & ground-plate)
  for (let i = 0; i < outlines.length; i++) {
    const a = outlines[i]!;
    for (let j = i + 1; j < outlines.length; j++) {
      const b = outlines[j]!;
      if (a.layer !== b.layer) continue;

      // Broad phase AABB check: skip if separated further than current minClearance and threshold
      const aabbDist = aabbMinDistance(a.aabb, b.aabb);
      const curMin = minClearance as PoseClearanceInfo | null;
      const skipLimit = curMin
        ? Math.max(minClearanceThreshold, curMin.minClearanceMm)
        : Infinity;
      if (aabbDist > skipLimit + 1e-6 && aabbDist > 0) continue;

      const res = outlinePairSignedDistance(a, b);
      if (!Number.isFinite(res.signedDist)) continue;

      recordClearance(res.signedDist, a.linkId, b.linkId, a.layer, res.pAx, res.pAy, res.pBx, res.pBy);

      if (res.signedDist < -1e-6) {
        const isGround = a.linkId === 'groundPlate' || b.linkId === 'groundPlate';
        items.push({
          kind: isGround ? 'ground-plate' : 'link-link',
          entityA: a.linkId,
          entityB: b.linkId,
          layer: a.layer,
          penetrationMm: -res.signedDist,
          contactPoint: [(res.pAx + res.pBx) * 0.5, (res.pAy + res.pBy) * 0.5],
        });
      }
    }
  }

  // 2. Pin pass-through checks: a pin spanning [minL, maxL] must not pass through any non-connected
  // link on an intermediate layer minL < L < maxL.
  for (const [jid, span] of Object.entries(pinSpans)) {
    const [minL, maxL] = span;
    if (maxL - minL < 2) continue;
    const pt = pose.joints[jid];
    if (!pt || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) continue;
    const pinR = getJointPinRadius(physical, jid as MechanismJointId);

    for (const outline of outlines) {
      if (outline.linkId === 'groundPlate') continue;
      if (outline.layer <= minL || outline.layer >= maxL) continue;
      if (outline.jointIds.includes(jid as MechanismJointId)) continue;

      // Broad phase AABB
      if (
        pt[0] + pinR < outline.aabb.minX - minClearanceThreshold &&
        pt[0] - pinR > outline.aabb.maxX + minClearanceThreshold
      ) {
        continue;
      }

      const res = circleVsOutlineDistance(pt[0], pt[1], pinR, outline);
      const entityA = `pin:${jid}`;
      recordClearance(
        res.signedDist,
        entityA,
        outline.linkId,
        outline.layer,
        res.pAx,
        res.pAy,
        res.pBx,
        res.pBy,
      );

      if (res.signedDist < -1e-6) {
        items.push({
          kind: 'pin-link',
          entityA,
          entityB: outline.linkId,
          layer: outline.layer,
          penetrationMm: -res.signedDist,
          contactPoint: [pt[0], pt[1]],
        });
      }
    }
  }

  return {
    hasInterference: items.length > 0,
    items,
    clearance: minClearance,
    outlines,
    pinSpans,
  };
}

function refineContactAngle(
  mechanism: MechanismConfig,
  plan: SolvePlan,
  theta0: number,
  physical: SessionPhysical,
  pinSpans: Record<string, [number, number]>,
  thetaA: number,
  thetaB: number,
  key: string,
  aColliding: boolean,
): number {
  let lo = thetaA;
  let hi = thetaB;
  const loHit = aColliding;
  for (let iter = 0; iter < 5; iter++) {
    const mid = (lo + hi) * 0.5;
    const raw = executeSolvePlan(plan, plan.inputKind === 'rotary' ? mid + theta0 : mid);
    const pose: MechanismPose = {
      type: mechanism.type,
      theta: mid,
      inputKind: plan.inputKind,
      assembled: raw.assembled,
      failedDyad: raw.failedDyad,
      joints: raw.joints,
      mu: raw.transmissionAngles,
      h: raw.dyadAltitudes,
      branches: [],
    };
    const check = checkPoseInterference(mechanism, pose, physical, pinSpans);
    const midHit = check.items.some((it) => `${it.kind}|${it.entityA}|${it.entityB}|${it.layer}` === key);
    if (midHit === loHit) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return (lo + hi) * 0.5;
}

/**
 * Run a full-cycle physical interference, pin pass-through, clearance, and envelope check.
 * Default resolution is 360 samples (1° for rotary mechanisms), with bisection refinement near contact.
 */
export function analyzePhysicalCycle(
  mechanism: MechanismConfig,
  physical: SessionPhysical,
  options: { numSamples?: number; refineContacts?: boolean; sweep?: MechanismSweepResult } = {},
): PhysicalCycleReport {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const numSamples = options.numSamples ?? 360;
  const refineContacts = options.refineContacts ?? true;
  const sweep =
    options.sweep ??
    sweepMechanism(mechanism, {
      numSamples,
      mode: 'crank',
    });

  const n = sweep.sampleCount;
  const collidingSamples = new Uint8Array(n);
  const pinSpans = computePinSpans(mechanism.type, physical);
  const topo = getMechanismTopology(mechanism.type);
  const plan = createSolvePlan(mechanism);
  const theta0 =
    mechanism.type === 'actuatorFourBar'
      ? 0
      : mechanism.type === 'custom'
        ? mechanism.params.graph.input.kind === 'rotary'
          ? mechanism.params.graph.input.theta0
          : 0
        : mechanism.params.theta0;

  let minClearanceMm = Infinity;
  let minClearanceTheta = 0;
  let minClearancePair: [string, string] | null = null;

  let envMinX = Infinity;
  let envMaxX = -Infinity;
  let envMinY = Infinity;
  let envMaxY = -Infinity;

  // Track per-pair collision masks across samples
  interface EventTracker {
    kind: InterferenceKind;
    entityA: string;
    entityB: string;
    layer: number;
    maxPenetrationMm: number;
    mask: Uint8Array;
  }
  const trackers = new Map<string, EventTracker>();

  // Reusable pose shell to avoid allocating per-sample maps excessively
  const poseJoints: Record<string, Vec2> = {};
  for (const jid of topo.allJoints) {
    const gj = plan.groundJoints[jid];
    poseJoints[jid] = gj ? [gj[0], gj[1]] : [NaN, NaN];
  }
  const poseShell: MechanismPose = {
    type: mechanism.type,
    theta: 0,
    inputKind: sweep.inputKind,
    assembled: true,
    failedDyad: -1,
    joints: poseJoints,
    mu: [],
    h: [],
    branches: [],
  };

  for (let i = 0; i < n; i++) {
    if (sweep.assembled[i] !== 1) continue;
    const theta = sweep.thetas[i]!;
    poseShell.theta = theta;

    for (const jid of topo.movingJoints) {
      const track = sweep.jointTracks[jid];
      if (track) {
        poseJoints[jid]![0] = track.x[i]!;
        poseJoints[jid]![1] = track.y[i]!;
      }
    }

    const check = checkPoseInterference(mechanism, poseShell, physical, pinSpans);

    // Update physical envelope from outlines
    for (const o of check.outlines) {
      if (o.aabb.minX < envMinX) envMinX = o.aabb.minX;
      if (o.aabb.maxX > envMaxX) envMaxX = o.aabb.maxX;
      if (o.aabb.minY < envMinY) envMinY = o.aabb.minY;
      if (o.aabb.maxY > envMaxY) envMaxY = o.aabb.maxY;
    }

    if (check.clearance && check.clearance.minClearanceMm < minClearanceMm) {
      minClearanceMm = check.clearance.minClearanceMm;
      minClearanceTheta = theta;
      minClearancePair = [check.clearance.entityA, check.clearance.entityB];
    }

    if (check.hasInterference) {
      collidingSamples[i] = 1;
      for (const item of check.items) {
        const key = `${item.kind}|${item.entityA}|${item.entityB}|${item.layer}`;
        let tr = trackers.get(key);
        if (!tr) {
          tr = {
            kind: item.kind,
            entityA: item.entityA,
            entityB: item.entityB,
            layer: item.layer,
            maxPenetrationMm: item.penetrationMm,
            mask: new Uint8Array(n),
          };
          trackers.set(key, tr);
        } else if (item.penetrationMm > tr.maxPenetrationMm) {
          tr.maxPenetrationMm = item.penetrationMm;
        }
        tr.mask[i] = 1;
      }
    }
  }

  // Convert per-event masks into refined AngleRanges
  const events: CycleInterferenceEvent[] = [];
  for (const [key, tr] of trackers.entries()) {
    const ranges: AngleRange[] = [];
    let inRun = false;
    let runStart = 0;
    for (let i = 0; i < n; i++) {
      const hit = tr.mask[i] === 1;
      if (hit && !inRun) {
        inRun = true;
        if (refineContacts && i > 0 && sweep.assembled[i - 1] === 1) {
          runStart = refineContactAngle(
            mechanism,
            plan,
            theta0,
            physical,
            pinSpans,
            sweep.thetas[i - 1]!,
            sweep.thetas[i]!,
            key,
            false,
          );
        } else {
          runStart = sweep.thetas[i]!;
        }
      } else if (!hit && inRun) {
        inRun = false;
        const runEnd =
          refineContacts && sweep.assembled[i] === 1
            ? refineContactAngle(
                mechanism,
                plan,
                theta0,
                physical,
                pinSpans,
                sweep.thetas[i - 1]!,
                sweep.thetas[i]!,
                key,
                true,
              )
            : sweep.thetas[i - 1]!;
        ranges.push({ start: runStart, end: runEnd });
      }
    }
    if (inRun) {
      ranges.push({ start: runStart, end: sweep.thetas[n - 1]! });
    }

    events.push({
      kind: tr.kind,
      entityA: tr.entityA,
      entityB: tr.entityB,
      layer: tr.layer,
      maxPenetrationMm: tr.maxPenetrationMm,
      ranges,
    });
  }

  const envelope: Bounds2D | null =
    Number.isFinite(envMinX) && Number.isFinite(envMaxX)
      ? {
          minX: envMinX,
          maxX: envMaxX,
          minY: envMinY,
          maxY: envMaxY,
          width: envMaxX - envMinX,
          height: envMaxY - envMinY,
        }
      : null;

  const elapsedMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;

  return {
    hasInterference: events.length > 0,
    events,
    minClearanceMm,
    minClearanceTheta,
    minClearancePair,
    clearanceWarning:
      Number.isFinite(minClearanceMm) && minClearanceMm < physical.minClearanceMm - 1e-6,
    envelope,
    pinSpans,
    collidingSamples,
    sampleCount: n,
    thetas: sweep.thetas,
    elapsedMs,
  };
}

// ---------------------------------------------------------------------------
// Auto-Layer Assignment via Conflict Graph Colouring
// ---------------------------------------------------------------------------

export interface AutoLayerResult {
  layers: Partial<Record<MovingLinkId, number>>;
  layerCount: number;
}

/**
 * Automatically assign the minimum number of stacking layers (1..k, with ground at 0)
 * using exact graph colouring on the cycle-wide collision conflict graph.
 */
export function autoAssignLayers(
  mechanism: MechanismConfig,
  physical: SessionPhysical,
  options: { numSamples?: number; minClearanceMm?: number } = {},
): AutoLayerResult {
  const topo = getMechanismTopology(mechanism.type);
  const movingLinks: MovingLinkId[] = topo.links
    .filter((l) => l.group !== 'ground')
    .map((l) => l.group as MovingLinkId);
  const m = movingLinks.length;
  if (m === 0) return { layers: {}, layerCount: 0 };

  const threshold = options.minClearanceMm ?? physical.minClearanceMm;
  const numSamples = options.numSamples ?? 90;
  const sweep = sweepMechanism(mechanism, { numSamples, mode: 'crank' });

  // Place all moving links temporarily on layer 1 to detect all pairwise conflicts
  const flatLinks: Partial<Record<MovingLinkId, PhysicalLinkConfig>> = {};
  for (const id of movingLinks) {
    flatLinks[id] = { ...(physical.links?.[id] ?? {}), layer: 1 };
  }
  const flatPhysical: SessionPhysical = {
    ...physical,
    links: flatLinks,
  };

  // Adjacency matrix of conflicts
  const conflict: boolean[][] = Array.from({ length: m }, () => Array<boolean>(m).fill(false));
  const idxMap = new Map<string, number>();
  movingLinks.forEach((id, idx) => idxMap.set(id, idx));

  const initPose = solveMechanismPose(mechanism, sweep.thetas[0] ?? 0);
  const poseJoints: Record<string, Vec2> = {};
  for (const jid of topo.allJoints) {
    poseJoints[jid] = initPose.joints[jid] ? [initPose.joints[jid]![0], initPose.joints[jid]![1]] : [NaN, NaN];
  }
  const poseShell: MechanismPose = {
    type: mechanism.type,
    theta: 0,
    inputKind: sweep.inputKind,
    assembled: true,
    failedDyad: -1,
    joints: poseJoints,
    mu: [],
    h: [],
    branches: [],
  };

  for (let s = 0; s < sweep.sampleCount; s++) {
    if (sweep.assembled[s] !== 1) continue;
    poseShell.theta = sweep.thetas[s]!;
    for (const jid of topo.movingJoints) {
      const tr = sweep.jointTracks[jid];
      if (tr) {
        poseJoints[jid]![0] = tr.x[s]!;
        poseJoints[jid]![1] = tr.y[s]!;
      }
    }
    const outlines = buildPoseOutlines(mechanism, poseShell, flatPhysical).filter(
      (o) => o.linkId !== 'groundPlate',
    );
    for (let i = 0; i < outlines.length; i++) {
      const a = outlines[i]!;
      const ia = idxMap.get(a.linkId);
      if (ia === undefined) continue;
      for (let j = i + 1; j < outlines.length; j++) {
        const b = outlines[j]!;
        const ib = idxMap.get(b.linkId);
        if (ib === undefined || conflict[ia]![ib]) continue;
        if (aabbMinDistance(a.aabb, b.aabb) > threshold + 1e-6) continue;
        const res = outlinePairSignedDistance(a, b);
        if (res.signedDist < threshold - 1e-6) {
          conflict[ia]![ib] = true;
          conflict[ib]![ia] = true;
        }
      }
    }
  }

  // Exact minimum-colouring via backtracking (m <= 7, instantaneous)
  const colors = new Int32Array(m);
  const order = Array.from({ length: m }, (_, i) => i).sort((a, b) => {
    let degA = 0;
    let degB = 0;
    for (let k = 0; k < m; k++) {
      if (conflict[a]![k]) degA++;
      if (conflict[b]![k]) degB++;
    }
    return degB - degA;
  });

  const canColorWithK = (k: number, pos: number): boolean => {
    if (pos === m) return true;
    const node = order[pos]!;
    for (let c = 1; c <= k; c++) {
      let ok = true;
      for (let j = 0; j < m; j++) {
        if (conflict[node]![j] && colors[j] === c) {
          ok = false;
          break;
        }
      }
      if (ok) {
        colors[node] = c;
        if (canColorWithK(k, pos + 1)) return true;
        colors[node] = 0;
      }
    }
    return false;
  };

  let bestK = m;
  for (let k = 1; k <= m; k++) {
    colors.fill(0);
    if (canColorWithK(k, 0)) {
      bestK = k;
      break;
    }
  }

  const layers: Partial<Record<MovingLinkId, number>> = {};
  for (let i = 0; i < m; i++) {
    layers[movingLinks[i]!] = colors[i]! || 1;
  }

  return { layers, layerCount: bestK };
}

// ---------------------------------------------------------------------------
// Mass & Centroidal Moment of Inertia Auto-Estimation from Link Outlines
// ---------------------------------------------------------------------------

/**
 * Estimate mass (kg), centroidal moment of inertia I_G (kg·m²), and local CG
 * for every moving link from its physical outline, thickness, and material density.
 */
export function estimateLinkMassProperties(
  mechanism: MechanismConfig,
  physical: SessionPhysical,
): Partial<Record<MovingLinkId, LinkInertiaProps>> {
  const pose = solveMechanismPose(mechanism, 0);
  const outlines = buildPoseOutlines(mechanism, pose, physical);
  const topo = getMechanismTopology(mechanism.type);
  const out: Partial<Record<MovingLinkId, LinkInertiaProps>> = {};

  for (const outline of outlines) {
    if (outline.linkId === 'groundPlate') continue;
    const linkId = outline.linkId;
    const thicknessMm = getLinkThickness(physical, linkId);
    const densityKgM3 = getLinkDensity(physical, linkId);
    const linkDef = topo.links.find((l) => l.group === linkId);
    if (!linkDef) continue;

    const p1 = pose.joints[linkDef.j1];
    const p2 = pose.joints[linkDef.j2];
    if (!p1 || !p2) continue;

    let areaMm2 = 0;
    let jGMm4 = 0;
    let cgWorldX = 0;
    let cgWorldY = 0;

    if (outline.kind === 'stadium' && outline.segA && outline.segB) {
      const L = Math.hypot(outline.segB[0] - outline.segA[0], outline.segB[1] - outline.segA[1]);
      const r = outline.radiusMm;
      // Exact stadium area and polar second moment of area about midpoint
      const rectArea = L * 2 * r;
      const capArea = Math.PI * r * r;
      const stadiumArea = rectArea + capArea;
      const stadiumJ =
        (rectArea * (L * L + 4 * r * r)) / 12 +
        (Math.PI * r * r * L * L) / 4 +
        (4 * L * r * r * r) / 3 +
        (Math.PI * r * r * r * r) / 2;

      cgWorldX = (outline.segA[0] + outline.segB[0]) * 0.5;
      cgWorldY = (outline.segA[1] + outline.segB[1]) * 0.5;

      // Subtract pin holes
      let holeArea = 0;
      let holeJ = 0;
      for (const boss of outline.bosses) {
        const rp = Math.min(boss.pinRadiusMm, r * 0.9);
        const aH = Math.PI * rp * rp;
        const dx = boss.center[0] - cgWorldX;
        const dy = boss.center[1] - cgWorldY;
        holeArea += aH;
        holeJ += 0.5 * aH * rp * rp + aH * (dx * dx + dy * dy);
      }

      areaMm2 = Math.max(1e-3, stadiumArea - holeArea);
      jGMm4 = Math.max(1e-3, stadiumJ - holeJ);
    } else {
      // Rounded polygon: Green's theorem exact area, centroid, and polar moment on fine boundary
      const poly = sampleOutlinePolygon(outline, 24);
      const n = poly.length;
      if (n < 3) continue;
      let sumA = 0;
      let sumCx = 0;
      let sumCy = 0;
      for (let i = 0; i < n; i++) {
        const a = poly[i]!;
        const b = poly[(i + 1) % n]!;
        const cross = a[0] * b[1] - b[0] * a[1];
        sumA += cross;
        sumCx += (a[0] + b[0]) * cross;
        sumCy += (a[1] + b[1]) * cross;
      }
      const polyArea = Math.abs(sumA) * 0.5;
      if (polyArea < 1e-6) continue;
      cgWorldX = sumCx / (3 * sumA);
      cgWorldY = sumCy / (3 * sumA);

      // Polar moment of area about centroid
      let sumJ = 0;
      for (let i = 0; i < n; i++) {
        const ax = poly[i]![0] - cgWorldX;
        const ay = poly[i]![1] - cgWorldY;
        const bx = poly[(i + 1) % n]![0] - cgWorldX;
        const by = poly[(i + 1) % n]![1] - cgWorldY;
        const cross = ax * by - bx * ay;
        sumJ += cross * (ax * ax + ax * bx + bx * bx + ay * ay + ay * by + by * by);
      }
      const polyJ = Math.abs(sumJ) / 12;

      let holeArea = 0;
      let holeJ = 0;
      for (const boss of outline.bosses) {
        const rp = boss.pinRadiusMm;
        const aH = Math.PI * rp * rp;
        const dx = boss.center[0] - cgWorldX;
        const dy = boss.center[1] - cgWorldY;
        holeArea += aH;
        holeJ += 0.5 * aH * rp * rp + aH * (dx * dx + dy * dy);
      }

      areaMm2 = Math.max(1e-3, polyArea - holeArea);
      jGMm4 = Math.max(1e-3, polyJ - holeJ);
    }

    // Convert world CG to link local frame (u along j1->j2, v perp CCW)
    const lx = p2[0] - p1[0];
    const ly = p2[1] - p1[1];
    const lLen = Math.hypot(lx, ly);
    let cgLocal: Vec2 = [0, 0];
    if (lLen > 1e-9) {
      const ux = lx / lLen;
      const uy = ly / lLen;
      const rx = cgWorldX - p1[0];
      const ry = cgWorldY - p1[1];
      cgLocal = [rx * ux + ry * uy, -rx * uy + ry * ux];
    }

    const massKg = densityKgM3 * (areaMm2 * 1e-6) * (thicknessMm * 1e-3);
    const inertiaKgM2 = densityKgM3 * (jGMm4 * 1e-12) * (thicknessMm * 1e-3);

    out[linkId] = {
      massKg: Number(massKg.toFixed(6)),
      inertiaKgM2: Number(inertiaKgM2.toFixed(9)),
      cgMode: 'custom',
      cgLocal: [Number(cgLocal[0].toFixed(3)), Number(cgLocal[1].toFixed(3))],
    };
  }

  return out;
}
