<script lang="ts">
  import type { MechanismType } from '@linkage-studio/core';
  import { estimateSynthesisDurationMs, isIterativeMechanismType } from '@linkage-studio/synth';
  import { inverse } from '../../state/inverse.svelte.js';
  import { studio } from '../../state/studio.svelte.js';

  const canRun = $derived(inverse.canRunSynthesis);
  const canRefine = $derived(canRun);

  const mechOptions: Array<{ id: MechanismType; label: string; iterative?: boolean }> = [
    { id: 'fourbar', label: '4-Bar Linkage' },
    { id: 'watt1', label: 'Watt I · Binary (6-Bar)' },
    { id: 'watt1Ternary', label: 'Watt I · Ternary (6-Bar)' },
    { id: 'watt2', label: 'Watt II · Binary (6-Bar)' },
    { id: 'watt2Ternary', label: 'Watt II · Ternary (6-Bar)' },
    { id: 'stephenson1', label: 'Stephenson I (6-Bar)' },
    { id: 'stephenson2A', label: 'Stephenson II · Ternary (Triad)', iterative: true },
    { id: 'stephenson2B', label: 'Stephenson II · Binary (Triad)', iterative: true },
    { id: 'stephenson3', label: 'Stephenson III · Crank (6-Bar)' },
    { id: 'stephenson3B', label: 'Stephenson III · Path (Triad)', iterative: true },
  ];

  const hasIterativeSelected = $derived(
    inverse.selectedMechanismTypes.some((t) => isIterativeMechanismType(t)),
  );

  function fmtEstimate(preset: 'quick' | 'normal' | 'thorough'): string {
    const ms = estimateSynthesisDurationMs(inverse.selectedMechanismTypes, preset);
    const sec = Math.round(ms / 1000);
    return sec >= 60 ? `~${Math.round(sec / 60)} min` : `~${sec} s`;
  }

  // Build SVG sparkline path for best-error history
  const chartPath = $derived.by(() => {
    const pts = inverse.errorHistory;
    if (pts.length < 2) return '';
    const maxT = Math.max(pts[pts.length - 1]!.elapsedMs, 100);
    const maxE = Math.max(...pts.map((p) => p.rmsMm), 0.1);
    const minE = Math.min(...pts.map((p) => p.rmsMm), 0);
    const spanE = Math.max(maxE - minE, 0.01);
    const w = 240;
    const h = 64;
    return pts
      .map((p, i) => {
        const x = (p.elapsedMs / maxT) * (w - 8) + 4;
        const y = h - 4 - ((p.rmsMm - minE) / spanE) * (h - 8);
        return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  });

  async function handleRefineCurrent() {
    await inverse.refineCurrentMechanism(studio.mechanism);
  }
</script>

<div class="inv-section">
  <div class="card">
    <h4>Mechanism Types (Parallel)</h4>
    <div class="mech-checks">
      {#each mechOptions as opt (opt.id)}
        {@const checked = inverse.selectedMechanismTypes.includes(opt.id)}
        {@const st = inverse.atlasStatuses[opt.id]}
        <label class="checkbox-inline">
          <input
            type="checkbox"
            id="mech-type-{opt.id}"
            checked={checked}
            disabled={inverse.running || (checked && inverse.selectedMechanismTypes.length === 1)}
            onchange={() => inverse.toggleMechanismType(opt.id)}
          />
          <span>{opt.label}</span>
          {#if checked}
            <span class="atlas-pill status-{st.state}" style="margin-left: auto">
              {#if st.state === 'ready'}
                {st.count.toLocaleString()} shapes
              {:else if st.state === 'loading'}
                Loading…
              {:else if st.state === 'unavailable'}
                DE only
              {:else}
                Atlas ready on run
              {/if}
            </span>
          {/if}
        </label>
      {/each}
    </div>
  </div>

  <div class="card">
    <h4>Effort Preset</h4>
    <div class="effort-grid">
      <button
        type="button"
        id="effort-quick"
        class:active={inverse.effort === 'quick'}
        disabled={inverse.running}
        onclick={() => {
          inverse.effort = 'quick';
          inverse.customBudgetSec = null;
        }}
      >
        <strong>Quick</strong>
        <span>{fmtEstimate('quick')}</span>
      </button>
      <button
        type="button"
        id="effort-normal"
        class:active={inverse.effort === 'normal'}
        disabled={inverse.running}
        onclick={() => {
          inverse.effort = 'normal';
          inverse.customBudgetSec = null;
        }}
      >
        <strong>Normal</strong>
        <span>{fmtEstimate('normal')}</span>
      </button>
      <button
        type="button"
        id="effort-thorough"
        class:active={inverse.effort === 'thorough'}
        disabled={inverse.running}
        onclick={() => {
          inverse.effort = 'thorough';
          inverse.customBudgetSec = null;
        }}
      >
        <strong>Thorough</strong>
        <span>{fmtEstimate('thorough')}</span>
      </button>
    </div>
    {#if hasIterativeSelected}
      <p style="margin:6px 0 0; font-size:11px; color:var(--text-muted);" id="iterative-eta-note">
        Iterative Newton-triad types take ~5× longer per evaluation; effort budgets scale automatically.
      </p>
    {/if}

    <div class="row-grid">
      <label class="field-col">
        <span>Time cap (s, optional)</span>
        <input
          type="number"
          min="1"
          max="300"
          step="1"
          placeholder="Auto"
          disabled={inverse.running}
          value={inverse.customBudgetSec ?? ''}
          onchange={(e) => {
            const raw = (e.currentTarget as HTMLInputElement).value.trim();
            inverse.customBudgetSec = raw === '' ? null : Math.max(1, Number(raw));
          }}
        />
      </label>
      <label class="field-col">
        <span>Seed (reproducible)</span>
        <input
          type="number"
          id="synth-seed-input"
          step="1"
          disabled={inverse.running}
          value={inverse.seed}
          onchange={(e) => {
            const v = Number.parseInt((e.currentTarget as HTMLInputElement).value, 10);
            if (Number.isFinite(v)) inverse.seed = v;
          }}
        />
      </label>
    </div>
  </div>

  {#if inverse.isExactActive}
    {@const pCount = inverse.target?.precision?.length ?? 0}
    <div class="card" id="exact-mode-banner" style="border-color: var(--accent);">
      <h4>
        {pCount === 5 ? 'Exact 5-Point Burmester Synthesis' : `Hybrid Exact (${pCount}-Pt) + Best-Fit`}
      </h4>
      <p style="margin:4px 0 0; font-size:11px; color:var(--text-muted); line-height:1.4;">
        {#if pCount === 5}
          0 free choices: solves all finite Burmester-point 4-bar linkages directly and filters branch, order, and rotation defects.
        {:else}
          Every candidate hits all {pCount} exact {inverse.precisionMode === 'exact-guidance' ? 'poses' : 'timed points'} to &lt; 10⁻⁶ mm by construction while optimizing free choices for path fit and defect-free motion.
        {/if}
      </p>
    </div>
  {/if}

  <div class="action-row">
    {#if !inverse.running}
      <button
        type="button"
        id="btn-run-synthesis"
        class="btn-primary"
        disabled={!canRun}
        onclick={() => void inverse.startSynthesis()}
      >
        Run Synthesis
      </button>
      <button
        type="button"
        id="btn-refine-current"
        disabled={!canRefine}
        title="Run local Levenberg-Marquardt polish starting from the current Forward-mode mechanism"
        onclick={() => void handleRefineCurrent()}
      >
        Refine Current
      </button>
    {:else}
      <button
        type="button"
        id="btn-cancel-synthesis"
        class="btn-danger"
        onclick={() => inverse.cancelSynthesis()}
      >
        Cancel (Keep Partial)
      </button>
    {/if}
  </div>

  {#if inverse.running || inverse.stage === 'done'}
    <div class="progress-card">
      <div class="prog-header">
        <span class="stage-label">
          {#if inverse.stage === 'atlas'}
            {inverse.stageDetail ?? 'Stage 1: Atlas lookup…'}
          {:else if inverse.stage === 'search'}
            Stage 2: Global jDE search…
          {:else if inverse.stage === 'polish'}
            Stage 3: LM local polish…
          {:else}
            Complete ({inverse.candidates.length} candidates)
          {/if}
        </span>
        <span class="mono">{Math.round(inverse.progress * 100)}%</span>
      </div>
      <div class="progress-track">
        <div class="progress-fill" style="width: {Math.round(inverse.progress * 100)}%"></div>
      </div>
      <div class="prog-stats">
        <span>{(inverse.elapsedMs / 1000).toFixed(1)} s</span>
        <span>{inverse.evaluations.toLocaleString()} evals</span>
        <span>
          {#if inverse.candidates[0]?.feasible}
            Best: {inverse.candidates[0].rmsMm.toFixed(2)} mm
          {:else if inverse.errorHistory.length > 0}
            Best: {inverse.errorHistory[inverse.errorHistory.length - 1]!.rmsMm.toFixed(2)} mm
          {:else}
            Searching…
          {/if}
        </span>
      </div>

      {#if chartPath}
        <div class="chart-wrap">
          <div class="chart-title">Best RMS Error (mm) over time</div>
          <svg viewBox="0 0 240 64" class="err-chart" aria-label="Best RMS error convergence chart">
            <path d={chartPath} fill="none" stroke="var(--accent)" stroke-width="2" />
          </svg>
        </div>
      {/if}
    </div>
  {/if}

  {#if inverse.lastError}
    <div class="err-banner" role="alert">{inverse.lastError}</div>
  {/if}
</div>

<style>
  .inv-section {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 12px;
  }

  .card {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-surface-subtle);
  }

  h4 {
    margin: 0;
    font-size: 11px;
    font-weight: 600;
    color: var(--text-secondary);
    text-transform: uppercase;
    letter-spacing: 0.03em;
  }

  .mech-checks {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  .checkbox-inline {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
  }

  .checkbox-inline.disabled {
    color: var(--text-muted);
  }

  .badge {
    font-size: 9px;
    padding: 1px 4px;
    border-radius: 3px;
    background: var(--border);
    color: var(--text-secondary);
  }

  .effort-grid {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 6px;
  }

  .effort-grid button {
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 6px 4px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-surface);
    color: var(--text-primary);
  }

  .effort-grid button strong {
    font-size: 11px;
  }

  .effort-grid button span {
    font-size: 10px;
    color: var(--text-muted);
  }

  .effort-grid button.active {
    background: var(--accent);
    border-color: var(--accent);
    color: #fff;
  }

  .effort-grid button.active span {
    color: rgba(255, 255, 255, 0.85);
  }

  .row-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }

  .field-col {
    display: flex;
    flex-direction: column;
    gap: 3px;
    font-size: 10px;
    color: var(--text-muted);
  }

  .field-col input {
    height: 26px;
    padding: 0 6px;
    font-size: 12px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-surface);
  }

  .atlas-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 11px;
  }

  .atlas-label {
    color: var(--text-secondary);
  }

  .atlas-pill {
    padding: 2px 7px;
    border-radius: 999px;
    font-size: 10px;
    font-weight: 600;
    background: var(--bg-surface-subtle);
    border: 1px solid var(--border);
  }

  .atlas-pill.status-ready {
    color: var(--success, #16a34a);
    border-color: rgba(22, 163, 74, 0.35);
  }

  .action-row {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 6px;
  }

  .btn-primary {
    padding: 8px 12px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--accent);
    background: var(--accent);
    color: #fff;
    font-size: 12px;
    font-weight: 600;
  }

  .btn-primary:disabled {
    opacity: 0.5;
  }

  .btn-danger {
    grid-column: 1 / -1;
    padding: 8px 12px;
    border-radius: var(--radius-sm);
    border: 1px solid #dc2626;
    background: #dc2626;
    color: #fff;
    font-size: 12px;
    font-weight: 600;
  }

  .progress-card {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 10px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-surface-subtle);
  }

  .prog-header,
  .prog-stats {
    display: flex;
    justify-content: space-between;
    font-size: 11px;
    font-variant-numeric: tabular-nums;
  }

  .stage-label {
    font-weight: 600;
  }

  .progress-track {
    height: 6px;
    border-radius: 999px;
    background: var(--border);
    overflow: hidden;
  }

  .progress-fill {
    height: 100%;
    background: var(--accent);
    transition: width 120ms ease;
  }

  .chart-wrap {
    margin-top: 4px;
    padding-top: 6px;
    border-top: 1px solid var(--border);
  }

  .chart-title {
    font-size: 10px;
    color: var(--text-muted);
    margin-bottom: 4px;
  }

  .err-chart {
    width: 100%;
    height: 64px;
    background: var(--bg-surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
  }

  .err-banner {
    padding: 6px 8px;
    border-radius: var(--radius-sm);
    background: rgba(239, 68, 68, 0.12);
    border: 1px solid rgba(239, 68, 68, 0.35);
    color: var(--danger, #dc2626);
    font-size: 11px;
  }
</style>
