import {
  TWO_PI,
  encodeGif,
  solveMechanismPose,
  type Bounds2D,
  type GifFrameInput,
  type MechanismConfig,
  type MechanismSweepResult,
  type ResampledTarget,
  type TargetPath,
  type Unit,
} from '@linkage-studio/core';
import type { ParamLocks } from '../state/studio.svelte.js';
import { fitCameraToBounds } from '../canvas/camera.js';
import { renderCanvas } from '../canvas/renderer.js';
import { renderInverseOverlay } from '../canvas/inverseOverlay.js';

export interface GifCycleExportOptions {
  mechanism: MechanismConfig;
  sweep: MechanismSweepResult;
  footprint: Bounds2D | null;
  locks: ParamLocks;
  unit: Unit;
  theme: 'light' | 'dark';
  width: number;
  height: number;
  frameCount: number;
  fps: number;
  showJointPaths: boolean;
  showFootprint: boolean;
  tickIntervalDeg: number;
  includeTargetOverlay?: boolean;
  target?: TargetPath | null;
  resampledTarget?: ResampledTarget | null;
  signal?: AbortSignal;
  onProgress?: (completed: number, total: number, phase: 'render' | 'encode') => void;
}

function computeExportBounds(
  footprint: Bounds2D | null,
  target: TargetPath | null | undefined,
): Bounds2D {
  let minX = footprint?.minX ?? -40;
  let maxX = footprint?.maxX ?? 120;
  let minY = footprint?.minY ?? -60;
  let maxY = footprint?.maxY ?? 80;

  if (target) {
    for (const [x, y] of target.points) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }

  return { minX, maxX, minY, maxY, width: maxX - minX, height: maxY - minY };
}

/**
 * Render a full 360-degree animated cycle of the current mechanism onto an offscreen canvas
 * and encode it into an animated GIF89a Blob.
 */
export async function exportAnimatedGif(options: GifCycleExportOptions): Promise<Blob> {
  const {
    mechanism,
    sweep,
    footprint,
    locks,
    unit,
    theme,
    width,
    height,
    frameCount,
    fps,
    showJointPaths,
    showFootprint,
    tickIntervalDeg,
    includeTargetOverlay = false,
    target = null,
    resampledTarget = null,
    signal,
    onProgress,
  } = options;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('Could not acquire 2D canvas context for GIF export');
  }

  const bounds = computeExportBounds(footprint, includeTargetOverlay ? target : null);
  const camera = fitCameraToBounds(bounds, width, height, 42);
  const delayCs = Math.max(2, Math.round(100 / Math.max(1, fps)));
  const frames: GifFrameInput[] = [];

  for (let i = 0; i < frameCount; i++) {
    if (signal?.aborted) {
      throw new DOMException('GIF export cancelled', 'AbortError');
    }

    const theta = (i / frameCount) * TWO_PI;
    const pose = solveMechanismPose(mechanism, theta);

    renderCanvas(ctx, width, height, camera, {
      mechanism,
      pose,
      sweep,
      footprint,
      locks,
      unit,
      theme,
      showJointPaths,
      showFootprint,
      ghostCount: 0,
      tickIntervalDeg,
      hover: null,
      draggingJoint: null,
      selectedJoint: null,
    });

    if (includeTargetOverlay && target) {
      renderInverseOverlay(ctx, width, height, camera, {
        mode: 'forward',
        target,
        resampled: resampledTarget,
        showReferenceInForward: true,
        freehandDraft: [],
        boundingBox: null,
        pivotConstraints: {},
        deviations: null,
        showDeviationOverlay: false,
        hoveredControlIdx: null,
        draggingControlIdx: null,
        targetTool: 'select',
        theme,
      });
    }

    const imageData = ctx.getImageData(0, 0, width, height);
    frames.push({ rgba: imageData.data, delayCs });
    onProgress?.(i + 1, frameCount, 'render');

    // Yield to the main thread so progress updates paint and Cancel remains responsive
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }

  if (signal?.aborted) {
    throw new DOMException('GIF export cancelled', 'AbortError');
  }

  onProgress?.(frameCount, frameCount, 'encode');
  await new Promise<void>((resolve) => setTimeout(resolve, 0));

  const bytes = encodeGif({ width, height, frames, loop: 0 });
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy.buffer], { type: 'image/gif' });
}
