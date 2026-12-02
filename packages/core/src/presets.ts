import type { FourBarPreset, MechanismPreset, MechanismType } from './types.js';

/**
 * FR-6: Built-in 4-bar presets (kept for backward compatibility).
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

/**
 * FR-6: Unified preset catalog across 4-bar, Watt II, and Stephenson III mechanisms.
 */
export const MECHANISM_PRESETS: MechanismPreset[] = [
  ...FOURBAR_PRESETS.map((p): MechanismPreset => ({
    id: p.id,
    name: p.name,
    description: p.description,
    mechanism: { type: 'fourbar', params: p.params },
  })),
  {
    id: 'watt2-series',
    name: 'Watt II — Series 6-Bar',
    description:
      'Two 4-bar loops in series driven by ternary rocker O₄BE with full 360° crank rotation.',
    mechanism: {
      type: 'watt2',
      params: {
        O2: [0, 0],
        O4: [80, 0],
        O6: [155, 10],
        a: 25,
        b: 70,
        c: 60,
        E: [35, -30],
        e: 75,
        f: 65,
        P: [38, 28],
        branches: [1, 1],
        theta0: 0,
      },
    },
  },
  {
    id: 'watt2-dwell',
    name: 'Watt II — Dwell Output',
    description:
      'Watt II linkage tuned for an extended dwell-like motion at the output coupler.',
    mechanism: {
      type: 'watt2',
      params: {
        O2: [0, 0],
        O4: [75, 0],
        O6: [150, -15],
        a: 22,
        b: 68,
        c: 58,
        E: [42, -22],
        e: 68,
        f: 58,
        P: [34, 34],
        branches: [1, -1],
        theta0: 0,
      },
    },
  },
  {
    id: 'stephenson3-path',
    name: 'Stephenson III — Path Generator',
    description:
      '4-bar coupler point C drives secondary dyad C–D–O₆ with full 360° crank rotation.',
    mechanism: {
      type: 'stephenson3',
      params: {
        O2: [0, 0],
        O4: [80, 0],
        O6: [130, 30],
        a: 25,
        b: 70,
        c: 60,
        C: [35, 25],
        d2: 85,
        f: 80,
        P: [40, 26],
        branches: [1, 1],
        theta0: 0,
      },
    },
  },
  {
    id: 'stephenson3-limit',
    name: 'Stephenson III — Loop 2 Limit',
    description:
      'Loop 1 rotates 360° while the secondary dyad C–D–O₆ hits an assembly limit over part of the cycle.',
    mechanism: {
      type: 'stephenson3',
      params: {
        O2: [0, 0],
        O4: [80, 0],
        O6: [140, 20],
        a: 25,
        b: 70,
        c: 60,
        C: [35, 25],
        d2: 75,
        f: 60,
        P: [36, 22],
        branches: [1, 1],
        theta0: 0,
      },
    },
  },
];

export function getPresetById(id: string): FourBarPreset | undefined {
  return FOURBAR_PRESETS.find((p) => p.id === id);
}

export function getMechanismPresetById(id: string): MechanismPreset | undefined {
  return MECHANISM_PRESETS.find((p) => p.id === id);
}

export function getPresetsByType(type: MechanismType): MechanismPreset[] {
  return MECHANISM_PRESETS.filter((p) => p.mechanism.type === type);
}
