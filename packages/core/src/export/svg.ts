import { getMechanismTopology } from '../plan.js';
import type {
  Bounds2D,
  MechanismConfig,
  MechanismPose,
  MechanismSweepResult,
} from '../types.js';

export interface SVGExportOptions {
  includeFootprint?: boolean;
  includeLabels?: boolean;
  footprint?: Bounds2D | null;
  marginMm?: number;
}

function fmt(n: number): string {
  return Number(n.toFixed(4)).toString();
}

function escapeXml(s: string): string {
  return s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/**
 * Export the mechanism at its current pose and its trace curve as an engineering SVG in true mm.
 * World coordinates (+x right, +y up) are mapped cleanly to SVG (+x right, +y down).
 */
export function exportMechanismSVG(
  mechanism: MechanismConfig,
  pose: MechanismPose,
  sweep: MechanismSweepResult,
  options: SVGExportOptions = {},
): string {
  const topo = getMechanismTopology(mechanism.type);
  const margin = options.marginMm ?? 15;
  const includeLabels = options.includeLabels ?? true;

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  const expand = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };

  for (const pt of Object.values(pose.joints)) {
    expand(pt[0], pt[1]);
  }
  for (let i = 0; i < sweep.sampleCount; i++) {
    if (sweep.assembled[i] === 1) {
      expand(sweep.px[i]!, sweep.py[i]!);
    }
  }
  if (options.footprint) {
    expand(options.footprint.minX, options.footprint.minY);
    expand(options.footprint.maxX, options.footprint.maxY);
  }

  if (!Number.isFinite(minX)) {
    minX = -50;
    maxX = 150;
    minY = -50;
    maxY = 100;
  }

  const vbX = minX - margin;
  const vbY = -(maxY + margin);
  const vbW = Math.max(20, maxX - minX + 2 * margin);
  const vbH = Math.max(20, maxY - minY + 2 * margin);
  const strokeUnit = Math.max(0.4, Math.min(2.0, Math.max(vbW, vbH) / 220));
  const pinR = strokeUnit * 2.1;
  const fontSize = strokeUnit * 5.2;

  const lines: string[] = [];
  lines.push(`<?xml version="1.0" encoding="UTF-8"?>`);
  lines.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(vbW)}mm" height="${fmt(vbH)}mm" viewBox="${fmt(vbX)} ${fmt(vbY)} ${fmt(vbW)} ${fmt(vbH)}">`,
  );
  lines.push(`  <title>Linkage Studio — ${escapeXml(mechanism.type)}</title>`);
  lines.push(
    `  <rect x="${fmt(vbX)}" y="${fmt(vbY)}" width="${fmt(vbW)}" height="${fmt(vbH)}" fill="#ffffff" />`,
  );

  // Footprint
  if (options.includeFootprint && options.footprint) {
    const fp = options.footprint;
    lines.push(`  <g id="footprint" fill="none" stroke="#64748b" stroke-width="${fmt(strokeUnit * 0.7)}" stroke-dasharray="${fmt(strokeUnit * 3)} ${fmt(strokeUnit * 2)}">`);
    lines.push(
      `    <rect x="${fmt(fp.minX)}" y="${fmt(-fp.maxY)}" width="${fmt(fp.width)}" height="${fmt(fp.height)}" />`,
    );
    lines.push(`  </g>`);
  }

  // Coupler curve (split across unassembled breaks)
  const curvePaths: string[] = [];
  let currentPath: string[] = [];
  let firstValid: [number, number] | null = null;
  for (let i = 0; i < sweep.sampleCount; i++) {
    if (sweep.assembled[i] === 1) {
      const x = sweep.px[i]!;
      const y = -sweep.py[i]!;
      if (currentPath.length === 0) {
        currentPath.push(`M ${fmt(x)} ${fmt(y)}`);
        if (!firstValid) firstValid = [x, y];
      } else {
        currentPath.push(`L ${fmt(x)} ${fmt(y)}`);
      }
    } else if (currentPath.length > 0) {
      curvePaths.push(currentPath.join(' '));
      currentPath = [];
    }
  }
  if (currentPath.length > 0) {
    if (sweep.isClosedCircuit && firstValid && curvePaths.length === 0) {
      currentPath.push('Z');
    }
    curvePaths.push(currentPath.join(' '));
  }

  lines.push(
    `  <g id="curve" fill="none" stroke="#d94626" stroke-width="${fmt(strokeUnit * 1.4)}" stroke-linecap="round" stroke-linejoin="round">`,
  );
  for (const d of curvePaths) {
    lines.push(`    <path d="${d}" />`);
  }
  lines.push(`  </g>`);

  // Rigid triangles
  const triColors: Record<string, { fill: string; stroke: string }> = {
    coupler1: { fill: 'rgba(29, 78, 216, 0.10)', stroke: '#334155' },
    rocker1: { fill: 'rgba(15, 118, 110, 0.10)', stroke: '#0f766e' },
    coupler2: { fill: 'rgba(124, 58, 237, 0.10)', stroke: '#6d28d9' },
  };
  lines.push(`  <g id="ternary-links" stroke-width="${fmt(strokeUnit * 0.9)}" stroke-linejoin="round">`);
  for (const tri of topo.triangles) {
    const p1 = pose.joints[tri.j1];
    const p2 = pose.joints[tri.j2];
    const p3 = pose.joints[tri.j3];
    if (
      p1 &&
      p2 &&
      p3 &&
      Number.isFinite(p1[0]) &&
      Number.isFinite(p2[0]) &&
      Number.isFinite(p3[0])
    ) {
      const style = triColors[tri.group] ?? triColors['coupler1']!;
      lines.push(
        `    <polygon points="${fmt(p1[0])},${fmt(-p1[1])} ${fmt(p2[0])},${fmt(-p2[1])} ${fmt(p3[0])},${fmt(-p3[1])}" fill="${style.fill}" stroke="${style.stroke}" />`,
      );
    }
  }
  lines.push(`  </g>`);

  // Primary links
  const linkColors: Record<string, { stroke: string; dash?: string; width: number }> = {
    ground: { stroke: '#64748b', dash: `${fmt(strokeUnit * 3)} ${fmt(strokeUnit * 2)}`, width: 0.9 },
    crank: { stroke: '#1d4ed8', width: 2.0 },
    coupler1: { stroke: '#334155', width: 1.8 },
    rocker1: { stroke: '#0f766e', width: 2.0 },
    coupler2: { stroke: '#6d28d9', width: 1.8 },
    rocker2: { stroke: '#b45309', width: 2.0 },
  };
  lines.push(`  <g id="links" stroke-linecap="round">`);
  for (const link of topo.links) {
    const p1 = pose.joints[link.j1];
    const p2 = pose.joints[link.j2];
    if (!p1 || !p2 || !Number.isFinite(p1[0]) || !Number.isFinite(p2[0])) continue;
    const style = linkColors[link.group] ?? linkColors['coupler1']!;
    const dashAttr = style.dash ? ` stroke-dasharray="${style.dash}"` : '';
    lines.push(
      `    <line x1="${fmt(p1[0])}" y1="${fmt(-p1[1])}" x2="${fmt(p2[0])}" y2="${fmt(-p2[1])}" stroke="${style.stroke}" stroke-width="${fmt(strokeUnit * style.width)}"${dashAttr} />`,
    );
  }
  lines.push(`  </g>`);

  // Pivots & joints
  lines.push(`  <g id="pivots">`);
  for (const jid of topo.allJoints) {
    const pt = pose.joints[jid];
    if (!pt || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) continue;
    const isTrace = jid === 'P';
    const fill = isTrace ? '#d94626' : '#ffffff';
    const stroke = isTrace ? '#ffffff' : '#1e293b';
    lines.push(
      `    <circle cx="${fmt(pt[0])}" cy="${fmt(-pt[1])}" r="${fmt(pinR)}" fill="${fill}" stroke="${stroke}" stroke-width="${fmt(strokeUnit)}" />`,
    );
    if (includeLabels) {
      lines.push(
        `    <text x="${fmt(pt[0] + pinR * 1.4)}" y="${fmt(-pt[1] - pinR * 1.1)}" font-family="sans-serif" font-size="${fmt(fontSize)}" font-weight="600" fill="${isTrace ? '#d94626' : '#0f172a'}">${escapeXml(jid)}</text>`,
      );
    }
  }
  lines.push(`  </g>`);

  lines.push(`</svg>`);
  return lines.join('\n') + '\n';
}
