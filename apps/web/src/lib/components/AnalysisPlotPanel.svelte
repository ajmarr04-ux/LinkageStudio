<script lang="ts">
  import { onMount } from 'svelte';
  import {
    accelUnitLabel,
    exportAnalysisCSV,
    forceToDisplay,
    forceUnitLabel,
    getMovingLinksForMechanism,
    mmToDisplay,
    normalizeAngleRad,
    radToDeg,
    speedUnitLabel,
    torqueToDisplay,
    torqueUnitLabel,
    TWO_PI,
    type AnalysisSeriesId,
  } from '@linkage-studio/core';
  import { studio } from '../state/studio.svelte.js';
  import { downloadTextFile } from '../io/download.js';

  interface PlottedCurve {
    id: string;
    label: string;
    unit: string;
    color: string;
    dashed?: boolean;
    values: Float64Array;
  }

  const isActuator = $derived(studio.isActuator);
  const actBounds = $derived<readonly [number, number]>(studio.actuatorBounds ?? [50, 105]);

  const SERIES_META = $derived<Array<{ id: AnalysisSeriesId; label: string; color: string }>>([
    { id: 'torqueTotal', label: isActuator ? 'Force Total' : 'Torque Total', color: '#dc2626' },
    { id: 'torqueLoad', label: isActuator ? 'F Load' : 'T Load', color: '#ea580c' },
    { id: 'torqueSpring', label: isActuator ? 'F Spring' : 'T Spring', color: '#0284c7' },
    { id: 'torqueGravity', label: isActuator ? 'F Gravity' : 'T Gravity', color: '#7c3aed' },
    { id: 'torqueInertia', label: isActuator ? 'F Inertia' : 'T Inertia', color: '#db2777' },
    { id: 'traceSpeed', label: 'Speed |v_P|', color: '#059669' },
    { id: 'traceAccel', label: 'Accel |a_P|', color: '#d97706' },
    { id: 'linkOmega', label: 'Link ω', color: '#2563eb' },
    { id: 'linkAlpha', label: 'Link α', color: '#0891b2' },
    { id: 'mechanicalAdvantage', label: 'Mech Adv', color: '#4f46e5' },
  ]);

  let containerEl: HTMLDivElement | undefined = $state();
  let canvasEl: HTMLCanvasElement | undefined = $state();
  let width = $state(600);
  let height = $state(180);
  let dragging = $state(false);
  let hoverIdx = $state<number | null>(null);

  const PAD = { left: 54, right: 16, top: 14, bottom: 24 };

  const curves = $derived.by<PlottedCurve[]>(() => {
    const selected = studio.selectedPlotSeries;
    const kin = studio.kinematics;
    const k = studio.kinetics;
    const u = studio.unit;
    const n = k.sampleCount;
    const rate = k.omegaCrank;
    const rateSq = rate * rate;
    const act = isActuator;
    const out: PlottedCurve[] = [];

    const scaleArr = (src: Float64Array, fn: (v: number) => number): Float64Array => {
      const dst = new Float64Array(n);
      for (let i = 0; i < n; i++) dst[i] = fn(src[i]!);
      return dst;
    };

    const eUnit = act ? forceUnitLabel(u) : torqueUnitLabel(u);
    const eConv = (v: number) => (act ? forceToDisplay(v, u) : torqueToDisplay(v, u));
    const ePfx = act ? 'F' : 'T';

    if (selected.includes('torqueTotal')) {
      out.push({
        id: 'torqueTotal',
        label: `${ePfx}_total`,
        unit: eUnit,
        color: '#dc2626',
        values: scaleArr(k.torqueTotal, eConv),
      });
    }
    if (selected.includes('torqueLoad')) {
      out.push({
        id: 'torqueLoad',
        label: `${ePfx}_load`,
        unit: eUnit,
        color: '#ea580c',
        dashed: true,
        values: scaleArr(k.torqueLoad, eConv),
      });
    }
    if (selected.includes('torqueSpring')) {
      out.push({
        id: 'torqueSpring',
        label: `${ePfx}_spring`,
        unit: eUnit,
        color: '#0284c7',
        dashed: true,
        values: scaleArr(k.torqueSpring, eConv),
      });
    }
    if (selected.includes('torqueGravity')) {
      out.push({
        id: 'torqueGravity',
        label: `${ePfx}_grav`,
        unit: eUnit,
        color: '#7c3aed',
        dashed: true,
        values: scaleArr(k.torqueGravity, eConv),
      });
    }
    if (selected.includes('torqueInertia')) {
      out.push({
        id: 'torqueInertia',
        label: `${ePfx}_inert`,
        unit: eUnit,
        color: '#db2777',
        dashed: true,
        values: scaleArr(k.torqueInertia, eConv),
      });
    }
    if (selected.includes('traceSpeed')) {
      out.push({
        id: 'traceSpeed',
        label: '|v_P|',
        unit: speedUnitLabel(u),
        color: '#059669',
        values: scaleArr(k.traceSpeedMmS, (v) => mmToDisplay(v, u)),
      });
    }
    if (selected.includes('traceAccel')) {
      out.push({
        id: 'traceAccel',
        label: '|a_P|',
        unit: accelUnitLabel(u),
        color: '#d97706',
        values: scaleArr(k.traceAccelMmS2, (v) => mmToDisplay(v, u)),
      });
    }
    if (selected.includes('linkOmega')) {
      const mls = getMovingLinksForMechanism(studio.mechanism.type).filter(
        (l) => act || l.id !== 'crank',
      );
      const colors = ['#2563eb', '#0d9488', '#7c3aed', '#b45309'];
      mls.forEach((ml, idx) => {
        const tr = kin.linkTracks[ml.id];
        if (!tr) return;
        out.push({
          id: `omega-${ml.id}`,
          label: `ω_${ml.id}`,
          unit: 'rad/s',
          color: colors[idx % colors.length]!,
          values: scaleArr(tr.omega, (v) => v * rate),
        });
      });
    }
    if (selected.includes('linkAlpha')) {
      const mls = getMovingLinksForMechanism(studio.mechanism.type).filter(
        (l) => act || l.id !== 'crank',
      );
      const colors = ['#0891b2', '#059669', '#9333ea', '#c2410c'];
      mls.forEach((ml, idx) => {
        const tr = kin.linkTracks[ml.id];
        if (!tr) return;
        out.push({
          id: `alpha-${ml.id}`,
          label: `α_${ml.id}`,
          unit: 'rad/s²',
          color: colors[idx % colors.length]!,
          values: scaleArr(tr.alpha, (v) => v * rateSq),
        });
      });
    }
    if (selected.includes('mechanicalAdvantage')) {
      out.push({
        id: 'mechanicalAdvantage',
        label: 'MA',
        unit: '×',
        color: '#4f46e5',
        values: k.mechanicalAdvantage,
      });
    }

    return out;
  });

  function toggleSeries(id: AnalysisSeriesId) {
    if (studio.selectedPlotSeries.includes(id)) {
      if (studio.selectedPlotSeries.length <= 1) return;
      studio.selectedPlotSeries = studio.selectedPlotSeries.filter((s) => s !== id);
    } else {
      studio.selectedPlotSeries = [...studio.selectedPlotSeries, id];
    }
  }

  function inputAtScreenX(sx: number): number {
    const plotW = Math.max(10, width - PAD.left - PAD.right);
    const frac = Math.max(0, Math.min(1, (sx - PAD.left) / plotW));
    if (isActuator) {
      return actBounds[0] + frac * (actBounds[1] - actBounds[0]);
    }
    return frac * TWO_PI;
  }

  function xFraction(q: number): number {
    if (isActuator) {
      const span = Math.max(1e-6, actBounds[1] - actBounds[0]);
      return Math.max(0, Math.min(1, (q - actBounds[0]) / span));
    }
    return normalizeAngleRad(q) / TWO_PI;
  }

  function nearestSampleIndex(qVal: number): number {
    const n = studio.sweep.sampleCount;
    if (n === 0) return 0;
    const norm = isActuator ? qVal : normalizeAngleRad(qVal);
    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < n; i++) {
      let d = Math.abs(studio.sweep.thetas[i]! - norm);
      if (!isActuator && d > Math.PI) d = TWO_PI - d;
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
    return best;
  }

  function handlePointerDown(e: PointerEvent) {
    if (!canvasEl) return;
    canvasEl.setPointerCapture(e.pointerId);
    dragging = true;
    studio.playing = false;
    const rect = canvasEl.getBoundingClientRect();
    const q = inputAtScreenX(e.clientX - rect.left);
    studio.setThetaRad(q);
    hoverIdx = nearestSampleIndex(q);
  }

  function handlePointerMove(e: PointerEvent) {
    if (!canvasEl) return;
    const rect = canvasEl.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const q = inputAtScreenX(sx);
    hoverIdx = nearestSampleIndex(q);
    if (dragging) {
      studio.setThetaRad(q);
    }
  }

  function handlePointerUp(e: PointerEvent) {
    if (canvasEl && canvasEl.hasPointerCapture(e.pointerId)) {
      canvasEl.releasePointerCapture(e.pointerId);
    }
    dragging = false;
  }

  function handleExportCSV() {
    const csv = exportAnalysisCSV(
      studio.mechanism,
      studio.sweep,
      studio.kinematics,
      studio.kinetics,
      studio.unit,
    );
    const slug = studio.presetId ?? studio.mechanism.type;
    downloadTextFile(`linkage-${slug}-analysis.csv`, csv, 'text/csv');
    studio.showNotice('Exported motion & torque analysis CSV', 'success');
  }

  function drawPlot() {
    if (!canvasEl) return;
    const ctx = canvasEl.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const tw = Math.max(1, Math.floor(width * dpr));
    const th = Math.max(1, Math.floor(height * dpr));
    if (canvasEl.width !== tw || canvasEl.height !== th) {
      canvasEl.width = tw;
      canvasEl.height = th;
    }

    const isDark = studio.theme === 'dark';
    const bg = isDark ? '#151a22' : '#ffffff';
    const grid = isDark ? 'rgba(148,163,184,0.14)' : 'rgba(148,163,184,0.25)';
    const zeroLine = isDark ? 'rgba(148,163,184,0.4)' : 'rgba(71,85,105,0.45)';
    const txt = isDark ? '#94a3b8' : '#475569';
    const cursorCol = isDark ? '#60a5fa' : '#1d4ed8';

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);

    const plotW = Math.max(20, width - PAD.left - PAD.right);
    const plotH = Math.max(20, height - PAD.top - PAD.bottom);
    const thetas = studio.sweep.thetas;
    const assembled = studio.sweep.assembled;
    const singular = studio.kinematics.singular;
    const n = studio.sweep.sampleCount;

    // Determine Y bounds across active curves (if multiple units, normalize each curve to its own max/min)
    const uniqueUnits = new Set(curves.map((c) => c.unit));
    const sharedScale = uniqueUnits.size <= 1;

    let globalMin = Infinity;
    let globalMax = -Infinity;
    const curveBounds: Array<{ min: number; max: number }> = [];

    for (const c of curves) {
      let cMin = Infinity;
      let cMax = -Infinity;
      for (let i = 0; i < n; i++) {
        const v = c.values[i]!;
        if (!Number.isFinite(v)) continue;
        // Clamp extreme MA spikes for readability
        const clamped = c.id === 'mechanicalAdvantage' ? Math.max(-50, Math.min(50, v)) : v;
        if (clamped < cMin) cMin = clamped;
        if (clamped > cMax) cMax = clamped;
      }
      if (!Number.isFinite(cMin)) {
        cMin = -1;
        cMax = 1;
      } else if (Math.abs(cMax - cMin) < 1e-9) {
        cMin -= 1;
        cMax += 1;
      } else {
        const pad = (cMax - cMin) * 0.08;
        cMin -= pad;
        cMax += pad;
      }
      curveBounds.push({ min: cMin, max: cMax });
      if (cMin < globalMin) globalMin = cMin;
      if (cMax > globalMax) globalMax = cMax;
    }

    if (!Number.isFinite(globalMin)) {
      globalMin = -1;
      globalMax = 1;
    }

    // X gridlines: stroke positions (mm/in) for actuator, or every 60 deg for rotary
    ctx.strokeStyle = grid;
    ctx.lineWidth = 1;
    ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = txt;
    ctx.textAlign = 'center';
    if (isActuator) {
      const steps = 4;
      for (let g = 0; g <= steps; g++) {
        const frac = g / steps;
        const x = PAD.left + frac * plotW;
        const valMm = actBounds[0] + frac * (actBounds[1] - actBounds[0]);
        const disp = mmToDisplay(valMm, studio.unit);
        ctx.beginPath();
        ctx.moveTo(x, PAD.top);
        ctx.lineTo(x, PAD.top + plotH);
        ctx.stroke();
        ctx.fillText(
          `${disp.toFixed(studio.unit === 'in' ? 2 : 0)} ${studio.unit}`,
          x,
          PAD.top + plotH + 14,
        );
      }
    } else {
      for (let deg = 0; deg <= 360; deg += 60) {
        const x = PAD.left + (deg / 360) * plotW;
        ctx.beginPath();
        ctx.moveTo(x, PAD.top);
        ctx.lineTo(x, PAD.top + plotH);
        ctx.stroke();
        ctx.fillText(`${deg}°`, x, PAD.top + plotH + 14);
      }
    }

    // Y gridlines (4 divisions)
    ctx.textAlign = 'right';
    for (let g = 0; g <= 4; g++) {
      const frac = g / 4;
      const y = PAD.top + plotH - frac * plotH;
      ctx.beginPath();
      ctx.moveTo(PAD.left, y);
      ctx.lineTo(PAD.left + plotW, y);
      ctx.stroke();
      if (sharedScale) {
        const val = globalMin + frac * (globalMax - globalMin);
        ctx.fillText(Math.abs(val) >= 100 ? val.toFixed(0) : val.toFixed(2), PAD.left - 6, y + 3);
      } else if (g === 0 || g === 4) {
        ctx.fillText(g === 0 ? 'min' : 'max', PAD.left - 6, y + 3);
      }
    }

    // Zero line (when shared scale spans 0)
    if (sharedScale && globalMin < 0 && globalMax > 0) {
      const zy = PAD.top + plotH - ((0 - globalMin) / (globalMax - globalMin)) * plotH;
      ctx.strokeStyle = zeroLine;
      ctx.beginPath();
      ctx.moveTo(PAD.left, zy);
      ctx.lineTo(PAD.left + plotW, zy);
      ctx.stroke();
    }

    // Flag unassembled / singular regions
    for (let i = 0; i < n; i++) {
      if (assembled[i] !== 1 || singular[i] === 1) {
        const x = PAD.left + xFraction(thetas[i]!) * plotW;
        ctx.fillStyle =
          singular[i] === 1 ? 'rgba(234, 88, 12, 0.25)' : 'rgba(148, 163, 184, 0.18)';
        ctx.fillRect(x - 1, PAD.top, Math.max(2, plotW / n + 1), plotH);
      }
    }

    // Sort sample indices by xFraction for clean left-to-right polylines
    const order = new Int32Array(n);
    for (let i = 0; i < n; i++) order[i] = i;
    order.sort((a, b) => xFraction(thetas[a]!) - xFraction(thetas[b]!));

    // Plot each curve
    curves.forEach((c, cIdx) => {
      const bnd = sharedScale ? { min: globalMin, max: globalMax } : curveBounds[cIdx]!;
      const span = bnd.max - bnd.min;

      ctx.save();
      ctx.strokeStyle = c.color;
      ctx.lineWidth = c.dashed ? 1.4 : 2;
      if (c.dashed) ctx.setLineDash([4, 3]);
      ctx.beginPath();
      let started = false;
      let prevX = -1;

      for (let k = 0; k < n; k++) {
        const i = order[k]!;
        const vRaw = c.values[i]!;
        if (assembled[i] !== 1 || singular[i] === 1 || !Number.isFinite(vRaw)) {
          started = false;
          continue;
        }
        const v = c.id === 'mechanicalAdvantage' ? Math.max(-50, Math.min(50, vRaw)) : vRaw;
        const x = PAD.left + xFraction(thetas[i]!) * plotW;
        const y = PAD.top + plotH - ((v - bnd.min) / span) * plotH;
        if (!started || (prevX >= 0 && x - prevX > plotW * 0.1)) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
        prevX = x;
      }
      ctx.stroke();
      ctx.restore();
    });

    // Current input cursor
    const curX = PAD.left + xFraction(studio.theta) * plotW;
    ctx.strokeStyle = cursorCol;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(curX, PAD.top);
    ctx.lineTo(curX, PAD.top + plotH);
    ctx.stroke();

    // Hover cursor (if different)
    if (hoverIdx !== null && hoverIdx < n) {
      const hx = PAD.left + xFraction(thetas[hoverIdx]!) * plotW;
      ctx.strokeStyle = isDark ? 'rgba(255,255,255,0.28)' : 'rgba(15,23,42,0.22)';
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(hx, PAD.top);
      ctx.lineTo(hx, PAD.top + plotH);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.restore();
  }

  $effect(() => {
    void curves;
    void studio.theta;
    void studio.theme;
    void width;
    void height;
    void hoverIdx;
    drawPlot();
  });

  onMount(() => {
    if (!containerEl) return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect) return;
      width = Math.max(200, Math.floor(rect.width));
      height = Math.max(120, Math.floor(rect.height));
    });
    ro.observe(containerEl);
    return () => ro.disconnect();
  });

  const activeReadoutIdx = $derived(
    hoverIdx !== null ? hoverIdx : nearestSampleIndex(studio.theta),
  );
