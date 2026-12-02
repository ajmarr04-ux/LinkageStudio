import { getMovingLinksForMechanism } from '../kinetics.js';
import type {
  KinematicsSweepResult,
  KineticsSweepResult,
  MechanismConfig,
  MechanismSweepResult,
  Unit,
} from '../types.js';
import {
  forceToDisplay,
  mmToDisplay,
  radToDeg,
  torqueToDisplay,
} from '../units.js';

function fmt(n: number, decimals = 6): string {
  if (!Number.isFinite(n)) return '';
  return Number(n.toFixed(decimals)).toString();
}

/**
 * Export full velocity, acceleration, input torque/force (split by component), and mechanical advantage
 * series against crank angle (or actuator stroke) as CSV in the session's active units.
 */
export function exportAnalysisCSV(
  mechanism: MechanismConfig,
  sweep: MechanismSweepResult,
  kinematics: KinematicsSweepResult,
  kinetics: KineticsSweepResult,
  unit: Unit = 'mm',
): string {
  const movingLinks = getMovingLinksForMechanism(mechanism.type);
  const isActuator = kinetics.inputKind === 'actuator';
  const rate = kinetics.omegaCrank;
  const rateSq = rate * rate;

  const spdUnit = unit === 'in' ? 'in_per_s' : 'mm_per_s';
  const accUnit = unit === 'in' ? 'in_per_s2' : 'mm_per_s2';
  const effortUnit = isActuator
    ? unit === 'in'
      ? 'lbf'
      : 'N'
    : unit === 'in'
      ? 'in_lbf'
      : 'Nm';
  const effortPrefix = isActuator ? 'F' : 'T';
  const xHeader = isActuator ? `stroke_${unit}` : 'theta_deg';

  const headers: string[] = [
    xHeader,
    'assembled',
    'singular',
    `P_speed_${spdUnit}`,
    `P_accel_${accUnit}`,
    ...movingLinks.flatMap((l) => [`omega_${l.id}_rad_per_s`, `alpha_${l.id}_rad_per_s2`]),
    `${effortPrefix}_total_${effortUnit}`,
    `${effortPrefix}_load_${effortUnit}`,
    `${effortPrefix}_spring_${effortUnit}`,
    `${effortPrefix}_gravity_${effortUnit}`,
    `${effortPrefix}_inertia_${effortUnit}`,
    'mechanical_advantage',
  ];

  const rows: string[] = [headers.join(',')];
  const n = sweep.sampleCount;
  const convertEffort = (v: number) =>
    isActuator ? forceToDisplay(v, unit) : torqueToDisplay(v, unit);

  for (let i = 0; i < n; i++) {
    const xVal = isActuator
      ? fmt(mmToDisplay(sweep.thetas[i]!, unit), 4)
      : fmt(radToDeg(sweep.thetas[i]!), 4);
    const cols: string[] = [
      xVal,
      sweep.assembled[i] === 1 ? '1' : '0',
      kinematics.singular[i] === 1 ? '1' : '0',
      fmt(mmToDisplay(kinetics.traceSpeedMmS[i]!, unit)),
      fmt(mmToDisplay(kinetics.traceAccelMmS2[i]!, unit)),
    ];

    for (const l of movingLinks) {
      const tr = kinematics.linkTracks[l.id];
      if (tr) {
        cols.push(fmt(tr.omega[i]! * rate));
        cols.push(fmt(tr.alpha[i]! * rateSq));
      } else {
        cols.push('', '');
      }
    }

    cols.push(
      fmt(convertEffort(kinetics.torqueTotal[i]!)),
      fmt(convertEffort(kinetics.torqueLoad[i]!)),
      fmt(convertEffort(kinetics.torqueSpring[i]!)),
      fmt(convertEffort(kinetics.torqueGravity[i]!)),
      fmt(convertEffort(kinetics.torqueInertia[i]!)),
      fmt(kinetics.mechanicalAdvantage[i]!),
    );

    rows.push(cols.join(','));
  }

  return rows.join('\n') + '\n';
}
