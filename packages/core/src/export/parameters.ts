import { getLinkBarWidth, getLinkLayer, getLinkThickness } from '../physical.js';
import { getTopologyForMechanism } from '../plan.js';
import type { MechanismConfig, MovingLinkId, SessionPhysical, Unit } from '../types.js';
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
  physical?: SessionPhysical | null,
): NamedParameter[] {
  const dec = unit === 'in' ? 5 : 4;
  const len = (mm: number) => roundParam(mmToDisplay(mm, unit), dec);
  const rows: NamedParameter[] = [];

  if (mechanism.type === 'fourbar') {
    const p = mechanism.params;
    const d1 = Math.hypot(p.O4[0] - p.O2[0], p.O4[1] - p.O2[1]);
    rows.push(
      { name: 'O2_x', value: len(p.O2[0]), unit, description: 'Ground pivot O2 X coordinate' },
      { name: 'O2_y', value: len(p.O2[1]), unit, description: 'Ground pivot O2 Y coordinate' },
      { name: 'O4_x', value: len(p.O4[0]), unit, description: 'Ground pivot O4 X coordinate' },
      { name: 'O4_y', value: len(p.O4[1]), unit, description: 'Ground pivot O4 Y coordinate' },
      { name: 'L_ground', value: len(d1), unit, description: 'Ground link length |O2O4|' },
      { name: 'L_crank', value: len(p.a), unit, description: 'Crank link length |O2A|' },
      { name: 'L_coupler', value: len(p.b), unit, description: 'Coupler link length |AB|' },
      { name: 'L_rocker', value: len(p.c), unit, description: 'Rocker link length |O4B|' },
      { name: 'P_u', value: len(p.P[0]), unit, description: 'Trace point P local u along A->B' },
      { name: 'P_v', value: len(p.P[1]), unit, description: 'Trace point P local v perp CCW' },
      { name: 'theta0_deg', value: roundParam(radToDeg(p.theta0), 4), unit: 'deg', description: 'Crank phase offset' },
      { name: 'branch_1', value: p.branch, unit: '1', description: 'Loop 1 assembly branch (+1 or -1)' },
    );
  } else if (mechanism.type === 'watt1') {
    const p = mechanism.params;
    const d1 = Math.hypot(p.O4[0] - p.O2[0], p.O4[1] - p.O2[1]);
    rows.push(
      { name: 'O2_x', value: len(p.O2[0]), unit, description: 'Ground pivot O2 X coordinate' },
      { name: 'O2_y', value: len(p.O2[1]), unit, description: 'Ground pivot O2 Y coordinate' },
      { name: 'O4_x', value: len(p.O4[0]), unit, description: 'Ground pivot O4 X coordinate' },
      { name: 'O4_y', value: len(p.O4[1]), unit, description: 'Ground pivot O4 Y coordinate' },
      { name: 'L_ground', value: len(d1), unit, description: 'Ground link length |O2O4|' },
      { name: 'L_crank', value: len(p.a), unit, description: 'Crank link length |O2A|' },
      { name: 'L_coupler', value: len(p.b), unit, description: 'Coupler link length |AB|' },
      { name: 'L_rocker', value: len(p.c), unit, description: 'Rocker link length |O4B|' },
      { name: 'C_u', value: len(p.C[0]), unit, description: 'Ternary coupler pivot C local u along A->B' },
      { name: 'C_v', value: len(p.C[1]), unit, description: 'Ternary coupler pivot C local v perp CCW' },
      { name: 'E_u', value: len(p.E[0]), unit, description: 'Ternary rocker pivot E local u along O4->B' },
      { name: 'E_v', value: len(p.E[1]), unit, description: 'Ternary rocker pivot E local v perp CCW' },
      { name: 'L_coupler2', value: len(p.e), unit, description: 'Loop 2 coupler length |CF|' },
      { name: 'L_rocker2', value: len(p.f), unit, description: 'Loop 2 link length |EF|' },
      { name: 'P_u', value: len(p.P[0]), unit, description: 'Trace point P local u along C->F' },
      { name: 'P_v', value: len(p.P[1]), unit, description: 'Trace point P local v perp CCW' },
      { name: 'theta0_deg', value: roundParam(radToDeg(p.theta0), 4), unit: 'deg', description: 'Crank phase offset' },
      { name: 'branch_1', value: p.branches[0], unit: '1', description: 'Loop 1 assembly branch (+1 or -1)' },
      { name: 'branch_2', value: p.branches[1], unit: '1', description: 'Loop 2 assembly branch (+1 or -1)' },
    );
  } else if (mechanism.type === 'watt2') {
    const wp = mechanism.params;
    const d1 = Math.hypot(wp.O4[0] - wp.O2[0], wp.O4[1] - wp.O2[1]);
    const d46 = Math.hypot(wp.O6[0] - wp.O4[0], wp.O6[1] - wp.O4[1]);
    rows.push(
      { name: 'O2_x', value: len(wp.O2[0]), unit, description: 'Ground pivot O2 X coordinate' },
      { name: 'O2_y', value: len(wp.O2[1]), unit, description: 'Ground pivot O2 Y coordinate' },
      { name: 'O4_x', value: len(wp.O4[0]), unit, description: 'Ground pivot O4 X coordinate' },
      { name: 'O4_y', value: len(wp.O4[1]), unit, description: 'Ground pivot O4 Y coordinate' },
      { name: 'L_ground', value: len(d1), unit, description: 'Ground link length |O2O4|' },
      { name: 'L_crank', value: len(wp.a), unit, description: 'Crank link length |O2A|' },
      { name: 'L_coupler', value: len(wp.b), unit, description: 'Coupler link length |AB|' },
      { name: 'L_rocker', value: len(wp.c), unit, description: 'Rocker link length |O4B|' },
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
  } else if (mechanism.type === 'stephenson3') {
    const sp = mechanism.params;
    const d1 = Math.hypot(sp.O4[0] - sp.O2[0], sp.O4[1] - sp.O2[1]);
    const d46 = Math.hypot(sp.O6[0] - sp.O4[0], sp.O6[1] - sp.O4[1]);
    rows.push(
      { name: 'O2_x', value: len(sp.O2[0]), unit, description: 'Ground pivot O2 X coordinate' },
      { name: 'O2_y', value: len(sp.O2[1]), unit, description: 'Ground pivot O2 Y coordinate' },
      { name: 'O4_x', value: len(sp.O4[0]), unit, description: 'Ground pivot O4 X coordinate' },
      { name: 'O4_y', value: len(sp.O4[1]), unit, description: 'Ground pivot O4 Y coordinate' },
      { name: 'L_ground', value: len(d1), unit, description: 'Ground link length |O2O4|' },
      { name: 'L_crank', value: len(sp.a), unit, description: 'Crank link length |O2A|' },
      { name: 'L_coupler', value: len(sp.b), unit, description: 'Coupler link length |AB|' },
      { name: 'L_rocker', value: len(sp.c), unit, description: 'Rocker link length |O4B|' },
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
      { name: 'branch_2', value: sp.branches[1], unit: '1', description: 'Loop 2 assembly branch (+1 or -1)' },
    );
  } else if (mechanism.type === 'sliderCrank') {
    const p = mechanism.params;
    const ux = Math.cos(p.guideAngleRad);
    const uy = Math.sin(p.guideAngleRad);
    const offset = -(p.guideOrigin[0] - p.O2[0]) * uy + (p.guideOrigin[1] - p.O2[1]) * ux;
    rows.push(
      { name: 'O2_x', value: len(p.O2[0]), unit, description: 'Ground pivot O2 X coordinate' },
      { name: 'O2_y', value: len(p.O2[1]), unit, description: 'Ground pivot O2 Y coordinate' },
      { name: 'L_crank', value: len(p.a), unit, description: 'Crank link length |O2A|' },
      { name: 'L_conrod', value: len(p.b), unit, description: 'Connecting rod length |AB|' },
      { name: 'guide_x', value: len(p.guideOrigin[0]), unit, description: 'Slider guide origin X coordinate' },
      { name: 'guide_y', value: len(p.guideOrigin[1]), unit, description: 'Slider guide origin Y coordinate' },
      { name: 'slider_angle_deg', value: roundParam(radToDeg(p.guideAngleRad), 4), unit: 'deg', description: 'Slider guide direction angle' },
      { name: 'slider_offset', value: len(offset), unit, description: 'Perpendicular offset from O2 to slider guide' },
      { name: 'P_u', value: len(p.P[0]), unit, description: 'Trace point P local u along A->B' },
      { name: 'P_v', value: len(p.P[1]), unit, description: 'Trace point P local v perp CCW' },
      { name: 'theta0_deg', value: roundParam(radToDeg(p.theta0), 4), unit: 'deg', description: 'Crank phase offset' },
      { name: 'branch_1', value: p.branch, unit: '1', description: 'Slider assembly branch (+1 or -1)' },
    );
  } else if (mechanism.type === 'invertedSliderCrank') {
    const p = mechanism.params;
    const d1 = Math.hypot(p.O4[0] - p.O2[0], p.O4[1] - p.O2[1]);
    rows.push(
      { name: 'O2_x', value: len(p.O2[0]), unit, description: 'Ground pivot O2 X coordinate' },
      { name: 'O2_y', value: len(p.O2[1]), unit, description: 'Ground pivot O2 Y coordinate' },
      { name: 'O4_x', value: len(p.O4[0]), unit, description: 'Slotted link pivot O4 X coordinate' },
      { name: 'O4_y', value: len(p.O4[1]), unit, description: 'Slotted link pivot O4 Y coordinate' },
      { name: 'L_ground', value: len(d1), unit, description: 'Ground distance |O2O4|' },
      { name: 'L_crank', value: len(p.a), unit, description: 'Crank link length |O2A|' },
      { name: 'L_slot', value: len(p.slotLength), unit, description: 'Slotted rocker length |O4B|' },
      { name: 'P_u', value: len(p.P[0]), unit, description: 'Trace point P local u along O4->B' },
      { name: 'P_v', value: len(p.P[1]), unit, description: 'Trace point P local v perp CCW' },
      { name: 'theta0_deg', value: roundParam(radToDeg(p.theta0), 4), unit: 'deg', description: 'Crank phase offset' },
    );
  } else if (mechanism.type === 'sixbarSlider') {
    const p = mechanism.params;
    const d1 = Math.hypot(p.O4[0] - p.O2[0], p.O4[1] - p.O2[1]);
    rows.push(
      { name: 'O2_x', value: len(p.O2[0]), unit, description: 'Ground pivot O2 X coordinate' },
      { name: 'O2_y', value: len(p.O2[1]), unit, description: 'Ground pivot O2 Y coordinate' },
      { name: 'O4_x', value: len(p.O4[0]), unit, description: 'Ground pivot O4 X coordinate' },
      { name: 'O4_y', value: len(p.O4[1]), unit, description: 'Ground pivot O4 Y coordinate' },
      { name: 'L_ground', value: len(d1), unit, description: 'Ground link length |O2O4|' },
      { name: 'L_crank', value: len(p.a), unit, description: 'Crank link length |O2A|' },
      { name: 'L_coupler', value: len(p.b), unit, description: 'Coupler link length |AB|' },
      { name: 'L_rocker', value: len(p.c), unit, description: 'Rocker link length |O4B|' },
      { name: 'E_u', value: len(p.E[0]), unit, description: 'Ternary rocker pivot E local u along O4->B' },
      { name: 'E_v', value: len(p.E[1]), unit, description: 'Ternary rocker pivot E local v perp CCW' },
      { name: 'L_conrod', value: len(p.e), unit, description: 'Connecting rod length |EF|' },
      { name: 'guide_x', value: len(p.guideOrigin[0]), unit, description: 'Slider guide origin X coordinate' },
      { name: 'guide_y', value: len(p.guideOrigin[1]), unit, description: 'Slider guide origin Y coordinate' },
      { name: 'slider_angle_deg', value: roundParam(radToDeg(p.guideAngleRad), 4), unit: 'deg', description: 'Slider guide direction angle' },
      { name: 'P_u', value: len(p.P[0]), unit, description: 'Trace point P local u along E->F' },
      { name: 'P_v', value: len(p.P[1]), unit, description: 'Trace point P local v perp CCW' },
      { name: 'theta0_deg', value: roundParam(radToDeg(p.theta0), 4), unit: 'deg', description: 'Crank phase offset' },
      { name: 'branch_1', value: p.branches[0], unit: '1', description: 'Loop 1 assembly branch (+1 or -1)' },
      { name: 'branch_2', value: p.branches[1], unit: '1', description: 'Slider assembly branch (+1 or -1)' },
    );
  } else if (mechanism.type === 'actuatorFourBar') {
    const p = mechanism.params;
    rows.push(
      { name: 'O2_x', value: len(p.O2[0]), unit, description: 'Actuator base pivot O2 X coordinate' },
      { name: 'O2_y', value: len(p.O2[1]), unit, description: 'Actuator base pivot O2 Y coordinate' },
      { name: 'O4_x', value: len(p.O4[0]), unit, description: 'Driven arm pivot O4 X coordinate' },
      { name: 'O4_y', value: len(p.O4[1]), unit, description: 'Driven arm pivot O4 Y coordinate' },
      { name: 'O6_x', value: len(p.O6[0]), unit, description: 'Output rocker pivot O6 X coordinate' },
      { name: 'O6_y', value: len(p.O6[1]), unit, description: 'Output rocker pivot O6 Y coordinate' },
      { name: 'L_arm', value: len(p.a), unit, description: 'Driven arm length |O4A|' },
      { name: 'L_coupler', value: len(p.b), unit, description: 'Coupler link length |AB|' },
      { name: 'L_rocker', value: len(p.c), unit, description: 'Output rocker length |O6B|' },
      { name: 'L_act_min', value: len(p.minLength), unit, description: 'Actuator retracted length l_min' },
      { name: 'L_act_max', value: len(p.maxLength), unit, description: 'Actuator extended length l_max' },
      { name: 'L_act_stroke', value: len(p.maxLength - p.minLength), unit, description: 'Actuator total stroke' },
      { name: 'P_u', value: len(p.P[0]), unit, description: 'Trace point P local u along A->B' },
      { name: 'P_v', value: len(p.P[1]), unit, description: 'Trace point P local v perp CCW' },
      { name: 'branch_1', value: p.branches[0], unit: '1', description: 'Actuator dyad assembly branch (+1 or -1)' },
      { name: 'branch_2', value: p.branches[1], unit: '1', description: 'Driven 4-bar assembly branch (+1 or -1)' },
    );
  } else if (mechanism.type === 'custom') {
    const g = mechanism.params.graph;
    for (const j of g.joints) {
      if (j.ground && j.pos) {
        rows.push(
          { name: `${j.id}_x`, value: len(j.pos[0]), unit, description: `Ground pivot ${j.id} X coordinate` },
          { name: `${j.id}_y`, value: len(j.pos[1]), unit, description: `Ground pivot ${j.id} Y coordinate` },
        );
      }
    }
    for (const lk of g.links) {
      if (!lk.lengths) continue;
      for (const [j1, j2, L] of lk.lengths) {
        rows.push({
          name: `L_${j1}_${j2}`,
          value: len(L),
          unit,
          description: `Link length |${j1}${j2}|`,
        });
      }
    }
  } else {
    // New v2.4 6-bar revolute layouts
    const p = mechanism.params as unknown as Record<string, unknown>;
    for (const piv of ['O2', 'O4', 'O6'] as const) {
      const v = p[piv] as [number, number] | undefined;
      if (v) {
        rows.push(
          { name: `${piv}_x`, value: len(v[0]), unit, description: `Ground pivot ${piv} X coordinate` },
          { name: `${piv}_y`, value: len(v[1]), unit, description: `Ground pivot ${piv} Y coordinate` },
        );
      }
    }
    for (const key of ['a', 'b', 'c', 'd2', 'e', 'f'] as const) {
      const v = p[key] as number | undefined;
      if (typeof v === 'number') {
        rows.push({ name: `L_${key}`, value: len(v), unit, description: `Link length ${key}` });
      }
    }
    for (const ptKey of ['C', 'E', 'P'] as const) {
      const v = p[ptKey] as [number, number] | undefined;
      if (v) {
        rows.push(
          { name: `${ptKey}_u`, value: len(v[0]), unit, description: `Rigid point ${ptKey} local u` },
          { name: `${ptKey}_v`, value: len(v[1]), unit, description: `Rigid point ${ptKey} local v` },
        );
      }
    }
    if (typeof p['theta0'] === 'number') {
      rows.push({
        name: 'theta0_deg',
        value: roundParam(radToDeg(p['theta0']), 4),
        unit: 'deg',
        description: 'Crank phase offset',
      });
    }
  }

  if (physical?.enabled) {
    rows.push(
      { name: 'D_pin', value: len(physical.pinDiameterMm), unit, description: 'Default joint pin diameter' },
      { name: 'D_boss', value: len(physical.bossDiameterMm), unit, description: 'Default joint boss outer diameter' },
      { name: 'min_clearance', value: len(physical.minClearanceMm), unit, description: 'Minimum required clearance' },
    );
    const topo = getTopologyForMechanism(mechanism);
    for (const link of topo.links) {
      if (link.group === 'ground') continue;
      const lid = link.group as MovingLinkId;
      rows.push(
        {
          name: `W_${lid}`,
          value: len(getLinkBarWidth(physical, lid)),
          unit,
          description: `${link.label} bar width`,
        },
        {
          name: `T_${lid}`,
          value: len(getLinkThickness(physical, lid)),
          unit,
          description: `${link.label} plate thickness`,
        },
        {
          name: `layer_${lid}`,
          value: getLinkLayer(physical, lid),
          unit: '1',
          description: `${link.label} stack layer index`,
        },
      );
    }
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
  physical?: SessionPhysical | null,
): string {
  const params = getNamedMechanismParameters(mechanism, unit, physical);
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
  physical?: SessionPhysical | null,
): string {
  const params = getNamedMechanismParameters(mechanism, unit, physical);
  const lines = ['name,value,unit,description'];
  for (const p of params) {
    const desc = p.description.includes(',') ? `"${p.description}"` : p.description;
    lines.push(`${p.name},${p.value},${p.unit},${desc}`);
  }
  return lines.join('\n') + '\n';
}
