import {
  defaultTargetPlacement,
  getMechanismPresetById,
  sweepMechanism,
  type Vec2,
} from '@linkage-studio/core';
import { studio } from '../state/studio.svelte.js';
import { inverse } from '../state/inverse.svelte.js';

export interface WorkedExampleInfo {
  id: string;
  title: string;
}

/**
 * Load a named worked example from docs.html (?example=<id>) into the studio state.
 * Returns the example title if recognized, or null otherwise.
 */
export function loadWorkedExample(exampleId: string): string | null {
  switch (exampleId) {
    case 'hoeken-straight-line': {
      studio.loadPreset('hoeken');
      studio.setMode('forward');
      studio.activeTab = 'diagnostics';
      studio.showFootprint = true;
      studio.ghostCount = 4;
      return 'Hoeken Straight-Line 4-Bar';
    }

    case 'stephenson3-dwell': {
      studio.loadPreset('stephenson3-path');
      studio.setMode('forward');
      studio.activeTab = 'parameters';
      studio.showJointPaths = true;
      studio.ghostCount = 0;
      return 'Stephenson III 6-Bar Path Generator';
    }

    case 'watt2-series': {
      studio.loadPreset('watt2-series');
      studio.setMode('forward');
      studio.activeTab = 'diagnostics';
      studio.showJointPaths = true;
      studio.ghostCount = 0;
      return 'Watt II Series 6-Bar';
    }

    case 'inverse-d-curve': {
      // Sample the Hoeken D-shaped straight-line coupler curve as an inverse synthesis target
      const hoeken = getMechanismPresetById('hoeken')!.mechanism;
      const sweep = sweepMechanism(hoeken, { numSamples: 96 });
      const pts: Vec2[] = [];
      for (let i = 0; i < sweep.sampleCount; i++) {
        if (sweep.assembled[i] === 1) {
          pts.push([sweep.px[i]!, sweep.py[i]!]);
        }
      }
      studio.loadPreset('crank-rocker');
      inverse.setTarget({
        closed: true,
        source: 'preset',
        points: pts,
        timing: [],
        precision: [],
        placement: defaultTargetPlacement(),
      });
      inverse.constraints = {
        ...inverse.constraints,
        fullRotation: true,
        maxLinkLength: 160,
        minLinkLength: 5,
      };
      studio.setMode('inverse');
      inverse.activeTab = 'run';
      return 'Inverse 4-Bar D-Curve Synthesis';
    }

    default:
      return null;
  }
}
