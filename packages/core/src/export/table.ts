import type { MechanismConfig, MechanismDiagnostics, Unit } from '../types.js';
import { mmToDisplay, radToDeg } from '../units.js';

export type TableFormat = 'markdown' | 'tsv';

function fmtLen(mm: number, unit: Unit): string {
  if (!Number.isFinite(mm)) return '—';
  return `${mmToDisplay(mm, unit).toFixed(unit === 'in' ? 3 : 2)} ${unit}`;
}

function fmtVec(v: [number, number], unit: Unit): string {
  const d = unit === 'in' ? 3 : 2;
  return `(${mmToDisplay(v[0], unit).toFixed(d)}, ${mmToDisplay(v[1], unit).toFixed(d)}) ${unit}`;
}

/**
 * Export mechanism parameters and key diagnostics as a Markdown or TSV table for reports/spreadsheets.
 */
export function exportParameterTable(
  mechanism: MechanismConfig,
  diagnostics: MechanismDiagnostics,
  unit: Unit = 'mm',
  format: TableFormat = 'markdown',
): string {
  const rows: Array<[string, string]> = [];
  const typeLabel =
    mechanism.type === 'fourbar'
      ? '4-Bar'
      : mechanism.type === 'watt2'
        ? 'Watt II (6-Bar)'
        : 'Stephenson III (6-Bar)';

  rows.push(['Mechanism', typeLabel]);
  rows.push(['Units', unit]);

  const p = mechanism.params;
  const d1 = Math.hypot(p.O4[0] - p.O2[0], p.O4[1] - p.O2[1]);
  rows.push(['Ground O2', fmtVec(p.O2, unit)]);
  rows.push(['Ground O4', fmtVec(p.O4, unit)]);
  if (mechanism.type !== 'fourbar') {
    rows.push(['Ground O6', fmtVec(mechanism.params.O6, unit)]);
  }
  rows.push(['Ground d (|O2O4|)', fmtLen(d1, unit)]);
  rows.push(['Crank a (|O2A|)', fmtLen(p.a, unit)]);
  rows.push(['Coupler b (|AB|)', fmtLen(p.b, unit)]);
  rows.push(['Rocker c (|O4B|)', fmtLen(p.c, unit)]);

  if (mechanism.type === 'watt2') {
    rows.push(['Rocker Pivot E (u,v)', fmtVec(mechanism.params.E, unit)]);
    rows.push(['Coupler 2 e (|EF|)', fmtLen(mechanism.params.e, unit)]);
    rows.push(['Rocker 2 f (|FO6|)', fmtLen(mechanism.params.f, unit)]);
    rows.push(['Trace Point P (u,v)', fmtVec(mechanism.params.P, unit)]);
    rows.push(['Branches (σ1, σ2)', `${mechanism.params.branches[0]}, ${mechanism.params.branches[1]}`]);
  } else if (mechanism.type === 'stephenson3') {
    rows.push(['Coupler Pivot C (u,v)', fmtVec(mechanism.params.C, unit)]);
    rows.push(['Coupler 2 d2 (|CD|)', fmtLen(mechanism.params.d2, unit)]);
    rows.push(['Rocker 2 f (|DO6|)', fmtLen(mechanism.params.f, unit)]);
    rows.push(['Trace Point P (u,v)', fmtVec(mechanism.params.P, unit)]);
    rows.push(['Branches (σ1, σ2)', `${mechanism.params.branches[0]}, ${mechanism.params.branches[1]}`]);
  } else {
    rows.push(['Trace Point P (u,v)', fmtVec(mechanism.params.P, unit)]);
    rows.push(['Branch (σ1)', `${mechanism.params.branch}`]);
  }

  rows.push(['Loop 1 Grashof', diagnostics.grashof.classification]);
  rows.push(['Full Crank Rotation', diagnostics.fullRotation ? 'Yes' : 'No']);
  for (const ta of diagnostics.transmissionAngles) {
    const minStr = Number.isFinite(ta.min) ? `${radToDeg(ta.min).toFixed(1)}°` : '—';
    const maxStr = Number.isFinite(ta.max) ? `${radToDeg(ta.max).toFixed(1)}°` : '—';
    rows.push([`Transmission μ — ${ta.label}`, `${minStr} .. ${maxStr}`]);
  }
  rows.push(['Curve Arc Length', fmtLen(diagnostics.curveStats.arcLength, unit)]);
  if (diagnostics.footprint) {
    rows.push([
      'Footprint (W × H)',
      `${fmtLen(diagnostics.footprint.width, unit)} × ${fmtLen(diagnostics.footprint.height, unit)}`,
    ]);
  }

  if (format === 'tsv') {
    return ['Parameter\tValue', ...rows.map(([k, v]) => `${k}\t${v}`)].join('\n') + '\n';
  }

  return (
    [
      '| Parameter | Value |',
      '| --- | --- |',
      ...rows.map(([k, v]) => `| ${k} | ${v} |`),
    ].join('\n') + '\n'
  );
}
