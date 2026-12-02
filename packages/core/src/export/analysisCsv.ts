import { getMovingLinksForMechanism } from '../kinetics.js';
import type {
  KinematicsSweepResult,
  KineticsSweepResult,
  MechanismConfig,
  MechanismSweepResult,
  Unit,
} from '../types.js';
import {
  mmToDisplay,
  radToDeg,
  rpmToRadPerSec,
  torqueToDisplay,
} from '../units.js';

function fmt(n: number, decimals = 6): string {
  if (!Number.isFinite(n)) return '';
  return Number(n.toFixed(decimals)).toString();
}

/**
 * Export full velocity, acceleration, input torque (split by component), and mechanical advantage
 * series against crank angle as CSV in the session's active units.
 */
export function exportAnalysisCSV(
  mechanism: MechanismConfig,
  sweep: MechanismSweepResult,
  kinematics: KinematicsSweepResult,
  kinetics: KineticsSweepResult,
  unit: Unit = 'mm',
): string {
  const movingLinks = getMovingLinksForMechanism(mechanism.type);
  const omegaCrank = rpmToRadPerSec(kinetics.rpm);
  const omegaSq = omegaCrank * omegaCrank;

  const spdUnit = unit === 'in' ? 'in_per_s' : 'mm_per_s';
  const accUnit = unit === 'in' ? 'in_per_s2' : 'mm_per_s2';
  const trqUnit = unit === 'in' ? 'in_lbf' : 'Nm';

  const headers: string[] = [
    'theta_deg',
    'assembled',
    'singular',
    `P_speed_${spdUnit}`,
    `P_accel_${accUnit}`,
    ...movingLinks.flatMap((l) => [`omega_${l.id}_rad_per_s`, `alpha_${l.id}_rad_per_s2`]),
    `T_total_${trqUnit}`,
    `T_load_${trqUnit}`,
    `T_spring_${trqUnit}`,
    `T_gravity_${trqUnit}`,
    `T_inertia_${trqUnit}`,
    'mechanical_advantage',
  ];

  const rows: string[] = [headers.join(',')];
  const n = sweep.sampleCount;

  for (let i = 0; i < n; i++) {
    const cols: string[] = [
      fmt(radToDeg(sweep.thetas[i]!), 4),
      sweep.assembled[i] === 1 ? '1' : '0',
      kinematics.singular[i] === 1 ? '1' : '0',
      fmt(mmToDisplay(kinetics.traceSpeedMmS[i]!, unit)),
      fmt(mmToDisplay(kinetics.traceAccelMmS2[i]!, unit)),
    ];

    for (const l of movingLinks) {
      const tr = kinematics.linkTracks[l.id];
      if (tr) {
        cols.push(fmt(tr.omega[i]! * omegaCrank));
        cols.push(fmt(tr.alpha[i]! * omegaSq));
      } else {
        cols.push('', '');
      }
    }

    cols.push(
      fmt(torqueToDisplay(kinetics.torqueTotal[i]!, unit)),
      fmt(torqueToDisplay(kinetics.torqueLoad[i]!, unit)),
      fmt(torqueToDisplay(kinetics.torqueSpring[i]!, unit)),
      fmt(torqueToDisplay(kinetics.torqueGravity[i]!, unit)),
      fmt(torqueToDisplay(kinetics.torqueInertia[i]!, unit)),
      fmt(kinetics.mechanicalAdvantage[i]!),
    );

    rows.push(cols.join(','));
  }

  return rows.join('\n') + '\n';
}
