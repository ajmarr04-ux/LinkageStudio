import type {
  FourBarPreset,
  MechanismCatalogueEntry,
  MechanismPreset,
  MechanismType,
} from './types.js';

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
  {
    id: 'watt1-general',
    name: 'Watt I — 6-Bar',
    description:
      'Watt I 6-bar with binary ground O₂O₄ and two adjacent ternary links (ABC and O₄BE) solved in closed form.',
    mechanism: {
      type: 'watt1',
      params: {
        O2: [0, 0],
        O4: [80, 0],
        a: 25,
        b: 70,
        c: 60,
        C: [35, 25],
        E: [35, -25],
        e: 75,
        f: 70,
        P: [38, 24],
        branches: [1, 1],
        theta0: 0,
      },
    },
  },
  {
    id: 'slider-crank-centered',
    name: 'Slider-Crank (Centred)',
    description:
      'Inline reciprocating slider-crank with symmetric 1:1 stroke (2a) and low pressure angle.',
    mechanism: {
      type: 'sliderCrank',
      params: {
        O2: [0, 0],
        a: 30,
        b: 90,
        guideOrigin: [0, 0],
        guideAngleRad: 0,
        P: [45, 22],
        branch: 1,
        theta0: 0,
      },
    },
  },
  {
    id: 'slider-crank-offset',
    name: 'Slider-Crank (Offset)',
    description:
      'Offset slider-crank producing an asymmetric quick-return stroke along a horizontal guide.',
    mechanism: {
      type: 'sliderCrank',
      params: {
        O2: [0, 0],
        a: 30,
        b: 95,
        guideOrigin: [0, 20],
        guideAngleRad: 0,
        P: [95, 0],
        branch: 1,
        theta0: 0,
      },
    },
  },
  {
    id: 'whitworth-quick-return',
    name: 'Inverted Slider-Crank (Whitworth)',
    description:
      'Whitworth quick-return mechanism (RPR dyad) where crank pin A slides along a rotating slotted link.',
    mechanism: {
      type: 'invertedSliderCrank',
      params: {
        O2: [0, 0],
        O4: [0, -35],
        a: 60,
        slotLength: 110,
        P: [110, 0],
        theta0: 0,
      },
    },
  },
  {
    id: 'sixbar-slider-press',
    name: '6-Bar Slider Press / Feeder',
    description:
      'Crank-rocker driving a vertical reciprocating press slider through a secondary RRP dyad.',
    mechanism: {
      type: 'sixbarSlider',
      params: {
        O2: [0, 0],
        O4: [80, 0],
        a: 25,
        b: 70,
        c: 60,
        E: [45, -25],
        e: 85,
        guideOrigin: [130, 0],
        guideAngleRad: Math.PI / 2,
        P: [85, 0],
        branches: [1, 1],
        theta0: 0,
      },
    },
  },
  {
    id: 'actuator-fourbar-lift',
    name: 'Cylinder-Driven 4-Bar Lift',
    description:
      'Linear actuator cylinder (ℓ ∈ [50, 105] mm) replacing the rotary crank to drive a 4-bar lift linkage.',
    mechanism: {
      type: 'actuatorFourBar',
      params: {
        O2: [0, 0],
        O4: [65, 0],
        O6: [145, 0],
        a: 55,
        b: 85,
        c: 65,
        P: [42, 30],
        minLength: 50,
        maxLength: 105,
        branches: [1, 1],
      },
    },
  },
  {
    id: 'watt1-ternary-drive',
    name: 'Watt I · Ternary Input',
    description:
      'Watt I 6-bar (binary ground) driven at the ground-adjacent ternary link O₄BE.',
    mechanism: {
      type: 'watt1Ternary',
      params: {
        O2: [0, 0],
        O4: [80, 0],
        a: 65,
        b: 75,
        c: 25,
        C: [35, 25],
        E: [12, 20],
        e: 75,
        f: 70,
        P: [38, 22],
        branches: [1, 1],
        theta0: 0,
      },
    },
  },
  {
    id: 'watt2-ternary-drive',
    name: 'Watt II · Ternary Input',
    description:
      'Watt II 6-bar (ternary ground) driven at the central ground-adjacent ternary link O₄BE.',
    mechanism: {
      type: 'watt2Ternary',
      params: {
        O2: [0, 0],
        O4: [80, 0],
        O6: [165, 0],
        a: 65,
        b: 75,
        c: 24,
        E: [-18, 22],
        e: 85,
        f: 70,
        P: [42, 24],
        branches: [1, 1],
        theta0: 0,
      },
    },
  },
  {
    id: 'stephenson1-ternary',
    name: 'Stephenson I · Ternary Input',
    description:
      'Stephenson I 6-bar (binary ground in 4-bar loop) driven at ternary link O₂AC.',
    mechanism: {
      type: 'stephenson1',
      params: {
        O2: [0, 0],
        O4: [85, 0],
        a: 26,
        b: 80,
        c: 60,
        C: [15, 24],
        E: [35, -25],
        e: 95,
        f: 75,
        P: [48, 26],
        branches: [1, 1],
        theta0: 0,
      },
    },
  },
  {
    id: 'stephenson2a-triad',
    name: 'Stephenson II · Ternary Input (Triad)',
    description:
      'Stephenson II 6-bar driven at ternary O₂AC; floating ternary BDE solved by Newton–Raphson triad.',
    mechanism: {
      type: 'stephenson2A',
      params: {
        O2: [0, 0],
        O4: [55, -40],
        a: 12,
        C: [4, 12],
        b: 71.02,
        c: 87.86,
        d2: 50,
        E: [25, -25],
        f: 65,
        P: [25, 24],
        theta0: 0,
        assemblySeed: {
          B: [50, 60],
          D: [90, 30],
        },
      },
    },
  },
  {
    id: 'stephenson2b-triad',
    name: 'Stephenson II · Binary Input (Triad)',
    description:
      'Stephenson II 6-bar driven at binary crank O₄A; coupled ternaries solved by Newton–Raphson.',
    mechanism: {
      type: 'stephenson2B',
      params: {
        O2: [0, 0],
        O4: [102, 0],
        a: 18,
        b: 60,
        C: [30, -30],
        d2: 80,
        E: [40, 20],
        c: 72.11,
        e: 50.99,
        P: [40, -24],
        theta0: 0,
        assemblySeed: {
          B: [0, 60],
          D: [72, 64],
        },
      },
    },
  },
  {
    id: 'stephenson3b-triad',
    name: 'Stephenson III · Path Input (Triad)',
    description:
      'Stephenson III 6-bar driven at the 2-link path binary O₆D; floating ternary ABC solved by Newton–Raphson triad.',
    mechanism: {
      type: 'stephenson3B',
      params: {
        O2: [0, 0],
        O4: [80, 0],
        O6: [155, 10],
        a: 60,
        b: 80,
        c: 60,
        C: [40, 30],
        d2: 155.2,
        f: 18,
        P: [75, 24],
        theta0: 0,
        assemblySeed: {
          A: [0, 60],
          B: [80, 60],
        },
      },
    },
  },
  {
    id: 'custom-starter-fourbar',
    name: 'Custom Graph (4-Bar Starter)',
    description:
      'Editable 1-DOF custom mechanism graph (supports up to 8 links, dyads or Newton triads).',
    mechanism: {
      type: 'custom',
      params: {
        name: 'Custom 4-Bar',
        graph: {
          joints: [
            { id: 'O2', kind: 'R', ground: true, pos: [0, 0] },
            { id: 'O4', kind: 'R', ground: true, pos: [80, 0] },
            { id: 'A', kind: 'R', pos: [25, 0] },
            { id: 'B', kind: 'R', pos: [70, 55] },
            { id: 'P', kind: 'R', pos: [45, 55] },
          ],
          links: [
            { id: 'ground1', label: 'Ground (O₂O₄)', group: 'ground', jointIds: ['O2', 'O4'] },
            {
              id: 'crank',
              label: 'Crank (O₂A)',
              group: 'crank',
              jointIds: ['O2', 'A'],
              lengths: [['O2', 'A', 25]],
            },
            {
              id: 'coupler1',
              label: 'Coupler (AB)',
              group: 'coupler1',
              jointIds: ['A', 'B'],
              lengths: [['A', 'B', 70]],
              rigidPoints: [{ id: 'P', refJ1: 'A', refJ2: 'B', u: 35, v: 25 }],
            },
            {
              id: 'rocker1',
              label: 'Rocker (O₄B)',
              group: 'rocker1',
              jointIds: ['O4', 'B'],
              lengths: [['O4', 'B', 55]],
            },
          ],
          input: { kind: 'rotary', pivot: 'O2', out: 'A', length: 25, theta0: 0 },
          branches: [1],
          traceJoint: 'P',
        },
      },
    },
  },
];

