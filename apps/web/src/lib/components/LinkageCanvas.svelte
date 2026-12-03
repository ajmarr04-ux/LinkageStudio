<script lang="ts">
  import { onMount } from 'svelte';
  import {
    getTopologyForMechanism,
    solveMechanismPose,
    sweepMechanism,
    type Bounds2D,
    type GroundPivotId,
    type MechanismConfig,
    type Vec2,
  } from '@linkage-studio/core';
  import { studio, type JointId } from '../state/studio.svelte.js';
  import { inverse } from '../state/inverse.svelte.js';
  import { fitCameraToBounds, screenToWorld, type Camera } from '../canvas/camera.js';
  import {
    formatHoverReadout,
    hitTestScene,
    renderCanvas,
    renderImageUnderlay,
    type HoverTarget,
  } from '../canvas/renderer.js';
  import {
    hitTestBoxHandle,
    hitTestPrecisionPoint,
    hitTestSplineControlPoint,
    renderInverseOverlay,
    type BoxHandle,
  } from '../canvas/inverseOverlay.js';
  import { renderAnalysisOverlay } from '../canvas/analysisOverlay.js';
  import { renderPhysicalOverlay } from '../canvas/physicalOverlay.js';

  let containerEl: HTMLElement | undefined = $state();
  let canvasEl: HTMLCanvasElement | undefined = $state();
  let jointAnnouncement = $state('');

  let width = $state(800);
  let height = $state(600);
  let camera = $state<Camera>({ cx: 45, cy: 15, zoom: 3.4 });

  let hover = $state<HoverTarget>(null);
  let draggingJoint = $state<JointId | null>(null);
  let panning = $state(false);
  let panStart = { sx: 0, sy: 0, cx: 0, cy: 0 };

  // Inverse mode interaction state
  let hoveredControlIdx = $state<number | null>(null);
  let draggingControlIdx = $state<number | null>(null);
  let draggingPrecisionIdx = $state<number | null>(null);
  let drawingFreehand = $state(false);
  let movingTarget = $state(false);
  let moveTargetLastWorld: Vec2 = [0, 0];
  let draggingBoxHandle = $state<BoxHandle | null>(null);
  let drawingBoxAnchor: Vec2 | null = null;
  let drawingPivotId: GroundPivotId | null = null;
  let drawingPivotAnchor: Vec2 | null = null;

  let dirty = true;
  let rafId: number | null = null;
  let hasInitialFit = false;

  const jointIds = $derived(getTopologyForMechanism(studio.mechanism).allJoints);

  // Active preview mechanism in Inverse mode (supports 4-bar, Watt II, Stephenson III, and cognates)
  const inversePreviewMech = $derived.by<MechanismConfig | null>(() => {
    if (studio.mode !== 'inverse' || !inverse.activePreviewMechanism) return null;
    return inverse.activePreviewMechanism;
  });

  const inversePreviewSweep = $derived.by(() => {
    if (!inversePreviewMech) return null;
    return sweepMechanism(inversePreviewMech, { numSamples: 360 });
  });

  const inversePreviewPose = $derived.by(() => {
    if (!inversePreviewMech) return null;
    return solveMechanismPose(inversePreviewMech, studio.theta);
  });

  function scheduleRedraw() {
    dirty = true;
    if (rafId === null) {
      rafId = requestAnimationFrame(flushRedraw);
    }
  }

  function flushRedraw() {
    rafId = null;
    if (!dirty || !canvasEl) return;
    dirty = false;

    const ctx = canvasEl.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.max(1, Math.floor(width * dpr));
    const targetH = Math.max(1, Math.floor(height * dpr));
    if (canvasEl.width !== targetW || canvasEl.height !== targetH) {
      canvasEl.width = targetW;
      canvasEl.height = targetH;
    }

    ctx.save();
    ctx.scale(dpr, dpr);

    const activeMech = inversePreviewMech ?? studio.mechanism;
    const activePose = inversePreviewPose ?? studio.pose;
    const activeSweep = inversePreviewSweep ?? studio.sweep;
    const isInverseWithoutCandidate = studio.mode === 'inverse' && !inversePreviewMech;

    renderCanvas(ctx, width, height, camera, {
      mechanism: activeMech,
      pose: activePose,
      sweep: activeSweep,
      footprint:
        studio.mode === 'forward'
          ? (studio.physical.enabled && studio.physicalReport?.envelope
              ? studio.physicalReport.envelope
              : studio.diagnostics.footprint)
          : (inverse.selectedCandidate?.footprint ?? null),
      locks: studio.locks,
      unit: studio.unit,
      theme: studio.theme,
      showJointPaths: studio.mode === 'forward' ? studio.showJointPaths : false,
      showFootprint: studio.mode === 'forward' ? studio.showFootprint : false,
      ghostCount: studio.mode === 'forward' ? studio.ghostCount : 0,
      tickIntervalDeg: studio.tickIntervalDeg,
      hover: studio.mode === 'forward' ? hover : null,
      draggingJoint: studio.mode === 'forward' ? draggingJoint : null,
      selectedJoint: studio.mode === 'forward' ? studio.selectedJoint : null,
    });

    if (studio.mode === 'forward') {
      if (studio.physical.enabled) {
        renderPhysicalOverlay(ctx, width, height, camera, {
          physical: studio.physicalNormalized,
          posePhysical: studio.posePhysical,
          editingGroundPlate: studio.editingGroundPlate,
          theme: studio.theme,
        });
      }
      renderAnalysisOverlay(ctx, width, height, camera, {
        mechanism: activeMech,
        pose: activePose,
        poseDerivatives: studio.poseDerivatives,
        loads: studio.loads,
        rpm: studio.rpm,
        showVelocityVectors: studio.showVelocityVectors,
        velocityScale: studio.velocityScale,
        theme: studio.theme,
      });
    }

    // Subtle veil over forward mechanism when in Inverse mode before candidates are found
    if (isInverseWithoutCandidate) {
      ctx.fillStyle =
        studio.theme === 'dark' ? 'rgba(15, 23, 42, 0.72)' : 'rgba(248, 250, 252, 0.75)';
      ctx.fillRect(0, 0, width, height);
    }

    if (studio.mode === 'inverse' && inverse.imageUnderlay) {
      renderImageUnderlay(ctx, width, height, camera, inverse.imageUnderlay);
    }

    renderInverseOverlay(ctx, width, height, camera, {
      mode: studio.mode,
      target: inverse.target,
      resampled: inverse.resampledTarget,
      showReferenceInForward: studio.showTargetReference,
      freehandDraft: inverse.freehandDraft,
      boundingBox: inverse.constraints.boundingBox,
      pivotConstraints: inverse.constraints.pivotConstraints,
      deviations: inverse.selectedCandidate?.deviations ?? null,
      showDeviationOverlay: inverse.showDeviationOverlay,
      hoveredControlIdx,
      draggingControlIdx,
      targetTool: inverse.targetTool,
      theme: studio.theme,
      burmesterCrankCurve: inverse.burmesterCrankCurve,
      burmesterRockerCurve: inverse.burmesterRockerCurve,
      burmesterCrankSample: inverse.burmesterCrankSample,
      burmesterRockerSample: inverse.burmesterRockerSample,
    });

    ctx.restore();
  }

  function fitView() {
    if (studio.mode === 'inverse') {
      const tb = inverse.resampledTarget?.bounds ?? null;
      const bb = inverse.constraints.boundingBox;
      const fp = inverse.selectedCandidate?.footprint ?? null;
      let combined: Bounds2D | null = null;
      for (const b of [tb, bb, fp]) {
        if (!b) continue;
        if (!combined) {
          combined = { ...b };
        } else {
          combined.minX = Math.min(combined.minX, b.minX);
          combined.maxX = Math.max(combined.maxX, b.maxX);
          combined.minY = Math.min(combined.minY, b.minY);
          combined.maxY = Math.max(combined.maxY, b.maxY);
          combined.width = combined.maxX - combined.minX;
          combined.height = combined.maxY - combined.minY;
        }
      }
      camera = fitCameraToBounds(combined ?? studio.diagnostics.footprint, width, height);
    } else {
      const bounds = studio.diagnostics.footprint ?? studio.diagnostics.curveStats.bounds;
      camera = fitCameraToBounds(bounds, width, height);
    }
    scheduleRedraw();
  }

  // Keep studio.currentView synchronized for session serialization
  $effect(() => {
    studio.currentView = { center: [camera.cx, camera.cy], zoom: camera.zoom };
  });

  // Apply explicit camera view from loaded share links / sessions
  $effect(() => {
    const pv = studio.pendingView;
    if (pv) {
      camera = { cx: pv.center[0], cy: pv.center[1], zoom: pv.zoom };
      studio.pendingView = null;
      hasInitialFit = true;
      scheduleRedraw();
    }
  });

  // Trigger redraw whenever reactive studio, inverse, or camera state changes
  $effect(() => {
    void studio.mode;
    void studio.showTargetReference;
    void studio.mechanism;
    void studio.pose;
    void studio.sweep;
    void studio.diagnostics;
    void studio.locks;
    void studio.unit;
    void studio.theme;
    void studio.showJointPaths;
    void studio.showFootprint;
    void studio.ghostCount;
    void studio.tickIntervalDeg;
    void studio.selectedJoint;
    void studio.loads;
    void studio.rpm;
    void studio.showVelocityVectors;
    void studio.velocityScale;
    void studio.poseDerivatives;
    void studio.physical;
    void studio.posePhysical;
    void studio.editingGroundPlate;
    void inverse.target;
    void inverse.resampledTarget;
    void inverse.freehandDraft;
    void inverse.imageUnderlay;
    void inverse.constraints;
    void inverse.selectedCandidate;
    void inverse.activePreviewMechanism;
    void inverse.showDeviationOverlay;
    void inverse.targetTool;
    void inverse.burmesterCrankCurve;
    void inverse.burmesterRockerCurve;
    void inverse.burmesterCrankSample;
    void inverse.burmesterRockerSample;
    void hoveredControlIdx;
    void draggingControlIdx;
    void draggingPrecisionIdx;
    void camera;
    void width;
    void height;
    void hover;
    void draggingJoint;
    scheduleRedraw();
  });

  // React to fit-view requests (F shortcut or preset load)
  $effect(() => {
    const count = studio.fitViewCounter;
    if (count > 0 && width > 0 && height > 0) {
      fitView();
    }
  });

  onMount(() => {
    // Register PNG snapshot provider
    studio.canvasSnapshotFn = () =>
      new Promise<Blob | null>((resolve) => {
        if (!canvasEl) {
          resolve(null);
          return;
        }
        flushRedraw();
        canvasEl.toBlob((blob) => resolve(blob), 'image/png');
      });

    if (!containerEl) return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect) return;
      width = Math.max(100, rect.width);
      height = Math.max(100, rect.height);
      if (!hasInitialFit) {
        hasInitialFit = true;
        fitView();
      }
      scheduleRedraw();
    });
    ro.observe(containerEl);

    return () => {
      studio.canvasSnapshotFn = null;
      ro.disconnect();
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  });

  function getPointerCanvasCoords(e: PointerEvent | WheelEvent | MouseEvent): [number, number] {
    const rect = canvasEl!.getBoundingClientRect();
    return [e.clientX - rect.left, e.clientY - rect.top];
  }

  function handleContextMenu(e: MouseEvent) {
    if (studio.mode !== 'inverse' || !canvasEl) return;
    const [sx, sy] = getPointerCanvasCoords(e);
    const precIdx = hitTestPrecisionPoint(
      sx,
      sy,
      inverse.target?.precision,
      camera,
      width,
      height,
    );
    if (precIdx !== null) {
      e.preventDefault();
      inverse.removePrecisionPoint(precIdx);
      return;
    }
    const ctrlIdx = hitTestSplineControlPoint(
      sx,
      sy,
      inverse.target?.controlPoints,
      camera,
      width,
      height,
    );
    if (ctrlIdx !== null) {
      e.preventDefault();
      inverse.removeSplineControlPoint(ctrlIdx);
    }
  }

  function handlePointerDown(e: PointerEvent) {
    if (!canvasEl) return;
    const [sx, sy] = getPointerCanvasCoords(e);

    if (e.button === 1 || (e.button === 0 && e.altKey)) {
      panning = true;
      panStart = { sx, sy, cx: camera.cx, cy: camera.cy };
      canvasEl.setPointerCapture(e.pointerId);
      return;
    }
    if (e.button !== 0) return;

    if (studio.mode === 'forward' && studio.editingGroundPlate) {
      const [wx, wy] = screenToWorld(camera, sx, sy, width, height);
      const pitch = studio.gridPitchMm;
      const px = studio.gridSnap ? Math.round(wx / pitch) * pitch : wx;
      const py = studio.gridSnap ? Math.round(wy / pitch) * pitch : wy;
      studio.addGroundPlateVertex([Number(px.toFixed(2)), Number(py.toFixed(2))]);
      return;
    }

    if (studio.mode === 'inverse') {
      const [wx, wy] = screenToWorld(camera, sx, sy, width, height);

      // 1. Check constraint box corner handles first
      const boxHandle = hitTestBoxHandle(sx, sy, inverse.constraints.boundingBox, camera, width, height);
      if (boxHandle) {
        draggingBoxHandle = boxHandle;
        canvasEl.setPointerCapture(e.pointerId);
        return;
      }

      // 2. Box draw tool
      if (inverse.targetTool === 'box') {
        drawingBoxAnchor = [wx, wy];
        inverse.setBoundingBox({
          minX: wx,
          maxX: wx + 1,
          minY: wy,
          maxY: wy + 1,
          width: 1,
          height: 1,
        });
        canvasEl.setPointerCapture(e.pointerId);
        return;
      }

      // 2b. Pivot region draw tool (O2, O4, O6)
      if (
        inverse.targetTool === 'pivot-O2' ||
        inverse.targetTool === 'pivot-O4' ||
        inverse.targetTool === 'pivot-O6'
      ) {
        const pid = inverse.targetTool.slice(6) as GroundPivotId;
        drawingPivotId = pid;
        drawingPivotAnchor = [wx, wy];
        inverse.setPivotConstraint(pid, {
          kind: 'region',
          box: { minX: wx, maxX: wx + 1, minY: wy, maxY: wy + 1, width: 1, height: 1 },
        });
        canvasEl.setPointerCapture(e.pointerId);
        return;
      }

      // 2c. Timing pin tool
      if (inverse.targetTool === 'timing') {
        inverse.addTimingPinAtPoint([wx, wy]);
        return;
      }

      // 2d. Precision point tool (drag existing or place new)
      const precIdx = hitTestPrecisionPoint(
        sx,
        sy,
        inverse.target?.precision,
        camera,
        width,
        height,
      );
      if (precIdx !== null) {
        draggingPrecisionIdx = precIdx;
        canvasEl.setPointerCapture(e.pointerId);
        return;
      }

      // 2e. Interactive 4-point Burmester centre-point curve picking (click near curve to pick O2 / O4)
      if (inverse.burmesterCrankCurve && inverse.targetTool !== 'precision' && inverse.targetTool !== 'freehand') {
        const hitTolMm = 14 / Math.max(0.1, camera.zoom);
        if (inverse.pickBurmesterPivotAtWorld([wx, wy], hitTolMm)) {
          return;
        }
      }
      if (inverse.targetTool === 'precision') {
        inverse.addPrecisionPoint([wx, wy]);
        draggingPrecisionIdx = (inverse.target?.precision?.length ?? 1) - 1;
        canvasEl.setPointerCapture(e.pointerId);
        return;
      }

      // 3. Freehand draw tool
      if (inverse.targetTool === 'freehand') {
        drawingFreehand = true;
        inverse.freehandDraft = [[wx, wy]];
        canvasEl.setPointerCapture(e.pointerId);
        return;
      }

      // 4. Spline tool: drag existing control point or click to add
      const ctrlIdx = hitTestSplineControlPoint(
        sx,
        sy,
        inverse.target?.controlPoints,
        camera,
        width,
        height,
      );
      if (ctrlIdx !== null) {
        draggingControlIdx = ctrlIdx;
        canvasEl.setPointerCapture(e.pointerId);
        return;
      }

      if (inverse.targetTool === 'spline') {
        inverse.addSplineControlPoint([wx, wy]);
        const newIdx = (inverse.target?.controlPoints?.length ?? 1) - 1;
        draggingControlIdx = newIdx;
        canvasEl.setPointerCapture(e.pointerId);
        return;
      }

      // 5. Move target tool
      if (inverse.targetTool === 'select' && inverse.target) {
        movingTarget = true;
        moveTargetLastWorld = [wx, wy];
        canvasEl.setPointerCapture(e.pointerId);
        return;
      }

      panning = true;
      panStart = { sx, sy, cx: camera.cx, cy: camera.cy };
      canvasEl.setPointerCapture(e.pointerId);
      return;
    }

    // Forward mode pointer handling
    const hit = hitTestScene(
      sx,
      sy,
      width,
      height,
      camera,
      studio.mechanism,
      studio.pose,
      studio.sweep,
    );
    if (hit?.kind === 'joint') {
      draggingJoint = hit.id;
      studio.selectedJoint = hit.id;
      studio.beginTransaction();
      canvasEl.setPointerCapture(e.pointerId);
      return;
    }

    studio.selectedJoint = null;
    panning = true;
    panStart = { sx, sy, cx: camera.cx, cy: camera.cy };
    canvasEl.setPointerCapture(e.pointerId);
  }

  function handlePointerMove(e: PointerEvent) {
    if (!canvasEl) return;
    const [sx, sy] = getPointerCanvasCoords(e);

    if (panning) {
      const dx = sx - panStart.sx;
      const dy = sy - panStart.sy;
      camera = {
        ...camera,
        cx: panStart.cx - dx / camera.zoom,
        cy: panStart.cy + dy / camera.zoom,
      };
      return;
    }

    if (studio.mode === 'inverse') {
      const [wx, wy] = screenToWorld(camera, sx, sy, width, height);

      if (draggingBoxHandle && inverse.constraints.boundingBox) {
        const bb = { ...inverse.constraints.boundingBox };
        if (draggingBoxHandle === 'nw' || draggingBoxHandle === 'sw') bb.minX = wx;
        if (draggingBoxHandle === 'ne' || draggingBoxHandle === 'se') bb.maxX = wx;
        if (draggingBoxHandle === 'nw' || draggingBoxHandle === 'ne') bb.maxY = wy;
        if (draggingBoxHandle === 'sw' || draggingBoxHandle === 'se') bb.minY = wy;
        const minX = Math.min(bb.minX, bb.maxX);
        const maxX = Math.max(bb.minX, bb.maxX);
        const minY = Math.min(bb.minY, bb.maxY);
        const maxY = Math.max(bb.minY, bb.maxY);
        inverse.setBoundingBox({ minX, maxX, minY, maxY, width: maxX - minX, height: maxY - minY });
        return;
      }

      if (drawingBoxAnchor) {
        const minX = Math.min(drawingBoxAnchor[0], wx);
        const maxX = Math.max(drawingBoxAnchor[0], wx);
        const minY = Math.min(drawingBoxAnchor[1], wy);
        const maxY = Math.max(drawingBoxAnchor[1], wy);
        inverse.setBoundingBox({ minX, maxX, minY, maxY, width: maxX - minX, height: maxY - minY });
        return;
      }

      if (drawingPivotId && drawingPivotAnchor) {
        const minX = Math.min(drawingPivotAnchor[0], wx);
        const maxX = Math.max(drawingPivotAnchor[0], wx);
        const minY = Math.min(drawingPivotAnchor[1], wy);
        const maxY = Math.max(drawingPivotAnchor[1], wy);
        inverse.setPivotConstraint(drawingPivotId, {
          kind: 'region',
          box: { minX, maxX, minY, maxY, width: maxX - minX, height: maxY - minY },
        });
        return;
      }

      if (draggingPrecisionIdx !== null) {
        inverse.movePrecisionPoint(draggingPrecisionIdx, [wx, wy]);
        return;
      }

      if (drawingFreehand) {
        const prev = inverse.freehandDraft[inverse.freehandDraft.length - 1];
        if (!prev || Math.hypot(wx - prev[0], wy - prev[1]) > 1.2 / Math.max(camera.zoom, 0.5)) {
          inverse.freehandDraft = [...inverse.freehandDraft, [wx, wy]];
        }
        return;
      }

      if (draggingControlIdx !== null) {
        inverse.moveSplineControlPoint(draggingControlIdx, [wx, wy]);
        return;
      }

      if (movingTarget) {
        const dx = wx - moveTargetLastWorld[0];
        const dy = wy - moveTargetLastWorld[1];
        moveTargetLastWorld = [wx, wy];
        inverse.translateTarget(dx, dy);
        return;
      }

      hoveredControlIdx = hitTestSplineControlPoint(
        sx,
        sy,
        inverse.target?.controlPoints,
        camera,
        width,
        height,
      );
      return;
    }

    if (draggingJoint) {
      const [wx, wy] = screenToWorld(camera, sx, sy, width, height);
      studio.dragJointTo(draggingJoint, wx, wy);
      hover = { kind: 'joint', id: draggingJoint, x: wx, y: wy };
      return;
    }

    hover = hitTestScene(
      sx,
      sy,
      width,
      height,
      camera,
      studio.mechanism,
      studio.pose,
      studio.sweep,
    );
  }

  function handlePointerUp(e: PointerEvent) {
    if (draggingJoint) {
      draggingJoint = null;
      studio.commitTransaction();
    }
    if (draggingControlIdx !== null) {
      draggingControlIdx = null;
    }
    if (draggingPrecisionIdx !== null) {
      draggingPrecisionIdx = null;
    }
    if (drawingFreehand) {
      drawingFreehand = false;
      inverse.commitFreehandStroke(inverse.freehandDraft);
    }
    if (movingTarget) {
      movingTarget = false;
    }
    if (draggingBoxHandle) {
      draggingBoxHandle = null;
    }
    if (drawingBoxAnchor) {
      drawingBoxAnchor = null;
      inverse.targetTool = 'spline';
    }
    if (drawingPivotId) {
      drawingPivotId = null;
      drawingPivotAnchor = null;
      inverse.targetTool = 'spline';
    }
    if (panning) {
      panning = false;
    }
    if (canvasEl && canvasEl.hasPointerCapture(e.pointerId)) {
      canvasEl.releasePointerCapture(e.pointerId);
    }
  }

  function handlePointerLeave() {
    if (!draggingJoint && !panning) {
      hover = null;
      hoveredControlIdx = null;
    }
  }

  function handleWheel(e: WheelEvent) {
    e.preventDefault();
    if (!canvasEl) return;
    const [sx, sy] = getPointerCanvasCoords(e);
    const [wxBefore, wyBefore] = screenToWorld(camera, sx, sy, width, height);

    const factor = Math.exp(-e.deltaY * 0.0014);
    const nextZoom = Math.max(0.15, Math.min(40, camera.zoom * factor));
    const nextCx = wxBefore - (sx - width * 0.5) / nextZoom;
    const nextCy = wyBefore + (sy - height * 0.5) / nextZoom;

    camera = { cx: nextCx, cy: nextCy, zoom: nextZoom };
  }

  function zoomBy(factor: number) {
    camera = { ...camera, zoom: Math.max(0.15, Math.min(40, camera.zoom * factor)) };
  }

  const hoverText = $derived(
    studio.mode === 'forward' ? formatHoverReadout(hover, studio.unit) : null,
  );
  const cursorStyle = $derived.by(() => {
    if (draggingJoint || panning || movingTarget || draggingControlIdx !== null) return 'grabbing';
    if (studio.mode === 'inverse') {
      if (hoveredControlIdx !== null) return 'grab';
      if (inverse.targetTool === 'freehand' || inverse.targetTool === 'box' || inverse.targetTool === 'spline') {
        return 'crosshair';
      }
      if (inverse.targetTool === 'select') return 'move';
    }
    return hover?.kind === 'joint' ? 'grab' : 'default';
  });

  function handleJointKeydown(id: JointId, e: KeyboardEvent) {
    const step = e.shiftKey ? 5 : 1;
    let dx = 0;
    let dy = 0;
    if (e.key === 'ArrowLeft') dx = -step;
    else if (e.key === 'ArrowRight') dx = step;
    else if (e.key === 'ArrowUp') dy = step;
    else if (e.key === 'ArrowDown') dy = -step;
    else return;

    e.preventDefault();
    e.stopPropagation();
    const pos = studio.pose.joints[id];
    if (!pos || !Number.isFinite(pos[0]) || !Number.isFinite(pos[1])) return;
    studio.beginTransaction();
    studio.dragJointTo(id, pos[0] + dx, pos[1] + dy);
    studio.commitTransaction();
    const nextPos = studio.pose.joints[id];
    if (nextPos) {
      jointAnnouncement = `Joint ${id} at ${nextPos[0].toFixed(1)}, ${nextPos[1].toFixed(1)} mm`;
    }
  }
