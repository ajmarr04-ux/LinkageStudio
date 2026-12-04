import {
  dedupePoints,
  defaultTargetPlacement,
  detectClosedPath,
  type TargetPath,
  type Vec2,
} from '@linkage-studio/core';

export interface SVGPathSummary {
  index: number;
  id: string;
  label: string;
  lengthUnits: number;
}

export interface ParsedSVGDocument {
  svgText: string;
  paths: SVGPathSummary[];
  /** Default mm-per-SVG-unit inferred from width/height mm/in attributes and viewBox */
  defaultMmPerUnit: number;
}

function parseLengthToMm(attr: string | null): number | null {
  if (!attr) return null;
  const m = attr.trim().match(/^([+-]?\d*\.?\d+(?:e[+-]?\d+)?)\s*(mm|cm|in|px|pt)?$/iu);
  if (!m) return null;
  const val = Number.parseFloat(m[1]!);
  if (!Number.isFinite(val) || val <= 0) return null;
  const unit = (m[2] ?? 'px').toLowerCase();
  if (unit === 'mm') return val;
  if (unit === 'cm') return val * 10;
  if (unit === 'in') return val * 25.4;
  if (unit === 'pt') return (val * 25.4) / 72;
  // CSS px = 96 dpi
  return (val * 25.4) / 96;
}

function mountHiddenSvg(svgText: string): {
  container: HTMLDivElement;
  svg: SVGSVGElement;
  cleanup: () => void;
} {
  // Ensure default SVG namespace so <path> elements instantiate as SVGPathElement with getTotalLength()
  const normalizedSvg = /<svg\b[^>]*\bxmlns\s*=/iu.test(svgText)
    ? svgText
    : svgText.replace(/<svg\b/iu, '<svg xmlns="http://www.w3.org/2000/svg"');

  const parser = new DOMParser();
  const doc = parser.parseFromString(normalizedSvg, 'image/svg+xml');
  const parseErr = doc.querySelector('parsererror');
  if (parseErr) {
    throw new Error('Invalid SVG XML');
  }
  const svgEl = doc.querySelector('svg');
  if (!svgEl) {
    throw new Error('No <svg> root element found');
  }

  // Strip executable content before mounting into the live document
  for (const el of Array.from(svgEl.querySelectorAll('script, foreignObject'))) {
    el.remove();
  }
  for (const el of [svgEl, ...Array.from(svgEl.querySelectorAll('*'))]) {
    for (const attr of Array.from(el.attributes)) {
      if (attr.name.toLowerCase().startsWith('on')) {
        el.removeAttribute(attr.name);
      }
    }
  }

  const container = document.createElement('div');
  container.style.position = 'fixed';
  container.style.left = '-99999px';
  container.style.top = '-99999px';
  container.style.width = '0';
  container.style.height = '0';
  container.style.overflow = 'hidden';
  container.style.visibility = 'hidden';

  const imported = document.importNode(svgEl, true) as unknown as SVGSVGElement;
  container.appendChild(imported);
  document.body.appendChild(container);

  return {
    container,
    svg: imported,
    cleanup: () => {
      container.remove();
    },
  };
}

/**
 * Inspect an SVG file and list all <path> elements along with inferred mm-per-unit scale.
 */
export function inspectSVGPaths(svgText: string): ParsedSVGDocument {
  const { svg, cleanup } = mountHiddenSvg(svgText);
  try {
    let defaultMmPerUnit = 1;
    const vbAttr = svg.getAttribute('viewBox');
    const widthMm = parseLengthToMm(svg.getAttribute('width'));
    if (vbAttr && widthMm !== null) {
      const parts = vbAttr.trim().split(/[\s,]+/u).map(Number);
      if (parts.length === 4 && Number.isFinite(parts[2]) && parts[2]! > 0) {
        defaultMmPerUnit = widthMm / parts[2]!;
      }
    }

    const pathEls = Array.from(svg.querySelectorAll('path'));
    if (pathEls.length === 0) {
      throw new Error('SVG contains no <path> elements');
    }

    const paths: SVGPathSummary[] = pathEls.map((el, idx) => {
      const id = el.getAttribute('id') || `path-${idx + 1}`;
      const len = typeof el.getTotalLength === 'function' ? el.getTotalLength() : 0;
      return {
        index: idx,
        id,
        label: el.getAttribute('id') ? `#${id} (${len.toFixed(1)} u)` : `Path ${idx + 1} (${len.toFixed(1)} u)`,
        lengthUnits: len,
      };
    });

    return { svgText, paths, defaultMmPerUnit };
  } finally {
    cleanup();
  }
}

/**
 * Sample a chosen <path> from an SVG document using native getTotalLength / getPointAtLength,
 * transforming coordinates via its CTM and flipping SVG +y down -> world +y up in mm.
 */
export function importSVGPathAsTarget(
  svgText: string,
  pathIndex = 0,
  mmPerUnit = 1,
  samples = 192,
  closedOverride?: boolean,
): TargetPath {
  const { svg, cleanup } = mountHiddenSvg(svgText);
  try {
    const pathEls = Array.from(svg.querySelectorAll('path'));
    const pathEl = pathEls[pathIndex];
    if (!pathEl) {
      throw new Error(`SVG path index ${pathIndex} not found`);
    }

    if (typeof pathEl.getTotalLength !== 'function') {
      throw new Error('SVG path element is invalid or missing SVG namespace');
    }

    const totalLen = pathEl.getTotalLength();
    if (!Number.isFinite(totalLen) || totalLen <= 1e-6) {
      throw new Error('Selected SVG path has zero length');
    }

    // Transform from path local coords into root <svg> user space
    const rootCtm = typeof svg.getCTM === 'function' ? svg.getCTM() : null;
    const pathCtm = typeof pathEl.getCTM === 'function' ? pathEl.getCTM() : null;
    let relMatrix: DOMMatrix | null = null;
    if (rootCtm && pathCtm) {
      try {
        relMatrix = rootCtm.inverse().multiply(pathCtm);
      } catch {
        relMatrix = null;
      }
    }

    const rawPts: Vec2[] = [];
    for (let i = 0; i <= samples; i++) {
      const pt = pathEl.getPointAtLength((totalLen * i) / samples);
      let x = pt.x;
      let y = pt.y;
      if (relMatrix) {
        const tx = relMatrix.a * x + relMatrix.c * y + relMatrix.e;
        const ty = relMatrix.b * x + relMatrix.d * y + relMatrix.f;
        x = tx;
        y = ty;
      }
      // SVG +y is down; Linkage Studio world +y is up
      rawPts.push([x * mmPerUnit, -y * mmPerUnit]);
    }

    const points = dedupePoints(rawPts);
    if (points.length < 2) {
      throw new Error('SVG path produced fewer than 2 distinct points');
    }

    // Center near origin around (40, 40) if SVG coordinates are far away? Keep exact SVG coordinates
    // so CAD/SVG dimensions stay true; user can drag or click Fit View.
    const dAttr = pathEl.getAttribute('d') ?? '';
    const hasCloseCmd = /[zZ]\s*$/u.test(dAttr.trim());
    const closed = closedOverride ?? (hasCloseCmd || detectClosedPath(points));

    return {
      closed,
      source: 'svg',
      points,
      timing: [],
      precision: [],
      placement: defaultTargetPlacement(),
    };
  } finally {
    cleanup();
  }
}
