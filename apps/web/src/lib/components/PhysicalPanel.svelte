<script lang="ts">
  import {
    getLinkBarWidth,
    getLinkLayer,
    getLinkThickness,
    getMovingLinksForMechanism,
    MATERIAL_PRESETS,
    mmToDisplay,
    radToDeg,
    displayToMm,
    type MovingLinkId,
  } from '@linkage-studio/core';
  import { studio } from '../state/studio.svelte.js';

  const LAYER_COLORS = ['#64748b', '#1d4ed8', '#0f766e', '#6d28d9', '#b45309', '#be185d'];

  const movingLinks = $derived(getMovingLinksForMechanism(studio.mechanism.type));
  const phys = $derived(studio.physicalNormalized);
  const report = $derived(studio.physicalReport);
  const unitLabel = $derived(studio.unit);

  const stackLevels = $derived.by(() => {
    const byLvl: Record<number, Array<{ id: string; label: string }>> = {};
    const gLayer = phys.groundLayer ?? 0;
    byLvl[gLayer] = [
      { id: 'ground', label: phys.groundPlate && phys.groundPlate.length >= 3 ? 'Ground + Plate' : 'Ground Pivots' },
    ];
    for (const link of movingLinks) {
      const lvl = getLinkLayer(phys, link.id);
      const list = byLvl[lvl] ?? [];
      list.push({ id: link.id, label: link.label.split(' ')[0] ?? link.id });
      byLvl[lvl] = list;
    }
    return Object.entries(byLvl)
      .map(([k, items]) => [Number(k), items] as [number, Array<{ id: string; label: string }>])
      .sort((a, b) => b[0] - a[0]);
  });

  function fmtLen(mm: number): string {
    if (!Number.isFinite(mm)) return '—';
    return `${mmToDisplay(mm, studio.unit).toFixed(studio.unit === 'in' ? 3 : 2)} ${unitLabel}`;
  }

  function fmtInput(val: number): string {
    if (studio.isActuator) return `${fmtLen(val)}`;
    return `${radToDeg(val).toFixed(1)}°`;
  }

  function setGlobalMm(
    field: 'pinDiameterMm' | 'bossDiameterMm' | 'defaultBarWidthMm' | 'defaultThicknessMm' | 'minClearanceMm',
    rawDisplay: number,
  ) {
    if (!Number.isFinite(rawDisplay)) return;
    const minMm = field === 'minClearanceMm' ? 0 : 0.5;
    const mm = Math.max(minMm, displayToMm(rawDisplay, studio.unit));
    studio.updatePhysical((p) => {
      p[field] = Number(mm.toFixed(3));
    });
  }

  function stepLinkLayer(linkId: MovingLinkId, delta: number) {
    studio.updatePhysical((p) => {
      p.links = p.links ?? {};
      const cur = p.links[linkId]?.layer ?? 1;
      const next = Math.max(0, Math.min(8, cur + delta));
      p.links[linkId] = { ...(p.links[linkId] ?? { layer: 1 }), layer: next };
    });
  }

  function setLinkWidth(linkId: MovingLinkId, rawDisplay: number) {
    if (!Number.isFinite(rawDisplay) || rawDisplay <= 0) return;
    const mm = Math.max(1, displayToMm(rawDisplay, studio.unit));
    studio.updatePhysical((p) => {
      p.links = p.links ?? {};
      const cur = p.links[linkId] ?? { layer: 1 };
      p.links[linkId] = { ...cur, barWidthMm: Number(mm.toFixed(2)) };
    });
  }

  function setLinkThickness(linkId: MovingLinkId, rawDisplay: number) {
    if (!Number.isFinite(rawDisplay) || rawDisplay <= 0) return;
    const mm = Math.max(0.2, displayToMm(rawDisplay, studio.unit));
    studio.updatePhysical((p) => {
      p.links = p.links ?? {};
      const cur = p.links[linkId] ?? { layer: 1 };
      p.links[linkId] = { ...cur, thicknessMm: Number(mm.toFixed(2)) };
    });
  }

  function setMaterialDensity(densityKgM3: number) {
    if (!Number.isFinite(densityKgM3) || densityKgM3 <= 0) return;
    studio.updatePhysical((p) => {
      p.defaultDensityKgM3 = densityKgM3;
    });
  }
</script>

