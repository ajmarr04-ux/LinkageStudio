import { describe, expect, it } from 'vitest';
import {
  FOURBAR_PRESETS,
  MECHANISM_PRESETS,
  migrateSessionV1ToV2,
  parseSession,
  serializeSession,
  sessionToMechanism,
  sweepMechanism,
  type SessionDocumentV1,
} from '../src/index.js';

describe('Schema v2 & v1 -> v2 migration', () => {
  it('migrates every v1 preset (4-bar, Watt II, Stephenson III) to v2 with an identical coupler curve', () => {
    const v1Presets = MECHANISM_PRESETS.filter(
      (p) =>
        p.mechanism.type === 'fourbar' ||
        p.mechanism.type === 'watt2' ||
        p.mechanism.type === 'stephenson3',
    );
    expect(v1Presets.length).toBeGreaterThanOrEqual(FOURBAR_PRESETS.length + 4);

    for (const preset of v1Presets) {
      const m = preset.mechanism;
      let v1Doc: SessionDocumentV1;
      if (m.type === 'fourbar') {
        const p = m.params;
        v1Doc = {
          schema: 'linkage-studio/1',
          units: 'mm',
          mechanism: {
            type: 'fourbar',
            params: { O2: p.O2, O4: p.O4, a: p.a, b: p.b, c: p.c, P: p.P },
            branches: [p.branch],
            theta0: p.theta0,
          },
        };
      } else if (m.type === 'watt2') {
        const p = m.params;
        v1Doc = {
          schema: 'linkage-studio/1',
          units: 'mm',
          mechanism: {
            type: 'watt2',
            params: {
              O2: p.O2,
              O4: p.O4,
              O6: p.O6,
              a: p.a,
              b: p.b,
              c: p.c,
              E: p.E,
              e: p.e,
              f: p.f,
              P: p.P,
            },
            branches: p.branches,
            theta0: p.theta0,
          },
        };
      } else if (m.type === 'stephenson3') {
        const p = m.params;
        v1Doc = {
          schema: 'linkage-studio/1',
          units: 'mm',
          mechanism: {
            type: 'stephenson3',
            params: {
              O2: p.O2,
              O4: p.O4,
              O6: p.O6,
              a: p.a,
              b: p.b,
              c: p.c,
              C: p.C,
              d2: p.d2,
              f: p.f,
              P: p.P,
            },
            branches: p.branches,
            theta0: p.theta0,
          },
        };
      } else {
        continue;
      }

      const migratedDirect = migrateSessionV1ToV2(v1Doc);
      expect(migratedDirect.schema).toBe('linkage-studio/2');
      expect(migratedDirect.mechanism.graph).toBeDefined();

      const parsedFromV1 = parseSession(JSON.parse(JSON.stringify(v1Doc)));
      expect(parsedFromV1.schema).toBe('linkage-studio/2');

      const restored = sessionToMechanism(parsedFromV1);
      const swOrig = sweepMechanism(m, { numSamples: 360 });
      const swRest = sweepMechanism(restored, { numSamples: 360 });

      for (let i = 0; i < swOrig.sampleCount; i++) {
        expect(swRest.assembled[i]).toBe(swOrig.assembled[i]);
        if (swOrig.assembled[i] === 1) {
          expect(
            Math.hypot(swRest.px[i]! - swOrig.px[i]!, swRest.py[i]! - swOrig.py[i]!),
          ).toBeLessThan(1e-10);
        }
      }
    }
  });

  it('round-trips all v2.2 presets and physical/constraint blocks cleanly', () => {
    for (const preset of MECHANISM_PRESETS) {
      const doc = serializeSession(
        preset.mechanism,
        'mm',
        { center: [40, 20], zoom: 2.5 },
        undefined,
        { maxPressureAngleDeg: 30, actuatorBoundsMm: [50, 105] },
        undefined,
        { rpm: 45 },
        { enabled: false, pinDiameterMm: 6, bossDiameterMm: 14, minClearanceMm: 1 },
      );
      expect(doc.schema).toBe('linkage-studio/2');
      const reparsed = parseSession(JSON.parse(JSON.stringify(doc)));
      expect(reparsed).toEqual(doc);
      expect(sessionToMechanism(reparsed)).toEqual(preset.mechanism);
    }
  });
});
