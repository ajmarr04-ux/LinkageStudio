import { getMechanismTopology } from '../plan.js';
import {
  buildPoseOutlines,
  computePinSpans,
  getJointPinRadius,
  sampleOutlinePolygon,
} from '../physical.js';
import type {
  MechanismConfig,
  MechanismJointId,
  MechanismPose,
  MechanismSweepResult,
  SessionPhysical,
} from '../types.js';

export interface DXFExportOptions {
  /** Radius of pivot marker circles in mm (default 2) */
  pivotRadiusMm?: number;
  /** Optional target path to export on the TARGET layer */
  target?: { points: Array<[number, number]>; closed: boolean } | null;
  /** Optional physical geometry config; when enabled, exports per-layer outlines and true pin holes */
  physical?: SessionPhysical | null;
}

function fmt(n: number): string {
  return Number(n.toFixed(6)).toString();
}

function pushPair(out: string[], code: number, value: string | number): void {
  out.push(String(code), String(value));
}

function addLayer(out: string[], name: string, colorIndex: number): void {
  pushPair(out, 0, 'LAYER');
  pushPair(out, 2, name);
  pushPair(out, 70, 0);
  pushPair(out, 62, colorIndex);
  pushPair(out, 6, 'CONTINUOUS');
}

function addLine(out: string[], layer: string, x1: number, y1: number, x2: number, y2: number): void {
  pushPair(out, 0, 'LINE');
  pushPair(out, 8, layer);
  pushPair(out, 10, fmt(x1));
  pushPair(out, 20, fmt(y1));
  pushPair(out, 30, '0');
  pushPair(out, 11, fmt(x2));
  pushPair(out, 21, fmt(y2));
  pushPair(out, 31, '0');
}

function addCircle(out: string[], layer: string, cx: number, cy: number, r: number): void {
  pushPair(out, 0, 'CIRCLE');
  pushPair(out, 8, layer);
  pushPair(out, 10, fmt(cx));
  pushPair(out, 20, fmt(cy));
  pushPair(out, 30, '0');
  pushPair(out, 40, fmt(r));
}

function addPolyline(
  out: string[],
  layer: string,
  points: Array<[number, number]>,
  closed: boolean,
): void {
  if (points.length < 2) return;
  pushPair(out, 0, 'POLYLINE');
  pushPair(out, 8, layer);
  pushPair(out, 66, 1); // vertices follow
  pushPair(out, 10, '0');
  pushPair(out, 20, '0');
  pushPair(out, 30, '0');
  pushPair(out, 70, closed ? 1 : 0);

  for (const [x, y] of points) {
    pushPair(out, 0, 'VERTEX');
    pushPair(out, 8, layer);
    pushPair(out, 10, fmt(x));
    pushPair(out, 20, fmt(y));
    pushPair(out, 30, '0');
  }

  pushPair(out, 0, 'SEQEND');
  pushPair(out, 8, layer);
}

const LAYER_DXF_COLORS = [8, 5, 3, 6, 4, 2, 1];

/**
 * Export the mechanism and trace curve as AutoCAD R12 ASCII DXF (1 unit = 1 mm).
 * Layers: LINKS (lines), PIVOTS (circles), CURVE (polylines), TARGET (reserved).
 * When physical geometry is enabled, adds LAYER_0..N containing laser-cuttable link outlines
 * and true pin-diameter circles on each stack level.
 */
