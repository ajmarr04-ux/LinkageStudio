import type { MechanismConfig, Unit } from '../types.js';
import { mmToDisplay, radToDeg } from '../units.js';

export interface NamedParameter {
  name: string;
  value: number;
  unit: string;
  description: string;
}

function roundParam(n: number, decimals: number): number {
  if (!Number.isFinite(n)) return 0;
  return Number(n.toFixed(decimals));
}

/**
 * Extract stable, CAD-friendly named parameters for any mechanism in the session's active units.
 * Names are stable across sessions (e.g. L_crank, O2_x) so parametric CAD templates keep working.
 */
export function getNamedMechanismParameters(
  mechanism: MechanismConfig,
  unit: Unit = 'mm',
): NamedParameter[] {
  const dec = unit === 'in' ? 5 : 4;
  const len = (mm: number) => roundParam(mmToDisplay(mm, unit), dec);
  const p = mechanism.params;
  const d1 = Math.hypot(p.O4[0] - p.O2[0], p.O4[1] - p.O2[1]);

  const rows: NamedParameter[] = [
    { name: 'O2_x', value: len(p.O2[0]), unit, description: 'Ground pivot O2 X coordinate' },
    { name: 'O2_y', value: len(p.O2[1]), unit, description: 'Ground pivot O2 Y coordinate' },
    { name: 'O4_x', value: len(p.O4[0]), unit, description: 'Ground pivot O4 X coordinate' },
    { name: 'O4_y', value: len(p.O4[1]), unit, description: 'Ground pivot O4 Y coordinate' },
    { name: 'L_ground', value: len(d1), unit, description: 'Ground link length |O2O4|' },
    { name: 'L_crank', value: len(p.a), unit, description: 'Crank link length |O2A|' },
    { name: 'L_coupler', value: len(p.b), unit, description: 'Coupler link length |AB|' },
    { name: 'L_rocker', value: len(p.c), unit, description: 'Rocker link length |O4B|' },
  ];

  if (mechanism.type === 'fourbar') {
    rows.push(
      { name: 'P_u', value: len(p.P[0]), unit, description: 'Trace point P local u along A->B' },
      { name: 'P_v', value: len(p.P[1]), unit, description: 'Trace point P local v perp CCW' },
      { name: 'theta0_deg', value: roundParam(radToDeg(p.theta0), 4), unit: 'deg', description: 'Crank phase offset' },
      { name: 'branch_1', value: mechanism.params.branch, unit: '1', description: 'Loop 1 assembly branch (+1 or -1)' },
    );
  } else if (mechanism.type === 'watt2') {
    const wp = mechanism.params;
    const d46 = Math.hypot(wp.O6[0] - wp.O4[0], wp.O6[1] - wp.O4[1]);
    rows.push(
      { name: 'O6_x', value: len(wp.O6[0]), unit, description: 'Ground pivot O6 X coordinate' },
      { name: 'O6_y', value: len(wp.O6[1]), unit, description: 'Ground pivot O6 Y coordinate' },
      { name: 'L_ground2', value: len(d46), unit, description: 'Ground link 2 length |O4O6|' },
      { name: 'E_u', value: len(wp.E[0]), unit, description: 'Ternary rocker pivot E local u along O4->B' },
      { name: 'E_v', value: len(wp.E[1]), unit, description: 'Ternary rocker pivot E local v perp CCW' },
      { name: 'L_coupler2', value: len(wp.e), unit, description: 'Loop 2 coupler length |EF|' },
      { name: 'L_rocker2', value: len(wp.f), unit, description: 'Loop 2 rocker length |O6F|' },
      { name: 'P_u', value: len(wp.P[0]), unit, description: 'Trace point P local u along E->F' },
      { name: 'P_v', value: len(wp.P[1]), unit, description: 'Trace point P local v perp CCW' },
      { name: 'theta0_deg', value: roundParam(radToDeg(wp.theta0), 4), unit: 'deg', description: 'Crank phase offset' },
      { name: 'branch_1', value: wp.branches[0], unit: '1', description: 'Loop 1 assembly branch (+1 or -1)' },
      { name: 'branch_2', value: wp.branches[1], unit: '1', description: 'Loop 2 assembly branch (+1 or -1)' },
    );
  } else {
    const sp = mechanism.params;
    const d46 = Math.hypot(sp.O6[0] - sp.O4[0], sp.O6[1] - sp.O4[1]);
    rows.push(
      { name: 'O6_x', value: len(sp.O6[0]), unit, description: 'Ground pivot O6 X coordinate' },
      { name: 'O6_y', value: len(sp.O6[1]), unit, description: 'Ground pivot O6 Y coordinate' },
      { name: 'L_ground2', value: len(d46), unit, description: 'Ground link 2 length |O4O6|' },
      { name: 'C_u', value: len(sp.C[0]), unit, description: 'Coupler drive pivot C local u along A->B' },
      { name: 'C_v', value: len(sp.C[1]), unit, description: 'Coupler drive pivot C local v perp CCW' },
      { name: 'L_coupler2', value: len(sp.d2), unit, description: 'Loop 2 coupler length |CD|' },
      { name: 'L_rocker2', value: len(sp.f), unit, description: 'Loop 2 rocker length |O6D|' },
      { name: 'P_u', value: len(sp.P[0]), unit, description: 'Trace point P local u along C->D' },
      { name: 'P_v', value: len(sp.P[1]), unit, description: 'Trace point P local v perp CCW' },
      { name: 'theta0_deg', value: roundParam(radToDeg(sp.theta0), 4), unit: 'deg', description: 'Crank phase offset' },
      { name: 'branch_1', value: sp.branches[0], unit: '1', description: 'Loop 1 assembly branch (+1 or -1)' },
      { name: 'branch_2', value: sp.branches[1], unit, description: 'Loop 2 assembly branch (+1 or -1)' },
    );
  }

  return rows;
}

/**
 * Export mechanism parameters as a SolidWorks linked equations plain-text file.
 * Format: `"name" = value` (one per line, in session's active units).
 */
export function exportParametersSolidWorks(
  mechanism: MechanismConfig,
  unit: Unit = 'mm',
): string {
  const params = getNamedMechanismParameters(mechanism, unit);
  const lines = params.map((p) => {
    const unitSuffix = p.unit === 'mm' || p.unit === 'in' || p.unit === 'deg' ? p.unit : '';
    return `"${p.name}" = ${p.value}${unitSuffix} '${p.description}`;
  });
  return lines.join('\n') + '\n';
}

/**
 * Export mechanism parameters as a CAD-neutral CSV with stable parameter names.
 */
export function exportParametersCSV(
  mechanism: MechanismConfig,
  unit: Unit = 'mm',
): string {
  const params = getNamedMechanismParameters(mechanism, unit);
  const lines = ['name,value,unit,description'];
  for (const p of params) {
    const desc = p.description.includes(',') ? `"${p.description}"` : p.description;
    lines.push(`${p.name},${p.value},${p.unit},${desc}`);
  }
  return lines.join('\n') + '\n';
}
