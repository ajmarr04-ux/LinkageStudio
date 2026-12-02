<script lang="ts">
  import { mmToDisplay, radToDeg } from '@linkage-studio/core';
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

  const grashofBadgeClass = $derived(
    d.grashof.classification === 'crank-rocker' || d.grashof.classification === 'double-crank'
      ? 'badge-success'
      : d.grashof.classification === 'change-point'
        ? 'badge-warning'
        : 'badge-neutral',
  );

  const muMinPct = $derived(
    Number.isFinite(d.transmissionAngle.min) ? (radToDeg(d.transmissionAngle.min) / 180) * 100 : 0,
  );
  const muMaxPct = $derived(
    Number.isFinite(d.transmissionAngle.max) ? (radToDeg(d.transmissionAngle.max) / 180) * 100 : 0,
  );
</script>

<div class="diag-panel" id="diagnostics-panel">
  <!-- FR-10 & FR-11: Grashof & Full Rotation -->
  <section class="card">
    <div class="card-head">
      <h2>Grashof Classification</h2>
      <span id="diag-grashof-class" class="badge {grashofBadgeClass}">
        {d.grashof.classification}
      </span>
    </div>

    <div class="stat-row">
      <span>Full Crank Rotation (360°)</span>
      <span
        id="diag-full-rotation"
        class="badge {d.fullRotation ? 'badge-success' : 'badge-danger'}"
      >
        {d.fullRotation ? 'Yes' : 'No'}
      </span>
    </div>

    <div class="kv-grid mono">
      <div><span class="k">s</span> {fmtLen(d.grashof.s)}</div>
      <div><span class="k">l</span> {fmtLen(d.grashof.l)}</div>
      <div><span class="k">p</span> {fmtLen(d.grashof.p)}</div>
      <div><span class="k">q</span> {fmtLen(d.grashof.q)}</div>
    </div>
    <div class="sub-note mono">
      (p + q) − (s + l) = {fmtLen(d.grashof.margin)} · shortest: {d.grashof.shortestLink}
    </div>
  </section>

  <!-- FR-12: Transmission Angle -->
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

    <div class="mu-bar" aria-hidden="true">
      <div
        class="mu-danger-zone"
        style="left: 0; width: {(studio.transmissionWarningDeg / 180) * 100}%"
      ></div>
      <div
        class="mu-danger-zone"
        style="right: 0; width: {(studio.transmissionWarningDeg / 180) * 100}%"
      ></div>
      {#if Number.isFinite(d.transmissionAngle.min)}
        <div
          class="mu-range"
          style="left: {muMinPct}%; width: {Math.max(1, muMaxPct - muMinPct)}%"
        ></div>
      {/if}
    </div>

    <div class="stat-row">
      <span>Min μ (at {fmtDeg(d.transmissionAngle.minTheta)})</span>
      <strong class="mono" id="diag-mu-min">{fmtDeg(d.transmissionAngle.min)}</strong>
    </div>
    <div class="stat-row">
      <span>Max μ (at {fmtDeg(d.transmissionAngle.maxTheta)})</span>
      <strong class="mono" id="diag-mu-max">{fmtDeg(d.transmissionAngle.max)}</strong>
    </div>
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
      <strong class="mono">{(d.curveStats.assembledFraction * 100).toFixed(1)}%</strong>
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
    padding: 11px 12px;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--bg-surface-subtle);
  }

  .card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .card-head h2 {
    margin: 0;
    font-size: 11px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--text-muted);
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

  .dp-kind {
    font-family: var(--font-sans);
    font-size: 10px;
    color: var(--text-muted);
  }
</style>