<div class="physical-panel">
  <section class="phys-section">
    <div class="section-header">
      <h3 class="section-title">Physical Geometry</h3>
      <label class="toggle-label">
        <input
          id="physical-enable-toggle"
          type="checkbox"
          checked={Boolean(studio.physical.enabled)}
          onchange={(e) => studio.setPhysicalEnabled(e.currentTarget.checked)}
        />
        <span>Enable outlines</span>
      </label>
    </div>
    {#if !studio.physical.enabled}
      <p class="hint">
        Off by default (v1 line-and-point mode). Turn on to assign pin/boss sizes, bar widths,
        layer stacks, and run cycle-wide interference &amp; clearance checks.
      </p>
    {/if}
  </section>

  {#if studio.physical.enabled}
    <!-- Interference & Clearance Summary -->
    <section class="phys-section">
      <div class="section-header">
        <h3 class="section-title">Cycle Clearance &amp; Interference</h3>
        {#if report}
          <span class="badge {report.hasInterference ? 'badge-error' : report.clearanceWarning ? 'badge-warn' : 'badge-ok'}">
            {#if report.hasInterference}
              {report.events.length} collision{report.events.length === 1 ? '' : 's'}
            {:else if report.clearanceWarning}
              Low clearance
            {:else}
              Clear
            {/if}
          </span>
        {/if}
      </div>

      {#if report}
        <div class="metric-grid">
          <div class="metric-card">
            <span class="metric-label">Min clearance</span>
            <span class="metric-value {report.clearanceWarning || report.hasInterference ? 'text-danger' : ''}">
              {Number.isFinite(report.minClearanceMm) ? fmtLen(report.minClearanceMm) : 'No same-layer pairs'}
            </span>
            {#if Number.isFinite(report.minClearanceMm)}
              <button
                type="button"
                class="jump-link"
                onclick={() => studio.setThetaRad(report.minClearanceTheta)}
              >
                at {fmtInput(report.minClearanceTheta)}
              </button>
            {/if}
          </div>
          <div class="metric-card">
            <span class="metric-label">Envelope</span>
            <span class="metric-value">
              {#if report.envelope}
                {fmtLen(report.envelope.width)} × {fmtLen(report.envelope.height)}
              {:else}
                —
              {/if}
            </span>
            <span class="metric-sub">{report.elapsedMs.toFixed(1)} ms</span>
          </div>
        </div>

        {#if report.events.length > 0}
          <ul class="event-list" aria-label="Interference events">
            {#each report.events as ev (`${ev.kind}-${ev.entityA}-${ev.entityB}-${ev.layer}`)}
              <li class="event-item">
                <div class="event-head">
                  <strong>
                    {#if ev.kind === 'pin-link'}
                      Pin pass-through: {ev.entityA.replace('pin:', '')} → {ev.entityB}
                    {:else if ev.kind === 'ground-plate'}
                      Ground plate: {ev.entityA === 'groundPlate' ? ev.entityB : ev.entityA}
                    {:else}
                      {ev.entityA} ↔ {ev.entityB}
                    {/if}
                  </strong>
                  <span class="layer-pill">L{ev.layer}</span>
                </div>
                <div class="event-meta">
                  Max overlap {fmtLen(ev.maxPenetrationMm)} ·
                  {#each ev.ranges.slice(0, 3) as r, idx (idx)}
                    {#if idx > 0}, {/if}
                    <button
                      type="button"
                      class="jump-link"
                      onclick={() => studio.setThetaRad((r.start + r.end) * 0.5)}
                    >
                      {fmtInput(r.start)}–{fmtInput(r.end)}
                    </button>
                  {/each}
                </div>
              </li>
            {/each}
          </ul>
        {/if}
      {/if}
    </section>

    <!-- Layer Stack View -->
    <section class="phys-section">
      <div class="section-header">
        <h3 class="section-title">Layer Stack</h3>
        <button
          id="btn-auto-layers"
          type="button"
          class="btn-sm btn-primary"
          onclick={() => studio.autoAssignPhysicalLayers()}
        >
          Auto-assign layers
        </button>
      </div>

      <div class="stack-diagram" role="list" aria-label="Layer stack view">
        {#each stackLevels as [lvl, items] (lvl)}
          <div class="stack-row" role="listitem">
            <span
              class="stack-lvl"
              style:background={LAYER_COLORS[Math.abs(lvl) % LAYER_COLORS.length]}
            >
              L{lvl}
            </span>
            <div class="stack-chips">
              {#each items as item (item.id)}
                <span class="stack-chip">{item.label}</span>
              {/each}
            </div>
          </div>
        {/each}
      </div>

      <div class="link-table">
        {#each movingLinks as link (link.id)}
          {@const lvl = getLinkLayer(phys, link.id)}
          <div class="link-row">
            <span class="link-name" title={link.label}>{link.label.split(' ')[0]}</span>
            <div class="layer-stepper">
              <button
                type="button"
                class="step-btn"
                aria-label="Move {link.id} down a layer"
                onclick={() => stepLinkLayer(link.id, -1)}
                disabled={lvl <= 0}
              >−</button>
              <span class="step-val" style:color={LAYER_COLORS[Math.abs(lvl) % LAYER_COLORS.length]}>
                L{lvl}
              </span>
              <button
                type="button"
                class="step-btn"
                aria-label="Move {link.id} up a layer"
                onclick={() => stepLinkLayer(link.id, 1)}
                disabled={lvl >= 8}
              >+</button>
            </div>
            <label class="mini-field">
              <span>W</span>
              <input
                type="number"
                step="0.5"
                min="1"
                value={Number(mmToDisplay(getLinkBarWidth(phys, link.id), studio.unit).toFixed(2))}
                onchange={(e) => setLinkWidth(link.id, Number(e.currentTarget.value))}
              />
            </label>
            <label class="mini-field">
              <span>T</span>
              <input
                type="number"
                step="0.5"
                min="0.2"
                value={Number(mmToDisplay(getLinkThickness(phys, link.id), studio.unit).toFixed(2))}
                onchange={(e) => setLinkThickness(link.id, Number(e.currentTarget.value))}
              />
            </label>
          </div>
        {/each}
      </div>
    </section>

    <!-- Global Defaults & Material -->
    <section class="phys-section">
      <h3 class="section-title">Joints, Clearances &amp; Material</h3>
      <div class="field-grid">
        <label class="field">
          <span>Pin Ø ({unitLabel})</span>
          <input
            type="number"
            step="0.5"
            min="0.5"
            value={Number(mmToDisplay(phys.pinDiameterMm, studio.unit).toFixed(2))}
            onchange={(e) => setGlobalMm('pinDiameterMm', Number(e.currentTarget.value))}
          />
        </label>
        <label class="field">
          <span>Boss Ø ({unitLabel})</span>
          <input
            type="number"
            step="0.5"
            min="1"
            value={Number(mmToDisplay(phys.bossDiameterMm, studio.unit).toFixed(2))}
            onchange={(e) => setGlobalMm('bossDiameterMm', Number(e.currentTarget.value))}
          />
        </label>
        <label class="field">
          <span>Bar width ({unitLabel})</span>
          <input
            type="number"
            step="0.5"
            min="1"
            value={Number(mmToDisplay(phys.defaultBarWidthMm ?? 12, studio.unit).toFixed(2))}
            onchange={(e) => setGlobalMm('defaultBarWidthMm', Number(e.currentTarget.value))}
          />
        </label>
        <label class="field">
          <span>Min clearance ({unitLabel})</span>
          <input
            type="number"
            step="0.25"
            min="0"
            value={Number(mmToDisplay(phys.minClearanceMm, studio.unit).toFixed(2))}
            onchange={(e) => setGlobalMm('minClearanceMm', Number(e.currentTarget.value))}
          />
        </label>
        <label class="field">
          <span>Thickness ({unitLabel})</span>
          <input
            type="number"
            step="0.5"
            min="0.2"
            value={Number(mmToDisplay(phys.defaultThicknessMm ?? 4, studio.unit).toFixed(2))}
            onchange={(e) => setGlobalMm('defaultThicknessMm', Number(e.currentTarget.value))}
          />
        </label>
        <label class="field">
          <span>Material</span>
          <select
            value={phys.defaultDensityKgM3 ?? 2700}
            onchange={(e) => setMaterialDensity(Number(e.currentTarget.value))}
          >
            {#each MATERIAL_PRESETS as mat (mat.id)}
              <option value={mat.densityKgM3}>{mat.name}</option>
            {/each}
          </select>
        </label>
      </div>

      <button
        id="btn-estimate-inertia"
        type="button"
        class="btn-sm btn-full"
        onclick={() => studio.applyEstimatedInertias()}
      >
        Estimate mass &amp; inertia → Analysis
      </button>
    </section>

    <!-- Ground Mounting Plate -->
    <section class="phys-section">
      <div class="section-header">
        <h3 class="section-title">Ground Mounting Plate (L{phys.groundLayer ?? 0})</h3>
        {#if phys.groundPlate && phys.groundPlate.length > 0}
          <span class="metric-sub">{phys.groundPlate.length} pts</span>
        {/if}
      </div>
      <div class="plate-actions">
        <button
          type="button"
          class="btn-sm {studio.editingGroundPlate ? 'btn-primary' : ''}"
          onclick={() => (studio.editingGroundPlate = !studio.editingGroundPlate)}
        >
          {studio.editingGroundPlate ? 'Done drawing' : 'Draw plate on canvas'}
        </button>
        {#if phys.groundPlate && phys.groundPlate.length > 0}
          <button type="button" class="btn-sm" onclick={() => studio.clearGroundPlate()}>
            Clear
          </button>
        {/if}
      </div>
      {#if studio.editingGroundPlate}
        <p class="hint">Click on the canvas to place mounting-plate polygon corners (3+ points).</p>
      {/if}
    </section>
  {/if}
</div>

<style>
  .physical-panel {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 12px;
    font-size: 12px;
  }
  .phys-section {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-bottom: 10px;
    border-bottom: 1px solid var(--border);
  }
  .phys-section:last-child {
    border-bottom: none;
  }
  .section-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .section-title {
    margin: 0;
    font-size: 11px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--text-muted);
  }
  .toggle-label {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-weight: 600;
    cursor: pointer;
  }
  .hint {
    margin: 0;
    color: var(--text-muted);
    line-height: 1.4;
  }
  .badge {
    padding: 2px 7px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 600;
  }
  .badge-ok {
    background: rgba(22, 163, 74, 0.14);
    color: #15803d;
  }
  .badge-warn {
    background: rgba(217, 119, 6, 0.16);
    color: #b45309;
  }
  .badge-error {
    background: rgba(220, 38, 38, 0.16);
    color: #dc2626;
  }
  .metric-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }
  .metric-card {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 6px 8px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--bg-subtle, rgba(148, 163, 184, 0.08));
  }
  .metric-label {
    font-size: 10px;
    color: var(--text-muted);
  }
  .metric-value {
    font-weight: 700;
    font-size: 12px;
  }
  .metric-sub {
    font-size: 10px;
    color: var(--text-muted);
  }
  .text-danger {
    color: #dc2626;
  }
  .jump-link {
    background: none;
    border: none;
    padding: 0;
    color: var(--accent, #1d4ed8);
    text-decoration: underline;
    cursor: pointer;
    font-size: 11px;
    text-align: left;
  }
  .event-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .event-item {
    padding: 6px 8px;
    border-radius: 6px;
    border: 1px solid rgba(220, 38, 38, 0.35);
    background: rgba(220, 38, 38, 0.06);
  }
  .event-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 6px;
  }
  .event-meta {
    margin-top: 2px;
    color: var(--text-muted);
    font-size: 11px;
  }
  .layer-pill {
    font-size: 10px;
    font-weight: 700;
    padding: 1px 5px;
    border-radius: 4px;
    background: rgba(220, 38, 38, 0.14);
    color: #dc2626;
  }
  .stack-diagram {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .stack-row {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .stack-lvl {
    min-width: 26px;
    text-align: center;
    color: #ffffff;
    font-weight: 700;
    font-size: 10px;
    padding: 2px 4px;
    border-radius: 4px;
  }
  .stack-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .stack-chip {
    padding: 1px 6px;
    border-radius: 4px;
    border: 1px solid var(--border);
    font-size: 11px;
  }
  .link-table {
    display: flex;
    flex-direction: column;
    gap: 5px;
    margin-top: 4px;
  }
  .link-row {
    display: grid;
    grid-template-columns: 1fr auto 58px 54px;
    align-items: center;
    gap: 6px;
  }
  .link-name {
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .layer-stepper {
    display: inline-flex;
    align-items: center;
    gap: 3px;
  }
  .step-btn {
    width: 20px;
    height: 20px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg-surface);
    color: var(--text-primary);
    cursor: pointer;
    padding: 0;
    line-height: 1;
  }
  .step-btn:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .step-val {
    min-width: 20px;
    text-align: center;
    font-weight: 700;
  }
  .mini-field {
    display: flex;
    align-items: center;
    gap: 3px;
    font-size: 10px;
    color: var(--text-muted);
  }
  .mini-field input {
    width: 42px;
    padding: 2px 4px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg-surface);
    color: var(--text-primary);
    font-size: 11px;
  }
  .field-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 3px;
    font-size: 11px;
    color: var(--text-muted);
  }
  .field input,
  .field select {
    padding: 4px 6px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg-surface);
    color: var(--text-primary);
    font-size: 12px;
  }
  .btn-sm {
    padding: 4px 8px;
    font-size: 11px;
    font-weight: 600;
    border-radius: 5px;
    border: 1px solid var(--border);
    background: var(--bg-surface);
    color: var(--text-primary);
    cursor: pointer;
  }
  .btn-primary {
    background: var(--accent, #1d4ed8);
    border-color: var(--accent, #1d4ed8);
    color: #ffffff;
  }
  .btn-full {
    width: 100%;
    margin-top: 2px;
  }
  .plate-actions {
    display: flex;
    gap: 6px;
  }
</style>
