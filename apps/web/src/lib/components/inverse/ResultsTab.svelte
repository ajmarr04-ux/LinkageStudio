<script lang="ts">
  import { getCatalogueEntry, radToDeg, sweepMechanism, type MechanismType } from '@linkage-studio/core';
  import type { SynthesisCandidate } from '@linkage-studio/synth';
  import { inverse } from '../../state/inverse.svelte.js';
  import { studio } from '../../state/studio.svelte.js';

  let expandedCognates = $state<Record<string, boolean>>({});
  let filterType = $state<'all' | MechanismType>('all');

  const availableTypes = $derived.by<MechanismType[]>(() => {
    const out: MechanismType[] = [];
    for (const c of inverse.candidates) {
      if (!out.includes(c.mechanismType)) out.push(c.mechanismType);
    }
    return out;
  });

  const filteredCandidates = $derived(
    filterType === 'all'
      ? inverse.candidates
      : inverse.candidates.filter((c) => c.mechanismType === filterType),
  );

  function mechLabel(type: MechanismType): string {
    if (type === 'fourbar') return '4-Bar';
    if (type === 'watt2') return 'Watt II';
    if (type === 'stephenson3') return 'Stephenson III';
    return getCatalogueEntry(type)?.shortName ?? type;
  }

  function toggleCognates(id: string) {
    expandedCognates = { ...expandedCognates, [id]: !expandedCognates[id] };
  }

  function buildThumbnailPaths(cand: SynthesisCandidate): {
    targetD: string;
    curveD: string;
    viewBox: string;
  } {
    const t = inverse.resampledTarget;
    const sweep = sweepMechanism(cand.mechanism, { numSamples: 96 });
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    const exp = (x: number, y: number) => {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    };

    const tParts: string[] = [];
    if (t) {
      for (let i = 0; i < t.n; i++) {
        const x = t.x[i]!;
        const y = -t.y[i]!;
        exp(x, y);
        tParts.push(`${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`);
      }
      if (t.closed) tParts.push('Z');
    }

    const cParts: string[] = [];
    let started = false;
    for (let i = 0; i < sweep.sampleCount; i++) {
      if (sweep.assembled[i] === 1) {
        const x = sweep.px[i]!;
        const y = -sweep.py[i]!;
        exp(x, y);
        cParts.push(`${!started ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`);
        started = true;
      }
    }
    if (sweep.isClosedCircuit && started) cParts.push('Z');

    if (!Number.isFinite(minX)) {
      return { targetD: '', curveD: '', viewBox: '0 0 100 100' };
    }
    const pad = Math.max(4, Math.max(maxX - minX, maxY - minY) * 0.12);
    const vb = `${(minX - pad).toFixed(1)} ${(minY - pad).toFixed(1)} ${(maxX - minX + 2 * pad).toFixed(1)} ${(maxY - minY + 2 * pad).toFixed(1)}`;
    return { targetD: tParts.join(' '), curveD: cParts.join(' '), viewBox: vb };
  }
</script>

