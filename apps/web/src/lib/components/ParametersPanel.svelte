<script lang="ts">
  import { degToRad, getCatalogueEntry, mmToDisplay, radToDeg } from '@linkage-studio/core';
  import { studio, type LockKey } from '../state/studio.svelte.js';
  import NumericInput from './NumericInput.svelte';
  import MechanismSchematic from './MechanismSchematic.svelte';

  const m = $derived(studio.mechanism);
  const mechInfo = $derived(getCatalogueEntry(m.type));
  let showMechInfo = $state(false);

  function formatLen(mm: number): string {
    return `${mmToDisplay(mm, studio.unit).toFixed(studio.unit === 'in' ? 3 : 2)} ${studio.unit}`;
  }

  function sliderMin(current: number, floor: number): number {
    return Math.min(floor, Math.floor(current - 50));
  }

  function sliderMax(current: number, ceil: number): number {
    return Math.max(ceil, Math.ceil(current + 50));
  }

  const branch1 = $derived.by((): 1 | -1 | null => {
    if (m.type === 'fourbar' || m.type === 'sliderCrank') return m.params.branch;
    if (
      m.type === 'invertedSliderCrank' ||
      m.type === 'stephenson2A' ||
      m.type === 'stephenson2B' ||
      m.type === 'stephenson3B' ||
      m.type === 'custom'
    ) {
      return null;
    }
    return m.params.branches[0];
  });

  const branch2 = $derived.by((): 1 | -1 | null => {
    if (
      m.type === 'fourbar' ||
      m.type === 'sliderCrank' ||
      m.type === 'invertedSliderCrank' ||
      m.type === 'stephenson2A' ||
      m.type === 'stephenson2B' ||
      m.type === 'stephenson3B' ||
      m.type === 'custom'
    ) {
      return null;
    }
    return m.params.branches[1];
  });

  const traceFrameLabel = $derived.by(() => {
    switch (m.type) {
      case 'fourbar':
      case 'actuatorFourBar':
        return 'A→B';
      case 'watt1':
      case 'watt1Ternary':
      case 'stephenson1':
        return 'C→F';
      case 'watt2':
      case 'watt2Ternary':
        return 'E→F';
      case 'stephenson2A':
        return 'B→D';
      case 'stephenson2B':
        return 'A→D';
      case 'stephenson3':
      case 'stephenson3B':
        return 'C→D';
      case 'sliderCrank':
        return 'A→S';
      case 'invertedSliderCrank':
        return 'O₄→A';
      case 'sixbarSlider':
        return 'E→S';
      case 'custom':
        return 'Custom';
    }
  });

  const hasO4 = $derived(m.type !== 'sliderCrank' && m.type !== 'custom');
</script>

