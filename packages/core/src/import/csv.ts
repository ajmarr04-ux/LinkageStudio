import {
  dedupePoints,
  defaultTargetPlacement,
  detectClosedPath,
  type TargetPath,
  type TargetTimingMark,
} from '../target.js';
import type { Unit, Vec2 } from '../types.js';
import { MM_PER_INCH } from '../units.js';

export interface CSVImportOptions {
  /** Input unit (default 'mm') */
  unit?: Unit;
  /** Override auto open/closed detection */
  closed?: boolean;
}

export interface CSVImportResult {
  target: TargetPath;
  hasTiming: boolean;
  pointCount: number;
}

/**
 * Parse CSV (columns x, y, optional theta in degrees) into a TargetPath in mm.
 * Accepts comma, semicolon, or tab/whitespace delimiters and optional header row.
 */
export function parseCSVTarget(text: string, options: CSVImportOptions = {}): CSVImportResult {
  const scale = options.unit === 'in' ? MM_PER_INCH : 1;
  const lines = text
    .split(/\r?\n/u)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#'));

  if (lines.length === 0) {
    throw new Error('CSV input is empty');
  }

  let xCol = 0;
  let yCol = 1;
  let thetaCol = -1;
  let startRow = 0;

  const splitRow = (line: string): string[] => {
    if (line.includes(',')) return line.split(',').map((s) => s.trim());
    if (line.includes(';')) return line.split(';').map((s) => s.trim());
    return line.split(/\s+/u).map((s) => s.trim());
  };

  // Detect header row if first two columns are not finite numbers
  const firstCols = splitRow(lines[0]!);
  if (firstCols.length >= 2 && (Number.isNaN(Number(firstCols[0])) || Number.isNaN(Number(firstCols[1])))) {
    startRow = 1;
    const lower = firstCols.map((c) => c.toLowerCase().replace(/[^a-z0-9_]/gu, ''));
    const xi = lower.findIndex((c) => c === 'x' || c === 'px' || c === 'xmm');
    const yi = lower.findIndex((c) => c === 'y' || c === 'py' || c === 'ymm');
    const ti = lower.findIndex((c) => c === 'theta' || c === 'angle' || c === 'thetadeg' || c === 'crank');
    if (xi >= 0) xCol = xi;
    if (yi >= 0) yCol = yi;
    if (ti >= 0) thetaCol = ti;
  } else if (firstCols.length >= 3 && !Number.isNaN(Number(firstCols[2]))) {
    thetaCol = 2;
  }

  const rawPoints: Vec2[] = [];
  const timing: TargetTimingMark[] = [];

  for (let i = startRow; i < lines.length; i++) {
    const cols = splitRow(lines[i]!);
    if (cols.length <= Math.max(xCol, yCol)) continue;
    const x = Number(cols[xCol]);
    const y = Number(cols[yCol]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;

    const ptIndex = rawPoints.length;
    rawPoints.push([x * scale, y * scale]);

    if (thetaCol >= 0 && cols[thetaCol] !== undefined && cols[thetaCol] !== '') {
      const th = Number(cols[thetaCol]);
      if (Number.isFinite(th)) {
        timing.push({ index: ptIndex, theta: th });
      }
    }
  }

  if (rawPoints.length < 2) {
    throw new Error('CSV must contain at least 2 valid (x, y) rows');
  }

  // If timing is present, keep points aligned with indices; otherwise dedupe
  const points = timing.length > 0 ? rawPoints : dedupePoints(rawPoints);
  if (points.length < 2) {
    throw new Error('CSV must contain at least 2 distinct points');
  }

  const closed = options.closed ?? detectClosedPath(points);

  return {
    target: {
      closed,
      source: 'csv',
      points,
      timing,
      precision: [],
      placement: defaultTargetPlacement(),
    },
    hasTiming: timing.length > 0,
    pointCount: points.length,
  };
}

/**
 * Parse JSON target path. Accepts:
 * - Array of [x, y] pairs
 * - Array of {x, y, theta?} objects
 * - Object with { points: [...], closed?: boolean, timing?: [...] }
 */
export function parseJSONTarget(text: string, options: CSVImportOptions = {}): CSVImportResult {
  const scale = options.unit === 'in' ? MM_PER_INCH : 1;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('Invalid JSON syntax');
  }

  let rawList: unknown[];
  let closedHint: boolean | undefined = options.closed;
  let timing: TargetTimingMark[] = [];

  if (Array.isArray(parsed)) {
    rawList = parsed;
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    if (Array.isArray(obj['points'])) {
      rawList = obj['points'];
      if (typeof obj['closed'] === 'boolean' && closedHint === undefined) {
        closedHint = obj['closed'];
      }
      if (Array.isArray(obj['timing'])) {
        timing = obj['timing']
          .filter(
            (t): t is { index: number; theta: number } =>
              !!t &&
              typeof t === 'object' &&
              typeof (t as Record<string, unknown>)['index'] === 'number' &&
              typeof (t as Record<string, unknown>)['theta'] === 'number',
          )
          .map((t) => ({ index: t.index, theta: t.theta }));
      }
    } else if (obj['target'] && typeof obj['target'] === 'object') {
      // Allow importing target directly from a saved Linkage Studio session JSON
      const tObj = obj['target'] as Record<string, unknown>;
      if (!Array.isArray(tObj['points'])) {
        throw new Error('JSON target object is missing a points array');
      }
      rawList = tObj['points'];
      if (typeof tObj['closed'] === 'boolean' && closedHint === undefined) {
        closedHint = tObj['closed'];
      }
    } else {
      throw new Error('JSON must be an array of points or an object with a points array');
    }
  } else {
    throw new Error('JSON must be an array or object');
  }

  const points: Vec2[] = [];
  for (const item of rawList) {
    if (Array.isArray(item) && item.length >= 2) {
      const x = Number(item[0]);
      const y = Number(item[1]);
      if (Number.isFinite(x) && Number.isFinite(y)) {
        points.push([x * scale, y * scale]);
      }
    } else if (item && typeof item === 'object') {
      const rec = item as Record<string, unknown>;
      const x = Number(rec['x']);
      const y = Number(rec['y']);
      if (Number.isFinite(x) && Number.isFinite(y)) {
        const idx = points.length;
        points.push([x * scale, y * scale]);
        if (typeof rec['theta'] === 'number' && Number.isFinite(rec['theta'])) {
          timing.push({ index: idx, theta: rec['theta'] });
        }
      }
    }
  }

  if (points.length < 2) {
    throw new Error('JSON must contain at least 2 valid points');
  }

  const finalPoints = timing.length > 0 ? points : dedupePoints(points);
  const closed = closedHint ?? detectClosedPath(finalPoints);

  return {
    target: {
      closed,
      source: 'json',
      points: finalPoints,
      timing,
      precision: [],
      placement: defaultTargetPlacement(),
    },
    hasTiming: timing.length > 0,
    pointCount: finalPoints.length,
  };
}
