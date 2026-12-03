<script lang="ts">
  import {
    dxfToTarget,
    parseCSVTarget,
    parseDXF,
    parseJSONTarget,
    type ParsedDXF,
  } from '@linkage-studio/core';
  import {
    importSVGPathAsTarget,
    inspectSVGPaths,
    type ParsedSVGDocument,
  } from '../../io/svgImport.js';
  import { inverse } from '../../state/inverse.svelte.js';
  import { studio } from '../../state/studio.svelte.js';

  import type { Component } from 'svelte';

  let importKind = $state<'svg' | 'csv' | 'dxf'>('svg');
  let pasteText = $state('');
  let importError = $state<string | null>(null);

  // Lazy-loaded image trace wizard modal (keeps @linkage-studio/trace out of initial JS bundle)
  let showTraceModal = $state<boolean>(false);
  let loadingTraceModal = $state<boolean>(false);
  let TraceModalComponent = $state<Component<{ onClose: () => void }> | null>(null);

  async function openTraceWizard() {
    if (!TraceModalComponent) {
      loadingTraceModal = true;
      try {
        const mod = await import('./ImageTraceModal.svelte');
        TraceModalComponent = mod.default;
      } catch (err) {
        importError = err instanceof Error ? err.message : 'Failed to load image trace module';
        return;
      } finally {
        loadingTraceModal = false;
      }
    }
    showTraceModal = true;
  }

  // SVG import staging
  let parsedSvg = $state<ParsedSVGDocument | null>(null);
  let svgPathIdx = $state<number>(0);
  let svgMmPerUnit = $state<number>(1);

  // DXF import staging
  let parsedDxf = $state<ParsedDXF | null>(null);
  let dxfLayer = $state<string>('');
  let dxfScale = $state<number>(1);

  async function handleFileUpload(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    importError = null;
    try {
      const text = await file.text();
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.svg')) {
        importKind = 'svg';
        const info = inspectSVGPaths(text);
        parsedSvg = info;
        svgPathIdx = 0;
        svgMmPerUnit = Number(info.defaultMmPerUnit.toFixed(4));
        applySvgImport();
      } else if (lower.endsWith('.dxf')) {
        importKind = 'dxf';
        const info = parseDXF(text);
        parsedDxf = info;
        dxfLayer =
          info.layers.find((l) => l.toUpperCase() === 'TARGET') ??
          info.layers.find((l) => l.toUpperCase() === 'CURVE') ??
          info.layers[0] ??
          '';
        dxfScale = info.detectedScaleToMm;
        applyDxfImport();
      } else if (lower.endsWith('.json')) {
        importKind = 'csv';
        const res = parseJSONTarget(text, { unit: studio.unit });
        inverse.setTarget(res.target);
        studio.requestFitView();
        studio.showNotice(`Imported JSON target (${res.pointCount} pts)`, 'success');
      } else {
        importKind = 'csv';
        const res = parseCSVTarget(text, { unit: studio.unit });
        inverse.setTarget(res.target);
        studio.requestFitView();
        studio.showNotice(`Imported CSV target (${res.pointCount} pts)`, 'success');
      }
    } catch (err) {
      importError = err instanceof Error ? err.message : 'Failed to import file';
    } finally {
      input.value = '';
    }
  }

  function applySvgImport() {
    if (!parsedSvg) return;
    importError = null;
    try {
      const target = importSVGPathAsTarget(
        parsedSvg.svgText,
        svgPathIdx,
        svgMmPerUnit > 0 ? svgMmPerUnit : 1,
      );
      inverse.setTarget(target);
      studio.requestFitView();
      studio.showNotice(`Imported SVG path (${target.points.length} pts)`, 'success');
    } catch (err) {
      importError = err instanceof Error ? err.message : 'SVG import error';
    }
  }

  function applyDxfImport() {
    if (!parsedDxf) return;
    importError = null;
    try {
      const { target, layer } = dxfToTarget(parsedDxf, {
        layer: dxfLayer || undefined,
        scaleToMm: dxfScale > 0 ? dxfScale : 1,
      });
      inverse.setTarget(target);
      studio.requestFitView();
      studio.showNotice(`Imported DXF layer "${layer}" (${target.points.length} pts)`, 'success');
    } catch (err) {
      importError = err instanceof Error ? err.message : 'DXF import error';
    }
  }

  function handlePasteImport() {
    importError = null;
    const trimmed = pasteText.trim();
    if (!trimmed) return;
    try {
      const res =
        trimmed.startsWith('[') || trimmed.startsWith('{')
          ? parseJSONTarget(trimmed, { unit: studio.unit })
          : parseCSVTarget(trimmed, { unit: studio.unit });
      inverse.setTarget(res.target);
      studio.requestFitView();
      studio.showNotice(`Imported ${res.pointCount} target points`, 'success');
    } catch (err) {
      importError = err instanceof Error ? err.message : 'Could not parse pasted data';
    }
  }

  const resampled = $derived(inverse.resampledTarget);
