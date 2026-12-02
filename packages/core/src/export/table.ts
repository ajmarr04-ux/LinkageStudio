import type { MechanismConfig, MechanismDiagnostics, Unit } from '../types.js';
import { mmToDisplay, radToDeg } from '../units.js';
import { getNamedMechanismParameters } from './parameters.js';

export type TableFormat = 'markdown' | 'tsv';

function fmtLen(mm: number, unit: Unit): string {
  if (!Number.isFinite(mm)) return '—';
  return `${mmToDisplay(mm, unit).toFixed(unit === 'in' ? 3 : 2)} ${unit}`;
}

const TYPE_LABELS: Record<MechanismConfig['type'], string> = {
  fourbar: '4-Bar',
  watt1: 'Watt I (6-Bar)',
  watt1Ternary: 'Watt I · Ternary Input (6-Bar)',
  watt2: 'Watt II (6-Bar)',
  watt2Ternary: 'Watt II · Ternary Input (6-Bar)',
  stephenson1: 'Stephenson I · Ternary Input (6-Bar)',
  stephenson2A: 'Stephenson II · Ternary Input (6-Bar Triad)',
  stephenson2B: 'Stephenson II · Binary Input (6-Bar Triad)',
  stephenson3: 'Stephenson III (6-Bar)',
  stephenson3B: 'Stephenson III · Path Input (6-Bar Triad)',
  sliderCrank: 'Slider-Crank',
  invertedSliderCrank: 'Inverted Slider-Crank (Whitworth)',
  sixbarSlider: '6-Bar Slider',
  actuatorFourBar: 'Actuator-Driven 4-Bar',
  custom: 'Custom Graph Mechanism',
};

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
  rows.push(['Mechanism', TYPE_LABELS[mechanism.type]]);
  rows.push(['Units', unit]);
  if (diagnostics.solveClass) {
    rows.push(['Solve Class', diagnostics.solveClass]);
  }

  for (const p of getNamedMechanismParameters(mechanism, unit)) {
    const unitSuffix = p.unit === '1' ? '' : ` ${p.unit}`;
    rows.push([`${p.name} (${p.description})`, `${p.value}${unitSuffix}`]);
  }

  if (diagnostics.grashofLoops.length > 0) {
    rows.push(['Loop 1 Grashof', diagnostics.grashof.classification]);
  }
  rows.push([
    diagnostics.inputKind === 'actuator' ? 'Full Stroke Assembled' : 'Full Crank Rotation',
    diagnostics.fullRotation ? 'Yes' : 'No',
  ]);
  for (const ta of diagnostics.transmissionAngles) {
    const minStr = Number.isFinite(ta.min) ? `${radToDeg(ta.min).toFixed(1)}°` : '—';
    const maxStr = Number.isFinite(ta.max) ? `${radToDeg(ta.max).toFixed(1)}°` : '—';
    rows.push([`Transmission μ — ${ta.label}`, `${minStr} .. ${maxStr}`]);
  }
  if (diagnostics.sliderDiagnostics) {
    for (const sd of diagnostics.sliderDiagnostics) {
      rows.push([`Slider ${sd.jointId} Stroke`, fmtLen(sd.strokeMm, unit)]);
      if (sd.timeRatio !== null) {
        rows.push([`Slider ${sd.jointId} Time Ratio`, sd.timeRatio.toFixed(3)]);
      }
      if (Number.isFinite(sd.maxPressureAngleRad)) {
        rows.push([
          `Slider ${sd.jointId} Max Pressure Angle`,
          `${radToDeg(sd.maxPressureAngleRad).toFixed(1)}°`,
        ]);
      }
    }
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
