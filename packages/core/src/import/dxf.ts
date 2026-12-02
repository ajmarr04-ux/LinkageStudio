import {
  computePolylineLength,
  dedupePoints,
  defaultTargetPlacement,
  detectClosedPath,
  type TargetPath,
} from '../target.js';
import type { Vec2 } from '../types.js';

export interface DXFPolyline {
  layer: string;
  entityType: 'LWPOLYLINE' | 'POLYLINE' | 'SPLINE' | 'ARC' | 'CIRCLE' | 'LINE';
  points: Vec2[];
  closed: boolean;
}

export interface ParsedDXF {
  layers: string[];
  polylines: DXFPolyline[];
  /** Scale factor to mm detected from $INSUNITS / $MEASUREMENT (defaults to 1 = mm) */
  detectedScaleToMm: number;
}

interface DXFPair {
  code: number;
  value: string;
}

function tokenizeDXF(text: string): DXFPair[] {
  const rawLines = text.split(/\r?\n/u);
  const pairs: DXFPair[] = [];
  for (let i = 0; i + 1 < rawLines.length; i += 2) {
    const code = Number.parseInt(rawLines[i]!.trim(), 10);
    if (!Number.isFinite(code)) continue;
    pairs.push({ code, value: rawLines[i + 1]!.trim() });
  }
  return pairs;
}

/**
 * Sample an arc segment defined by two endpoints and DXF bulge = tan(sweepAngle / 4).
 */
function sampleBulgeSegment(p1: Vec2, p2: Vec2, bulge: number, maxChordDeg = 6): Vec2[] {
  if (Math.abs(bulge) < 1e-6) return [p2];
  const dx = p2[0] - p1[0];
  const dy = p2[1] - p1[1];
  const chord = Math.hypot(dx, dy);
  if (chord < 1e-9) return [p2];

  const theta = 4 * Math.atan(bulge); // signed included angle
  const radius = chord / (2 * Math.sin(Math.abs(theta) / 2));
  const sagittaAngle = Math.PI / 2 - Math.abs(theta) / 2;
  const distToCenter = radius * Math.sin(sagittaAngle);
  const sign = bulge > 0 ? 1 : -1;

  // Midpoint + perpendicular toward center
  const mx = 0.5 * (p1[0] + p2[0]);
  const my = 0.5 * (p1[1] + p2[1]);
  const nx = (-dy / chord) * sign;
  const ny = (dx / chord) * sign;
  const dir = Math.abs(theta) > Math.PI ? -1 : 1;
  const cx = mx + dir * distToCenter * nx;
  const cy = my + dir * distToCenter * ny;

  const startAng = Math.atan2(p1[1] - cy, p1[0] - cx);
  const steps = Math.max(2, Math.ceil((Math.abs(theta) * 180) / (Math.PI * maxChordDeg)));
  const out: Vec2[] = [];
  for (let s = 1; s <= steps; s++) {
    const a = startAng + (theta * s) / steps;
    out.push([cx + radius * Math.cos(a), cy + radius * Math.sin(a)]);
  }
  return out;
}

/**
 * Evaluate a clamped/general B-spline using Cox-de Boor algorithm.
 */
function evaluateBSpline(
  degree: number,
  knots: number[],
  controlPoints: Vec2[],
  samples = 96,
): Vec2[] {
  const n = controlPoints.length;
  if (n < 2) return controlPoints.map((p) => [p[0], p[1]]);
  const p = Math.min(Math.max(1, degree), n - 1);

  // Build uniform clamped knot vector if DXF omitted or mismatched knots
  let U = knots;
  if (U.length !== n + p + 1) {
    U = [];
    for (let i = 0; i <= p; i++) U.push(0);
    const interior = n - p - 1;
    for (let i = 1; i <= interior; i++) U.push(i / (interior + 1));
    for (let i = 0; i <= p; i++) U.push(1);
  }

  const uMin = U[p]!;
  const uMax = U[n]!;
  if (uMax <= uMin) return controlPoints.map((pt) => [pt[0], pt[1]]);

  const evalBasis = (i: number, k: number, u: number): number => {
    if (k === 0) {
      if (u >= U[i]! && u < U[i + 1]!) return 1;
      if (Math.abs(u - uMax) < 1e-12 && U[i]! < uMax && Math.abs(U[i + 1]! - uMax) < 1e-12) {
        return 1;
      }
      return 0;
    }
    const d1 = U[i + k]! - U[i]!;
    const d2 = U[i + k + 1]! - U[i + 1]!;
    const t1 = d1 > 1e-12 ? ((u - U[i]!) / d1) * evalBasis(i, k - 1, u) : 0;
    const t2 = d2 > 1e-12 ? ((U[i + k + 1]! - u) / d2) * evalBasis(i + 1, k - 1, u) : 0;
    return t1 + t2;
  };

  const out: Vec2[] = [];
  for (let s = 0; s <= samples; s++) {
    const u = uMin + ((uMax - uMin) * s) / samples;
    let x = 0;
    let y = 0;
    let wSum = 0;
    for (let i = 0; i < n; i++) {
      const b = evalBasis(i, p, u);
      if (b > 0) {
        x += b * controlPoints[i]![0];
        y += b * controlPoints[i]![1];
        wSum += b;
      }
    }
    if (wSum > 1e-12) {
      out.push([x / wSum, y / wSum]);
    }
  }
  return out;
}

