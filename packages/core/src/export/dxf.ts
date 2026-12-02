import { getMechanismTopology } from '../plan.js';
import type { MechanismConfig, MechanismPose, MechanismSweepResult } from '../types.js';

export interface DXFExportOptions {
  /** Radius of pivot marker circles in mm (default 2) */
  pivotRadiusMm?: number;
  /** Optional target path to export on the TARGET layer */
  target?: { points: Array<[number, number]>; closed: boolean } | null;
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

/**
 * Export the mechanism and trace curve as AutoCAD R12 ASCII DXF (1 unit = 1 mm).
 * Layers: LINKS (lines), PIVOTS (circles), CURVE (polylines), TARGET (reserved).
 */
export function exportMechanismDXF(
  mechanism: MechanismConfig,
  pose: MechanismPose,
  sweep: MechanismSweepResult,
  options: DXFExportOptions = {},
): string {
  const topo = getMechanismTopology(mechanism.type);
  const pivotR = options.pivotRadiusMm ?? 2;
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
  pushPair(out, 70, 4);
  addLayer(out, 'LINKS', 7); // white/black
  addLayer(out, 'PIVOTS', 5); // blue
  addLayer(out, 'CURVE', 1); // red
  addLayer(out, 'TARGET', 3); // green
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
    addCircle(out, 'PIVOTS', pt[0], pt[1], pivotR);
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