{#snippet lockBtn(key: LockKey)}
  {@const locked = studio.locks[key]}
  <button
    type="button"
    class="lock-btn"
    class:locked
    onclick={() => studio.toggleLock(key)}
    title={locked ? `Unlock ${key}` : `Lock ${key}`}
    aria-label={locked ? `Unlock ${key}` : `Lock ${key}`}
  >
    {locked ? '🔒' : '🔓'}
  </button>
{/snippet}

{#snippet lengthRow(
  id: string,
  ariaLabel: string,
  prefix: string,
  sym: string,
  suffix: string,
  swatch: string,
  value: number,
  minMm: number,
  maxCeil: number,
  lockKey: LockKey | null,
  onSet: (v: number) => void,
)}
  {@const disabled = lockKey ? studio.locks[lockKey] : false}
  <div class="param-row">
    <div class="param-top">
      <span class="param-label">
        <span class="swatch" style="background: {swatch}"></span>
        {prefix} <strong>{sym}</strong> {suffix}
      </span>
      <div class="param-controls">
        <NumericInput
          {id}
          {ariaLabel}
          valueMm={value}
          unit={studio.unit}
          {minMm}
          {disabled}
          onCommit={onSet}
        />
        {#if lockKey}
          {@render lockBtn(lockKey)}
        {/if}
      </div>
    </div>
    <input
      type="range"
      min={minMm}
      max={sliderMax(value, maxCeil)}
      step={studio.integerLengthSnap ? 1 : 0.5}
      {disabled}
      {value}
      onpointerdown={() => studio.beginTransaction()}
      onpointerup={() => studio.commitTransaction()}
      oninput={(e) => onSet(Number((e.currentTarget as HTMLInputElement).value))}
      aria-label="{ariaLabel} slider"
    />
  </div>
{/snippet}

{#snippet pivotRow(
  sym: string,
  suffix: string,
  idX: string,
  idY: string,
  ariaX: string,
  ariaY: string,
  valX: number,
  valY: number,
  lockKey: LockKey | null,
  onSetX: (v: number) => void,
  onSetY: (v: number) => void,
)}
  {@const disabled = lockKey ? studio.locks[lockKey] : false}
  <div class="pivot-row">
    <span class="param-label"><strong>{sym}</strong> {suffix}</span>
    <div class="pivot-inputs">
      <NumericInput id={idX} ariaLabel={ariaX} valueMm={valX} unit={studio.unit} {disabled} onCommit={onSetX} />
      <NumericInput id={idY} ariaLabel={ariaY} valueMm={valY} unit={studio.unit} {disabled} onCommit={onSetY} />
      {#if lockKey}
        {@render lockBtn(lockKey)}
      {/if}
    </div>
  </div>
{/snippet}

<div class="params-panel">
  <MechanismSchematic type={m.type} />

  {#if mechInfo}
    <div class="mech-about-card">
      <button
        type="button"
        class="mech-about-toggle"
        aria-expanded={showMechInfo}
        onclick={() => (showMechInfo = !showMechInfo)}
      >
        <span class="about-title">
          <strong>{mechInfo.name}</strong>
          <span class="speed-pill speed-{mechInfo.speedTier}">
            {mechInfo.speedTier === 'fast' ? 'Fast' : mechInfo.speedTier === 'medium' ? 'Med' : 'Slow ~5×'}
          </span>
        </span>
        <span class="about-chevron">{showMechInfo ? '▾' : '▸'} Strengths &amp; limits</span>
      </button>
      {#if showMechInfo}
        <div class="mech-about-body">
          <div class="about-block">
            <strong class="good">Good at:</strong>
            <ul>
              {#each mechInfo.bestFor as b (b)}
                <li>{b}</li>
              {/each}
            </ul>
          </div>
          <div class="about-block">
            <strong class="limit">Limitations:</strong>
            <ul>
              {#each mechInfo.limitations as l (l)}
                <li>{l}</li>
              {/each}
            </ul>
          </div>
        </div>
      {/if}
    </div>
  {/if}

{#if m.type === 'custom'}
  <section class="section">
    <div class="section-header">
      <h2>Custom Graph: {m.params.name}</h2>
    </div>
    <p class="custom-meta">
      {m.params.graph.links.length} links · {m.params.graph.joints.length} joints · trace point
      <code>{m.params.graph.traceJoint}</code>
    </p>
    <button
      type="button"
      class="btn-primary-sm"
      id="btn-open-builder-from-params"
      onclick={() => (studio.customBuilderOpen = true)}
    >
      Edit in Custom Builder
    </button>
  </section>
{:else}
  <section class="section">
    <div class="section-header">
      <h2>
        {m.type === 'fourbar' || m.type === 'sliderCrank' || m.type === 'invertedSliderCrank'
          ? 'Link Lengths'
          : 'Loop 1 Link Lengths'}
      </h2>
      {#if hasO4}
        <span class="ground-readout mono" title="Ground distance |O4 - O2|">
          d = {formatLen(studio.groundLength)}
        </span>
      {/if}
    </div>

    {@render lengthRow(
      'input-a',
      'Crank length a',
      m.type === 'actuatorFourBar' ? 'Driven Link' : 'Link',
      'a',
      '(a)',
      'var(--accent)',
      m.params.a,
      2,
      180,
      'a',
      (v) => studio.updateMechanism((d) => { if (d.type !== 'custom') d.params.a = v; }),
    )}

    {#if m.type !== 'invertedSliderCrank'}
      {@render lengthRow(
        'input-b',
        'Coupler length b',
        m.type === 'sliderCrank' ? 'Con-rod' : 'Link',
        'b',
        m.type === 'sliderCrank' ? '(AS)' : '(b)',
        'var(--text-secondary)',
        m.params.b,
        2,
        200,
        'b',
        (v) =>
          studio.updateMechanism((d) => {
            if (d.type !== 'invertedSliderCrank' && d.type !== 'custom') d.params.b = v;
          }),
      )}
    {/if}

    {#if m.type !== 'sliderCrank' && m.type !== 'invertedSliderCrank'}
      {@render lengthRow(
        'input-c',
        'Rocker length c',
        'Link',
        'c',
        '(c)',
        '#0f766e',
        m.params.c,
        2,
        200,
        'c',
        (v) =>
          studio.updateMechanism((d) => {
            if (d.type !== 'sliderCrank' && d.type !== 'invertedSliderCrank' && d.type !== 'custom') d.params.c = v;
          }),
      )}
    {/if}

    {#if m.type === 'invertedSliderCrank'}
      {@render lengthRow(
        'input-slot-length',
        'Slotted arm length',
        'Slotted Arm',
        'L',
        '(O₄B)',
        '#0f766e',
        m.params.slotLength,
        10,
        240,
        null,
        (v) =>
          studio.updateMechanism((d) => {
            if (d.type === 'invertedSliderCrank') d.params.slotLength = v;
          }),
      )}
    {/if}
  </section>

  <!-- Loop 2 for Watt II -->
  {#if m.type === 'watt2'}
    <section class="section">
      <div class="section-header"><h2>Loop 2 (Watt II)</h2></div>
      {@render pivotRow(
        'E', 'on O₄→B (u, v)', 'input-eu', 'input-ev', 'Rocker pivot E u', 'Rocker pivot E v',
        m.params.E[0], m.params.E[1], 'E',
        (v) => studio.updateMechanism((d) => { if (d.type === 'watt2') d.params.E[0] = v; }),
        (v) => studio.updateMechanism((d) => { if (d.type === 'watt2') d.params.E[1] = v; }),
      )}
      {@render lengthRow(
        'input-e', 'Coupler length e', 'Coupler', 'e', '(EF)', '#6d28d9',
        m.params.e, 2, 200, 'e',
        (v) => studio.updateMechanism((d) => { if (d.type === 'watt2') d.params.e = v; }),
      )}
      {@render lengthRow(
        'input-f', 'Rocker length f', 'Rocker', 'f', '(O₆F)', '#b45309',
        m.params.f, 2, 200, 'f',
        (v) => studio.updateMechanism((d) => { if (d.type === 'watt2') d.params.f = v; }),
      )}
    </section>
  {/if}

  <!-- Loop 2 for Stephenson III -->
  {#if m.type === 'stephenson3'}
    <section class="section">
      <div class="section-header"><h2>Loop 2 (Stephenson III)</h2></div>
      {@render pivotRow(
        'C', 'on A→B (u, v)', 'input-cu', 'input-cv', 'Coupler pivot C u', 'Coupler pivot C v',
        m.params.C[0], m.params.C[1], 'C',
        (v) => studio.updateMechanism((d) => { if (d.type === 'stephenson3') d.params.C[0] = v; }),
        (v) => studio.updateMechanism((d) => { if (d.type === 'stephenson3') d.params.C[1] = v; }),
      )}
      {@render lengthRow(
        'input-d2', 'Coupler length d2', 'Coupler', 'd₂', '(CD)', '#6d28d9',
        m.params.d2, 2, 200, 'd2',
        (v) => studio.updateMechanism((d) => { if (d.type === 'stephenson3') d.params.d2 = v; }),
      )}
      {@render lengthRow(
        'input-f', 'Rocker length f', 'Rocker', 'f', '(O₆D)', '#b45309',
        m.params.f, 2, 200, 'f',
        (v) => studio.updateMechanism((d) => { if (d.type === 'stephenson3') d.params.f = v; }),
      )}
    </section>
  {/if}

  <!-- Loop 2 for Watt I -->
  {#if m.type === 'watt1'}
    <section class="section">
      <div class="section-header"><h2>Loop 2 (Watt I)</h2></div>
      {@render pivotRow(
        'C', 'on A→B (u, v)', 'input-cu', 'input-cv', 'Coupler pivot C u', 'Coupler pivot C v',
        m.params.C[0], m.params.C[1], 'C',
        (v) => studio.updateMechanism((d) => { if (d.type === 'watt1') d.params.C[0] = v; }),
        (v) => studio.updateMechanism((d) => { if (d.type === 'watt1') d.params.C[1] = v; }),
      )}
      {@render pivotRow(
        'E', 'on O₄→B (u, v)', 'input-eu', 'input-ev', 'Rocker pivot E u', 'Rocker pivot E v',
        m.params.E[0], m.params.E[1], 'E',
        (v) => studio.updateMechanism((d) => { if (d.type === 'watt1') d.params.E[0] = v; }),
        (v) => studio.updateMechanism((d) => { if (d.type === 'watt1') d.params.E[1] = v; }),
      )}
      {@render lengthRow(
        'input-e', 'Link length e', 'Link', 'e', '(CF)', '#6d28d9',
        m.params.e, 2, 200, 'e',
        (v) => studio.updateMechanism((d) => { if (d.type === 'watt1') d.params.e = v; }),
      )}
      {@render lengthRow(
        'input-f', 'Link length f', 'Link', 'f', '(EF)', '#b45309',
        m.params.f, 2, 200, 'f',
        (v) => studio.updateMechanism((d) => { if (d.type === 'watt1') d.params.f = v; }),
      )}
    </section>
  {/if}

  <!-- Loop 2 for 6-Bar Slider -->
  {#if m.type === 'sixbarSlider'}
    <section class="section">
      <div class="section-header"><h2>Loop 2 (Slider Output)</h2></div>
      {@render pivotRow(
        'E', 'on O₄→B (u, v)', 'input-eu', 'input-ev', 'Rocker pivot E u', 'Rocker pivot E v',
        m.params.E[0], m.params.E[1], 'E',
        (v) => studio.updateMechanism((d) => { if (d.type === 'sixbarSlider') d.params.E[0] = v; }),
        (v) => studio.updateMechanism((d) => { if (d.type === 'sixbarSlider') d.params.E[1] = v; }),
      )}
      {@render lengthRow(
        'input-e', 'Con-rod length e', 'Con-rod', 'e', '(ES)', '#6d28d9',
        m.params.e, 2, 220, 'e',
        (v) => studio.updateMechanism((d) => { if (d.type === 'sixbarSlider') d.params.e = v; }),
      )}
    </section>
  {/if}

  <!-- Slider Guide Axis (Slider-Crank & 6-Bar Slider) -->
  {#if m.type === 'sliderCrank' || m.type === 'sixbarSlider'}
    <section class="section">
      <div class="section-header"><h2>Slider Guide Rail</h2></div>
      {@render pivotRow(
        'Origin', '(x, y)', 'input-guide-x', 'input-guide-y',
        'Slider guide origin x', 'Slider guide origin y',
        m.params.guideOrigin[0], m.params.guideOrigin[1], null,
        (v) => studio.updateMechanism((d) => {
          if (d.type === 'sliderCrank' || d.type === 'sixbarSlider') d.params.guideOrigin[0] = v;
        }),
        (v) => studio.updateMechanism((d) => {
          if (d.type === 'sliderCrank' || d.type === 'sixbarSlider') d.params.guideOrigin[1] = v;
        }),
      )}
      <div class="param-row">
        <div class="param-top">
          <span class="param-label">Guide Angle (°)</span>
          <span class="mono">{radToDeg(m.params.guideAngleRad).toFixed(1)}°</span>
        </div>
        <input
          id="input-guide-angle"
          type="range"
          min="-180"
          max="180"
          step="1"
          value={radToDeg(m.params.guideAngleRad)}
          onpointerdown={() => studio.beginTransaction()}
          onpointerup={() => studio.commitTransaction()}
          oninput={(e) => {
            const val = Number((e.currentTarget as HTMLInputElement).value);
            studio.updateMechanism((d) => {
              if (d.type === 'sliderCrank' || d.type === 'sixbarSlider') {
                d.params.guideAngleRad = degToRad(val);
              }
            });
          }}
          aria-label="Slider guide angle"
        />
      </div>
    </section>
  {/if}

  <!-- Linear Actuator Stroke Bounds -->
  {#if m.type === 'actuatorFourBar'}
    <section class="section">
      <div class="section-header"><h2>Linear Actuator (O₆ → A)</h2></div>
      <div class="param-row">
        <div class="param-top">
          <span class="param-label">Retracted <strong>ℓ_min</strong></span>
          <NumericInput
            id="input-act-min"
            ariaLabel="Actuator minimum length"
            valueMm={m.params.minLength}
            unit={studio.unit}
            minMm={5}
            onCommit={(v) =>
              studio.updateMechanism((d) => {
                if (d.type === 'actuatorFourBar') d.params.minLength = Math.min(v, d.params.maxLength - 2);
              })}
          />
        </div>
      </div>
      <div class="param-row">
        <div class="param-top">
          <span class="param-label">Extended <strong>ℓ_max</strong></span>
          <NumericInput
            id="input-act-max"
            ariaLabel="Actuator maximum length"
            valueMm={m.params.maxLength}
            unit={studio.unit}
            minMm={10}
            onCommit={(v) =>
              studio.updateMechanism((d) => {
                if (d.type === 'actuatorFourBar') d.params.maxLength = Math.max(v, d.params.minLength + 2);
              })}
          />
        </div>
      </div>
    </section>
  {/if}

  <section class="section">
    <div class="section-header">
      <h2>Trace Point P ({traceFrameLabel})</h2>
      {@render lockBtn('P')}
    </div>

    <div class="param-row">
      <div class="param-top">
        <span class="param-label">P.u (along {traceFrameLabel})</span>
        <NumericInput
          id="input-pu"
          ariaLabel="Trace point u"
          valueMm={m.params.P[0]}
          unit={studio.unit}
          disabled={studio.locks.P}
          onCommit={(v) => studio.updateMechanism((d) => { if (d.type !== 'custom') d.params.P[0] = v; })}
        />
      </div>
      <input
        type="range"
        min={sliderMin(m.params.P[0], -100)}
        max={sliderMax(m.params.P[0], 180)}
        step={studio.integerLengthSnap ? 1 : 0.5}
        disabled={studio.locks.P}
        value={m.params.P[0]}
        onpointerdown={() => studio.beginTransaction()}
        onpointerup={() => studio.commitTransaction()}
        oninput={(e) => studio.updateMechanism((d) => { if (d.type !== 'custom') d.params.P[0] = Number((e.currentTarget as HTMLInputElement).value); })}
        aria-label="Trace point u slider"
      />
    </div>

    <div class="param-row">
      <div class="param-top">
        <span class="param-label">P.v (perp. CCW)</span>
        <NumericInput
          id="input-pv"
          ariaLabel="Trace point v"
          valueMm={m.params.P[1]}
          unit={studio.unit}
          disabled={studio.locks.P}
          onCommit={(v) => studio.updateMechanism((d) => { if (d.type !== 'custom') d.params.P[1] = v; })}
        />
      </div>
      <input
        type="range"
        min={sliderMin(m.params.P[1], -120)}
        max={sliderMax(m.params.P[1], 120)}
        step={studio.integerLengthSnap ? 1 : 0.5}
        disabled={studio.locks.P}
        value={m.params.P[1]}
        onpointerdown={() => studio.beginTransaction()}
        onpointerup={() => studio.commitTransaction()}
        oninput={(e) => studio.updateMechanism((d) => { if (d.type !== 'custom') d.params.P[1] = Number((e.currentTarget as HTMLInputElement).value); })}
        aria-label="Trace point v slider"
      />
    </div>
  </section>

  <section class="section">
    <div class="section-header"><h2>Ground Pivots</h2></div>
    {@render pivotRow(
      'O₂', '(x, y)', 'input-o2x', 'input-o2y', 'Ground pivot O2 x', 'Ground pivot O2 y',
      m.params.O2[0], m.params.O2[1], 'O2',
      (v) => studio.updateMechanism((d) => { if (d.type !== 'custom') d.params.O2[0] = v; }),
      (v) => studio.updateMechanism((d) => { if (d.type !== 'custom') d.params.O2[1] = v; }),
    )}
    {#if m.type !== 'sliderCrank'}
      {@render pivotRow(
        'O₄', '(x, y)', 'input-o4x', 'input-o4y', 'Ground pivot O4 x', 'Ground pivot O4 y',
        m.params.O4[0], m.params.O4[1], 'O4',
        (v) => studio.updateMechanism((d) => { if (d.type !== 'sliderCrank' && d.type !== 'custom') d.params.O4[0] = v; }),
        (v) => studio.updateMechanism((d) => { if (d.type !== 'sliderCrank' && d.type !== 'custom') d.params.O4[1] = v; }),
      )}
    {/if}
    {#if m.type === 'watt2' || m.type === 'watt2Ternary' || m.type === 'stephenson3' || m.type === 'stephenson3B' || m.type === 'actuatorFourBar'}
      {@render pivotRow(
        'O₆', m.type === 'actuatorFourBar' ? '(Actuator Base)' : '(x, y)',
        'input-o6x', 'input-o6y', 'Ground pivot O6 x', 'Ground pivot O6 y',
        m.params.O6[0], m.params.O6[1], 'O6',
        (v) => studio.updateMechanism((d) => {
          if (d.type === 'watt2' || d.type === 'watt2Ternary' || d.type === 'stephenson3' || d.type === 'stephenson3B' || d.type === 'actuatorFourBar') d.params.O6[0] = v;
        }),
        (v) => studio.updateMechanism((d) => {
          if (d.type === 'watt2' || d.type === 'watt2Ternary' || d.type === 'stephenson3' || d.type === 'stephenson3B' || d.type === 'actuatorFourBar') d.params.O6[1] = v;
        }),
      )}
    {/if}
  </section>
{/if}

  <section class="section">
    <div class="section-header"><h2>Assembly &amp; Display</h2></div>

    {#if branch1 !== null}
      <div class="option-row">
        <span>{branch2 === null ? 'Dyad Branch (σ)' : 'Dyad 1 Branch (σ₁)'}</span>
        <div class="segmented">
          <button type="button" id="btn-branch-plus" class:active={branch1 === 1} onclick={() => studio.setBranch(0, 1)}>+1</button>
          <button type="button" id="btn-branch-minus" class:active={branch1 === -1} onclick={() => studio.setBranch(0, -1)}>−1</button>
        </div>
      </div>
    {/if}

    {#if branch2 !== null}
      <div class="option-row">
        <span>Dyad 2 Branch (σ₂)</span>
        <div class="segmented">
          <button type="button" id="btn-branch2-plus" class:active={branch2 === 1} onclick={() => studio.setBranch(1, 1)}>+1</button>
          <button type="button" id="btn-branch2-minus" class:active={branch2 === -1} onclick={() => studio.setBranch(1, -1)}>−1</button>
        </div>
      </div>
    {/if}

    <div class="option-row">
      <span>Sweep Mode</span>
      <div class="segmented">
        <button type="button" class:active={studio.sweepMode === 'crank'} onclick={() => (studio.sweepMode = 'crank')}>Crank 360°</button>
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
      <input id="input-ghosts" class="mini-range" type="range" min="0" max="16" step="1" bind:value={studio.ghostCount} />
    </div>

    <div class="check-grid">
      <label class="check-item"><input type="checkbox" bind:checked={studio.showJointPaths} /><span>Joint paths</span></label>
      <label class="check-item"><input type="checkbox" bind:checked={studio.showFootprint} /><span>Footprint box</span></label>
      <label class="check-item"><input type="checkbox" bind:checked={studio.gridSnap} /><span>Grid snap ({studio.gridPitchMm} mm)</span></label>
      <label class="check-item"><input type="checkbox" bind:checked={studio.integerLengthSnap} /><span>Whole lengths</span></label>
    </div>
  </section>
</div>

<style>
  .params-panel {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .mech-about-card {
    background: var(--bg-surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-sm);
    overflow: hidden;
  }

  .mech-about-toggle {
    width: 100%;
    border: none;
    border-radius: 0;
    background: var(--bg-section-tint);
    padding: 6px 9px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    font-size: 11px;
    text-align: left;
  }

  .mech-about-toggle:hover {
    background: var(--bg-hover);
  }

  .about-title {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: var(--text-primary);
  }

  .about-chevron {
    font-size: 10px;
    color: var(--text-muted);
    white-space: nowrap;
  }

  .speed-pill {
    font-size: 9.5px;
    font-weight: 700;
    padding: 1px 6px;
    border-radius: 999px;
  }

  .speed-pill.speed-fast {
    background: var(--success-soft);
    color: var(--success);
  }

  .speed-pill.speed-medium {
    background: var(--accent-soft);
    color: var(--accent);
  }

  .speed-pill.speed-slow {
    background: var(--warning-soft);
    color: var(--warning);
  }

  .mech-about-body {
    padding: 8px 10px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: 11px;
    line-height: 1.38;
    border-top: 1px solid var(--border);
  }

  .about-block ul {
    margin: 2px 0 0 15px;
    padding: 0;
    color: var(--text-secondary);
  }

  .about-block li {
    margin-bottom: 2px;
  }

  .about-block .good {
    color: var(--success);
  }

  .about-block .limit {
    color: var(--warning);
  }

  .section {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border);
    background: var(--bg-surface);
    box-shadow: var(--shadow-sm);
  }

  .section-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin: -10px -10px 2px;
    padding: 6px 10px;
    background: var(--bg-section-tint);
    border-bottom: 1px solid var(--border);
    border-radius: calc(var(--radius-md) - 1px) calc(var(--radius-md) - 1px) 0 0;
  }

  .section-header h2 {
    margin: 0;
    font-size: 10.5px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--text-secondary);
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