function insunitsToMm(code: number): number {
  switch (code) {
    case 1:
      return 25.4; // inches
    case 2:
      return 304.8; // feet
    case 4:
      return 1; // mm
    case 5:
      return 10; // cm
    case 6:
      return 1000; // m
    default:
      return 1;
  }
}

/**
 * Parse an ASCII DXF file and extract LWPOLYLINE, POLYLINE, SPLINE, ARC, CIRCLE, and LINE entities.
 */
export function parseDXF(text: string): ParsedDXF {
  const pairs = tokenizeDXF(text);
  const polylines: DXFPolyline[] = [];
  let detectedScaleToMm = 1;

  let section = '';
  let headerVar = '';

  let i = 0;
  while (i < pairs.length) {
    const { code, value } = pairs[i]!;
    if (code === 0 && value === 'SECTION') {
      if (i + 1 < pairs.length && pairs[i + 1]!.code === 2) {
        section = pairs[i + 1]!.value.toUpperCase();
        i += 2;
        continue;
      }
    } else if (code === 0 && value === 'ENDSEC') {
      section = '';
      i++;
      continue;
    }

    if (section === 'HEADER') {
      if (code === 9) {
        headerVar = value.toUpperCase();
      } else if (headerVar === '$INSUNITS' && code === 70) {
        detectedScaleToMm = insunitsToMm(Number.parseInt(value, 10));
      } else if (headerVar === '$MEASUREMENT' && code === 70 && detectedScaleToMm === 1) {
        // 0 = English (inches), 1 = Metric (mm)
        if (Number.parseInt(value, 10) === 0) detectedScaleToMm = 25.4;
      }
      i++;
      continue;
    }

    if (section !== 'ENTITIES') {
      i++;
      continue;
    }

    if (code !== 0) {
      i++;
      continue;
    }

    const entityType = value.toUpperCase();

    if (entityType === 'LWPOLYLINE') {
      let layer = '0';
      let closed = false;
      const verts: Array<{ x: number; y: number; bulge: number }> = [];
      let curX: number | null = null;
      let curY: number | null = null;
      let curBulge = 0;

      i++;
      while (i < pairs.length && pairs[i]!.code !== 0) {
        const c = pairs[i]!.code;
        const v = pairs[i]!.value;
        if (c === 8) layer = v;
        else if (c === 70) closed = (Number.parseInt(v, 10) & 1) === 1;
        else if (c === 10) {
          if (curX !== null && curY !== null) {
            verts.push({ x: curX, y: curY, bulge: curBulge });
            curBulge = 0;
          }
          curX = Number.parseFloat(v);
          curY = null;
        } else if (c === 20) {
          curY = Number.parseFloat(v);
        } else if (c === 42) {
          curBulge = Number.parseFloat(v);
        }
        i++;
      }
      if (curX !== null && curY !== null) {
        verts.push({ x: curX, y: curY, bulge: curBulge });
      }

      if (verts.length >= 2) {
        const pts: Vec2[] = [[verts[0]!.x, verts[0]!.y]];
        const segCount = closed ? verts.length : verts.length - 1;
        for (let k = 0; k < segCount; k++) {
          const a = verts[k]!;
          const b = verts[(k + 1) % verts.length]!;
          const seg = sampleBulgeSegment([a.x, a.y], [b.x, b.y], a.bulge);
          pts.push(...seg);
        }
        polylines.push({ layer, entityType: 'LWPOLYLINE', points: pts, closed });
      }
      continue;
    }

    if (entityType === 'POLYLINE') {
      let layer = '0';
      let closed = false;
      i++;
      while (i < pairs.length && pairs[i]!.code !== 0) {
        if (pairs[i]!.code === 8) layer = pairs[i]!.value;
        else if (pairs[i]!.code === 70) closed = (Number.parseInt(pairs[i]!.value, 10) & 1) === 1;
        i++;
      }
      const verts: Array<{ x: number; y: number; bulge: number }> = [];
      while (i < pairs.length) {
        if (pairs[i]!.code === 0 && pairs[i]!.value.toUpperCase() === 'VERTEX') {
          let vx = 0;
          let vy = 0;
          let bulge = 0;
          i++;
          while (i < pairs.length && pairs[i]!.code !== 0) {
            const c = pairs[i]!.code;
            const v = pairs[i]!.value;
            if (c === 10) vx = Number.parseFloat(v);
            else if (c === 20) vy = Number.parseFloat(v);
            else if (c === 42) bulge = Number.parseFloat(v);
            i++;
          }
          verts.push({ x: vx, y: vy, bulge });
        } else if (pairs[i]!.code === 0 && pairs[i]!.value.toUpperCase() === 'SEQEND') {
          i++;
          while (i < pairs.length && pairs[i]!.code !== 0) i++;
          break;
        } else {
          break;
        }
      }
      if (verts.length >= 2) {
        const pts: Vec2[] = [[verts[0]!.x, verts[0]!.y]];
        const segCount = closed ? verts.length : verts.length - 1;
        for (let k = 0; k < segCount; k++) {
          const a = verts[k]!;
          const b = verts[(k + 1) % verts.length]!;
          pts.push(...sampleBulgeSegment([a.x, a.y], [b.x, b.y], a.bulge));
        }
        polylines.push({ layer, entityType: 'POLYLINE', points: pts, closed });
      }
      continue;
    }

    if (entityType === 'SPLINE') {
      let layer = '0';
      let degree = 3;
      let closed = false;
      const knots: number[] = [];
      const ctrl: Vec2[] = [];
      const fit: Vec2[] = [];
      let cx: number | null = null;
      let fx: number | null = null;

      i++;
      while (i < pairs.length && pairs[i]!.code !== 0) {
        const c = pairs[i]!.code;
        const v = pairs[i]!.value;
        if (c === 8) layer = v;
        else if (c === 70) closed = (Number.parseInt(v, 10) & 1) === 1;
        else if (c === 71) degree = Number.parseInt(v, 10);
        else if (c === 40) knots.push(Number.parseFloat(v));
        else if (c === 10) cx = Number.parseFloat(v);
        else if (c === 20 && cx !== null) {
          ctrl.push([cx, Number.parseFloat(v)]);
          cx = null;
        } else if (c === 11) fx = Number.parseFloat(v);
        else if (c === 21 && fx !== null) {
          fit.push([fx, Number.parseFloat(v)]);
          fx = null;
        }
        i++;
      }

      const pts =
        ctrl.length >= 2
          ? evaluateBSpline(degree, knots, ctrl, 96)
          : fit.length >= 2
            ? fit
            : [];
      if (pts.length >= 2) {
        polylines.push({ layer, entityType: 'SPLINE', points: pts, closed: closed || detectClosedPath(pts) });
      }
      continue;
    }

    if (entityType === 'ARC' || entityType === 'CIRCLE') {
      let layer = '0';
      let cx = 0;
      let cy = 0;
      let r = 0;
      let startDeg = 0;
      let endDeg = 360;
      i++;
      while (i < pairs.length && pairs[i]!.code !== 0) {
        const c = pairs[i]!.code;
        const v = pairs[i]!.value;
        if (c === 8) layer = v;
        else if (c === 10) cx = Number.parseFloat(v);
        else if (c === 20) cy = Number.parseFloat(v);
        else if (c === 40) r = Number.parseFloat(v);
        else if (c === 50) startDeg = Number.parseFloat(v);
        else if (c === 51) endDeg = Number.parseFloat(v);
        i++;
      }
      if (r > 1e-9) {
        const isCircle = entityType === 'CIRCLE';
        let sweepDeg = isCircle ? 360 : endDeg - startDeg;
        if (!isCircle && sweepDeg <= 0) sweepDeg += 360;
        const steps = Math.max(8, Math.ceil(sweepDeg / 5));
        const pts: Vec2[] = [];
        const totalSteps = isCircle ? steps : steps + 1;
        for (let s = 0; s < totalSteps; s++) {
          const ang = ((startDeg + (sweepDeg * s) / steps) * Math.PI) / 180;
          pts.push([cx + r * Math.cos(ang), cy + r * Math.sin(ang)]);
        }
        polylines.push({ layer, entityType, points: pts, closed: isCircle });
      }
      continue;
    }

    if (entityType === 'LINE') {
      let layer = '0';
      let x1 = 0;
      let y1 = 0;
      let x2 = 0;
      let y2 = 0;
      i++;
      while (i < pairs.length && pairs[i]!.code !== 0) {
        const c = pairs[i]!.code;
        const v = pairs[i]!.value;
        if (c === 8) layer = v;
        else if (c === 10) x1 = Number.parseFloat(v);
        else if (c === 20) y1 = Number.parseFloat(v);
        else if (c === 11) x2 = Number.parseFloat(v);
        else if (c === 21) y2 = Number.parseFloat(v);
        i++;
      }
      if (Math.hypot(x2 - x1, y2 - y1) > 1e-9) {
        polylines.push({ layer, entityType: 'LINE', points: [[x1, y1], [x2, y2]], closed: false });
      }
      continue;
    }

    // Skip unknown entity
    i++;
  }

  const layerSet = new Set<string>();
  for (const pl of polylines) {
    layerSet.add(pl.layer);
  }

  return {
    layers: Array.from(layerSet),
    polylines,
    detectedScaleToMm,
  };
}

