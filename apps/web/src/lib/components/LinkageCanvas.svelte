<script lang="ts">
  import { onMount } from 'svelte';
  import { getMechanismTopology } from '@linkage-studio/core';
  import { studio, type JointId } from '../state/studio.svelte.js';
  import { fitCameraToBounds, screenToWorld, type Camera } from '../canvas/camera.js';
  import {
    formatHoverReadout,
    hitTestScene,
    renderCanvas,
    type HoverTarget,
  } from '../canvas/renderer.js';

  let containerEl: HTMLDivElement | undefined = $state();
  let canvasEl: HTMLCanvasElement | undefined = $state();

  let width = $state(800);
  let height = $state(600);
  let camera = $state<Camera>({ cx: 45, cy: 15, zoom: 3.4 });

  let hover = $state<HoverTarget>(null);
  let draggingJoint = $state<JointId | null>(null);
  let panning = $state(false);
  let panStart = { sx: 0, sy: 0, cx: 0, cy: 0 };

  let dirty = true;
  let rafId: number | null = null;
  let hasInitialFit = false;

  const jointIds = $derived(getMechanismTopology(studio.mechanism.type).allJoints);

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
    renderCanvas(ctx, width, height, camera, {
      mechanism: studio.mechanism,
      pose: studio.pose,
      sweep: studio.sweep,
      footprint: studio.diagnostics.footprint,
      locks: studio.locks,
      unit: studio.unit,
      theme: studio.theme,
      showJointPaths: studio.showJointPaths,
      showFootprint: studio.showFootprint,
      ghostCount: studio.ghostCount,
      tickIntervalDeg: studio.tickIntervalDeg,
      hover,
      draggingJoint,
      selectedJoint: studio.selectedJoint,
    });
    ctx.restore();
  }

  function fitView() {
    const bounds = studio.diagnostics.footprint ?? studio.diagnostics.curveStats.bounds;
    camera = fitCameraToBounds(bounds, width, height);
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

  // Trigger redraw whenever reactive studio state or camera changes
  $effect(() => {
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

  function getPointerCanvasCoords(e: PointerEvent | WheelEvent): [number, number] {
    const rect = canvasEl!.getBoundingClientRect();
    return [e.clientX - rect.left, e.clientY - rect.top];
  }

  function handlePointerDown(e: PointerEvent) {
    if (!canvasEl) return;
    const [sx, sy] = getPointerCanvasCoords(e);

    if (e.button === 1) {
      panning = true;
      panStart = { sx, sy, cx: camera.cx, cy: camera.cy };
      canvasEl.setPointerCapture(e.pointerId);
      return;
    }
    if (e.button !== 0) return;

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

    if (draggingJoint) {
      const [wx, wy] = screenToWorld(camera, sx, sy, width, height);
      studio.dragJointTo(draggingJoint, wx, wy);
      hover = { kind: 'joint', id: draggingJoint, x: wx, y: wy };
      return;
    }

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

  const hoverText = $derived(formatHoverReadout(hover, studio.unit));
  const cursorStyle = $derived(
    draggingJoint || panning ? 'grabbing' : hover?.kind === 'joint' ? 'grab' : 'default',
  );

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
  }
</script>

<div class="canvas-area" bind:this={containerEl}>
  <canvas
    id="linkage-canvas"
    bind:this={canvasEl}
    style="cursor: {cursorStyle}"
    onpointerdown={handlePointerDown}
    onpointermove={handlePointerMove}
    onpointerup={handlePointerUp}
    onpointercancel={handlePointerUp}
    onpointerleave={handlePointerLeave}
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
</div>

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
