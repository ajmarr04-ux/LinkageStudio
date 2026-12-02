<script lang="ts">
  import { mmToDisplay } from '@linkage-studio/core';
  import { studio, type LockKey } from '../state/studio.svelte.js';
  import NumericInput from './NumericInput.svelte';

  function formatLen(mm: number): string {
    return `${mmToDisplay(mm, studio.unit).toFixed(studio.unit === 'in' ? 3 : 2)} ${studio.unit}`;
  }

  function sliderMin(current: number, floor: number): number {
    return Math.min(floor, Math.floor(current - 50));
  }

  function sliderMax(current: number, ceil: number): number {
    return Math.max(ceil, Math.ceil(current + 50));
  }

  function lockButtonProps(key: LockKey) {
    const locked = studio.locks[key];
    return {
      locked,
      title: locked ? `Unlock ${key}` : `Lock ${key}`,
      ariaLabel: locked ? `Unlock ${key}` : `Lock ${key}`,
    };
  }
</script>

<div class="params-panel">
  <section class="section">
    <div class="section-header">
      <h2>Link Lengths</h2>
      <span class="ground-readout mono" title="Ground distance |O4 - O2|">
        d = {formatLen(studio.groundLength)}
      </span>
    </div>

    <!-- Crank a -->
    <div class="param-row">
      <div class="param-top">
        <span class="param-label">
          <span class="swatch" style="background: var(--accent)"></span>
          Crank <strong>a</strong> (O₂A)
        </span>
        <div class="param-controls">
          <NumericInput
            id="input-a"
            ariaLabel="Crank length a"
            valueMm={studio.params.a}
            unit={studio.unit}
            minMm={2}
            disabled={studio.locks.a}
            onCommit={(v) => studio.updateParams((p) => (p.a = v))}
          />
          <button
            type="button"
            class="lock-btn"
            class:locked={studio.locks.a}
            onclick={() => studio.toggleLock('a')}
            title={lockButtonProps('a').title}
            aria-label={lockButtonProps('a').ariaLabel}
          >
            {studio.locks.a ? '🔒' : '🔓'}
          </button>
        </div>
      </div>
      <input
        type="range"
        min="2"
        max={sliderMax(studio.params.a, 180)}
        step={studio.integerLengthSnap ? 1 : 0.5}
        disabled={studio.locks.a}
        value={studio.params.a}
        onpointerdown={() => studio.beginTransaction()}
        onpointerup={() => studio.commitTransaction()}
        oninput={(e) => {
          const val = Number((e.currentTarget as HTMLInputElement).value);
          studio.updateParams((p) => (p.a = val));
        }}
        aria-label="Crank length a slider"
      />
    </div>

    <!-- Coupler b -->
    <div class="param-row">
      <div class="param-top">
        <span class="param-label">
          <span class="swatch" style="background: var(--text-secondary)"></span>
          Coupler <strong>b</strong> (AB)
        </span>
        <div class="param-controls">
          <NumericInput
            id="input-b"
            ariaLabel="Coupler length b"
            valueMm={studio.params.b}
            unit={studio.unit}
            minMm={2}
            disabled={studio.locks.b}
            onCommit={(v) => studio.updateParams((p) => (p.b = v))}
          />
          <button
            type="button"
            class="lock-btn"
            class:locked={studio.locks.b}
            onclick={() => studio.toggleLock('b')}
            title={lockButtonProps('b').title}
            aria-label={lockButtonProps('b').ariaLabel}
          >
            {studio.locks.b ? '🔒' : '🔓'}
          </button>
        </div>
      </div>
      <input
        type="range"
        min="2"
        max={sliderMax(studio.params.b, 200)}
        step={studio.integerLengthSnap ? 1 : 0.5}
        disabled={studio.locks.b}
        value={studio.params.b}
        onpointerdown={() => studio.beginTransaction()}
        onpointerup={() => studio.commitTransaction()}
        oninput={(e) => {
          const val = Number((e.currentTarget as HTMLInputElement).value);
          studio.updateParams((p) => (p.b = val));
        }}
        aria-label="Coupler length b slider"
      />
    </div>

    <!-- Rocker c -->
    <div class="param-row">
      <div class="param-top">
        <span class="param-label">
          <span class="swatch" style="background: #0f766e"></span>
          Rocker <strong>c</strong> (O₄B)
        </span>
        <div class="param-controls">
          <NumericInput
            id="input-c"
            ariaLabel="Rocker length c"
            valueMm={studio.params.c}
            unit={studio.unit}
            minMm={2}
            disabled={studio.locks.c}
            onCommit={(v) => studio.updateParams((p) => (p.c = v))}
          />
          <button
            type="button"
            class="lock-btn"
            class:locked={studio.locks.c}
            onclick={() => studio.toggleLock('c')}
            title={lockButtonProps('c').title}
            aria-label={lockButtonProps('c').ariaLabel}
          >
            {studio.locks.c ? '🔒' : '🔓'}
          </button>
        </div>
      </div>
      <input
        type="range"
        min="2"
        max={sliderMax(studio.params.c, 200)}
        step={studio.integerLengthSnap ? 1 : 0.5}
        disabled={studio.locks.c}
        value={studio.params.c}
        onpointerdown={() => studio.beginTransaction()}
        onpointerup={() => studio.commitTransaction()}
        oninput={(e) => {
          const val = Number((e.currentTarget as HTMLInputElement).value);
          studio.updateParams((p) => (p.c = val));
        }}
        aria-label="Rocker length c slider"
      />
    </div>
  </section>

  <section class="section">
    <div class="section-header">
      <h2>Trace Point P (Coupler Frame)</h2>
      <button
        type="button"
        class="lock-btn"
        class:locked={studio.locks.P}
        onclick={() => studio.toggleLock('P')}
        title={lockButtonProps('P').title}
        aria-label={lockButtonProps('P').ariaLabel}
      >
        {studio.locks.P ? '🔒' : '🔓'}
      </button>
    </div>

    <div class="param-row">
      <div class="param-top">
        <span class="param-label">P.u (along A→B)</span>
        <NumericInput
          id="input-pu"
          ariaLabel="Trace point u"
          valueMm={studio.params.P[0]}
          unit={studio.unit}
          disabled={studio.locks.P}
          onCommit={(v) => studio.updateParams((p) => (p.P[0] = v))}
        />
      </div>
      <input
        type="range"
        min={sliderMin(studio.params.P[0], -100)}
        max={sliderMax(studio.params.P[0], 180)}
        step={studio.integerLengthSnap ? 1 : 0.5}
        disabled={studio.locks.P}
        value={studio.params.P[0]}
        onpointerdown={() => studio.beginTransaction()}
        onpointerup={() => studio.commitTransaction()}
        oninput={(e) => {
          const val = Number((e.currentTarget as HTMLInputElement).value);
          studio.updateParams((p) => (p.P[0] = val));
        }}
        aria-label="Trace point u slider"
      />
    </div>

    <div class="param-row">
      <div class="param-top">
        <span class="param-label">P.v (perp. CCW)</span>
        <NumericInput
          id="input-pv"
          ariaLabel="Trace point v"
          valueMm={studio.params.P[1]}
          unit={studio.unit}
          disabled={studio.locks.P}
          onCommit={(v) => studio.updateParams((p) => (p.P[1] = v))}
        />
      </div>
      <input
        type="range"
        min={sliderMin(studio.params.P[1], -120)}
        max={sliderMax(studio.params.P[1], 120)}
        step={studio.integerLengthSnap ? 1 : 0.5}
        disabled={studio.locks.P}
        value={studio.params.P[1]}
        onpointerdown={() => studio.beginTransaction()}
        onpointerup={() => studio.commitTransaction()}
        oninput={(e) => {
          const val = Number((e.currentTarget as HTMLInputElement).value);
          studio.updateParams((p) => (p.P[1] = val));
        }}
        aria-label="Trace point v slider"
      />
    </div>
  </section>

  <section class="section">
    <div class="section-header">
      <h2>Ground Pivots</h2>
    </div>

    <div class="pivot-row">
      <span class="param-label"><strong>O₂</strong> (x, y)</span>
      <div class="pivot-inputs">
        <NumericInput
          id="input-o2x"
          ariaLabel="Ground pivot O2 x"
          valueMm={studio.params.O2[0]}
          unit={studio.unit}
          disabled={studio.locks.O2}
          onCommit={(v) => studio.updateParams((p) => (p.O2[0] = v))}
        />
        <NumericInput
          id="input-o2y"
          ariaLabel="Ground pivot O2 y"
          valueMm={studio.params.O2[1]}
          unit={studio.unit}
          disabled={studio.locks.O2}
          onCommit={(v) => studio.updateParams((p) => (p.O2[1] = v))}
        />
        <button
          type="button"
          class="lock-btn"
          class:locked={studio.locks.O2}
          onclick={() => studio.toggleLock('O2')}
          title={lockButtonProps('O2').title}
          aria-label={lockButtonProps('O2').ariaLabel}
        >
          {studio.locks.O2 ? '🔒' : '🔓'}
        </button>
      </div>
    </div>

    <div class="pivot-row">
      <span class="param-label"><strong>O₄</strong> (x, y)</span>
      <div class="pivot-inputs">
        <NumericInput
          id="input-o4x"
          ariaLabel="Ground pivot O4 x"
          valueMm={studio.params.O4[0]}
          unit={studio.unit}
          disabled={studio.locks.O4}
          onCommit={(v) => studio.updateParams((p) => (p.O4[0] = v))}
        />
        <NumericInput
          id="input-o4y"
          ariaLabel="Ground pivot O4 y"
          valueMm={studio.params.O4[1]}
          unit={studio.unit}
          disabled={studio.locks.O4}
          onCommit={(v) => studio.updateParams((p) => (p.O4[1] = v))}
        />
        <button
          type="button"
          class="lock-btn"
          class:locked={studio.locks.O4}
          onclick={() => studio.toggleLock('O4')}
          title={lockButtonProps('O4').title}
          aria-label={lockButtonProps('O4').ariaLabel}
        >
          {studio.locks.O4 ? '🔒' : '🔓'}
        </button>
      </div>
    </div>
  </section>

  <section class="section">
    <div class="section-header">
      <h2>Assembly &amp; Display</h2>
    </div>

    <div class="option-row">
      <span>Dyad Branch (σ)</span>
      <div class="segmented">
        <button
          type="button"
          id="btn-branch-plus"
          class:active={studio.params.branch === 1}
          onclick={() => studio.updateParams((p) => (p.branch = 1))}
        >
          +1 (Open)
        </button>
        <button
          type="button"
          id="btn-branch-minus"
          class:active={studio.params.branch === -1}
          onclick={() => studio.updateParams((p) => (p.branch = -1))}
        >
          −1 (Crossed)
        </button>
      </div>
    </div>

    <div class="option-row">
      <span>Sweep Mode</span>
      <div class="segmented">
        <button
          type="button"
          class:active={studio.sweepMode === 'crank'}
          onclick={() => (studio.sweepMode = 'crank')}
        >
          Crank 360°
        </button>
        <button
          type="button"
          class:active={studio.sweepMode === 'circuit'}
          onclick={() => (studio.sweepMode = 'circuit')}
          title="Reverse crank at limits and flip branch to trace full closed circuit"
        >
          Full Circuit
        </button>
      </div>
    </div>

    <div class="option-row">
      <label for="select-samples">Curve Resolution</label>
      <select
        id="select-samples"
        value={studio.sampleCount}
        onchange={(e) => (studio.sampleCount = Number((e.currentTarget as HTMLSelectElement).value))}
      >
        <option value={360}>360 samples</option>
        <option value={720}>720 samples</option>
        <option value={1440}>1440 samples</option>
      </select>
    </div>

    <div class="option-row">
      <label for="select-ticks">Crank Ticks</label>
      <select
        id="select-ticks"
        value={studio.tickIntervalDeg}
        onchange={(e) => (studio.tickIntervalDeg = Number((e.currentTarget as HTMLSelectElement).value))}
      >
        <option value={0}>Off</option>
        <option value={10}>Every 10°</option>
        <option value={15}>Every 15°</option>
        <option value={30}>Every 30°</option>
      </select>
    </div>

    <div class="option-row">
      <label for="input-ghosts">Ghost Frames ({studio.ghostCount})</label>
      <input
        id="input-ghosts"
        class="mini-range"
        type="range"
        min="0"
        max="16"
        step="1"
        bind:value={studio.ghostCount}
      />
    </div>

    <div class="check-grid">
      <label class="check-item">
        <input type="checkbox" bind:checked={studio.showJointPaths} />
        <span>Joint paths</span>
      </label>
      <label class="check-item">
        <input type="checkbox" bind:checked={studio.showFootprint} />
        <span>Footprint box</span>
      </label>
      <label class="check-item">
        <input type="checkbox" bind:checked={studio.gridSnap} />
        <span>Grid snap ({studio.gridPitchMm} mm)</span>
      </label>
      <label class="check-item">
        <input type="checkbox" bind:checked={studio.integerLengthSnap} />
        <span>Whole lengths</span>
      </label>
    </div>
  </section>