/**
 * Chain connected open polylines (e.g. LINE + ARC segments) on a layer into continuous paths.
 */
function chainPolylines(items: DXFPolyline[], tol = 1e-2): Array<{ points: Vec2[]; closed: boolean }> {
  const closedPaths: Array<{ points: Vec2[]; closed: boolean }> = [];
  const openPaths: Vec2[][] = [];

  for (const item of items) {
    if (item.closed) {
      closedPaths.push({ points: item.points, closed: true });
    } else if (item.points.length >= 2) {
      openPaths.push(item.points.map((p) => [p[0], p[1]]));
    }
  }

  const used = new Uint8Array(openPaths.length);
  const dist = (a: Vec2, b: Vec2) => Math.hypot(a[0] - b[0], a[1] - b[1]);

  for (let i = 0; i < openPaths.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    let chain = [...openPaths[i]!];
    let extended = true;
    while (extended) {
      extended = false;
      const head = chain[0]!;
      const tail = chain[chain.length - 1]!;
      for (let j = 0; j < openPaths.length; j++) {
        if (used[j]) continue;
        const cand = openPaths[j]!;
        const cHead = cand[0]!;
        const cTail = cand[cand.length - 1]!;
        if (dist(tail, cHead) <= tol) {
          chain = chain.concat(cand.slice(1));
          used[j] = 1;
          extended = true;
          break;
        }
        if (dist(tail, cTail) <= tol) {
          chain = chain.concat([...cand].reverse().slice(1));
          used[j] = 1;
          extended = true;
          break;
        }
        if (dist(head, cTail) <= tol) {
          chain = cand.slice(0, -1).concat(chain);
          used[j] = 1;
          extended = true;
          break;
        }
        if (dist(head, cHead) <= tol) {
          chain = [...cand].reverse().slice(0, -1).concat(chain);
          used[j] = 1;
          extended = true;
          break;
        }
      }
    }
    const isClosed = detectClosedPath(chain);
    closedPaths.push({ points: chain, closed: isClosed });
  }

  return closedPaths;
}

