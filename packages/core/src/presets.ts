import type { FourBarPreset } from './types.js';

/**
 * FR-6: Built-in 4-bar presets for Milestone 1.
 */
export const FOURBAR_PRESETS: FourBarPreset[] = [
  {
    id: 'crank-rocker',
    name: 'Crank-Rocker',
    description: 'General Grashof crank-rocker with asymmetric coupler curve.',
    params: {
      O2: [0, 0],
      O4: [80, 0],
      a: 25,
      b: 70,
      c: 60,
      P: [35, 22],
      branch: 1,
      theta0: 0,
    },
  },
  {
    id: 'double-crank',
    name: 'Double-Crank (Drag-Link)',
    description: 'Grashof double-crank where both ground-adjacent links rotate 360°.',
    params: {
      O2: [0, 0],
      O4: [30, 0],
      a: 50,
      b: 65,
      c: 55,
      P: [32.5, 25],
      branch: 1,
      theta0: 0,
    },
  },
  {
    id: 'hoeken',
    name: 'Hoeken Straight-Line',
    description:
      'Grashof crank-rocker (2 : 1 : 2.5 : 2.5) generating an approximate straight line at constant velocity over >180° of crank rotation.',
    params: {
      O2: [0, 0],
      O4: [60, 0],
      a: 30,
      b: 75,
      c: 75,
      P: [150, 0],
      branch: 1,
      theta0: 0,
    },
  },
  {
    id: 'chebyshev',
    name: 'Chebyshev Straight-Line',
    description:
      'Symmetric Grashof double-rocker (4 : 5 : 2 : 5) whose coupler midpoint traces an approximate straight line.',
    params: {
      O2: [0, 0],
      O4: [80, 0],
      a: 100,
      b: 40,
      c: 100,
      P: [20, 0],
      branch: -1,
      theta0: 0,
    },
  },
  {
    id: 'parallelogram',
    name: 'Parallelogram',
    description: 'Change-point linkage where every coupler point traces a circle of radius a.',
    params: {
      O2: [0, 0],
      O4: [80, 0],
      a: 35,
      b: 80,
      c: 35,
      P: [40, 20],
      branch: 1,
      theta0: 0,
    },
  },
];

export function getPresetById(id: string): FourBarPreset | undefined {
  return FOURBAR_PRESETS.find((p) => p.id === id);
}
