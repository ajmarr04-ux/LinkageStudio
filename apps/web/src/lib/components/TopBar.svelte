<script lang="ts">
  import { FOURBAR_PRESETS } from '@linkage-studio/core';
  import { studio } from '../state/studio.svelte.js';

  function handlePresetChange(e: Event) {
    const val = (e.currentTarget as HTMLSelectElement).value;
    if (val) studio.loadPreset(val);
  }
</script>

<header class="topbar">
  <div class="group">
    <div class="brand">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="5" cy="18" r="2.5" stroke="currentColor" stroke-width="2" />
        <circle cx="19" cy="18" r="2.5" stroke="currentColor" stroke-width="2" />
        <circle cx="9" cy="7" r="2.2" fill="var(--accent)" />
        <circle cx="17" cy="9" r="2.2" fill="var(--curve-color)" />
        <path
          d="M5 18L9 7L17 9L19 18"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </svg>
      <h1>Linkage Studio</h1>
    </div>

    <div class="segmented" role="group" aria-label="Workspace mode">
      <button type="button" class="active" aria-pressed="true">Forward</button>
      <button
        type="button"
        disabled
        title="Inverse synthesis arrives in Milestone 3"
        aria-disabled="true"
      >
        Inverse <span class="soon">M3</span>
      </button>
    </div>

    <div class="divider"></div>

    <label class="control-inline">
      <span class="label">Mechanism</span>
      <select aria-label="Mechanism type" value="fourbar">
        <option value="fourbar">4-Bar</option>
        <option value="watt2" disabled>Watt II (M2)</option>
        <option value="stephenson3" disabled>Stephenson III (M2)</option>
      </select>
    </label>

    <label class="control-inline">
      <span class="label">Preset</span>
      <select
        id="preset-select"
        aria-label="Linkage preset"
        value={studio.presetId ?? ''}
        onchange={handlePresetChange}
      >
        <option value="" disabled>Custom</option>
        {#each FOURBAR_PRESETS as preset (preset.id)}
          <option value={preset.id}>{preset.name}</option>
        {/each}
      </select>
    </label>
  </div>

  <div class="group">
    <div class="segmented" role="group" aria-label="Display units">
      <button
        type="button"
        id="unit-mm"
        class:active={studio.unit === 'mm'}
        onclick={() => (studio.unit = 'mm')}
      >
        mm
      </button>
      <button
        type="button"
        id="unit-in"
        class:active={studio.unit === 'in'}
        onclick={() => (studio.unit = 'in')}
      >
        in
      </button>
    </div>

    <div class="undo-group">
      <button
        type="button"
        id="btn-undo"
        class="btn-icon"
        disabled={!studio.canUndo}
        onclick={() => studio.undo()}
        title="Undo (Ctrl+Z)"
        aria-label="Undo"
      >
        ↶
      </button>
      <button
        type="button"
        id="btn-redo"
        class="btn-icon"
        disabled={!studio.canRedo}
        onclick={() => studio.redo()}
        title="Redo (Ctrl+Shift+Z)"
        aria-label="Redo"
      >
        ↷
      </button>
    </div>

    <button
      type="button"
      id="btn-theme"
      class="btn-icon"
      onclick={() => studio.toggleTheme()}
      title="Toggle light/dark theme"
      aria-label="Toggle theme"
    >
      {studio.theme === 'light' ? '☾' : '☀'}
    </button>
  </div>
</header>

<style>
  .group {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  .brand {
    display: flex;
    align-items: center;
    gap: 8px;
    color: var(--text-primary);
    margin-right: 4px;
  }

  .brand h1 {
    margin: 0;
    font-size: 14px;
    font-weight: 700;
    letter-spacing: -0.01em;
    white-space: nowrap;
  }

  .divider {
    width: 1px;
    height: 20px;
    background: var(--border);
  }

  .control-inline {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .label {
    font-size: 11px;
    font-weight: 500;
    color: var(--text-muted);
  }

  select {
    height: 28px;
    padding: 0 8px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-surface);
    font-size: 12px;
  }

  .soon {
    font-size: 9px;
    font-weight: 700;
    padding: 1px 4px;
    border-radius: 3px;
    background: var(--bg-hover);
    color: var(--text-muted);
    margin-left: 2px;
  }

  .undo-group {
    display: flex;
    gap: 4px;
  }
</style>