<div class="inv-section">
  {#if inverse.candidates.length === 0}
    <div class="empty">
      <p>No synthesis candidates yet.</p>
      <button type="button" onclick={() => (inverse.activeTab = 'run')}>
        Go to Run Tab
      </button>
    </div>
  {:else}
    <div class="results-header">
      <span>{filteredCandidates.length} candidate{filteredCandidates.length === 1 ? '' : 's'}</span>
      <label class="checkbox-inline">
        <input type="checkbox" bind:checked={inverse.showDeviationOverlay} />
        <span>Deviation plot</span>
      </label>
    </div>

    {#if availableTypes.length > 1}
      <div class="filter-bar">
        <button type="button" class:active={filterType === 'all'} onclick={() => (filterType = 'all')}>
          All ({inverse.candidates.length})
        </button>
        {#each availableTypes as t (t)}
          <button type="button" class:active={filterType === t} onclick={() => (filterType = t)}>
            {mechLabel(t)}
          </button>
        {/each}
      </div>
    {/if}

    <div class="cand-list">
      {#each filteredCandidates as cand, idx (cand.id)}
        {@const isSelected = inverse.selectedCandidate?.id === cand.id && inverse.selectedCognateIndex === null}
        {@const thumb = buildThumbnailPaths(cand)}
        <div
          class="cand-card"
          class:selected={isSelected}
          data-candidate-rank={idx + 1}
          data-mechanism-type={cand.mechanismType}
        >
          <div
            class="cand-main"
            role="button"
            tabindex="0"
            onclick={() => inverse.selectCandidate(cand.id, null)}
            onkeydown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                inverse.selectCandidate(cand.id, null);
              }
            }}
          >
            <svg class="thumb" viewBox={thumb.viewBox} aria-hidden="true">
              {#if thumb.targetD}
                <path d={thumb.targetD} fill="none" stroke="var(--text-muted)" stroke-width="2" stroke-dasharray="4 3" vector-effect="non-scaling-stroke" />
              {/if}
              {#if thumb.curveD}
                <path d={thumb.curveD} fill="none" stroke="var(--curve-color)" stroke-width="2.2" vector-effect="non-scaling-stroke" />
              {/if}
            </svg>

            <div class="cand-info">
              <div class="cand-title">
                <strong>#{idx + 1} {mechLabel(cand.mechanismType)}</strong>
                {#if cand.synthesisMethod === 'exact'}
                  <span class="pill" style="background: rgba(14,165,233,0.16); color: #0284c7;">Exact</span>
                {:else if cand.synthesisMethod === 'hybrid-exact'}
                  <span class="pill" style="background: rgba(14,165,233,0.16); color: #0284c7;">Hybrid</span>
                {/if}
                {#if cand.exactDefects}
                  {#if cand.exactDefects.defectFree}
                    <span class="pill ok" data-defect-status="free">Defect-free</span>
                  {:else}
                    {#each cand.exactDefects.reasons as reason (reason)}
                      <span class="pill fail" data-defect-status="defect">{reason}</span>
                    {/each}
                  {/if}
                {:else if cand.feasible}
                  <span class="pill ok">Feasible</span>
                {:else}
                  <span class="pill fail">Infeasible</span>
                {/if}
              </div>

              <div class="metrics">
                {#if Number.isFinite(cand.rmsMm) && cand.rmsMm < 1e5}
                  <span>RMS: <strong>{cand.rmsMm.toFixed(2)} mm</strong> ({cand.rmsPercent.toFixed(2)}%)</span>
                {:else}
                  <span>RMS: <strong>—</strong></span>
                {/if}
                {#if Number.isFinite(cand.maxMm) && cand.maxMm < 1e5}
                  <span>Max: {cand.maxMm.toFixed(2)} mm</span>
                {:else}
                  <span>Max: —</span>
                {/if}
                <span>Min μ: {Number.isFinite(cand.minTransmissionAngleDeg) ? `${cand.minTransmissionAngleDeg.toFixed(1)}°` : '—'}</span>
                <span>Box: {cand.footprint.width.toFixed(0)}×{cand.footprint.height.toFixed(0)} mm</span>
                {#if cand.timingMaxMm !== undefined}
                  <span>Timing: {cand.timingMaxMm.toFixed(2)} mm (θ₀={radToDeg(cand.theta0Rad).toFixed(1)}°)</span>
                {/if}
                {#if cand.precisionMaxMm !== undefined}
                  <span>
                    Prec max: {cand.precisionMaxMm < 1e-3 ? cand.precisionMaxMm.toExponential(1) : cand.precisionMaxMm.toFixed(3)} mm
                  </span>
                {/if}
                {#if cand.exactDefects && cand.exactDefects.maxAngleErrorDeg > 0}
                  <span>Pose Δφ: {cand.exactDefects.maxAngleErrorDeg.toFixed(3)}°</span>
                {/if}
                {#if cand.layersRequired !== undefined}
                  <span>Layers: <strong>{cand.layersRequired}</strong></span>
                {/if}
                {#if cand.minClearanceMm !== undefined}
                  <span>Min clr: {cand.minClearanceMm.toFixed(2)} mm</span>
                {/if}
              </div>

              {#if cand.softViolations.length > 0}
                <div class="soft-list">
                  {#each cand.softViolations as v (v)}
                    <span class="pill warn">{v}</span>
                  {/each}
                </div>
              {/if}
            </div>
          </div>

          <div class="cand-actions">
            <button
              type="button"
              class="btn-open-forward"
              onclick={() => {
                studio.loadMechanismFromSynthesis(cand.mechanism);
                if (cand.assignedLayers) {
                  studio.applyAssignedLayers(cand.assignedLayers, true);
                }
              }}
            >
              Open in Forward Mode
            </button>
            {#if cand.cognates && cand.cognates.length > 0}
              <button
                type="button"
                class="btn-cognates"
                onclick={() => toggleCognates(cand.id)}
              >
                {expandedCognates[cand.id] ? 'Hide' : 'Show'} Cognates ({cand.cognates.length})
              </button>
            {/if}
          </div>

          {#if expandedCognates[cand.id] && cand.cognates}
            <div class="cognate-list">
              {#each cand.cognates as cog, cIdx (cIdx)}
                {@const cogSel = inverse.selectedCandidate?.id === cand.id && inverse.selectedCognateIndex === cIdx}
                <div class="cognate-row" class:selected={cogSel}>
                  <button
                    type="button"
                    class="cog-select"
                    onclick={() => inverse.selectCandidate(cand.id, cIdx)}
                  >
                    <span>Cognate {cIdx + 1}</span>
                    <span class="pill {cog.feasible ? 'ok' : 'fail'}">
                      {cog.feasible ? 'Passes' : 'Fails'}
                    </span>
                    <span class="cog-meta">
                      μ≥{cog.minTransmissionAngleDeg.toFixed(0)}° · {cog.footprint.width.toFixed(0)}×{cog.footprint.height.toFixed(0)}
                    </span>
                  </button>
                  <button
                    type="button"
                    class="cog-open"
                    onclick={() => studio.loadFourBarFromSynthesis(cog.params)}
                  >
                    Open
                  </button>
                </div>
                {#if cog.violations.length > 0}
                  <div class="cog-viols">{cog.violations.join(' · ')}</div>
                {/if}
              {/each}
            </div>
          {/if}
        </div>
      {/each}
    </div>
  {/if}
</div>

<style>
  .inv-section {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 12px;
  }

  .empty {
    text-align: center;
    padding: 24px 12px;
    color: var(--text-muted);
    font-size: 12px;
  }

  .results-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 11px;
    color: var(--text-secondary);
  }

  .filter-bar {
    display: flex;
    gap: 4px;
    flex-wrap: wrap;
  }

  .filter-bar button {
    padding: 3px 7px;
    font-size: 10px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: var(--bg-surface);
    color: var(--text-secondary);
  }

  .filter-bar button.active {
    background: var(--accent);
    border-color: var(--accent);
    color: #fff;
  }

  .checkbox-inline {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    cursor: pointer;
  }

  .cand-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .cand-card {
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-surface);
    overflow: hidden;
  }

  .cand-card.selected {
    border-color: var(--accent);
    box-shadow: 0 0 0 1px var(--accent);
  }

  .cand-main {
    display: grid;
    grid-template-columns: 64px 1fr;
    gap: 8px;
    padding: 8px;
    cursor: pointer;
  }

  .thumb {
    width: 64px;
    height: 64px;
    border-radius: var(--radius-sm);
    background: var(--bg-surface-subtle);
    border: 1px solid var(--border);
  }

  .cand-info {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }

  .cand-title {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 12px;
  }

  .metrics {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 2px 6px;
    font-size: 10px;
    color: var(--text-secondary);
    font-variant-numeric: tabular-nums;
  }

  .soft-list {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .pill {
    font-size: 9px;
    font-weight: 600;
    padding: 1px 5px;
    border-radius: 999px;
  }

  .pill.ok {
    background: rgba(22, 163, 74, 0.14);
    color: #15803d;
  }

  .pill.fail {
    background: rgba(220, 38, 38, 0.14);
    color: #b91c1c;
  }

  .pill.warn {
    background: rgba(245, 158, 11, 0.16);
    color: #b45309;
  }

  .cand-actions {
    display: flex;
    gap: 6px;
    padding: 6px 8px;
    border-top: 1px solid var(--border);
    background: var(--bg-surface-subtle);
  }

  .cand-actions button {
    font-size: 11px;
    padding: 4px 8px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-surface);
  }

  .btn-open-forward {
    flex: 1;
    font-weight: 600;
    border-color: var(--accent) !important;
    color: var(--accent);
  }

  .cognate-list {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 6px 8px;
    border-top: 1px solid var(--border);
    background: var(--bg-surface);
  }

  .cognate-row {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .cognate-row.selected .cog-select {
    border-color: var(--accent);
  }

  .cog-select {
    flex: 1;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 4px 6px;
    font-size: 11px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-surface-subtle);
    text-align: left;
  }

  .cog-meta {
    margin-left: auto;
    font-size: 10px;
    color: var(--text-muted);
  }

  .cog-open {
    padding: 4px 7px;
    font-size: 10px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-surface);
  }

  .cog-viols {
    font-size: 10px;
    color: #b91c1c;
    padding-left: 4px;
  }
</style>
