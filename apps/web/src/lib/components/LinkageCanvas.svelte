<script lang="ts">
  import { onMount, untrack } from 'svelte';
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
  import {
    fitCameraToBounds,
    screenToWorld,
    worldToScreen,
    type Camera,
  } from '../canvas/camera.js';
  import {
    formatHoverReadout,
    hitTestScene,
    renderCanvas,
    renderImageUnderlay,
    type HoverTarget,
  } from '../canvas/renderer.js';
  import {
    hitTestAnyBoxHandle,
    hitTestPrecisionPoint,
    hitTestSplineControlPoint,
    renderInverseOverlay,
    type BoxHandleHit,
    type CoincidentSnapCue,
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
  let freehandConnectMode: 'start' | 'end' | null = null;
  let freehandSnapClosed = false;
  let movingTarget = $state(false);
  let moveTargetLastWorld: Vec2 = [0, 0];
  let moveTargetCamera: Camera = { cx: 45, cy: 15, zoom: 3.4 };
  let hoveredBoxHandle = $state<BoxHandleHit | null>(null);
  let draggingBoxHandle = $state<BoxHandleHit | null>(null);
  let boxAnchorCorner: Vec2 | null = null;
  let drawingBoxAnchor: Vec2 | null = null;
  let drawingPivotId: GroundPivotId | null = null;
  let drawingPivotAnchor: Vec2 | null = null;
  let snapCue = $state<CoincidentSnapCue | null>(null);
  let pendingMergeTargetIdx: number | null = null;

  let dirty = true;
  let rafId: number | null = null;
  let hasInitialFit = false;
  let lastHandledFitCounter = 0;

  const SNAP_RADIUS_PX = 14;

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
      hoveredBoxHandle,
      draggingBoxHandle,
      snapCue,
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
    void hoveredBoxHandle;
    void draggingBoxHandle;
    void snapCue;
    void camera;
    void width;
    void height;
    void hover;
    void draggingJoint;
    scheduleRedraw();
  });

  // React to explicit fit-view requests only (F shortcut or preset load) — untrack fitView() so
  // editing target paths, bounding boxes, or joints never triggers camera runaway!
  $effect(() => {
    const count = studio.fitViewCounter;
    if (count > lastHandledFitCounter && width > 0 && height > 0) {
      lastHandledFitCounter = count;
      untrack(() => fitView());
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
      const [rawWx, rawWy] = screenToWorld(camera, sx, sy, width, height);
      const snapToGrid = (x: number, y: number): Vec2 => {
        if (!studio.gridSnap) return [x, y];
        const p = studio.gridPitchMm;
        return [Math.round(x / p) * p, Math.round(y / p) * p];
      };
      const [wx, wy] = snapToGrid(rawWx, rawWy);

      // 1. Check constraint box & pivot region corner handles first
      const boxHit = hitTestAnyBoxHandle(
        sx,
        sy,
        inverse.constraints.boundingBox,
        inverse.constraints.pivotConstraints,
        camera,
        width,
        height,
      );
      if (boxHit) {
        const box =
          boxHit.target === 'boundingBox'
            ? inverse.constraints.boundingBox
            : (() => {
                const pc = inverse.constraints.pivotConstraints[boxHit.target];
                return pc?.kind === 'region' ? pc.box : null;
              })();
        if (box) {
          // Anchor the opposite corner so dragging past an edge flips smoothly without jumping
          const ax = boxHit.handle === 'nw' || boxHit.handle === 'sw' ? box.maxX : box.minX;
          const ay = boxHit.handle === 'nw' || boxHit.handle === 'ne' ? box.minY : box.maxY;
          boxAnchorCorner = [ax, ay];
          draggingBoxHandle = boxHit;
          inverse.beginTransaction();
          canvasEl.setPointerCapture(e.pointerId);
          return;
        }
      }

      // 2. Box draw tool
      if (inverse.targetTool === 'box') {
        inverse.beginTransaction();
        drawingBoxAnchor = [wx, wy];
        inverse.setBoundingBox({
          minX: wx,
          maxX: wx + 2,
          minY: wy,
          maxY: wy + 2,
          width: 2,
          height: 2,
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
        inverse.beginTransaction();
        const pid = inverse.targetTool.slice(6) as GroundPivotId;
        drawingPivotId = pid;
        drawingPivotAnchor = [wx, wy];
        inverse.setPivotConstraint(pid, {
          kind: 'region',
          box: { minX: wx, maxX: wx + 2, minY: wy, maxY: wy + 2, width: 2, height: 2 },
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
        inverse.beginTransaction();
        draggingPrecisionIdx = precIdx;
        canvasEl.setPointerCapture(e.pointerId);
        return;
      }

      // 2e. Interactive 4-point Burmester centre-point curve picking (click near curve to pick O2 / O4)
      if (inverse.burmesterCrankCurve && inverse.targetTool !== 'precision' && inverse.targetTool !== 'freehand') {
        const hitTolMm = 14 / Math.max(0.1, camera.zoom);
        if (inverse.pickBurmesterPivotAtWorld([rawWx, rawWy], hitTolMm)) {
          return;
        }
      }
      if (inverse.targetTool === 'precision') {
        inverse.addPrecisionPoint([wx, wy]);
        inverse.beginTransaction();
        draggingPrecisionIdx = (inverse.target?.precision?.length ?? 1) - 1;
        canvasEl.setPointerCapture(e.pointerId);
        return;
      }

      // 3. Freehand draw tool (with CAD-like snap to open path endpoints)
      if (inverse.targetTool === 'freehand') {
        drawingFreehand = true;
        freehandConnectMode = null;
        freehandSnapClosed = false;
        let startPt: Vec2 = [rawWx, rawWy];
        const ctrl = inverse.target?.controlPoints;
        if (ctrl && ctrl.length >= 2 && !inverse.target?.closed) {
          const [s0x, s0y] = worldToScreen(camera, ctrl[0]![0], ctrl[0]![1], width, height);
          const [sLx, sLy] = worldToScreen(
            camera,
            ctrl[ctrl.length - 1]![0],
            ctrl[ctrl.length - 1]![1],
            width,
            height,
          );
          if (Math.hypot(sx - sLx, sy - sLy) <= SNAP_RADIUS_PX) {
            startPt = [ctrl[ctrl.length - 1]![0], ctrl[ctrl.length - 1]![1]];
            freehandConnectMode = 'end';
          } else if (Math.hypot(sx - s0x, sy - s0y) <= SNAP_RADIUS_PX) {
            startPt = [ctrl[0]![0], ctrl[0]![1]];
            freehandConnectMode = 'start';
          }
        }
        inverse.freehandDraft = [startPt];
        snapCue = null;
        canvasEl.setPointerCapture(e.pointerId);
        return;
      }

      // 4. Spline tool: click near start point of open path (>= 3 pts) to close loop, or drag existing point, or add new
      const ctrl = inverse.target?.controlPoints;
      if (
        inverse.targetTool === 'spline' &&
        ctrl &&
        ctrl.length >= 3 &&
        !inverse.target?.closed
      ) {
        const [s0x, s0y] = worldToScreen(camera, ctrl[0]![0], ctrl[0]![1], width, height);
        if (Math.hypot(sx - s0x, sy - s0y) <= SNAP_RADIUS_PX) {
          inverse.closeSplineLoop();
          snapCue = null;
          studio.showNotice('Closed target loop (coincident snap)', 'info', 2000);
          return;
        }
      }

      const ctrlIdx = hitTestSplineControlPoint(
        sx,
        sy,
        ctrl,
        camera,
        width,
        height,
      );
      if (ctrlIdx !== null) {
        inverse.beginTransaction();
        draggingControlIdx = ctrlIdx;
        pendingMergeTargetIdx = null;
        canvasEl.setPointerCapture(e.pointerId);
        return;
      }

      if (inverse.targetTool === 'spline') {
        inverse.addSplineControlPoint([wx, wy]);
        inverse.beginTransaction();
        const newIdx = (inverse.target?.controlPoints?.length ?? 1) - 1;
        draggingControlIdx = newIdx;
        pendingMergeTargetIdx = null;
        canvasEl.setPointerCapture(e.pointerId);
        return;
      }

      // 5. Move target tool (anchor to frozen camera snapshot so camera never feeds back into drag)
      if (inverse.targetTool === 'select' && inverse.target) {
        inverse.beginTransaction();
        movingTarget = true;
        moveTargetCamera = { ...camera };
        moveTargetLastWorld = [rawWx, rawWy];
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
      const [rawWx, rawWy] = screenToWorld(camera, sx, sy, width, height);
      const snapToGrid = (x: number, y: number): Vec2 => {
        if (!studio.gridSnap) return [x, y];
        const p = studio.gridPitchMm;
        return [Math.round(x / p) * p, Math.round(y / p) * p];
      };
      const [wx, wy] = snapToGrid(rawWx, rawWy);

      if (draggingBoxHandle && boxAnchorCorner) {
        const [ax, ay] = boxAnchorCorner;
        let minX = Math.min(ax, wx);
        let maxX = Math.max(ax, wx);
        let minY = Math.min(ay, wy);
        let maxY = Math.max(ay, wy);
        if (maxX - minX < 2) {
          if (wx >= ax) maxX = minX + 2;
          else minX = maxX - 2;
        }
        if (maxY - minY < 2) {
          if (wy >= ay) maxY = minY + 2;
          else minY = maxY - 2;
        }
        const nextBox: Bounds2D = {
          minX,
          maxX,
          minY,
          maxY,
          width: maxX - minX,
          height: maxY - minY,
        };
        if (draggingBoxHandle.target === 'boundingBox') {
          inverse.setBoundingBox(nextBox);
        } else {
          inverse.setPivotConstraint(draggingBoxHandle.target, { kind: 'region', box: nextBox });
        }
        return;
      }

      if (drawingBoxAnchor) {
        const minX = Math.min(drawingBoxAnchor[0], wx);
        const maxX = Math.max(drawingBoxAnchor[0], wx);
        const minY = Math.min(drawingBoxAnchor[1], wy);
        const maxY = Math.max(drawingBoxAnchor[1], wy);
        inverse.setBoundingBox({
          minX,
          maxX: Math.max(maxX, minX + 2),
          minY,
          maxY: Math.max(maxY, minY + 2),
          width: Math.max(2, maxX - minX),
          height: Math.max(2, maxY - minY),
        });
        return;
      }

      if (drawingPivotId && drawingPivotAnchor) {
        const minX = Math.min(drawingPivotAnchor[0], wx);
        const maxX = Math.max(drawingPivotAnchor[0], wx);
        const minY = Math.min(drawingPivotAnchor[1], wy);
        const maxY = Math.max(drawingPivotAnchor[1], wy);
        inverse.setPivotConstraint(drawingPivotId, {
          kind: 'region',
          box: {
            minX,
            maxX: Math.max(maxX, minX + 2),
            minY,
            maxY: Math.max(maxY, minY + 2),
            width: Math.max(2, maxX - minX),
            height: Math.max(2, maxY - minY),
          },
        });
        return;
      }

      if (draggingPrecisionIdx !== null) {
        inverse.movePrecisionPoint(draggingPrecisionIdx, [wx, wy]);
        return;
      }

      if (drawingFreehand) {
        const draft = inverse.freehandDraft;
        const prev = draft[draft.length - 1];
        if (!prev || Math.hypot(rawWx - prev[0], rawWy - prev[1]) > 1.2 / Math.max(camera.zoom, 0.5)) {
          inverse.freehandDraft = [...draft, [rawWx, rawWy]];
        }
        // Check coincident snap to close the freehand loop
        freehandSnapClosed = false;
        snapCue = null;
        if (inverse.freehandDraft.length >= 8) {
          let closeTarget: Vec2 | null = inverse.freehandDraft[0] ?? null;
          if (freehandConnectMode && inverse.target?.controlPoints && inverse.target.controlPoints.length >= 2) {
            const ctrl = inverse.target.controlPoints;
            closeTarget = freehandConnectMode === 'end' ? ctrl[0]! : ctrl[ctrl.length - 1]!;
          }
          if (closeTarget) {
            const [csx, csy] = worldToScreen(camera, closeTarget[0], closeTarget[1], width, height);
            if (Math.hypot(sx - csx, sy - csy) <= SNAP_RADIUS_PX) {
              freehandSnapClosed = true;
              snapCue = { point: closeTarget, label: 'Close loop' };
            }
          }
        }
        return;
      }

      if (draggingControlIdx !== null) {
        const ctrl = inverse.target?.controlPoints;
        const mergeIdx =
          ctrl && ctrl.length >= 3
            ? hitTestSplineControlPoint(sx, sy, ctrl, camera, width, height, SNAP_RADIUS_PX, draggingControlIdx)
            : null;
        if (mergeIdx !== null && ctrl) {
          const targetPt = ctrl[mergeIdx]!;
          pendingMergeTargetIdx = mergeIdx;
          const isEndpointClose =
            !inverse.target?.closed &&
            ((draggingControlIdx === 0 && mergeIdx === ctrl.length - 1) ||
              (draggingControlIdx === ctrl.length - 1 && mergeIdx === 0));
          snapCue = { point: targetPt, label: isEndpointClose ? 'Close loop' : 'Merge' };
          inverse.moveSplineControlPoint(draggingControlIdx, targetPt);
        } else {
          pendingMergeTargetIdx = null;
          snapCue = null;
          inverse.moveSplineControlPoint(draggingControlIdx, [wx, wy]);
        }
        return;
      }

      if (movingTarget) {
        const [curWx, curWy] = screenToWorld(moveTargetCamera, sx, sy, width, height);
        const dx = curWx - moveTargetLastWorld[0];
        const dy = curWy - moveTargetLastWorld[1];
        moveTargetLastWorld = [curWx, curWy];
        inverse.translateTarget(dx, dy);
        return;
      }

      // Hover hit-testing: box handles -> spline control points -> coincident snap cues
      hoveredBoxHandle = hitTestAnyBoxHandle(
        sx,
        sy,
        inverse.constraints.boundingBox,
        inverse.constraints.pivotConstraints,
        camera,
        width,
        height,
      );
      hoveredControlIdx = hoveredBoxHandle
        ? null
        : hitTestSplineControlPoint(sx, sy, inverse.target?.controlPoints, camera, width, height);

      // Show CAD coincident snap cue when hovering over open path endpoints
      snapCue = null;
      const ctrl = inverse.target?.controlPoints;
      if (!hoveredBoxHandle && ctrl && ctrl.length >= 2 && !inverse.target?.closed) {
        if (inverse.targetTool === 'spline' && ctrl.length >= 3) {
          const [s0x, s0y] = worldToScreen(camera, ctrl[0]![0], ctrl[0]![1], width, height);
          if (Math.hypot(sx - s0x, sy - s0y) <= SNAP_RADIUS_PX) {
            snapCue = { point: ctrl[0]!, label: 'Close loop' };
          }
        } else if (inverse.targetTool === 'freehand') {
          const [s0x, s0y] = worldToScreen(camera, ctrl[0]![0], ctrl[0]![1], width, height);
          const [sLx, sLy] = worldToScreen(
            camera,
            ctrl[ctrl.length - 1]![0],
            ctrl[ctrl.length - 1]![1],
            width,
            height,
          );
          if (Math.hypot(sx - sLx, sy - sLy) <= SNAP_RADIUS_PX) {
            snapCue = { point: ctrl[ctrl.length - 1]!, label: 'Connect' };
          } else if (Math.hypot(sx - s0x, sy - s0y) <= SNAP_RADIUS_PX) {
            snapCue = { point: ctrl[0]!, label: 'Connect' };
          }
        }
      }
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
      const dragIdx = draggingControlIdx;
      const mergeIdx = pendingMergeTargetIdx;
      draggingControlIdx = null;
      pendingMergeTargetIdx = null;
      snapCue = null;
      if (mergeIdx !== null) {
        const res = inverse.mergeSplineControlPoints(dragIdx, mergeIdx);
        if (res === 'closed') {
          studio.showNotice('Closed target loop (coincident mate)', 'info', 2000);
        } else if (res === 'merged') {
          studio.showNotice('Merged control points (coincident mate)', 'info', 2000);
        }
      }
      inverse.commitTransaction();
    }
    if (draggingPrecisionIdx !== null) {
      draggingPrecisionIdx = null;
      inverse.commitTransaction();
    }
    if (drawingFreehand) {
      drawingFreehand = false;
      const connectTo = freehandConnectMode ?? undefined;
      const forceClosed = freehandSnapClosed ? true : undefined;
      freehandConnectMode = null;
      freehandSnapClosed = false;
      snapCue = null;
      inverse.commitFreehandStroke(inverse.freehandDraft, {
        ...(forceClosed !== undefined ? { forceClosed } : {}),
        ...(connectTo ? { connectTo } : {}),
      });
      if (forceClosed) {
        studio.showNotice('Closed freehand loop (coincident snap)', 'info', 2000);
      } else if (connectTo) {
        studio.showNotice('Connected stroke to existing path', 'info', 2000);
      }
    }
    if (movingTarget) {
      movingTarget = false;
      inverse.commitTransaction();
    }
    if (draggingBoxHandle) {
      draggingBoxHandle = null;
      boxAnchorCorner = null;
      inverse.commitTransaction();
    }
    if (drawingBoxAnchor) {
      drawingBoxAnchor = null;
      inverse.commitTransaction();
      inverse.targetTool = 'spline';
    }
    if (drawingPivotId) {
      drawingPivotId = null;
      drawingPivotAnchor = null;
      inverse.commitTransaction();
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
      hoveredBoxHandle = null;
      if (!drawingFreehand && draggingControlIdx === null) {
        snapCue = null;
      }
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
    const activeBox = draggingBoxHandle ?? hoveredBoxHandle;
    if (activeBox) {
      return activeBox.handle === 'nw' || activeBox.handle === 'se' ? 'nwse-resize' : 'nesw-resize';
    }
    if (draggingJoint || panning || movingTarget || draggingControlIdx !== null) return 'grabbing';
    if (studio.mode === 'inverse') {
      if (hoveredControlIdx !== null) return 'grab';
      if (
        inverse.targetTool === 'freehand' ||
        inverse.targetTool === 'box' ||
        inverse.targetTool === 'spline' ||
        inverse.targetTool === 'precision' ||
        inverse.targetTool === 'timing' ||
        inverse.targetTool.startsWith('pivot-')
      ) {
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

  const activeToolHint = $derived.by(() => {
    if (studio.mode !== 'inverse') return null;
    switch (inverse.targetTool) {
      case 'spline':
        return 'Click to add points · Drag onto another point to snap/close · Right-click to delete';
      case 'freehand':
        return 'Sketch a curve · Start/end near an open point to connect or close';
      case 'select':
        return 'Drag target path to reposition · Drag box corners to resize';
      case 'timing':
        return 'Click along the target path to pin a crank angle';
      case 'precision':
        return 'Click to place ordered precision points · Drag to adjust · Right-click to remove';
      case 'box':
        return 'Click and drag to draw the mechanism bounding box · Drag corners to resize';
      case 'pivot-O2':
      case 'pivot-O4':
      case 'pivot-O6':
        return `Click and drag to draw ${inverse.targetTool.slice(6)} pivot region · Drag corners to resize`;
    }
  });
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

  <!-- Floating HUD toolbar (View & Grid) -->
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

  <!-- Dedicated floating Canvas Tools bar (separate from Fit/+/-/Grid Snap bar) -->
  {#if studio.mode === 'inverse'}
    <div class="canvas-tools-dock" role="toolbar" aria-label="Canvas drawing tools" id="canvas-tools-bar">
      <button
        type="button"
        id="tool-spline"
        class="tool-btn"
        class:btn-active={inverse.targetTool === 'spline'}
        aria-pressed={inverse.targetTool === 'spline'}
        onclick={() => (inverse.targetTool = 'spline')}
        title="Spline: click to add points, drag to move or snap-close, right-click to delete"
      >
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M2.5 12.5C4.5 5 11.5 11 13.5 3.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
          <circle cx="2.5" cy="12.5" r="2" fill="currentColor" />
          <circle cx="8" cy="8" r="2" fill="var(--bg-surface)" stroke="currentColor" stroke-width="1.5" />
          <circle cx="13.5" cy="3.5" r="2" fill="currentColor" />
        </svg>
        <span>Spline</span>
      </button>
      <button
        type="button"
        id="tool-freehand"
        class="tool-btn"
        class:btn-active={inverse.targetTool === 'freehand'}
        aria-pressed={inverse.targetTool === 'freehand'}
        onclick={() => (inverse.targetTool = 'freehand')}
        title="Freehand: sketch a curve (auto-connects near open endpoints)"
      >
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M11.5 2.5l2 2L5.5 12.5l-3 .75.75-3 8.25-7.75z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" />
        </svg>
        <span>Freehand</span>
      </button>
      <button
        type="button"
        id="tool-select"
        class="tool-btn"
        class:btn-active={inverse.targetTool === 'select'}
        aria-pressed={inverse.targetTool === 'select'}
        onclick={() => (inverse.targetTool = 'select')}
        title="Move: drag target path to reposition"
      >
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M8 1.5v13M1.5 8h13M8 1.5L6 3.5M8 1.5l2 2M8 14.5l-2-2M8 14.5l2-2M1.5 8l2-2M1.5 8l2 2M14.5 8l-2-2M14.5 8l-2 2" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
        <span>Move</span>
      </button>
      <button
        type="button"
        id="tool-timing"
        class="tool-btn"
        class:btn-active={inverse.targetTool === 'timing'}
        aria-pressed={inverse.targetTool === 'timing'}
        onclick={() => (inverse.targetTool = 'timing')}
        title="Timing: click along target path to pin a crank angle"
      >
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <circle cx="8" cy="8.5" r="5.5" stroke="currentColor" stroke-width="1.4" />
          <path d="M8 5.5v3l2.2 1.4M6.5 1.5h3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" />
        </svg>
        <span>Timing</span>
      </button>
      <button
        type="button"
        id="tool-precision"
        class="tool-btn"
        class:btn-active={inverse.targetTool === 'precision'}
        aria-pressed={inverse.targetTool === 'precision'}
        onclick={() => (inverse.targetTool = 'precision')}
        title="Precision: place ordered precision points; drag to adjust"
      >
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M8 2.5L13.5 8 8 13.5 2.5 8 8 2.5z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" />
          <circle cx="8" cy="8" r="1.5" fill="currentColor" />
        </svg>
        <span>Precision</span>
      </button>
      <button
        type="button"
        id="tool-box"
        class="tool-btn"
        class:btn-active={inverse.targetTool === 'box'}
        aria-pressed={inverse.targetTool === 'box'}
        onclick={() => {
          if (inverse.targetTool === 'box') {
            inverse.targetTool = 'spline';
          } else {
            if (!inverse.constraints.boundingBox) inverse.enableDefaultBoundingBox();
            inverse.targetTool = 'box';
          }
        }}
        title="Bounding Box: draw or resize the mechanism constraint box"
      >
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <rect x="3" y="3" width="10" height="10" stroke="currentColor" stroke-width="1.4" stroke-dasharray="2.5 2" />
          <rect x="1.5" y="1.5" width="3" height="3" fill="currentColor" />
          <rect x="11.5" y="1.5" width="3" height="3" fill="currentColor" />
          <rect x="1.5" y="11.5" width="3" height="3" fill="currentColor" />
          <rect x="11.5" y="11.5" width="3" height="3" fill="currentColor" />
        </svg>
        <span>Box</span>
      </button>

      <div class="tool-divider" aria-hidden="true"></div>

      <div class="tool-undo-row">
        <button
          type="button"
          id="canvas-btn-undo"
          class="tool-btn-sm"
          disabled={!inverse.canUndo}
          onclick={() => inverse.undo()}
          title="Undo path edit (Ctrl+Z)"
          aria-label="Undo path edit"
        >
          ↶
        </button>
        <button
          type="button"
          id="canvas-btn-redo"
          class="tool-btn-sm"
          disabled={!inverse.canRedo}
          onclick={() => inverse.redo()}
          title="Redo path edit (Ctrl+Shift+Z)"
          aria-label="Redo path edit"
        >
          ↷
        </button>
      </div>
    </div>

    {#if activeToolHint}
      <div class="tool-hint-pill" id="canvas-tool-hint">
        {activeToolHint}
      </div>
    {/if}
  {/if}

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

  /* Dedicated vertical floating Canvas Tools dock */
  .canvas-tools-dock {
    position: absolute;
    top: 76px;
    left: 32px;
    display: flex;
    flex-direction: column;
    gap: 2px;
    background: var(--bg-surface);
    padding: 4px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border);
    box-shadow: var(--shadow-md);
    z-index: 4;
  }

  .tool-btn {
    display: flex;
    align-items: center;
    gap: 6px;
    height: 28px;
    padding: 0 9px;
    font-size: 11px;
    font-weight: 500;
    color: var(--text-secondary);
    border: 1px solid transparent;
    background: transparent;
    border-radius: var(--radius-sm);
    text-align: left;
    white-space: nowrap;
  }

  .tool-btn:hover {
    background: var(--bg-hover);
    color: var(--text-primary);
  }

  .tool-btn.btn-active {
    background: var(--accent-soft);
    color: var(--accent);
    border-color: var(--accent);
    font-weight: 600;
  }

  .tool-divider {
    height: 1px;
    background: var(--border);
    margin: 3px 2px;
  }

  .tool-undo-row {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 2px;
  }

  .tool-btn-sm {
    height: 26px;
    padding: 0;
    font-size: 13px;
    border: 1px solid transparent;
    background: transparent;
    color: var(--text-secondary);
    border-radius: var(--radius-sm);
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .tool-btn-sm:hover:not(:disabled) {
    background: var(--bg-hover);
    color: var(--text-primary);
  }

  .tool-hint-pill {
    position: absolute;
    bottom: 12px;
    left: 32px;
    pointer-events: none;
    background: var(--bg-surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: 4px 10px;
    font-size: 11px;
    color: var(--text-secondary);
    box-shadow: var(--shadow-sm);
    opacity: 0.94;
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
