import { downscaleImage, warpPerspective } from './perspective.js';
import {
  adaptiveThresholdIntegral,
  boxBlurSeparable,
  morphAdjust,
  toGrayscale,
} from './preprocess.js';
import { zhangSuenThinning } from './skeletonize.js';
import { traceSkeletonToPolylines } from './tracePolylines.js';
import type { RgbaImage, TracePipelineOptions, TracePipelineResult } from './types.js';

export * from './types.js';
export * from './perspective.js';
export * from './preprocess.js';
export * from './skeletonize.js';
export * from './tracePolylines.js';
export * from './fitAndCalibrate.js';
export * from './browserDecode.js';

/**
 * Run the complete client-side image tracing pipeline:
 * 1. Downscale to <= maxLongSide (default 2000 px) and apply optional 4-corner perspective warp.
 * 2. Grayscale + separable blur + integral-image adaptive thresholding + thickness morphology.
 * 3. Zhang-Suen 1-px skeletonization.
 * 4. Junction-splitting polyline tracing, spur pruning, and optional lasso filtering.
 */
export function traceImagePipeline(
  sourceImage: RgbaImage,
  options: TracePipelineOptions = {},
): TracePipelineResult {
  const t0 = performance.now();
  const maxLongSide = options.maxLongSide ?? 2000;

  let working = downscaleImage(sourceImage, maxLongSide);
  if (options.perspectiveCorners) {
    working = warpPerspective(working, options.perspectiveCorners, maxLongSide);
  }

  const { width, height } = working;
  const gray = toGrayscale(working);
  const blurred =
    (options.blurRadius ?? 1) > 0
      ? boxBlurSeparable(gray, width, height, options.blurRadius ?? 1)
      : gray;

  const rawBinary = adaptiveThresholdIntegral(
    blurred,
    width,
    height,
    options.adaptiveWindowRadius ?? 15,
    options.thresholdBias ?? 12,
    options.invert ?? false,
  );

  const binary =
    options.thicknessDelta && options.thicknessDelta !== 0
      ? morphAdjust(rawBinary, width, height, options.thicknessDelta)
      : rawBinary;

  const skeleton = zhangSuenThinning(binary, width, height);

  const curves = traceSkeletonToPolylines(skeleton, width, height, {
    minSpurLengthPx: options.minSpurLengthPx ?? 12,
    minCurveLengthPx: options.minCurveLengthPx ?? 20,
    lassoPolygon: options.lassoPolygon ?? null,
  });

  return {
    width,
    height,
    binary,
    skeleton,
    curves,
    elapsedMs: performance.now() - t0,
  };
}
