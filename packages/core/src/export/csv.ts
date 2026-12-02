import { getMechanismTopology } from '../plan.js';
import type { MechanismConfig, MechanismSweepResult, Unit } from '../types.js';
import { mmToDisplay, radToDeg } from '../units.js';

function fmtVal(n: number, decimals = 6): string {
  if (!Number.isFinite(n)) return '';
  return Number(n.toFixed(decimals)).toString();
}

/**
 * Export sweep samples as CSV: theta_deg, assembled, Px, Py, every moving joint's x/y, and mu_deg per dyad.
 */
export function exportSweepCSV(
  mechanism: MechanismConfig,
  sweep: MechanismSweepResult,
  unit: Unit = 'mm',
): string {
  const topo = getMechanismTopology(mechanism.type);
  const otherJoints = topo.movingJoints.filter((j) => j !== 'P');

  const headers: string[] = [
    'theta_deg',
    'assembled',
    `Px_${unit}`,
    `Py_${unit}`,
    ...otherJoints.flatMap((j) => [`${j}x_${unit}`, `${j}y_${unit}`]),
    ...sweep.mu.map((_, idx) => `mu${idx + 1}_deg`),
  ];

  const rows: string[] = [headers.join(',')];

  for (let i = 0; i < sweep.sampleCount; i++) {
    const isAssembled = sweep.assembled[i] === 1;
    const cols: string[] = [
      fmtVal(radToDeg(sweep.thetas[i]!), 4),
      isAssembled ? '1' : '0',
      fmtVal(mmToDisplay(sweep.px[i]!, unit)),
      fmtVal(mmToDisplay(sweep.py[i]!, unit)),
    ];

    for (const j of otherJoints) {
      const tr = sweep.jointTracks[j];
      if (tr) {
        cols.push(fmtVal(mmToDisplay(tr.x[i]!, unit)));
        cols.push(fmtVal(mmToDisplay(tr.y[i]!, unit)));
      } else {
        cols.push('', '');
      }
    }

    for (const muArr of sweep.mu) {
      cols.push(fmtVal(radToDeg(muArr[i]!), 4));
    }

    rows.push(cols.join(','));
  }

  return rows.join('\n') + '\n';
}