</script>

<div class="inv-section">
  <div class="section-header">
    <h3>Canvas Tool</h3>
    <div class="btn-row">
      <button
        type="button"
        id="tool-spline"
        class:active={inverse.targetTool === 'spline'}
        onclick={() => (inverse.targetTool = 'spline')}
        title="Click canvas to add spline points; drag to move; right-click to delete"
      >
        Spline
      </button>
      <button
        type="button"
        id="tool-freehand"
        class:active={inverse.targetTool === 'freehand'}
        onclick={() => (inverse.targetTool = 'freehand')}
        title="Draw freehand curve; automatically smoothed to editable spline"
      >
        Freehand
      </button>
      <button
        type="button"
        id="tool-select"
        class:active={inverse.targetTool === 'select'}
        onclick={() => (inverse.targetTool = 'select')}
        title="Drag target to reposition"
      >
        Move
      </button>
      <button
        type="button"
        id="tool-timing"
        class:active={inverse.targetTool === 'timing'}
        onclick={() => (inverse.targetTool = 'timing')}
        title="Click along target path to pin a crank angle"
      >
        Timing
      </button>
      <button
        type="button"
        id="tool-precision"
        class:active={inverse.targetTool === 'precision'}
        onclick={() => (inverse.targetTool = 'precision')}
        title="Click canvas to place ordered precision points; drag to move"
      >
        Precision
      </button>
    </div>
  </div>

  <p class="hint">
    {#if inverse.targetTool === 'spline'}
      Click empty canvas to add spline points. Drag handles to adjust; right-click a handle to remove it.
    {:else if inverse.targetTool === 'freehand'}
      Click and drag on the canvas to sketch a curve. Release to smooth into an editable spline.
    {:else if inverse.targetTool === 'timing'}
      Click near any point on the target path to add a crank-angle timing pin.
    {:else if inverse.targetTool === 'precision'}
      Click on the canvas to add ordered precision points (up to 9 untimed / 5 timed for 4-bars). Drag to move.
    {:else}
      Drag the target path on the canvas to reposition it.
    {/if}
  </p>

  <div class="row-between">
    <span class="field-label">Samples</span>
    <div class="btn-row">
      <button type="button" id="sample-oval" onclick={() => { inverse.loadSampleTarget('oval'); studio.requestFitView(); }}>
        Oval
      </button>
      <button type="button" id="sample-open-arc" onclick={() => { inverse.loadSampleTarget('open-arc'); studio.requestFitView(); }}>
        Open Arc
      </button>
      <button type="button" id="sample-crank" onclick={() => { inverse.loadSampleTarget('crank-rocker'); studio.requestFitView(); }}>
        4-Bar
      </button>
      <button type="button" id="sample-watt2" onclick={() => { inverse.loadSampleTarget('watt2'); studio.requestFitView(); }}>
        Watt II
      </button>
      <button type="button" id="sample-stephenson3" onclick={() => { inverse.loadSampleTarget('stephenson3'); studio.requestFitView(); }}>
        Steph III
      </button>
      <button type="button" class="btn-ghost" onclick={() => inverse.clearTarget()}>
        Clear
      </button>
    </div>
  </div>

  {#if inverse.target && resampled}
    <div class="stats-grid">
      <div>
        <span class="stat-k">Span</span>
        <span class="stat-v">{resampled.bounds.width.toFixed(1)} × {resampled.bounds.height.toFixed(1)} mm</span>
      </div>
      <div>
        <span class="stat-k">Length</span>
        <span class="stat-v">{resampled.arcLength.toFixed(1)} mm ({resampled.n} pts)</span>
      </div>
    </div>

    <div class="row-between">
      <label class="checkbox-inline">
        <input
          type="checkbox"
          id="target-closed-toggle"
          checked={inverse.target.closed}
          onchange={(e) => inverse.setTargetClosed((e.currentTarget as HTMLInputElement).checked)}
        />
        <span>Closed loop</span>
      </label>
      <div class="btn-row">
        <button type="button" title="Scale target down 10%" onclick={() => inverse.transformTarget(0, 0, 0, 0.9)}>
          −10%
        </button>
        <button type="button" title="Scale target up 10%" onclick={() => inverse.transformTarget(0, 0, 0, 1.1)}>
          +10%
        </button>
        <button type="button" title="Rotate target CCW 15°" onclick={() => inverse.transformTarget(0, 0, Math.PI / 12, 1)}>
          ↻15°
        </button>
      </div>
    </div>

    <div class="subsection">
      <div class="row-between">
        <h4>Timing Pins ({inverse.target.timing?.length ?? 0})</h4>
        <div class="btn-row">
          <button
            type="button"
            id="btn-uniform-timing"
            onclick={() => inverse.applyUniformSpeedTiming(12)}
            title="Pin 12 evenly spaced points to uniform crank angles"
          >
            Uniform speed
          </button>
          {#if (inverse.target.timing?.length ?? 0) > 0}
            <button type="button" class="btn-ghost" onclick={() => inverse.clearTimingPins()}>
              Clear
            </button>
          {/if}
        </div>
      </div>
      {#if inverse.target.timing && inverse.target.timing.length > 0}
        <div class="pin-list">
          {#each inverse.target.timing as pin, pIdx (pIdx)}
            <div class="pin-row">
              <span class="pin-label">Pt #{pin.index}</span>
              <label class="pin-theta">
                <span>θ</span>
                <input
                  type="number"
                  step="5"
                  value={pin.theta}
                  onchange={(e) => {
                    const v = Number((e.currentTarget as HTMLInputElement).value);
                    if (Number.isFinite(v)) inverse.updateTimingPin(pIdx, v);
                  }}
                />
                <span>°</span>
              </label>
              <button type="button" class="btn-ghost" onclick={() => inverse.removeTimingPin(pIdx)} title="Remove timing pin">
                ×
              </button>
            </div>
          {/each}
        </div>
      {:else}
        <p class="hint">No timing pins (shape-only). Use the Timing tool or Uniform speed to add pins.</p>
      {/if}
    </div>

    <div class="subsection">
      <div class="row-between">
        <h4>Precision Points ({inverse.target.precision?.length ?? 0})</h4>
        <button
          type="button"
          class:active={inverse.targetTool === 'precision'}
          onclick={() => (inverse.targetTool = inverse.targetTool === 'precision' ? 'spline' : 'precision')}
        >
          {inverse.targetTool === 'precision' ? 'Placing…' : '+ Place on Canvas'}
        </button>
      </div>

      <div class="segmented-sm" role="group" aria-label="Precision point synthesis mode">
        <button
          type="button"
          id="prec-mode-tolerance"
          class:active={inverse.precisionMode === 'tolerance'}
          onclick={() => inverse.setPrecisionMode('tolerance')}
          title="Best-fit tolerance constraint (works for untimed points and 6-bars)"
        >
          Tolerance
        </button>
        <button
          type="button"
          id="prec-mode-exact-path"
          class:active={inverse.precisionMode === 'exact-path'}
          onclick={() => inverse.setPrecisionMode('exact-path')}
          title="Classical exact 4-bar synthesis for 2–5 timed precision points"
        >
          Timed, Exact
        </button>
        <button
          type="button"
          id="prec-mode-exact-guidance"
          class:active={inverse.precisionMode === 'exact-guidance'}
          onclick={() => inverse.setPrecisionMode('exact-guidance')}
          title="Rigid-body guidance through 2–5 poses (position + coupler angle φ)"
        >
          Body Guidance
        </button>
      </div>

      {#if inverse.precisionMode !== 'tolerance'}
        <div class="btn-row">
          <button
            type="button"
            id="exact-sample-timed4"
            onclick={() => {
              inverse.loadExactExample('timed-4');
              inverse.targetTool = 'select';
              studio.requestFitView();
            }}
          >
            4-Pt Timed
          </button>
          <button
            type="button"
            id="exact-sample-timed5"
            onclick={() => {
              inverse.loadExactExample('timed-5');
              inverse.targetTool = 'select';
              studio.requestFitView();
            }}
          >
            5-Pt Timed
          </button>
          <button
            type="button"
            id="exact-sample-guidance4"
            onclick={() => {
              inverse.loadExactExample('guidance-4');
              inverse.targetTool = 'select';
              studio.requestFitView();
            }}
          >
            4-Pt Guidance
          </button>
          <button
            type="button"
            id="exact-sample-guidance5"
            onclick={() => {
              inverse.loadExactExample('guidance-5');
              inverse.targetTool = 'select';
              studio.requestFitView();
            }}
          >
            5-Pt Guidance
          </button>
        </div>
      {/if}

      {#if inverse.target.precision && inverse.target.precision.length > 0}
        <div class="pin-list">
          {#each inverse.target.precision as pr, prIdx (prIdx)}
            <div class="pin-row">
              <span class="pin-label">P{prIdx + 1} ({pr.point[0].toFixed(0)}, {pr.point[1].toFixed(0)})</span>
              {#if inverse.precisionMode === 'exact-guidance'}
                <label class="pin-theta">
                  <span>φ</span>
                  <input
                    type="number"
                    step="5"
                    value={pr.phi ?? 0}
                    onchange={(e) => {
                      const raw = (e.currentTarget as HTMLInputElement).value.trim();
                      inverse.updatePrecisionPointPhi(prIdx, raw === '' ? 0 : Number(raw));
                    }}
                  />
                  <span>°</span>
                </label>
              {:else}
                <label class="pin-theta">
                  <span>θ</span>
                  <input
                    type="number"
                    step="5"
                    placeholder="any"
                    value={pr.theta ?? ''}
                    onchange={(e) => {
                      const raw = (e.currentTarget as HTMLInputElement).value.trim();
                      inverse.updatePrecisionPointTheta(prIdx, raw === '' ? undefined : Number(raw));
                    }}
                  />
                  <span>°</span>
                </label>
              {/if}
              <button type="button" class="btn-ghost" onclick={() => inverse.removePrecisionPoint(prIdx)} title="Remove precision point">
                ×
              </button>
            </div>
          {/each}
        </div>
      {/if}

      {#if inverse.precisionMode !== 'tolerance'}
        {@const pCount = inverse.target.precision?.length ?? 0}
        {#if pCount === 4 && inverse.burmesterCrankCurve}
          <div class="burmester-box" id="burmester-4pt-panel">
            <div class="row-between">
              <span class="stat-k">4-Pt Burmester Curves</span>
              <label class="checkbox-inline">
                <input type="checkbox" bind:checked={inverse.showBurmesterCurves} />
                <span>Show</span>
              </label>
            </div>
            <p class="hint">
              Click the solid centre-point curve on the canvas to pick
              <strong>{inverse.burmesterPickTarget === 'crank' ? 'O2 (crank pivot)' : 'O4 (rocker pivot)'}</strong>,
              or use the Run tab for Hybrid Exact + Best-Fit optimization.
            </p>
            <div class="btn-row">
              <button
                type="button"
                class:active={inverse.burmesterPickTarget === 'crank'}
                onclick={() => {
                  inverse.burmesterPickTarget = 'crank';
                  inverse.targetTool = 'select';
                }}
              >
                Pick O2 {inverse.burmesterCrankSample ? '✓' : ''}
              </button>
              <button
                type="button"
                class:active={inverse.burmesterPickTarget === 'rocker'}
                onclick={() => {
                  inverse.burmesterPickTarget = 'rocker';
                  inverse.targetTool = 'select';
                }}
              >
                Pick O4 {inverse.burmesterRockerSample ? '✓' : ''}
              </button>
              {#if inverse.burmesterCrankSample || inverse.burmesterRockerSample}
                <button type="button" class="btn-ghost" onclick={() => inverse.clearBurmesterPicks()}>
                  Reset
                </button>
              {/if}
            </div>
            {#if inverse.burmesterPreview}
              {@const bp = inverse.burmesterPreview}
              <div class="row-between" style="margin-top: 4px">
                <span class="hint" id="burmester-preview-status">
                  {bp.defects.defectFree ? 'Defect-free' : bp.defects.reasons.join(' · ')}
                  (err {bp.defects.maxPositionErrorMm.toExponential(1)} mm)
                </span>
                <button
                  type="button"
                  id="btn-open-burmester-preview"
                  onclick={() => studio.loadFourBarFromSynthesis(bp.params)}
                >
                  Open in Forward
                </button>
              </div>
            {/if}
          </div>
        {:else if pCount === 5}
          <div class="burmester-box" id="burmester-5pt-panel">
            <div class="row-between">
              <span class="stat-k">5-Pt Burmester Points</span>
              <button
                type="button"
                id="btn-solve-5pt-exact"
                onclick={() => inverse.solveExact5PointNow()}
              >
                Solve 5-Pt Exact
              </button>
            </div>
            <p class="hint">
              Computes all finite Burmester-point 4-bar linkages (0 free choices) and flags branch, order, and rotation defects.
            </p>
          </div>
        {:else if pCount >= 2 && pCount <= 3}
          <p class="hint">
            {pCount} exact {inverse.precisionMode === 'exact-guidance' ? 'poses' : 'timed points'}: free choices will be optimized in Hybrid Exact mode to hit every point to &lt; 10⁻⁶ mm while best-fitting the path.
          </p>
        {:else if pCount > 5}
          <p class="hint" style="color: var(--danger, #dc2626)">
            Exact 4-bar synthesis supports 2–5 points (currently {pCount}). Remove extra points or switch to Tolerance mode.
          </p>
        {:else}
          <p class="hint">
            Place 2–5 precision points on the canvas (or load an example above) for exact 4-bar synthesis.
          </p>
        {/if}
      {/if}
    </div>

    <div class="subsection">
      <h4>Placement Freedom</h4>
      <div class="placement-grid">
        {#each (['position', 'rotation', 'scale'] as const) as field (field)}
          <div class="placement-row">
            <span class="cap">{field}</span>
            <div class="segmented-sm">
              <button
                type="button"
                class:active={inverse.target.placement[field] === 'fixed'}
                onclick={() => inverse.setPlacementField(field, 'fixed')}
              >
                Fixed
              </button>
              <button
                type="button"
                class:active={inverse.target.placement[field] === 'free'}
                onclick={() => inverse.setPlacementField(field, 'free')}
              >
                Free
              </button>
            </div>
          </div>
        {/each}
      </div>
    </div>
  {/if}

  <div class="subsection">
    <h4>Import Target (SVG / CSV / JSON / DXF / Image)</h4>
    <label class="file-drop">
      <input
        type="file"
        id="target-file-input"
        accept=".svg,.csv,.txt,.json,.dxf"
        onchange={handleFileUpload}
      />
      <span>Choose SVG, CSV, JSON, or DXF file…</span>
    </label>

    <button
      type="button"
      id="btn-open-image-trace"
      class="trace-open-btn"
      disabled={loadingTraceModal}
      onclick={() => void openTraceWizard()}
    >
      {loadingTraceModal ? 'Loading Image Tracer…' : 'Trace from Photo / Scan…'}
    </button>

    {#if inverse.imageUnderlay}
      <div class="import-box" id="image-underlay-controls">
        <div class="row-between">
          <span class="field-label">Traced Image Underlay</span>
          <div class="btn-row">
            <button
              type="button"
              id="btn-toggle-underlay"
              onclick={() => inverse.toggleImageUnderlayVisible()}
            >
              {inverse.imageUnderlay.visible ? 'Hide' : 'Show'}
            </button>
            <button
              type="button"
              id="btn-clear-underlay"
              class="btn-ghost"
              onclick={() => inverse.clearImageUnderlay()}
            >
              Remove
            </button>
          </div>
        </div>
        <label class="field-row">
          <span>Opacity ({Math.round(inverse.imageUnderlay.opacity * 100)}%)</span>
          <input
            type="range"
            id="underlay-opacity-slider"
            min="0"
            max="1"
            step="0.05"
            value={inverse.imageUnderlay.opacity}
            oninput={(e) =>
              inverse.setImageUnderlayOpacity(Number((e.currentTarget as HTMLInputElement).value))}
          />
        </label>
      </div>
    {/if}

    {#if parsedSvg && importKind === 'svg'}
      <div class="import-box">
        <label class="field-row">
          <span>Path</span>
          <select
            bind:value={svgPathIdx}
            onchange={applySvgImport}
          >
            {#each parsedSvg.paths as p (p.index)}
              <option value={p.index}>{p.label}</option>
            {/each}
          </select>
        </label>
        <label class="field-row">
          <span>mm / unit</span>
          <input
            type="number"
            step="0.1"
            min="0.001"
            bind:value={svgMmPerUnit}
            onchange={applySvgImport}
          />
        </label>
      </div>
    {/if}

    {#if parsedDxf && importKind === 'dxf'}
      <div class="import-box">
        <label class="field-row">
          <span>DXF Layer</span>
          <select bind:value={dxfLayer} onchange={applyDxfImport}>
            {#each parsedDxf.layers as layer (layer)}
              <option value={layer}>{layer}</option>
            {/each}
          </select>
        </label>
        <label class="field-row">
          <span>mm / unit</span>
          <input
            type="number"
            step="0.1"
            min="0.001"
            bind:value={dxfScale}
            onchange={applyDxfImport}
          />
        </label>
      </div>
    {/if}

    <details class="paste-details">
      <summary>Paste CSV or JSON coordinates</summary>
      <textarea
        id="target-paste-input"
        rows="4"
        placeholder="x,y&#10;10,40&#10;40,70&#10;80,45&#10;50,20"
        bind:value={pasteText}
      ></textarea>
      <button type="button" id="btn-import-paste" onclick={handlePasteImport}>
        Import Pasted Points
      </button>
    </details>

    {#if importError}
      <div class="err-banner" role="alert">{importError}</div>
    {/if}
  </div>
</div>

{#if showTraceModal && TraceModalComponent}
  <TraceModalComponent onClose={() => (showTraceModal = false)} />
{/if}

<style>
  .trace-open-btn {
    width: 100%;
    padding: 7px 10px;
    font-size: 12px;
    font-weight: 500;
    border-radius: var(--radius-sm);
    border: 1px solid var(--accent);
    background: color-mix(in srgb, var(--accent) 10%, var(--bg-surface));
    color: var(--text-primary);
    cursor: pointer;
  }

  .trace-open-btn:hover:not(:disabled) {
    background: color-mix(in srgb, var(--accent) 18%, var(--bg-surface));
  }

  .inv-section {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 12px;
  }

  .section-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  h3,
  h4 {
    margin: 0;
    font-size: 12px;
    font-weight: 600;
    color: var(--text-primary);
  }

  .hint {
    margin: 0;
    font-size: 11px;
    line-height: 1.4;
    color: var(--text-muted);
  }

  .btn-row {
    display: flex;
    gap: 4px;
    flex-wrap: wrap;
  }

  .btn-row button {
    padding: 4px 8px;
    font-size: 11px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-surface);
    color: var(--text-primary);
  }

  .btn-row button.active {
    background: var(--accent);
    border-color: var(--accent);
    color: #fff;
  }

  .btn-ghost {
    color: var(--text-muted) !important;
  }

  .row-between {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .field-label {
    font-size: 11px;
    font-weight: 500;
    color: var(--text-secondary);
  }

  .stats-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
    padding: 8px;
    border-radius: var(--radius-sm);
    background: var(--bg-surface-subtle);
    border: 1px solid var(--border);
  }

  .stat-k {
    display: block;
    font-size: 10px;
    color: var(--text-muted);
  }

  .stat-v {
    font-size: 11px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }

  .checkbox-inline {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    cursor: pointer;
  }

  .subsection {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-top: 10px;
    border-top: 1px solid var(--border);
  }

  .placement-grid {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .placement-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 12px;
  }

  .cap {
    text-transform: capitalize;
    color: var(--text-secondary);
  }

  .segmented-sm {
    display: inline-flex;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    overflow: hidden;
  }

  .segmented-sm button {
    border: none;
    border-radius: 0;
    padding: 3px 8px;
    font-size: 11px;
    background: var(--bg-surface);
    color: var(--text-secondary);
  }

  .segmented-sm button.active {
    background: var(--accent);
    color: #fff;
  }

  .file-drop {
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 10px;
    border: 1px dashed var(--border-strong, var(--border));
    border-radius: var(--radius-sm);
    background: var(--bg-surface-subtle);
    font-size: 11px;
    color: var(--text-secondary);
    cursor: pointer;
  }

  .file-drop input {
    display: none;
  }

  .import-box {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px;
    border-radius: var(--radius-sm);
    background: var(--bg-surface-subtle);
    border: 1px solid var(--border);
  }

  .field-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 11px;
  }

  .field-row input,
  .field-row select {
    width: 140px;
    height: 24px;
    font-size: 11px;
    padding: 0 6px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-surface);
  }

  .paste-details {
    font-size: 11px;
    color: var(--text-secondary);
  }

  .paste-details summary {
    cursor: pointer;
    user-select: none;
  }

  .paste-details textarea {
    width: 100%;
    margin: 6px 0;
    padding: 6px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-surface);
    color: var(--text-primary);
    box-sizing: border-box;
  }

  .pin-list {
    display: flex;
    flex-direction: column;
    gap: 4px;
    max-height: 140px;
    overflow-y: auto;
  }

  .pin-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding: 3px 6px;
    border-radius: var(--radius-sm);
    background: var(--bg-surface-subtle);
    border: 1px solid var(--border);
    font-size: 11px;
  }

  .pin-label {
    font-variant-numeric: tabular-nums;
    color: var(--text-secondary);
  }

  .pin-theta {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    margin-left: auto;
    color: var(--text-muted);
  }

  .pin-theta input {
    width: 52px;
    height: 20px;
    padding: 0 4px;
    font-size: 11px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-surface);
  }

  .burmester-box {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-panel);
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