export const MECHANISM_CATALOGUE: MechanismCatalogueEntry[] = [
  {
    type: 'fourbar',
    name: '4-Bar Linkage',
    shortName: '4-Bar',
    category: '4-bar',
    solveClass: 'closed-form',
    inputKind: 'rotary',
    description: 'Planar 4-bar revolute chain (1 RRR dyad).',
    defaultPresetId: 'crank-rocker',
  },
  {
    type: 'watt1',
    name: 'Watt I · Binary Input',
    shortName: 'Watt I (Binary)',
    category: 'watt',
    solveClass: 'closed-form',
    inputKind: 'rotary',
    description: 'Binary ground, binary crank O₂A driving two adjacent moving ternaries.',
    namingNote: 'Norton / Erdman & Sandor',
    defaultPresetId: 'watt1-general',
  },
  {
    type: 'watt1Ternary',
    name: 'Watt I · Ternary Input',
    shortName: 'Watt I (Ternary)',
    category: 'watt',
    solveClass: 'closed-form',
    inputKind: 'rotary',
    description: 'Binary ground, driven ground-adjacent ternary link O₄BE.',
    namingNote: 'Norton / Erdman & Sandor',
    defaultPresetId: 'watt1-ternary-drive',
  },
  {
    type: 'watt2',
    name: 'Watt II · Binary Input',
    shortName: 'Watt II (Binary)',
    category: 'watt',
    solveClass: 'closed-form',
    inputKind: 'rotary',
    description: 'Ternary ground (O₂, O₄, O₆), binary crank O₂A driving series 4-bar loops.',
    namingNote: 'Norton / Erdman & Sandor',
    defaultPresetId: 'watt2-dwell',
  },
  {
    type: 'watt2Ternary',
    name: 'Watt II · Ternary Input',
    shortName: 'Watt II (Ternary)',
    category: 'watt',
    solveClass: 'closed-form',
    inputKind: 'rotary',
    description: 'Ternary ground (O₂, O₄, O₆), driven central ternary O₄BE.',
    namingNote: 'Norton / Erdman & Sandor',
    defaultPresetId: 'watt2-ternary-drive',
  },
  {
    type: 'stephenson1',
    name: 'Stephenson I · Ternary Input',
    shortName: 'Stephenson I',
    category: 'stephenson',
    solveClass: 'closed-form',
    inputKind: 'rotary',
    description: 'Binary ground in the 4-bar loop, driven ternary O₂AC.',
    namingNote: 'Norton / Erdman & Sandor',
    defaultPresetId: 'stephenson1-ternary',
  },
  {
    type: 'stephenson2A',
    name: 'Stephenson II · Ternary Input',
    shortName: 'Stephenson II (Ternary)',
    category: 'stephenson',
    solveClass: 'iterative',
    inputKind: 'rotary',
    description: 'Binary ground in 2-link path, driven ternary O₂AC; floating ternary solved via Newton triad.',
    namingNote: 'Norton / Erdman & Sandor',
    defaultPresetId: 'stephenson2a-triad',
  },
  {
    type: 'stephenson2B',
    name: 'Stephenson II · Binary Input',
    shortName: 'Stephenson II (Binary)',
    category: 'stephenson',
    solveClass: 'iterative',
    inputKind: 'rotary',
    description: 'Binary ground in 2-link path, driven binary crank O₄A; coupled ternaries solved via Newton.',
    namingNote: 'Norton / Erdman & Sandor',
    defaultPresetId: 'stephenson2b-triad',
  },
  {
    type: 'stephenson3',
    name: 'Stephenson III · 4-Bar Crank',
    shortName: 'Stephenson III (Crank)',
    category: 'stephenson',
    solveClass: 'closed-form',
    inputKind: 'rotary',
    description: 'Ternary ground (O₂, O₄, O₆), binary crank O₂A in the 4-bar loop.',
    namingNote: 'Norton / Erdman & Sandor',
    defaultPresetId: 'stephenson3-path',
  },
  {
    type: 'stephenson3B',
    name: 'Stephenson III · Triad Input',
    shortName: 'Stephenson III (Triad)',
    category: 'stephenson',
    solveClass: 'iterative',
    inputKind: 'rotary',
    description: 'Ternary ground (O₂, O₄, O₆), binary crank O₆D in 2-link path; floating ternary solved via Newton triad.',
    namingNote: 'Norton / Erdman & Sandor',
    defaultPresetId: 'stephenson3b-triad',
  },
  {
    type: 'sliderCrank',
    name: 'Slider-Crank',
    shortName: 'Slider-Crank',
    category: 'slider',
    solveClass: 'closed-form',
    inputKind: 'rotary',
    description: 'Rotary crank driving a prismatic slider along a fixed guide (RRP dyad).',
    defaultPresetId: 'slider-crank-centered',
  },
  {
    type: 'invertedSliderCrank',
    name: 'Inverted Slider (Whitworth)',
    shortName: 'Inverted Slider',
    category: 'slider',
    solveClass: 'closed-form',
    inputKind: 'rotary',
    description: 'Crank pin sliding in a pivoting slotted rocker (RPR dyad).',
    defaultPresetId: 'whitworth-quick-return',
  },
  {
    type: 'sixbarSlider',
    name: '6-Bar Slider Press',
    shortName: '6-Bar Slider',
    category: 'slider',
    solveClass: 'closed-form',
    inputKind: 'rotary',
    description: '4-bar crank-rocker driving a reciprocating slider via a secondary RRP dyad.',
    defaultPresetId: 'sixbar-slider-press',
  },
  {
    type: 'actuatorFourBar',
    name: 'Cylinder-Driven 4-Bar',
    shortName: 'Actuator 4-Bar',
    category: 'actuator',
    solveClass: 'closed-form',
    inputKind: 'actuator',
    description: 'Linear actuator cylinder driving a 4-bar linkage over stroke [ℓmin, ℓmax].',
    defaultPresetId: 'actuator-fourbar-lift',
  },
  {
    type: 'custom',
    name: 'Custom Graph Builder',
    shortName: 'Custom Graph',
    category: 'custom',
    solveClass: 'closed-form',
    inputKind: 'rotary',
    description: 'Build any 1-DOF planar mechanism up to 8 links with live Grübler DOF validation.',
    defaultPresetId: 'custom-starter-fourbar',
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

export function getCatalogueEntry(type: MechanismType): MechanismCatalogueEntry | undefined {
  return MECHANISM_CATALOGUE.find((c) => c.type === type);
}
