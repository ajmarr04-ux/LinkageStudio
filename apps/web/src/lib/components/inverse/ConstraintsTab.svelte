<script lang="ts">
  import { inverse } from '../../state/inverse.svelte.js';

  function toggleMaxLink(enabled: boolean) {
    if (enabled) {
      const diag = inverse.resampledTarget?.diagonal ?? 80;
      inverse.constraints = {
        ...inverse.constraints,
        maxLinkLength: Math.max(40, Math.round(diag * 2)),
      };
    } else {
      inverse.constraints = { ...inverse.constraints, maxLinkLength: null };
    }
  }

  function updateBoxField(key: 'minX' | 'maxX' | 'minY' | 'maxY', val: number) {
    if (!Number.isFinite(val) || !inverse.constraints.boundingBox) return;
    const b = { ...inverse.constraints.boundingBox, [key]: val };
    const minX = Math.min(b.minX, b.maxX);
    const maxX = Math.max(b.minX, b.maxX);
    const minY = Math.min(b.minY, b.maxY);
    const maxY = Math.max(b.minY, b.maxY);
    inverse.setBoundingBox({
      minX,
      maxX,
      minY,
      maxY,
      width: maxX - minX,
      height: maxY - minY,
    });
  }
</script>

<div class="inv-section">
  <h3>Hard Constraints</h3>

  <label class="constraint-row">
    <span class="c-info">
      <strong>Full crank rotation (360°)</strong>
      <small>Rejects linkages that cannot assemble over a full cycle</small>
    </span>
    <input
      type="checkbox"
      id="constraint-full-rotation"
      checked={inverse.constraints.fullRotation}
      onchange={(e) =>
        (inverse.constraints = {
          ...inverse.constraints,
          fullRotation: (e.currentTarget as HTMLInputElement).checked,
        })}
    />
  </label>

  <div class="constraint-card">
    <label class="constraint-row">
      <span class="c-info">
        <strong>Max link length (Lmax)</strong>
        <small>Caps ground, crank, coupler, rocker & coupler offset |P|</small>
      </span>
      <input
        type="checkbox"
        id="constraint-lmax-toggle"
        checked={inverse.constraints.maxLinkLength !== null}
        onchange={(e) => toggleMaxLink((e.currentTarget as HTMLInputElement).checked)}
      />
    </label>
    {#if inverse.constraints.maxLinkLength !== null}
      <div class="num-row">
        <span>Limit (mm)</span>
        <input
          type="number"
          id="constraint-lmax-value"
          min="5"
          step="5"
          value={inverse.constraints.maxLinkLength}
          onchange={(e) => {
            const v = Number((e.currentTarget as HTMLInputElement).value);
            if (Number.isFinite(v) && v > 0) {
              inverse.constraints = { ...inverse.constraints, maxLinkLength: v };
            }
          }}
        />
      </div>
    {/if}
  </div>

  <div class="constraint-card">
    <div class="num-row">
      <span class="c-info">
        <strong>Min link length (Lmin)</strong>
        <small>Avoids degenerate short links (mm)</small>
      </span>
      <input
        type="number"
        id="constraint-lmin-value"
        min="0.5"
        step="0.5"
        value={inverse.constraints.minLinkLength}
        onchange={(e) => {
          const v = Number((e.currentTarget as HTMLInputElement).value);
          if (Number.isFinite(v) && v >= 0.5) {
            inverse.constraints = { ...inverse.constraints, minLinkLength: v };
          }
        }}
      />
    </div>
  </div>

  <div class="constraint-card">
    <label class="constraint-row">
      <span class="c-info">
        <strong>Mechanism bounding box</strong>
        <small>All joints stay inside rectangle over the full cycle</small>
      </span>
      <input
        type="checkbox"
        id="constraint-box-toggle"
        checked={inverse.constraints.boundingBox !== null}
        onchange={(e) => {
          if ((e.currentTarget as HTMLInputElement).checked) {
            inverse.enableDefaultBoundingBox();
          } else {
            inverse.setBoundingBox(null);
            if (inverse.targetTool === 'box') inverse.targetTool = 'spline';
          }
        }}
      />
    </label>

    {#if inverse.constraints.boundingBox}
      {@const bb = inverse.constraints.boundingBox}
      <div class="box-grid">
        <label>
          <span>Min X</span>
          <input
            type="number"
            step="5"
            value={Math.round(bb.minX)}
            onchange={(e) => updateBoxField('minX', Number((e.currentTarget as HTMLInputElement).value))}
          />
        </label>
        <label>
          <span>Max X</span>
          <input
            type="number"
            step="5"
            value={Math.round(bb.maxX)}
            onchange={(e) => updateBoxField('maxX', Number((e.currentTarget as HTMLInputElement).value))}
          />
        </label>
        <label>
          <span>Min Y</span>
          <input
            type="number"
            step="5"
            value={Math.round(bb.minY)}
            onchange={(e) => updateBoxField('minY', Number((e.currentTarget as HTMLInputElement).value))}
          />
        </label>
        <label>
          <span>Max Y</span>
          <input
            type="number"
            step="5"
            value={Math.round(bb.maxY)}
            onchange={(e) => updateBoxField('maxY', Number((e.currentTarget as HTMLInputElement).value))}
          />
        </label>
      </div>
      <button
        type="button"
        id="btn-draw-box"
        class:active={inverse.targetTool === 'box'}
        onclick={() => (inverse.targetTool = inverse.targetTool === 'box' ? 'spline' : 'box')}
      >
        {inverse.targetTool === 'box' ? 'Drawing box on canvas… (click to stop)' : 'Draw / Resize Box on Canvas'}
      </button>
    {/if}
  </div>

  <h3 class="mt">Soft Penalties</h3>

  <div class="constraint-card">
    <div class="num-row">
      <span class="c-info">
        <strong>Max link length ratio</strong>
        <small>Penalizes longest / shortest link above threshold</small>
      </span>
      <input
        type="number"
        min="2"
        max="100"
        step="1"
        value={inverse.constraints.maxLengthRatio}
        onchange={(e) => {
          const v = Number((e.currentTarget as HTMLInputElement).value);
          if (Number.isFinite(v) && v >= 2) {
            inverse.constraints = { ...inverse.constraints, maxLengthRatio: v };
          }
        }}
      />
    </div>
  </div>

  <div class="constraint-card">
    <div class="num-row">
      <span class="c-info">
        <strong>Min transmission angle (°)</strong>
        <small>Soft penalty below threshold (default 30°)</small>
      </span>
      <input
        type="number"
        min="0"
        max="85"
        step="5"
        value={inverse.constraints.minTransmissionAngleDeg}
        onchange={(e) => {
          const v = Number((e.currentTarget as HTMLInputElement).value);
          if (Number.isFinite(v) && v >= 0 && v <= 85) {
            inverse.constraints = { ...inverse.constraints, minTransmissionAngleDeg: v };
          }
        }}
      />
    </div>
  </div>

  {#if inverse.constraintWarnings.length > 0}
    <div class="warn-box" role="status">
      <strong>Constraint warnings</strong>
      <ul>
        {#each inverse.constraintWarnings as w (w.code)}
          <li>{w.message}</li>
        {/each}
      </ul>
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

  h3 {
    margin: 0;
    font-size: 12px;
    font-weight: 600;
    color: var(--text-primary);
  }

  .mt {
    margin-top: 6px;
  }

  .constraint-card {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 8px 10px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-surface-subtle);
  }

  .constraint-row,
  .num-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 12px;
  }

  .c-info {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .c-info strong {
    font-size: 12px;
    font-weight: 600;
  }

  .c-info small {
    font-size: 10px;
    color: var(--text-muted);
  }

  .num-row input[type='number'] {
    width: 72px;
    height: 24px;
    padding: 0 6px;
    font-size: 12px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-surface);
  }

  .box-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
  }

  .box-grid label {
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: 10px;
    color: var(--text-muted);
  }

  .box-grid input {
    height: 24px;
    padding: 0 6px;
    font-size: 11px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-surface);
  }

  button#btn-draw-box {
    padding: 5px 8px;
    font-size: 11px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-surface);
    color: var(--text-primary);
  }

  button#btn-draw-box.active {
    background: var(--accent);
    border-color: var(--accent);
    color: #fff;
  }

  .warn-box {
    padding: 8px 10px;
    border-radius: var(--radius-sm);
    background: rgba(245, 158, 11, 0.12);
    border: 1px solid rgba(245, 158, 11, 0.4);
    font-size: 11px;
    color: var(--text-primary);
  }

  .warn-box ul {
    margin: 4px 0 0 16px;
    padding: 0;
  }
</style>