</script>

<main id="main-workspace" class="canvas-area" aria-label="Linkage workspace" bind:this={containerEl}>
  <canvas
    id="linkage-canvas"
    bind:this={canvasEl}
    style="cursor: {cursorStyle}"
    onpointerdown={handlePointerDown}
    onpointermove={handlePointerMove}
    onpointerup={handlePointerUp}
    onpointercancel={handlePointerUp}
    onpointerleave={handlePointerLeave}
    oncontextmenu={handleContextMenu}
    onwheel={handleWheel}
    aria-label="Interactive planar linkage canvas"
  ></canvas>

  <!-- Floating HUD toolbar -->
  <div class="canvas-hud-top">
    <div class="hud-group">
      <button
        type="button"
        id="btn-fit-view"
        class="hud-btn"
        onclick={fitView}
        title="Fit mechanism to view (F)"
      >
        Fit
      </button>
      <button
        type="button"
        class="hud-btn"
        onclick={() => zoomBy(1.25)}
        title="Zoom in"
        aria-label="Zoom in"
      >
        +
      </button>
      <button
        type="button"
        class="hud-btn"
        onclick={() => zoomBy(0.8)}
        title="Zoom out"
        aria-label="Zoom out"
      >
        −
      </button>
      <button
        type="button"
        id="btn-grid-snap"
        class="hud-btn"
        class:btn-active={studio.gridSnap}
        aria-pressed={studio.gridSnap}
        onclick={() => (studio.gridSnap = !studio.gridSnap)}
        title="Toggle grid snap (G)"
      >
        Grid Snap
      </button>
    </div>

    {#if hoverText}
      <div class="hover-pill mono" id="canvas-hover-readout">
        {hoverText}
      </div>
    {/if}
  </div>

  <!-- Keyboard-focusable joint controls for screen readers & keyboard-only users -->
  <div class="sr-joints" role="group" aria-label="Keyboard-movable joints (use arrow keys to nudge)">
    {#each jointIds as jid (jid)}
      <button
        type="button"
        onfocus={() => (studio.selectedJoint = jid)}
        onblur={() => {
          if (studio.selectedJoint === jid) studio.selectedJoint = null;
        }}
        onkeydown={(e) => handleJointKeydown(jid, e)}
      >
        Joint {jid}
      </button>
    {/each}
  </div>

  <div class="sr-joints" role="status" aria-live="polite" aria-atomic="true">
    {jointAnnouncement}
  </div>
</main>

<style>
  canvas {
    display: block;
    width: 100%;
    height: 100%;
    touch-action: none;
  }

  .canvas-hud-top {
    position: absolute;
    top: 32px;
    left: 32px;
    right: 16px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    pointer-events: none;
    gap: 10px;
  }

  .hud-group {
    display: flex;
    align-items: center;
    gap: 4px;
    pointer-events: auto;
    background: var(--bg-surface);
    padding: 3px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border);
    box-shadow: var(--shadow-sm);
  }

  .hud-btn {
    height: 24px;
    padding: 0 8px;
    font-size: 11px;
    font-weight: 500;
    border-color: transparent;
    background: transparent;
  }

  .hud-btn:hover {
    background: var(--bg-hover);
  }

  .hud-btn.btn-active {
    background: var(--accent-soft);
    color: var(--accent);
    border-color: transparent;
  }

  .hover-pill {
    pointer-events: none;
    background: var(--bg-surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: 4px 10px;
    font-size: 11px;
    color: var(--text-primary);
    box-shadow: var(--shadow-sm);
  }

  .sr-joints {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }

  .sr-joints:focus-within {
    position: absolute;
    bottom: 10px;
    left: 32px;
    width: auto;
    height: auto;
    clip-path: none;
    display: flex;
    gap: 4px;
    background: var(--bg-surface);
    padding: 4px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
  }
</style>
