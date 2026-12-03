<script lang="ts">
  import type { CrankDirection, GroundPivotId } from '@linkage-studio/core';
  import { inverse } from '../../state/inverse.svelte.js';

  const activePivots = $derived<GroundPivotId[]>(
    inverse.selectedMechanismTypes.some((t) => t !== 'fourbar')
      ? ['O2', 'O4', 'O6']
      : ['O2', 'O4'],
  );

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

  function setPivotMode(pid: GroundPivotId, mode: 'off' | 'region' | 'fixed') {
    if (mode === 'off') {
      inverse.setPivotConstraint(pid, null);
      if (inverse.targetTool === `pivot-${pid}`) inverse.targetTool = 'spline';
    } else if (mode === 'region') {
      inverse.enableDefaultPivotRegion(pid);
    } else {
      inverse.enableDefaultFixedPivot(pid);
    }
  }

  function updatePivotBoxField(
    pid: GroundPivotId,
    key: 'minX' | 'maxX' | 'minY' | 'maxY',
    val: number,
  ) {
    const cur = inverse.constraints.pivotConstraints[pid];
    if (!Number.isFinite(val) || !cur || cur.kind !== 'region') return;
    const b = { ...cur.box, [key]: val };
    const minX = Math.min(b.minX, b.maxX);
    const maxX = Math.max(b.minX, b.maxX);
    const minY = Math.min(b.minY, b.maxY);
    const maxY = Math.max(b.minY, b.maxY);
    inverse.setPivotConstraint(pid, {
      kind: 'region',
      box: { minX, maxX, minY, maxY, width: maxX - minX, height: maxY - minY },
    });
  }

  function updatePivotFixedField(pid: GroundPivotId, axis: 0 | 1, val: number) {
    const cur = inverse.constraints.pivotConstraints[pid];
    if (!Number.isFinite(val) || !cur || cur.kind !== 'fixed') return;
    const pt: [number, number] = [cur.point[0], cur.point[1]];
    pt[axis] = val;
    inverse.setPivotConstraint(pid, { kind: 'fixed', point: pt });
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
    <div class="num-row">
      <span class="c-info">
        <strong>Crank direction</strong>
        <small>Required crank rotation sense</small>
      </span>
      <select
        id="constraint-crank-dir"
        value={inverse.constraints.crankDirection}
        onchange={(e) =>
          (inverse.constraints = {
            ...inverse.constraints,
            crankDirection: (e.currentTarget as HTMLSelectElement).value as CrankDirection,
          })}
      >
        <option value="either">Either</option>
        <option value="ccw">CCW (+θ)</option>
        <option value="cw">CW (−θ)</option>
      </select>
    </div>
  </div>

  <div class="constraint-card">
    <label class="constraint-row">
      <span class="c-info">
        <strong>Max link length (Lmax)</strong>
        <small>Caps bars & rigid offsets (|P|, |E|/|C|)</small>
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

  <h3 class="mt">Ground-Pivot Regions</h3>
  {#each activePivots as pid (pid)}
    {@const pc = inverse.constraints.pivotConstraints[pid]}
    {@const mode = !pc ? 'off' : pc.kind}
    <div class="constraint-card">
      <div class="num-row">
        <strong>Pivot {pid}</strong>
        <div class="segmented-sm">
          <button type="button" class:active={mode === 'off'} onclick={() => setPivotMode(pid, 'off')}>
            Free
          </button>
          <button
            type="button"
            id="pivot-{pid}-region"
            class:active={mode === 'region'}
            onclick={() => setPivotMode(pid, 'region')}
          >
            Region
          </button>
          <button
            type="button"
            id="pivot-{pid}-fixed"
            class:active={mode === 'fixed'}
            onclick={() => setPivotMode(pid, 'fixed')}
          >
            Locked
          </button>
        </div>
      </div>

      {#if pc?.kind === 'region'}
        <div class="box-grid">
          <label>
            <span>Min X</span>
            <input
              type="number"
              step="5"
              value={Math.round(pc.box.minX)}
              onchange={(e) => updatePivotBoxField(pid, 'minX', Number((e.currentTarget as HTMLInputElement).value))}
            />
          </label>
          <label>
            <span>Max X</span>
            <input
              type="number"
              step="5"
              value={Math.round(pc.box.maxX)}
              onchange={(e) => updatePivotBoxField(pid, 'maxX', Number((e.currentTarget as HTMLInputElement).value))}
            />
          </label>
          <label>
            <span>Min Y</span>
            <input
              type="number"
              step="5"
              value={Math.round(pc.box.minY)}
              onchange={(e) => updatePivotBoxField(pid, 'minY', Number((e.currentTarget as HTMLInputElement).value))}
            />
          </label>
          <label>
            <span>Max Y</span>
            <input
              type="number"
              step="5"
              value={Math.round(pc.box.maxY)}
              onchange={(e) => updatePivotBoxField(pid, 'maxY', Number((e.currentTarget as HTMLInputElement).value))}
            />
          </label>
        </div>
        <button
          type="button"
          class="draw-btn"
          class:active={inverse.targetTool === `pivot-${pid}`}
          onclick={() =>
            (inverse.targetTool = inverse.targetTool === `pivot-${pid}` ? 'spline' : `pivot-${pid}`)}
        >
          {inverse.targetTool === `pivot-${pid}` ? `Drawing ${pid} region…` : `Draw ${pid} Region on Canvas`}
        </button>
      {:else if pc?.kind === 'fixed'}
        <div class="box-grid">
          <label>
            <span>X (mm)</span>
            <input
              type="number"
              step="1"
              value={pc.point[0]}
              onchange={(e) => updatePivotFixedField(pid, 0, Number((e.currentTarget as HTMLInputElement).value))}
            />
          </label>
          <label>
            <span>Y (mm)</span>
            <input
              type="number"
              step="1"
              value={pc.point[1]}
              onchange={(e) => updatePivotFixedField(pid, 1, Number((e.currentTarget as HTMLInputElement).value))}
            />
          </label>
        </div>
      {/if}
    </div>
  {/each}

  <h3 class="mt">Timing & Precision Tolerances</h3>
  <div class="constraint-card">
    <label class="constraint-row">
      <span class="c-info">
        <strong>Timing pins hard constraint</strong>
        <small>Off = soft weighted penalty</small>
      </span>
      <input
        type="checkbox"
        id="constraint-timing-hard"
        checked={inverse.constraints.timingHard}
        onchange={(e) =>
          (inverse.constraints = {
            ...inverse.constraints,
            timingHard: (e.currentTarget as HTMLInputElement).checked,
          })}
      />
    </label>
    <div class="num-row">
      <span>Timing tol (mm)</span>
      <input
        type="number"
        min="0.01"
        step="0.1"
        value={inverse.constraints.timingToleranceMm}
        onchange={(e) => {
          const v = Number((e.currentTarget as HTMLInputElement).value);
          if (Number.isFinite(v) && v > 0) {
            inverse.constraints = { ...inverse.constraints, timingToleranceMm: v };
          }
        }}
      />
    </div>
    <label class="constraint-row">
      <span>Lock phase θ₀</span>
      <input
        type="checkbox"
        checked={inverse.constraints.lockTheta0}
        onchange={(e) =>
          (inverse.constraints = {
            ...inverse.constraints,
            lockTheta0: (e.currentTarget as HTMLInputElement).checked,
          })}
      />
    </label>
    {#if inverse.constraints.lockTheta0}
      <div class="num-row">
        <span>θ₀ (deg)</span>
        <input
          type="number"
          step="5"
          value={inverse.constraints.theta0Deg}
          onchange={(e) => {
            const v = Number((e.currentTarget as HTMLInputElement).value);
            if (Number.isFinite(v)) {
              inverse.constraints = { ...inverse.constraints, theta0Deg: v };
            }
          }}
        />
      </div>
    {/if}
    <div class="num-row">
      <span>Precision tol (mm)</span>
      <input
        type="number"
        min="0.005"
        step="0.01"
        value={inverse.constraints.precisionToleranceMm}
        onchange={(e) => {
          const v = Number((e.currentTarget as HTMLInputElement).value);
          if (Number.isFinite(v) && v > 0) {
            inverse.constraints = { ...inverse.constraints, precisionToleranceMm: v };
          }
        }}
      />
    </div>
  </div>

  <h3 class="mt">Transmission & Buildability</h3>

  <div class="constraint-card">
    <div class="num-row">
      <span class="c-info">
        <strong>Min transmission angle (°)</strong>
        <small>Applied across all loops (default 30°)</small>
      </span>
      <input
        type="number"
        id="constraint-min-mu"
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
    <label class="constraint-row">
      <span>Enforce as hard constraint</span>
      <input
        type="checkbox"
        id="constraint-min-mu-hard"
        checked={inverse.constraints.minTransmissionAngleHard}
        onchange={(e) =>
          (inverse.constraints = {
            ...inverse.constraints,
            minTransmissionAngleHard: (e.currentTarget as HTMLInputElement).checked,
          })}
      />
    </label>
  </div>

  <div class="constraint-card">
    <div class="num-row">
      <span class="c-info">
        <strong>Max link length ratio</strong>
        <small>Soft penalty above longest / shortest</small>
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
    <label class="constraint-row">
      <span class="c-info">
        <strong>No same-layer interference</strong>
        <small>Hard constraint with auto-assigned layer stack</small>
      </span>
      <input
        type="checkbox"
        id="constraint-no-interference"
        checked={Boolean(inverse.constraints.noInterference)}
        onchange={(e) => {
          inverse.constraints = {
            ...inverse.constraints,
            noInterference: (e.currentTarget as HTMLInputElement).checked,
          };
        }}
      />
    </label>
    <label class="constraint-row">
      <span class="c-info">
        <strong>Min clearance ≥ X (mm)</strong>
        <small>Hard clearance between same-layer outlines</small>
      </span>
      <input
        type="checkbox"
        id="constraint-min-clearance-toggle"
        checked={inverse.constraints.minClearanceMm !== null && inverse.constraints.minClearanceMm !== undefined}
        onchange={(e) => {
          const on = (e.currentTarget as HTMLInputElement).checked;
          inverse.constraints = {
            ...inverse.constraints,
            minClearanceMm: on ? 1 : null,
          };
        }}
      />
    </label>
    {#if inverse.constraints.minClearanceMm !== null && inverse.constraints.minClearanceMm !== undefined}
      <div class="num-row">
        <span>Clearance (mm)</span>
        <input
          type="number"
          id="constraint-min-clearance-value"
          min="0"
          step="0.25"
          value={inverse.constraints.minClearanceMm}
          onchange={(e) => {
            const v = Number((e.currentTarget as HTMLInputElement).value);
            if (Number.isFinite(v) && v >= 0) {
              inverse.constraints = { ...inverse.constraints, minClearanceMm: v };
            }
          }}
        />
      </div>
    {/if}
  </div>

  <div class="constraint-card">
    <label class="constraint-row">
      <span class="c-info">
        <strong>Peak input torque ≤ X</strong>
        <small>Soft constraint using session loads &amp; rpm</small>
      </span>
      <input
        type="checkbox"
        id="constraint-max-torque-toggle"
        checked={inverse.constraints.maxPeakTorqueNm !== null && inverse.constraints.maxPeakTorqueNm !== undefined}
        onchange={(e) => {
          const on = (e.currentTarget as HTMLInputElement).checked;
          inverse.constraints = {
            ...inverse.constraints,
            maxPeakTorqueNm: on ? 10 : null,
          };
        }}
      />
    </label>
    {#if inverse.constraints.maxPeakTorqueNm !== null && inverse.constraints.maxPeakTorqueNm !== undefined}
      <div class="num-row">
        <span>Limit (N·m)</span>
        <input
          type="number"
          id="constraint-max-torque-value"
          min="0.1"
          step="0.5"
          value={inverse.constraints.maxPeakTorqueNm}
          onchange={(e) => {
            const v = Number((e.currentTarget as HTMLInputElement).value);
            if (Number.isFinite(v) && v > 0) {
              inverse.constraints = { ...inverse.constraints, maxPeakTorqueNm: v };
            }
          }}
        />
      </div>
    {/if}
  </div>

  <div class="constraint-card">
    <label class="constraint-row">
      <span class="c-info">
        <strong>Peak trace acceleration ≤ X</strong>
        <small>Soft constraint at current crank speed</small>
      </span>
      <input
        type="checkbox"
        id="constraint-max-accel-toggle"
        checked={inverse.constraints.maxPeakAccelMmS2 !== null && inverse.constraints.maxPeakAccelMmS2 !== undefined}
        onchange={(e) => {
          const on = (e.currentTarget as HTMLInputElement).checked;
          inverse.constraints = {
            ...inverse.constraints,
            maxPeakAccelMmS2: on ? 5000 : null,
          };
        }}
      />
    </label>
    {#if inverse.constraints.maxPeakAccelMmS2 !== null && inverse.constraints.maxPeakAccelMmS2 !== undefined}
      <div class="num-row">
        <span>Limit (mm/s²)</span>
        <input
          type="number"
          id="constraint-max-accel-value"
          min="10"
          step="100"
          value={inverse.constraints.maxPeakAccelMmS2}
          onchange={(e) => {
            const v = Number((e.currentTarget as HTMLInputElement).value);
            if (Number.isFinite(v) && v > 0) {
              inverse.constraints = { ...inverse.constraints, maxPeakAccelMmS2: v };
            }
          }}
        />
      </div>
    {/if}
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
    font-weight: 700;
    color: var(--text-secondary);
    text-transform: uppercase;
    letter-spacing: 0.04em;
    font-size: 10.5px;
    padding: 4px 8px;
    border-radius: var(--radius-sm);
    background: var(--bg-section-tint);
  }

  .mt {
    margin-top: 6px;
  }

  .constraint-card {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 9px 10px;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--bg-surface);
    box-shadow: var(--shadow-sm);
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

  .num-row input[type='number'],
  .num-row select {
    width: 82px;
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

  button#btn-draw-box,
  .draw-btn {
    padding: 5px 8px;
    font-size: 11px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-surface);
    color: var(--text-primary);
  }

  button#btn-draw-box.active,
  .draw-btn.active {
    background: var(--accent);
    border-color: var(--accent);
    color: #fff;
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
    padding: 3px 7px;
    font-size: 10px;
    background: var(--bg-surface);
    color: var(--text-secondary);
  }

  .segmented-sm button.active {
    background: var(--accent);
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