</script>

<section class="plot-drawer" id="analysis-plot-panel" aria-label="Motion and torque plots">
  <div class="plot-toolbar">
    <div class="series-pills" role="group" aria-label="Plot series">
      {#each SERIES_META as s (s.id)}
        {@const active = studio.selectedPlotSeries.includes(s.id)}
        <button
          type="button"
          class="pill"
          class:active
          style={active ? `--pill-col: ${s.color}` : ''}
          onclick={() => toggleSeries(s.id)}
        >
          <span class="swatch" style="background: {s.color}"></span>
          {s.label}
        </button>
      {/each}
    </div>

    <div class="toolbar-actions">
      <button type="button" class="btn-xs" onclick={handleExportCSV}>CSV</button>
      <button
        type="button"
        class="btn-xs"
        id="btn-close-plot-panel"
        onclick={() => (studio.showPlotPanel = false)}
        title="Close plot panel"
      >
        ×
      </button>
    </div>
  </div>

  <div class="plot-readout mono">
    {#if isActuator}
      <span>ℓ = {mmToDisplay(studio.sweep.thetas[activeReadoutIdx] ?? studio.theta, studio.unit).toFixed(studio.unit === 'in' ? 2 : 1)} {studio.unit}</span>
    {:else}
      <span>θ = {radToDeg(studio.sweep.thetas[activeReadoutIdx] ?? studio.theta).toFixed(1)}°</span>
    {/if}
    {#each curves as c (c.id)}
      {@const val = c.values[activeReadoutIdx]}
      <span class="readout-item">
        <i class="dot" style="background: {c.color}"></i>
        {c.label}: {Number.isFinite(val) ? (Math.abs(val!) >= 100 ? val!.toFixed(1) : val!.toFixed(3)) : '—'} {c.unit}
      </span>
    {/each}
  </div>

  <div class="plot-canvas-wrap" bind:this={containerEl}>
    <canvas
      bind:this={canvasEl}
      class="plot-canvas"
      onpointerdown={handlePointerDown}
      onpointermove={handlePointerMove}
      onpointerup={handlePointerUp}
      onpointerleave={() => (hoverIdx = null)}
    ></canvas>
  </div>
</section>

<style>
  .plot-drawer {
    grid-column: 1;
    display: flex;
    flex-direction: column;
    height: 230px;
    min-height: 170px;
    background: var(--bg-surface);
    border-top: 1px solid var(--border-strong);
    z-index: 15;
  }

  .plot-toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 5px 10px;
    border-bottom: 1px solid var(--border);
    background: var(--bg-surface-subtle);
  }

  .series-pills {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .pill {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 10px;
    padding: 2px 7px;
    border-radius: 999px;
    border: 1px solid var(--border);
    background: var(--bg-surface);
    color: var(--text-secondary);
  }

  .pill.active {
    border-color: var(--pill-col, var(--accent));
    color: var(--text-primary);
    font-weight: 600;
  }

  .swatch {
    width: 7px;
    height: 7px;
    border-radius: 50%;
  }

  .toolbar-actions {
    display: inline-flex;
    gap: 4px;
    flex-shrink: 0;
  }

  .btn-xs {
    font-size: 11px;
    padding: 2px 7px;
  }

  .plot-readout {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    padding: 3px 10px;
    font-size: 10px;
    color: var(--text-secondary);
    border-bottom: 1px solid var(--border);
    background: var(--bg-surface);
  }

  .readout-item {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }

  .dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    display: inline-block;
  }

  .plot-canvas-wrap {
    flex: 1;
    min-height: 0;
    position: relative;
  }

  .plot-canvas {
    width: 100%;
    height: 100%;
    display: block;
    cursor: crosshair;
  }
</style>
