<script lang="ts">
  import { mmToDisplay, radToDeg, type GrashofClass } from '@linkage-studio/core';
  import { studio } from '../state/studio.svelte.js';

  const d = $derived(studio.diagnostics);
  const unit = $derived(studio.unit);

  function fmtLen(mm: number): string {
    if (!Number.isFinite(mm)) return '—';
    return `${mmToDisplay(mm, unit).toFixed(unit === 'in' ? 3 : 1)} ${unit}`;
  }

  function fmtDeg(rad: number): string {
    if (!Number.isFinite(rad)) return '—';
    return `${radToDeg(rad).toFixed(1)}°`;
  }

  function grashofBadge(cls: GrashofClass): string {
    if (cls === 'crank-rocker' || cls === 'double-crank') return 'badge-success';
    if (cls === 'change-point') return 'badge-warning';
    return 'badge-neutral';
  }

  function pct(rad: number): number {
    return Number.isFinite(rad) ? (radToDeg(rad) / 180) * 100 : 0;
  }
</script>

<div class="diag-panel" id="diagnostics-panel">
  <!-- FR-10 & FR-11: Grashof, Solve Class & Full Rotation -->
  <section class="card">
    <div class="card-head">
      <h2>{d.grashofLoops.length > 0 ? 'Grashof Classification' : 'Mechanism Status'}</h2>
      <div style="display:flex; gap:4px; align-items:center;">
        {#if d.solveClass}
          <span class="badge badge-neutral" id="diag-solve-class">{d.solveClass}</span>
        {/if}
        {#if d.grashofLoops.length > 0}
          <span id="diag-grashof-class" class="badge {grashofBadge(d.grashof.classification)}">
            {d.grashof.classification}
          </span>
        {/if}
      </div>
    </div>

    <div class="stat-row">
      <span>{d.inputKind === 'actuator' ? 'Full Stroke Assembled' : 'Full Crank Rotation (360°)'}</span>
      <span
        id="diag-full-rotation"
        class="badge {d.fullRotation ? 'badge-success' : 'badge-danger'}"
      >
        {d.fullRotation ? 'Yes' : 'No'}
      </span>
    </div>

    {#each d.grashofLoops as loop, idx (loop.label)}
      <div class="loop-block" class:has-top={idx > 0}>
        {#if d.grashofLoops.length > 1}
          <div class="stat-row">
            <span class="loop-title">{loop.label}</span>
            <span class="badge {grashofBadge(loop.info.classification)}">
              {loop.info.classification}
            </span>
          </div>
        {/if}
        <div class="kv-grid mono">
          <div><span class="k">s</span> {fmtLen(loop.info.s)}</div>
          <div><span class="k">l</span> {fmtLen(loop.info.l)}</div>
          <div><span class="k">p</span> {fmtLen(loop.info.p)}</div>
          <div><span class="k">q</span> {fmtLen(loop.info.q)}</div>
        </div>
        <div class="sub-note mono">
          (p + q) − (s + l) = {fmtLen(loop.info.margin)} · shortest: {loop.info.shortestLink}
        </div>
      </div>
    {/each}
  </section>

  <!-- v2.4 Newton Triad Diagnostics & Find Other Assemblies -->
  {#if d.solveClass === 'iterative'}
    <section class="card" id="diag-newton-card">
      <div class="card-head">
        <h2>Newton Triad Solver</h2>
        <span class="badge badge-neutral">Iterative</span>
      </div>
      {#if d.maxLoopResidualMm !== undefined}
        <div class="stat-row">
          <span>Max Loop Residual</span>
          <strong class="mono" id="diag-loop-residual">{d.maxLoopResidualMm.toExponential(2)} mm</strong>
        </div>
      {/if}
      {#if d.singularityAngles && d.singularityAngles.length > 0}
        <div class="stat-row">
          <span>Jacobian Singularities</span>
          <span class="badge badge-warning">{d.singularityAngles.length} detected</span>
        </div>
      {/if}
      <div style="margin-top: 8px;">
        <button
          type="button"
          id="btn-find-other-assemblies"
          class="btn-assemblies"
          onclick={() => studio.findOtherAssemblies()}
        >
          Find Other Assemblies
        </button>
      </div>
      {#if studio.otherAssemblies.length > 0}
        <div class="assembly-list" id="assembly-modes-list">
          {#each studio.otherAssemblies as mode (mode.id)}
            <button
              type="button"
              class="assembly-item"
              onclick={() => studio.applyAssemblyMode(mode)}
            >
              <span>Mode #{mode.id + 1} (det {mode.detJSign >= 0 ? '+' : '−'})</span>
              <span class="mono">{mode.maxResidualMm.toExponential(1)} mm</span>
            </button>
          {/each}
        </div>
      {/if}
    </section>
  {/if}

  <!-- v2.2 Slider Diagnostics -->
  {#if d.sliderDiagnostics && d.sliderDiagnostics.length > 0}
    <section class="card" id="diag-slider-card">
      <div class="card-head">
        <h2>Slider Diagnostics</h2>
        {#if d.sliderDiagnostics.some((s) => s.warning)}
          <span class="badge badge-warning" id="diag-pressure-warning">
            High α (&gt; {studio.pressureWarningDeg}°)
          </span>
        {:else}
          <span class="badge badge-success">OK</span>
        {/if}
      </div>
      {#each d.sliderDiagnostics as sd (sd.jointId)}
        <div class="stat-row">
          <span>Slider {sd.jointId} Stroke</span>
          <strong class="mono" id="diag-slider-stroke">{fmtLen(sd.strokeMm)}</strong>
        </div>
        {#if sd.timeRatio !== null}
          <div class="stat-row">
            <span>Quick-Return Time Ratio (Q)</span>
            <strong class="mono" id="diag-time-ratio">{sd.timeRatio.toFixed(3)} : 1</strong>
          </div>
        {/if}
        <div class="stat-row">
          <span>Max Pressure Angle (α)</span>
          <strong class="mono" id="diag-pressure-max">{fmtDeg(sd.maxPressureAngleRad)}</strong>
        </div>
      {/each}
      <div class="stat-row">
        <label for="pressure-threshold">Pressure angle limit</label>
        <div class="thresh-wrap">
          <input
            id="pressure-threshold"
            type="number"
            class="mono"
            min="5"
            max="80"
            step="5"
            bind:value={studio.pressureWarningDeg}
          />
          <span>°</span>
        </div>
      </div>
    </section>
  {/if}

  <!-- v2.2 Actuator Diagnostics -->
  {#if d.actuatorDiagnostics}
    <section class="card" id="diag-actuator-card">
      <div class="card-head">
        <h2>Linear Actuator</h2>
        <span class="badge badge-neutral mono">{fmtLen(d.actuatorDiagnostics.strokeMm)} stroke</span>
      </div>
      <div class="stat-row">
        <span>Retracted (ℓmin)</span>
        <strong class="mono">{fmtLen(d.actuatorDiagnostics.minLengthMm)}</strong>
      </div>
      <div class="stat-row">
        <span>Extended (ℓmax)</span>
        <strong class="mono">{fmtLen(d.actuatorDiagnostics.maxLengthMm)}</strong>
      </div>
      <div class="stat-row">
        <span>Assembled Stroke</span>
        <strong class="mono">{(d.actuatorDiagnostics.assembledFraction * 100).toFixed(1)}%</strong>
      </div>
    </section>
  {/if}

  <!-- FR-12: Transmission Angle per loop -->
  <section class="card">
    <div class="card-head">
      <h2>Transmission Angle (μ)</h2>
      {#if d.transmissionAngle.warning}
        <span class="badge badge-warning" id="diag-mu-warning">
          Low μ (&lt; {studio.transmissionWarningDeg}°)
        </span>
      {:else}
        <span class="badge badge-success">OK</span>
      {/if}
    </div>

    {#each d.transmissionAngles as ta (ta.dyadIndex)}
      <div class="mu-loop" class:has-top={ta.dyadIndex > 0}>
        {#if d.transmissionAngles.length > 1}
          <div class="stat-row">
            <span class="loop-title">{ta.label}</span>
            <span class="badge {ta.warning ? 'badge-warning' : 'badge-success'}">
              {ta.warning ? 'Low' : 'OK'}
            </span>
          </div>
        {/if}
        <div class="mu-bar" aria-hidden="true">
          <div
            class="mu-danger-zone"
            style="left: 0; width: {(studio.transmissionWarningDeg / 180) * 100}%"
          ></div>
          <div
            class="mu-danger-zone"
            style="right: 0; width: {(studio.transmissionWarningDeg / 180) * 100}%"
          ></div>
          {#if Number.isFinite(ta.min)}
            <div
              class="mu-range"
              style="left: {pct(ta.min)}%; width: {Math.max(1, pct(ta.max) - pct(ta.min))}%"
            ></div>
          {/if}
        </div>
        <div class="stat-row">
          <span>Min μ (at {fmtDeg(ta.minTheta)})</span>
          <strong class="mono" id={ta.dyadIndex === 0 ? 'diag-mu-min' : `diag-mu-min-${ta.dyadIndex}`}>
            {fmtDeg(ta.min)}
          </strong>
        </div>
        <div class="stat-row">
          <span>Max μ (at {fmtDeg(ta.maxTheta)})</span>
          <strong class="mono" id={ta.dyadIndex === 0 ? 'diag-mu-max' : `diag-mu-max-${ta.dyadIndex}`}>
            {fmtDeg(ta.max)}
          </strong>
        </div>
      </div>
    {/each}

    <div class="stat-row">
      <label for="mu-threshold">Warning threshold</label>
      <div class="thresh-wrap">
        <input
          id="mu-threshold"
          type="number"
          class="mono"
          min="5"
          max="85"
          step="5"
          bind:value={studio.transmissionWarningDeg}
        />
        <span>°</span>
      </div>
    </div>
  </section>

  <!-- FR-13: Dead Points / Limit Positions -->
  <section class="card">
    <div class="card-head">
      <h2>Limit / Dead Points</h2>
      <span class="badge badge-neutral mono">{d.deadPoints.length}</span>
    </div>

    {#if d.deadPoints.length === 0}
      <p class="empty-note">None — crank sweeps continuously without hitting a toggle limit.</p>
    {:else}
      <div class="deadpoint-list">
        {#each d.deadPoints as dp, idx (idx)}
          <button
            type="button"
            class="dp-chip mono"
            onclick={() => {
              studio.playing = false;
              studio.setThetaRad(dp.theta);
            }}
            title="Jump crank to this limit angle"
          >
            {#if d.transmissionAngles.length > 1}
              <span class="dp-loop">L{dp.dyadIndex + 1}</span>
            {/if}
            θ = {radToDeg(dp.theta).toFixed(1)}°
            <span class="dp-kind">{dp.kind}</span>
          </button>
        {/each}
      </div>
    {/if}
  </section>

  <!-- FR-14 & FR-15: Curve Stats & Mechanism Footprint -->
  <section class="card">
    <div class="card-head">
      <h2>Curve &amp; Footprint</h2>
    </div>

    <div class="stat-row">
      <span>Arc length</span>
      <strong class="mono" id="diag-arc-length">{fmtLen(d.curveStats.arcLength)}</strong>
    </div>
    <div class="stat-row">
      <span>Peak speed |dP/dθ|</span>
      <strong class="mono">
        {fmtLen(d.curveStats.peakSpeed)}/rad
      </strong>
    </div>
    <div class="stat-row">
      <span>Curve bounding box</span>
      <strong class="mono">
        {#if d.curveStats.bounds}
          {fmtLen(d.curveStats.bounds.width)} × {fmtLen(d.curveStats.bounds.height)}
        {:else}
          —
        {/if}
      </strong>
    </div>
    <div class="stat-row">
      <span>Mechanism footprint</span>
      <strong class="mono" id="diag-footprint">
        {#if d.footprint}
          {fmtLen(d.footprint.width)} × {fmtLen(d.footprint.height)}
        {:else}
          —
        {/if}
      </strong>
    </div>
    <div class="stat-row">
      <span>Assembled cycle</span>
      <strong class="mono" id="diag-assembled-pct">{(d.curveStats.assembledFraction * 100).toFixed(1)}%</strong>
    </div>
  </section>
</div>

<style>
  .diag-panel {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .card {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px 12px;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--bg-surface);
    box-shadow: var(--shadow-sm);
  }

  .card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin: -10px -12px 2px;
    padding: 6px 12px;
    background: var(--bg-section-tint);
    border-bottom: 1px solid var(--border);
    border-radius: calc(var(--radius-md) - 1px) calc(var(--radius-md) - 1px) 0 0;
  }

  .card-head h2 {
    margin: 0;
    font-size: 10.5px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--text-secondary);
  }

  .loop-block,
  .mu-loop {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .has-top {
    padding-top: 8px;
    border-top: 1px dashed var(--border);
  }

  .loop-title {
    font-size: 11px;
    font-weight: 600;
    color: var(--text-primary);
  }

  .stat-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 12px;
    color: var(--text-secondary);
  }

  .stat-row strong {
    color: var(--text-primary);
    font-weight: 600;
  }

  .kv-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 4px 10px;
    font-size: 11px;
    padding-top: 2px;
  }

  .kv-grid .k {
    color: var(--text-muted);
    margin-right: 4px;
  }

  .sub-note {
    font-size: 11px;
    color: var(--text-muted);
  }

  .mu-bar {
    position: relative;
    height: 8px;
    border-radius: 4px;
    background: var(--bg-surface);
    border: 1px solid var(--border);
    overflow: hidden;
  }

  .mu-danger-zone {
    position: absolute;
    top: 0;
    bottom: 0;
    background: var(--warning-soft);
  }

  .mu-range {
    position: absolute;
    top: 1px;
    bottom: 1px;
    background: var(--accent);
    border-radius: 2px;
  }

  .thresh-wrap {
    display: flex;
    align-items: center;
    gap: 3px;
  }

  .thresh-wrap input {
    width: 48px;
    height: 22px;
    padding: 0 5px;
    text-align: right;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-surface);
    font-size: 11px;
  }

  .empty-note {
    margin: 0;
    font-size: 12px;
    color: var(--text-muted);
  }

  .deadpoint-list {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .dp-chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 11px;
    padding: 3px 8px;
    background: var(--bg-surface);
  }

  .dp-loop {
    font-size: 9px;
    font-weight: 700;
    padding: 1px 4px;
    border-radius: 3px;
    background: var(--accent-soft);
    color: var(--accent);
  }

  .dp-kind {
    font-family: var(--font-sans);
    font-size: 10px;
    color: var(--text-muted);
  }

  .btn-assemblies {
    width: 100%;
    padding: 6px 10px;
    font-size: 12px;
    font-weight: 600;
    border-radius: var(--radius-sm);
    border: 1px solid var(--accent);
    background: var(--accent-soft);
    color: var(--accent);
    cursor: pointer;
  }

  .btn-assemblies:hover {
    background: var(--accent);
    color: #fff;
  }

  .assembly-list {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin-top: 8px;
  }

  .assembly-item {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 5px 8px;
    font-size: 11px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-surface);
    color: var(--text-primary);
    cursor: pointer;
  }

  .assembly-item:hover {
    border-color: var(--accent);
    background: var(--accent-soft);
  }
</style>