</div>

<style>
  .params-panel {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .section {
    display: flex;
    flex-direction: column;
    gap: 9px;
    padding-bottom: 12px;
    border-bottom: 1px solid var(--border);
  }

  .section:last-child {
    border-bottom: none;
    padding-bottom: 0;
  }

  .section-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .section-header h2 {
    margin: 0;
    font-size: 11px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--text-muted);
  }

  .ground-readout {
    font-size: 11px;
    color: var(--text-secondary);
  }

  .param-row {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  .param-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .param-label {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    color: var(--text-secondary);
  }

  .param-label strong {
    color: var(--text-primary);
  }

  .swatch {
    width: 8px;
    height: 8px;
    border-radius: 2px;
    flex-shrink: 0;
  }

  .param-controls,
  .pivot-inputs {
    display: flex;
    align-items: center;
    gap: 5px;
  }

  .pivot-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .lock-btn {
    width: 24px;
    height: 24px;
    padding: 0;
    font-size: 11px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    opacity: 0.65;
  }

  .lock-btn.locked {
    opacity: 1;
    border-color: var(--warning);
    background: var(--warning-soft);
  }

  .option-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 12px;
    color: var(--text-secondary);
  }

  .option-row select {
    height: 24px;
    padding: 0 6px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-surface);
    font-size: 12px;
  }

  .mini-range {
    width: 110px;
  }

  .check-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px 8px;
    margin-top: 2px;
  }

  .check-item {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    color: var(--text-secondary);
    cursor: pointer;
  }
</style>