export interface DXFImportOptions {
  /** Layer name to import (defaults to 'TARGET' or 'CURVE' if present, else first layer) */
  layer?: string;
  /** Scale factor to convert DXF units to mm (defaults to detectedScaleToMm) */
  scaleToMm?: number;
  /** Override auto open/closed detection */
  closed?: boolean;
}

/**
 * Extract the primary target path from a parsed DXF file on the selected layer.
 */
export function dxfToTarget(parsed: ParsedDXF, options: DXFImportOptions = {}): {
  target: TargetPath;
  layer: string;
} {
  if (parsed.polylines.length === 0) {
    throw new Error('DXF contains no supported path entities (LWPOLYLINE, POLYLINE, SPLINE, ARC, LINE)');
  }

  const preferredLayer =
    options.layer ??
    parsed.layers.find((l) => l.toUpperCase() === 'TARGET') ??
    parsed.layers.find((l) => l.toUpperCase() === 'CURVE') ??
    parsed.layers[0]!;

  const onLayer = parsed.polylines.filter((p) => p.layer === preferredLayer);
  if (onLayer.length === 0) {
    throw new Error(`No path entities found on layer "${preferredLayer}"`);
  }

  const chained = chainPolylines(onLayer);
  // Pick the longest path on the layer
  chained.sort(
    (a, b) => computePolylineLength(b.points, b.closed) - computePolylineLength(a.points, a.closed),
  );
  const chosen = chained[0]!;
  const scale = options.scaleToMm ?? parsed.detectedScaleToMm;
  const scaled: Vec2[] = dedupePoints(chosen.points.map(([x, y]) => [x * scale, y * scale]));
  if (scaled.length < 2) {
    throw new Error(`Selected DXF layer "${preferredLayer}" has fewer than 2 distinct points`);
  }

  const closed = options.closed ?? chosen.closed;

  return {
    layer: preferredLayer,
    target: {
      closed,
      source: 'dxf',
      points: scaled,
      timing: [],
      precision: [],
      placement: defaultTargetPlacement(),
    },
  };
}
