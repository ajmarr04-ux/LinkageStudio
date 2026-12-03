<script lang="ts">
  import {
    displayToMm,
    mmToDisplay,
    type Vec2,
  } from '@linkage-studio/core';
  import {
    computeCalibrationTransform,
    decodeImageFileInBrowser,
    douglasPeucker,
    fitTracedPolylineToTarget,
    joinSelectedCurves,
    rgbaImageToCanvas,
    traceImagePipeline,
    warpPerspective,
    type AxisLockMode,
    type PerspectiveCorners,
    type RgbaImage,
    type TracePipelineResult,
  } from '@linkage-studio/trace';
  import { inverse } from '../../state/inverse.svelte.js';
  import { studio } from '../../state/studio.svelte.js';

  interface Props {
    onClose: () => void;
  }

  let { onClose }: Props = $props();

  type WizardStep = 1 | 2 | 3 | 4;
  let step = $state<WizardStep>(1);

  // Loaded image state
  let fileName = $state<string>('');
  let rawImage = $state<RgbaImage | null>(null);
  let naturalSize = $state<{ w: number; h: number } | null>(null);
  let errorMsg = $state<string | null>(null);
  let busy = $state<boolean>(false);

  // Step 1: Perspective correction
  let usePerspective = $state<boolean>(false);
  let corners = $state<PerspectiveCorners>([
    [0, 0],
    [100, 0],
    [100, 100],
    [0, 100],
  ]);
  let draggingCorner = $state<number | null>(null);

  // Working (optionally perspective-warped) image & offscreen canvas for fast preview
  let workingImage = $state<RgbaImage | null>(null);
  let workingCanvas = $state<HTMLCanvasElement | null>(null);

  // Step 2: Threshold / skeleton parameters
  let thresholdBias = $state<number>(12);
  let thicknessDelta = $state<number>(0);
  let minSpurLengthPx = $state<number>(12);
  let invert = $state<boolean>(false);
  let previewLayer = $state<'overlay' | 'binary' | 'skeleton'>('overlay');

  // Step 3: Curve picking, lasso & simplification
  let traceResult = $state<TracePipelineResult | null>(null);
  let selectedCurveIds = $state<number[]>([]);
  let lassoMode = $state<boolean>(false);
  let lassoPoints = $state<Vec2[]>([]);
  let drawingLasso = $state<boolean>(false);
  let simplifyEpsilonPx = $state<number>(2.0);
  let forceClosed = $state<boolean | null>(null);

  // Step 4: Scale & axis calibration
  let calP1 = $state<Vec2>([40, 100]);
  let calP2 = $state<Vec2>([240, 100]);
  let calAxisPoint = $state<Vec2 | null>(null);
  let calAxisLock = $state<AxisLockMode>('none');
  let calClickTarget = $state<'p1' | 'p2' | 'axis'>('p1');
  let calDistanceDisplay = $state<number>(100);
  let keepUnderlay = $state<boolean>(true);
  let underlayOpacity = $state<number>(0.35);

  let previewCanvasEl = $state<HTMLCanvasElement | undefined>();

  const CURVE_COLORS = [
    '#2563eb',
    '#dc2626',
    '#059669',
    '#9333ea',
    '#d97706',
    '#0891b2',
    '#db2777',
  ];

  function resetCornersFor(img: RgbaImage) {
    const padX = Math.round(img.width * 0.04);
    const padY = Math.round(img.height * 0.04);
    corners = [
      [padX, padY],
      [img.width - 1 - padX, padY],
      [img.width - 1 - padX, img.height - 1 - padY],
      [padX, img.height - 1 - padY],
    ];
  }

  function resetCalibrationFor(w: number, h: number) {
    calP1 = [Math.round(w * 0.25), Math.round(h * 0.5)];
    calP2 = [Math.round(w * 0.75), Math.round(h * 0.5)];
    calAxisPoint = null;
    calAxisLock = 'none';
    calClickTarget = 'p1';
    calDistanceDisplay = Number(mmToDisplay(100, studio.unit).toFixed(2));
  }

  async function loadFile(file: File) {
    errorMsg = null;
    busy = true;
    try {
      const decoded = await decodeImageFileInBrowser(file, 2000);
      fileName = file.name;
      rawImage = decoded.image;
      naturalSize = { w: decoded.naturalWidth, h: decoded.naturalHeight };
      usePerspective = false;
      resetCornersFor(decoded.image);
      workingImage = decoded.image;
      workingCanvas = rgbaImageToCanvas(decoded.image);
      resetCalibrationFor(decoded.image.width, decoded.image.height);
      lassoPoints = [];
      selectedCurveIds = [];
      forceClosed = null;
      runTrace();
      step = 2;
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : 'Failed to decode image';
    } finally {
      busy = false;
    }
  }

  function handleFileInput(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (file) {
      void loadFile(file);
    }
    input.value = '';
  }

  function handleDrop(e: DragEvent) {
    e.preventDefault();
    const file = e.dataTransfer?.files?.[0];
    if (file) {
      void loadFile(file);
    }
  }

  function rebuildWorkingImage() {
    if (!rawImage) return;
    try {
      const next = usePerspective ? warpPerspective(rawImage, corners, 2000) : rawImage;
      workingImage = next;
      workingCanvas = rgbaImageToCanvas(next);
      resetCalibrationFor(next.width, next.height);
      errorMsg = null;
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : 'Invalid perspective corners';
    }
  }

  function runTrace() {
    if (!workingImage) return;
    errorMsg = null;
    try {
      const res = traceImagePipeline(workingImage, {
        maxLongSide: 2000,
        blurRadius: 1,
        adaptiveWindowRadius: 15,
        thresholdBias,
        thicknessDelta,
        invert,
        minSpurLengthPx,
        minCurveLengthPx: 20,
        lassoPolygon: lassoPoints.length >= 3 ? lassoPoints : null,
      });
      traceResult = res;
      // Preserve still-valid selections or auto-select the longest curve
      const validIds = selectedCurveIds.filter((id) => res.curves.some((c) => c.id === id));
      if (validIds.length > 0) {
        selectedCurveIds = validIds;
      } else if (res.curves.length > 0) {
        selectedCurveIds = [res.curves[0]!.id];
      } else {
        selectedCurveIds = [];
      }
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : 'Image trace failed';
    }
  }

  const joinedSelection = $derived.by(() => {
    if (!traceResult || selectedCurveIds.length === 0) {
      return { points: [] as Vec2[], closed: false };
    }
    return joinSelectedCurves(traceResult.curves, selectedCurveIds);
  });

  const effectiveClosed = $derived(forceClosed ?? joinedSelection.closed);

  const simplifiedPreview = $derived.by(() => {
    if (joinedSelection.points.length < 2) return [] as Vec2[];
    return douglasPeucker(joinedSelection.points, simplifyEpsilonPx);
  });

  // Convert pointer event on preview canvas to image pixel coordinates
  function eventToImagePx(e: PointerEvent): Vec2 | null {
    const canvas = previewCanvasEl;
    const img = step === 1 ? rawImage : workingImage;
    if (!canvas || !img) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const u = (e.clientX - rect.left) / rect.width;
    const v = (e.clientY - rect.top) / rect.height;
    return [
      Math.max(0, Math.min(img.width - 1, u * img.width)),
      Math.max(0, Math.min(img.height - 1, v * img.height)),
    ];
  }

  function handleCanvasPointerDown(e: PointerEvent) {
    const pt = eventToImagePx(e);
    if (!pt) return;

    if (step === 1 && usePerspective && rawImage) {
      const hitRadius = Math.max(16, Math.max(rawImage.width, rawImage.height) * 0.03);
      let bestIdx = -1;
      let bestDist = hitRadius;
      for (let i = 0; i < 4; i++) {
        const d = Math.hypot(pt[0] - corners[i]![0], pt[1] - corners[i]![1]);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      if (bestIdx !== -1) {
        draggingCorner = bestIdx;
        (e.currentTarget as HTMLCanvasElement).setPointerCapture(e.pointerId);
      }
      return;
    }

    if (step === 3 && traceResult) {
      if (lassoMode) {
        drawingLasso = true;
        lassoPoints = [pt];
        (e.currentTarget as HTMLCanvasElement).setPointerCapture(e.pointerId);
        return;
      }

      // Hit-test candidate curves
      const hitRadius = Math.max(14, Math.max(traceResult.width, traceResult.height) * 0.025);
      let bestId = -1;
      let bestDist = hitRadius;
      for (const curve of traceResult.curves) {
        for (let i = 0; i < curve.points.length; i += 2) {
          const cp = curve.points[i]!;
          const d = Math.hypot(pt[0] - cp[0], pt[1] - cp[1]);
          if (d < bestDist) {
            bestDist = d;
            bestId = curve.id;
          }
        }
      }
      if (bestId !== -1) {
        toggleCurveSelection(bestId);
      }
      return;
    }

    if (step === 4) {
      if (calClickTarget === 'p1') {
        calP1 = pt;
        calClickTarget = 'p2';
      } else if (calClickTarget === 'p2') {
        calP2 = pt;
        calClickTarget = calAxisLock !== 'none' ? 'axis' : 'p1';
      } else {
        calAxisPoint = pt;
        calClickTarget = 'p1';
      }
    }
  }

  function handleCanvasPointerMove(e: PointerEvent) {
    const pt = eventToImagePx(e);
    if (!pt) return;

    if (step === 1 && draggingCorner !== null) {
      const next: PerspectiveCorners = [
        [...corners[0]!] as Vec2,
        [...corners[1]!] as Vec2,
        [...corners[2]!] as Vec2,
        [...corners[3]!] as Vec2,
      ];
      next[draggingCorner] = pt;
      corners = next;
      return;
    }

    if (step === 3 && drawingLasso) {
      const last = lassoPoints[lassoPoints.length - 1];
      if (!last || Math.hypot(pt[0] - last[0], pt[1] - last[1]) >= 4) {
        lassoPoints = [...lassoPoints, pt];
      }
    }
  }

  function handleCanvasPointerUp() {
    if (draggingCorner !== null) {
      draggingCorner = null;
      rebuildWorkingImage();
      runTrace();
    }
    if (drawingLasso) {
      drawingLasso = false;
      lassoMode = false;
      runTrace();
    }
  }

  function toggleCurveSelection(id: number) {
    if (selectedCurveIds.includes(id)) {
      selectedCurveIds = selectedCurveIds.filter((x) => x !== id);
    } else {
      selectedCurveIds = [...selectedCurveIds, id];
    }
  }

  function goToStep(next: WizardStep) {
    if (next > 1 && !rawImage) return;
    if (step === 1 && next > 1) {
      rebuildWorkingImage();
      runTrace();
    }
    if (next === 3 && !traceResult) {
      runTrace();
    }
    step = next;
  }

  function applyTracedTarget() {
    if (!workingImage || !workingCanvas || joinedSelection.points.length < 2) {
      errorMsg = 'Select at least one traced curve before applying.';
      return;
    }
    const distMm = displayToMm(calDistanceDisplay, studio.unit);
    if (!Number.isFinite(distMm) || distMm <= 0) {
      errorMsg = 'Enter a positive real-world calibration distance.';
      return;
    }

    try {
      const transform = computeCalibrationTransform(
        workingImage.width,
        workingImage.height,
        {
          p1: calP1,
          p2: calP2,
          distanceMm: distMm,
          axisPoint: calAxisLock !== 'none' ? calAxisPoint : null,
          axisLock: calAxisLock,
        },
        [0, 0],
      );

      const target = fitTracedPolylineToTarget(joinedSelection.points, transform, {
        simplifyEpsilonPx,
        closed: effectiveClosed,
      });

      inverse.setTarget(target);
      if (keepUnderlay) {
        inverse.setImageUnderlay({
          source: workingCanvas,
          widthPx: transform.widthPx,
          heightPx: transform.heightPx,
          originPx: transform.originPx,
          originWorld: transform.originWorld,
          mmPerPx: transform.mmPerPx,
          rotationRad: transform.rotationRad,
          opacity: underlayOpacity,
          visible: true,
        });
      } else {
        inverse.clearImageUnderlay();
      }

      studio.requestFitView();
      studio.showNotice(
        `Traced target applied (${target.controlPoints?.length ?? target.points.length} spline pts)`,
        'success',
      );
      onClose();
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : 'Calibration failed';
    }
  }

  // Render preview canvas whenever state changes
  $effect(() => {
    const canvas = previewCanvasEl;
    const img = step === 1 ? rawImage : workingImage;
    if (!canvas || !img) return;

    // Read all reactive dependencies
    void usePerspective;
    void corners;
    void previewLayer;
    void traceResult;
    void selectedCurveIds;
    void lassoPoints;
    void simplifiedPreview;
    void calP1;
    void calP2;
    void calAxisPoint;
    void calAxisLock;

    const maxPreviewW = 640;
    const maxPreviewH = 420;
    const scale = Math.min(1, maxPreviewW / img.width, maxPreviewH / img.height);
    const pw = Math.max(1, Math.round(img.width * scale));
    const ph = Math.max(1, Math.round(img.height * scale));
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, pw, ph);

    if (step === 2 && previewLayer !== 'overlay' && traceResult) {
      // Draw binary or skeleton mask directly
      const mask = previewLayer === 'binary' ? traceResult.binary : traceResult.skeleton;
      const tmp = document.createElement('canvas');
      tmp.width = traceResult.width;
      tmp.height = traceResult.height;
      const tctx = tmp.getContext('2d');
      if (tctx) {
        const idata = tctx.createImageData(traceResult.width, traceResult.height);
        const d = idata.data;
        for (let i = 0; i < mask.length; i++) {
          const on = mask[i] === 1;
          const off = i << 2;
          d[off] = on ? 15 : 248;
          d[off + 1] = on ? 23 : 250;
          d[off + 2] = on ? 42 : 252;
          d[off + 3] = 255;
        }
        tctx.putImageData(idata, 0, 0);
        ctx.drawImage(tmp, 0, 0, pw, ph);
      }
    } else {
      const srcCanvas = step === 1 ? rgbaImageToCanvas(img) : workingCanvas;
      if (srcCanvas) {
        ctx.drawImage(srcCanvas, 0, 0, pw, ph);
      }
    }

    const sx = pw / img.width;
    const sy = ph / img.height;

    // Step 1: perspective quad overlay
    if (step === 1 && usePerspective) {
      ctx.save();
      ctx.strokeStyle = '#2563eb';
      ctx.lineWidth = 2;
      ctx.beginPath();
      corners.forEach((c, idx) => {
        if (idx === 0) ctx.moveTo(c[0] * sx, c[1] * sy);
        else ctx.lineTo(c[0] * sx, c[1] * sy);
      });
      ctx.closePath();
      ctx.stroke();

      const labels = ['TL', 'TR', 'BR', 'BL'];
      corners.forEach((c, idx) => {
        const cx = c[0] * sx;
        const cy = c[1] * sy;
        ctx.fillStyle = '#2563eb';
        ctx.beginPath();
        ctx.arc(cx, cy, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fillStyle = '#fff';
        ctx.font = 'bold 9px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(labels[idx]!, cx, cy);
      });
      ctx.restore();
    }

    // Step 2 & 3: draw candidate curves overlay
    if ((step === 2 || step === 3) && traceResult && previewLayer === 'overlay') {
      ctx.save();
      for (const curve of traceResult.curves) {
        const isSel = selectedCurveIds.includes(curve.id);
        const col = CURVE_COLORS[curve.id % CURVE_COLORS.length]!;
        ctx.strokeStyle = step === 3 ? (isSel ? '#ef4444' : col) : '#2563eb';
        ctx.lineWidth = isSel ? 3.5 : 2;
        ctx.globalAlpha = step === 3 && !isSel ? 0.55 : 0.92;
        ctx.beginPath();
        curve.points.forEach((p, idx) => {
          if (idx === 0) ctx.moveTo(p[0] * sx, p[1] * sy);
          else ctx.lineTo(p[0] * sx, p[1] * sy);
        });
        if (curve.closed) ctx.closePath();
        ctx.stroke();
      }
      ctx.restore();
    }

    // Step 3: draw lasso polygon & simplified spline control points
    if (step === 3) {
      if (lassoPoints.length >= 2) {
        ctx.save();
        ctx.strokeStyle = '#d97706';
        ctx.fillStyle = 'rgba(217, 119, 6, 0.12)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([5, 3]);
        ctx.beginPath();
        lassoPoints.forEach((p, idx) => {
          if (idx === 0) ctx.moveTo(p[0] * sx, p[1] * sy);
          else ctx.lineTo(p[0] * sx, p[1] * sy);
        });
        if (!drawingLasso) ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }

      if (simplifiedPreview.length >= 2) {
        ctx.save();
        ctx.fillStyle = '#fff';
        ctx.strokeStyle = '#dc2626';
        ctx.lineWidth = 1.5;
        for (const p of simplifiedPreview) {
          ctx.beginPath();
          ctx.arc(p[0] * sx, p[1] * sy, 3.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    // Step 4: draw selected curve + scale bar (P1-P2) + optional axis ray (P1-P3)
    if (step === 4) {
      if (joinedSelection.points.length >= 2) {
        ctx.save();
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 3;
        ctx.beginPath();
        joinedSelection.points.forEach((p, idx) => {
          if (idx === 0) ctx.moveTo(p[0] * sx, p[1] * sy);
          else ctx.lineTo(p[0] * sx, p[1] * sy);
        });
        if (effectiveClosed) ctx.closePath();
        ctx.stroke();
        ctx.restore();
      }

      ctx.save();
      const x1 = calP1[0] * sx;
      const y1 = calP1[1] * sy;
      const x2 = calP2[0] * sx;
      const y2 = calP2[1] * sy;

      ctx.strokeStyle = '#059669';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      for (const [x, y, label] of [
        [x1, y1, '1'],
        [x2, y2, '2'],
      ] as const) {
        ctx.fillStyle = '#059669';
        ctx.beginPath();
        ctx.arc(x, y, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fillStyle = '#fff';
        ctx.font = 'bold 10px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, x, y);
      }

      if (calAxisLock !== 'none' && calAxisPoint) {
        const x3 = calAxisPoint[0] * sx;
        const y3 = calAxisPoint[1] * sy;
        ctx.strokeStyle = '#2563eb';
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x3, y3);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#2563eb';
        ctx.beginPath();
        ctx.arc(x3, y3, 6, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  });

  function handleKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      onClose();
    }
  }
</script>

<svelte:window onkeydown={handleKeydown} />

<div
  class="trace-backdrop"
  role="dialog"
  aria-modal="true"
  aria-labelledby="trace-modal-title"
  tabindex="-1"
  onclick={(e) => {
    if (e.target === e.currentTarget) onClose();
  }}
  onkeydown={(e) => {
    if (e.key === 'Escape') onClose();
  }}
>
  <div class="trace-modal">
    <header class="trace-header">
      <div>
        <h2 id="trace-modal-title">Trace Target from Image</h2>
        <p class="trace-sub">
          Client-side tracing (PNG, JPEG, WebP, HEIC) — images never leave your browser.
        </p>
      </div>
      <button type="button" class="close-btn" aria-label="Close image trace wizard" onclick={onClose}>
        ✕
      </button>
    </header>

    <nav class="step-bar" aria-label="Trace wizard steps">
      <button type="button" class:active={step === 1} onclick={() => goToStep(1)}>
        1. Load &amp; Straighten
      </button>
      <button type="button" class:active={step === 2} disabled={!rawImage} onclick={() => goToStep(2)}>
        2. Clean &amp; Thin
      </button>
      <button type="button" class:active={step === 3} disabled={!rawImage} onclick={() => goToStep(3)}>
        3. Pick Curve
      </button>
      <button type="button" class:active={step === 4} disabled={!rawImage || joinedSelection.points.length < 2} onclick={() => goToStep(4)}>
        4. Scale &amp; Apply
      </button>
    </nav>

    <div class="trace-body">
      <div
        class="preview-stage"
        ondragover={(e) => e.preventDefault()}
        ondrop={handleDrop}
        role="region"
        aria-label="Image trace preview"
      >
        {#if !rawImage}
          <label class="drop-zone" for="trace-file-input">
            <strong>Drop a photo or scanned sketch here</strong>
            <span>or click to choose PNG, JPEG, WebP (or HEIC in Safari)</span>
            <input
              id="trace-file-input"
              type="file"
              accept="image/png,image/jpeg,image/webp,image/heic,image/heif"
              onchange={handleFileInput}
            />
          </label>
        {:else}
          <canvas
            bind:this={previewCanvasEl}
            id="trace-preview-canvas"
            class="preview-canvas"
            onpointerdown={handleCanvasPointerDown}
            onpointermove={handleCanvasPointerMove}
            onpointerup={handleCanvasPointerUp}
          ></canvas>
          <div class="preview-meta">
            <span>{fileName}</span>
            {#if naturalSize}
              <span>{naturalSize.w}×{naturalSize.h} px</span>
            {/if}
            {#if traceResult}
              <span>{traceResult.curves.length} curves · {Math.round(traceResult.elapsedMs)} ms</span>
            {/if}
          </div>
        {/if}
      </div>

      <aside class="controls-col">
        {#if step === 1}
          <div class="ctrl-card">
            <h4>Image Source</h4>
            <label class="file-btn" for="trace-file-replace">
              {rawImage ? 'Choose Different Image…' : 'Choose Image…'}
              <input
                id="trace-file-replace"
                type="file"
                accept="image/png,image/jpeg,image/webp,image/heic,image/heif"
                onchange={handleFileInput}
              />
            </label>
            {#if rawImage}
              <label class="check-row">
                <input
                  type="checkbox"
                  id="trace-use-perspective"
                  bind:checked={usePerspective}
                  onchange={() => {
                    rebuildWorkingImage();
                    runTrace();
                  }}
                />
                <span>4-corner perspective correction</span>
              </label>
              {#if usePerspective}
                <p class="hint">Drag the TL, TR, BR, BL handles onto the four corners of the page.</p>
                <button
                  type="button"
                  onclick={() => {
                    if (rawImage) {
                      resetCornersFor(rawImage);
                      rebuildWorkingImage();
                      runTrace();
                    }
                  }}
                >
                  Reset Corners
                </button>
              {/if}
            {/if}
          </div>
        {:else if step === 2}
          <div class="ctrl-card">
            <h4>Adaptive Threshold &amp; Skeleton</h4>
            <label class="slider-row">
              <span>Threshold bias: <strong>{thresholdBias}</strong></span>
              <input
                type="range"
                id="trace-threshold-slider"
                min="2"
                max="40"
                step="1"
                bind:value={thresholdBias}
                onchange={runTrace}
              />
            </label>
            <label class="slider-row">
              <span>Line thickness: <strong>{thicknessDelta > 0 ? `+${thicknessDelta}` : thicknessDelta}</strong></span>
              <input
                type="range"
                id="trace-thickness-slider"
                min="-2"
                max="2"
                step="1"
                bind:value={thicknessDelta}
                onchange={runTrace}
              />
            </label>
            <label class="slider-row">
              <span>Spur removal: <strong>{minSpurLengthPx} px</strong></span>
              <input
                type="range"
                id="trace-spur-slider"
                min="0"
                max="40"
                step="2"
                bind:value={minSpurLengthPx}
                onchange={runTrace}
              />
            </label>
            <label class="check-row">
              <input type="checkbox" bind:checked={invert} onchange={runTrace} />
              <span>Light lines on dark background</span>
            </label>
            <div class="btn-row">
              <button type="button" class:active={previewLayer === 'overlay'} onclick={() => (previewLayer = 'overlay')}>
                Overlay
              </button>
              <button type="button" class:active={previewLayer === 'binary'} onclick={() => (previewLayer = 'binary')}>
                Binary
              </button>
              <button type="button" class:active={previewLayer === 'skeleton'} onclick={() => (previewLayer = 'skeleton')}>
                Skeleton
              </button>
            </div>
          </div>
        {:else if step === 3}
          <div class="ctrl-card">
            <h4>Pick Curve(s) &amp; Simplify</h4>
            <p class="hint">
              Click any highlighted curve on the image (or below) to select it. Select multiple segments to join them.
            </p>
            <div class="btn-row">
              <button
                type="button"
                id="trace-btn-lasso"
                class:active={lassoMode}
                onclick={() => {
                  lassoMode = !lassoMode;
                  if (lassoMode) lassoPoints = [];
                }}
              >
                {lassoMode ? 'Drawing Lasso…' : 'Draw Lasso Region'}
              </button>
              {#if lassoPoints.length > 0}
                <button
                  type="button"
                  onclick={() => {
                    lassoPoints = [];
                    runTrace();
                  }}
                >
                  Clear Lasso
                </button>
              {/if}
            </div>
            <label class="slider-row">
              <span>Simplify (Douglas–Peucker): <strong>{simplifyEpsilonPx.toFixed(1)} px</strong></span>
              <input
                type="range"
                id="trace-simplify-slider"
                min="0.5"
                max="8"
                step="0.5"
                bind:value={simplifyEpsilonPx}
              />
            </label>
            <label class="check-row">
              <input
                type="checkbox"
                checked={effectiveClosed}
                onchange={(e) => (forceClosed = (e.currentTarget as HTMLInputElement).checked)}
              />
              <span>Closed loop ({simplifiedPreview.length} spline control pts)</span>
            </label>

            {#if traceResult && traceResult.curves.length > 0}
              <div class="curve-list" role="listbox" aria-label="Detected candidate curves">
                {#each traceResult.curves.slice(0, 12) as c (c.id)}
                  {@const picked = selectedCurveIds.includes(c.id)}
                  <button
                    type="button"
                    class="curve-item"
                    class:selected={picked}
                    onclick={() => toggleCurveSelection(c.id)}
                  >
                    <span class="swatch" style="background: {CURVE_COLORS[c.id % CURVE_COLORS.length]}"></span>
                    <span>Curve #{c.id + 1}</span>
                    <span class="mono">{Math.round(c.lengthPx)} px{c.closed ? ' · closed' : ''}</span>
                  </button>
                {/each}
              </div>
            {:else}
              <p class="hint">No curves detected. Try adjusting the threshold bias in Step 2.</p>
            {/if}
          </div>
        {:else}
          <div class="ctrl-card">
            <h4>Calibrate Scale &amp; Axis</h4>
            <p class="hint">
              Click two reference points (1 &amp; 2) on the image — e.g. a ruler — and enter the real distance between them.
            </p>
            <div class="btn-row">
              <button type="button" class:active={calClickTarget === 'p1'} onclick={() => (calClickTarget = 'p1')}>
                Set Point 1
              </button>
              <button type="button" class:active={calClickTarget === 'p2'} onclick={() => (calClickTarget = 'p2')}>
                Set Point 2
              </button>
            </div>
            <label class="field-col">
              <span>Distance between Point 1 &amp; 2 ({studio.unit})</span>
              <input
                type="number"
                id="trace-scale-distance"
                min="0.1"
                step="1"
                bind:value={calDistanceDisplay}
              />
            </label>
            <label class="field-col">
              <span>Optional 3rd-click axis orientation</span>
              <select
                id="trace-axis-lock"
                bind:value={calAxisLock}
                onchange={() => {
                  if (calAxisLock !== 'none') calClickTarget = 'axis';
                }}
              >
                <option value="none">No rotation</option>
                <option value="horizontal">Align P1→P3 to Horizontal (+X)</option>
                <option value="vertical">Align P1→P3 to Vertical (+Y)</option>
              </select>
            </label>
            {#if calAxisLock !== 'none'}
              <button type="button" class:active={calClickTarget === 'axis'} onclick={() => (calClickTarget = 'axis')}>
                {calAxisPoint ? 'Re-pick Axis Point 3' : 'Click Axis Point 3 on Image'}
              </button>
            {/if}
            <label class="check-row">
              <input type="checkbox" id="trace-keep-underlay" bind:checked={keepUnderlay} />
              <span>Keep image as canvas underlay</span>
            </label>
            {#if keepUnderlay}
              <label class="slider-row">
                <span>Underlay opacity: <strong>{Math.round(underlayOpacity * 100)}%</strong></span>
                <input type="range" min="0.05" max="0.9" step="0.05" bind:value={underlayOpacity} />
              </label>
            {/if}
          </div>
        {/if}

        {#if errorMsg}
          <div class="err-banner" role="alert">{errorMsg}</div>
        {/if}
      </aside>
    </div>

    <footer class="trace-footer">
      <button type="button" onclick={onClose}>Cancel</button>
      <div class="footer-right">
        {#if step > 1}
          <button type="button" onclick={() => goToStep((step - 1) as WizardStep)}>Back</button>
        {/if}
        {#if step < 4}
          <button
            type="button"
            id="trace-btn-next"
            class="btn-primary"
            disabled={!rawImage || busy || (step === 3 && joinedSelection.points.length < 2)}
            onclick={() => goToStep((step + 1) as WizardStep)}
          >
            Next
          </button>
        {:else}
          <button
            type="button"
            id="trace-btn-apply"
            class="btn-primary"
            disabled={joinedSelection.points.length < 2}
            onclick={applyTracedTarget}
          >
            Apply to Target
          </button>
        {/if}
      </div>
    </footer>
  </div>
</div>

<style>
  .trace-backdrop {
    position: fixed;
    inset: 0;
    z-index: 60;
    background: rgba(15, 23, 42, 0.58);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
  }

  .trace-modal {
    width: min(980px, 100%);
    max-height: 92vh;
    background: var(--bg-panel);
    color: var(--text-primary);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    box-shadow: 0 20px 50px rgba(0, 0, 0, 0.35);
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .trace-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    padding: 12px 16px;
    border-bottom: 1px solid var(--border);
  }

  .trace-header h2 {
    margin: 0;
    font-size: 15px;
  }

  .trace-sub {
    margin: 2px 0 0;
    font-size: 11px;
    color: var(--text-muted);
  }

  .close-btn {
    background: transparent;
    border: 1px solid var(--border);
    color: var(--text-primary);
    border-radius: var(--radius-sm);
    width: 28px;
    height: 28px;
    cursor: pointer;
  }

  .step-bar {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 6px;
    padding: 8px 16px;
    background: var(--bg-surface);
    border-bottom: 1px solid var(--border);
  }

  .step-bar button {
    padding: 6px 8px;
    font-size: 11px;
    font-weight: 500;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-panel);
    color: var(--text-secondary);
    cursor: pointer;
  }

  .step-bar button.active {
    background: var(--accent);
    border-color: var(--accent);
    color: #fff;
  }

  .step-bar button:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  .trace-body {
    display: grid;
    grid-template-columns: 1fr 280px;
    gap: 12px;
    padding: 14px 16px;
    overflow-y: auto;
    flex: 1;
  }

  .preview-stage {
    background: var(--bg-surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    min-height: 360px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 10px;
    gap: 8px;
  }

  .drop-zone {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 6px;
    width: 100%;
    height: 100%;
    min-height: 300px;
    border: 2px dashed var(--border);
    border-radius: var(--radius-sm);
    cursor: pointer;
    text-align: center;
    padding: 20px;
    font-size: 12px;
    color: var(--text-secondary);
  }

  .drop-zone input,
  .file-btn input {
    display: none;
  }

  .preview-canvas {
    max-width: 100%;
    max-height: 420px;
    border: 1px solid var(--border);
    border-radius: 3px;
    cursor: crosshair;
    touch-action: none;
  }

  .preview-meta {
    display: flex;
    gap: 12px;
    font-size: 11px;
    color: var(--text-muted);
  }

  .controls-col {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .ctrl-card {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px;
    background: var(--bg-surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
  }

  .ctrl-card h4 {
    margin: 0;
    font-size: 12px;
  }

  .hint {
    margin: 0;
    font-size: 11px;
    line-height: 1.4;
    color: var(--text-muted);
  }

  .file-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 6px 10px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-panel);
    font-size: 12px;
    cursor: pointer;
  }

  .slider-row,
  .field-col {
    display: flex;
    flex-direction: column;
    gap: 3px;
    font-size: 11px;
    color: var(--text-secondary);
  }

  .field-col input,
  .field-col select {
    padding: 5px 7px;
    font-size: 12px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-panel);
    color: var(--text-primary);
  }

  .check-row {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 11px;
    color: var(--text-primary);
  }

  .btn-row {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
  }

  .btn-row button,
  .ctrl-card > button {
    padding: 5px 8px;
    font-size: 11px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-panel);
    color: var(--text-primary);
    cursor: pointer;
  }

  .btn-row button.active,
  .ctrl-card > button.active {
    background: var(--accent);
    border-color: var(--accent);
    color: #fff;
  }

  .curve-list {
    display: flex;
    flex-direction: column;
    gap: 4px;
    max-height: 170px;
    overflow-y: auto;
  }

  .curve-item {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 5px 8px;
    font-size: 11px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-panel);
    color: var(--text-primary);
    cursor: pointer;
  }

  .curve-item.selected {
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 14%, var(--bg-panel));
  }

  .curve-item .mono {
    margin-left: auto;
    color: var(--text-muted);
    font-family: var(--font-mono);
  }

  .swatch {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    flex-shrink: 0;
  }

  .err-banner {
    padding: 8px 10px;
    border-radius: var(--radius-sm);
    background: rgba(220, 38, 38, 0.12);
    border: 1px solid rgba(220, 38, 38, 0.45);
    color: #b91c1c;
    font-size: 11px;
  }

  .trace-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 10px 16px;
    border-top: 1px solid var(--border);
    background: var(--bg-surface);
  }

  .footer-right {
    display: flex;
    gap: 8px;
  }

  .trace-footer button {
    padding: 6px 14px;
    font-size: 12px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-panel);
    color: var(--text-primary);
    cursor: pointer;
  }

  .trace-footer button.btn-primary {
    background: var(--accent);
    border-color: var(--accent);
    color: #fff;
    font-weight: 600;
  }

  .trace-footer button:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  @media (max-width: 760px) {
    .trace-body {
      grid-template-columns: 1fr;
    }
  }
</style>