export function exportMechanismDXF(
  mechanism: MechanismConfig,
  pose: MechanismPose,
  sweep: MechanismSweepResult,
  options: DXFExportOptions = {},
): string {
  const topo = getMechanismTopology(mechanism.type);
  const pivotR = options.pivotRadiusMm ?? 2;
  const physical = options.physical?.enabled ? options.physical : null;
  const outlines = physical ? buildPoseOutlines(mechanism, pose, physical) : [];
  const stackLayers = new Set<number>();
  if (physical) {
    stackLayers.add(physical.groundLayer ?? 0);
    for (const o of outlines) stackLayers.add(o.layer);
  }
  const sortedLayers = [...stackLayers].sort((a, b) => a - b);

  const out: string[] = [];

  // HEADER section (AC1009 = AutoCAD R12)
  pushPair(out, 0, 'SECTION');
  pushPair(out, 2, 'HEADER');
  pushPair(out, 9, '$ACADVER');
  pushPair(out, 1, 'AC1009');
  pushPair(out, 9, '$MEASUREMENT');
  pushPair(out, 70, 1); // metric (mm)
  pushPair(out, 0, 'ENDSEC');

  // TABLES section (LAYER table)
  pushPair(out, 0, 'SECTION');
  pushPair(out, 2, 'TABLES');
  pushPair(out, 0, 'TABLE');
  pushPair(out, 2, 'LAYER');
  pushPair(out, 70, 4 + sortedLayers.length);
  addLayer(out, 'LINKS', 7); // white/black
  addLayer(out, 'PIVOTS', 5); // blue
  addLayer(out, 'CURVE', 1); // red
  addLayer(out, 'TARGET', 3); // green
  for (let i = 0; i < sortedLayers.length; i++) {
    const lvl = sortedLayers[i]!;
    addLayer(out, `LAYER_${lvl}`, LAYER_DXF_COLORS[Math.abs(lvl) % LAYER_DXF_COLORS.length]!);
  }
  pushPair(out, 0, 'ENDTAB');
  pushPair(out, 0, 'ENDSEC');

  // ENTITIES section
  pushPair(out, 0, 'SECTION');
  pushPair(out, 2, 'ENTITIES');

  // 1. LINKS: primary bar edges + ternary triangle edges (deduplicated)
  const emittedEdges = new Set<string>();
  const emitEdge = (j1: string, j2: string) => {
    const key = j1 < j2 ? `${j1}:${j2}` : `${j2}:${j1}`;
    if (emittedEdges.has(key)) return;
    const p1 = pose.joints[j1];
    const p2 = pose.joints[j2];
    if (!p1 || !p2 || !Number.isFinite(p1[0]) || !Number.isFinite(p2[0])) return;
    emittedEdges.add(key);
    addLine(out, 'LINKS', p1[0], p1[1], p2[0], p2[1]);
  };

  for (const link of topo.links) {
    emitEdge(link.j1, link.j2);
  }
  for (const tri of topo.triangles) {
    emitEdge(tri.j1, tri.j2);
    emitEdge(tri.j2, tri.j3);
    emitEdge(tri.j3, tri.j1);
  }

  // 2. PIVOTS: circles at every assembled joint
  for (const jid of topo.allJoints) {
    const pt = pose.joints[jid];
    if (!pt || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) continue;
    const r = physical ? getJointPinRadius(physical, jid) : pivotR;
    addCircle(out, 'PIVOTS', pt[0], pt[1], r);
  }

  // 2b. Physical stack layers: true link outlines + pin-diameter holes per stack level
  if (physical) {
    const emittedPins = new Set<string>();
    for (const outline of outlines) {
      const layerName = `LAYER_${outline.layer}`;
      const poly = sampleOutlinePolygon(outline, 20);
      if (poly.length >= 3) {
        addPolyline(out, layerName, poly, true);
      }
      for (const boss of outline.bosses) {
        const pinKey = `${outline.layer}:${boss.jointId}`;
        if (!emittedPins.has(pinKey)) {
          emittedPins.add(pinKey);
          addCircle(out, layerName, boss.center[0], boss.center[1], boss.pinRadiusMm);
        }
      }
    }

    // Ground pivot bosses & pin holes on groundLayer (when no ground plate covers them)
    const groundLayer = physical.groundLayer ?? 0;
    const groundLayerName = `LAYER_${groundLayer}`;
    const pinSpans = computePinSpans(mechanism.type, physical);
    for (const gj of topo.groundJoints) {
      const pt = pose.joints[gj];
      if (!pt || !Number.isFinite(pt[0])) continue;
      const pinKey = `${groundLayer}:${gj}`;
      if (!emittedPins.has(pinKey) && pinSpans[gj]) {
        emittedPins.add(pinKey);
        addCircle(out, groundLayerName, pt[0], pt[1], getJointPinRadius(physical, gj as MechanismJointId));
      }
    }
  }

  // 3. CURVE: polyline per continuous assembled segment
  const segments: Array<Array<[number, number]>> = [];
  let currentSeg: Array<[number, number]> = [];
  for (let i = 0; i < sweep.sampleCount; i++) {
    if (sweep.assembled[i] === 1) {
      currentSeg.push([sweep.px[i]!, sweep.py[i]!]);
    } else if (currentSeg.length > 0) {
      segments.push(currentSeg);
      currentSeg = [];
    }
  }
  if (currentSeg.length > 0) {
    segments.push(currentSeg);
  }

  const singleClosed = sweep.isClosedCircuit && segments.length === 1;
  for (const seg of segments) {
    addPolyline(out, 'CURVE', seg, singleClosed);
  }

  // 4. TARGET: optional reference/target path
  if (options.target && options.target.points.length >= 2) {
    addPolyline(out, 'TARGET', options.target.points, options.target.closed);
  }

  pushPair(out, 0, 'ENDSEC');
  pushPair(out, 0, 'EOF');

  return out.join('\n') + '\n';
}
