<script lang="ts">
  import { getPresetsByType, type MechanismType } from '@linkage-studio/core';
  import { studio } from '../state/studio.svelte.js';
  import { inverse } from '../state/inverse.svelte.js';
  import { buildShareUrl } from '../io/shareLink.js';
  import { copyTextToClipboard, downloadTextFile } from '../io/download.js';
  import ExportMenu from './ExportMenu.svelte';
  import SavesMenu from './SavesMenu.svelte';

  interface Props {
    isOffline?: boolean;
    updateAvailable?: boolean;
    onApplyUpdate?: () => void;
  }

  let { isOffline = false, updateAvailable = false, onApplyUpdate }: Props = $props();

  const docsUrl = `${import.meta.env.BASE_URL}docs.html`;
  const typePresets = $derived(getPresetsByType(studio.mechanism.type));

  function handleMechanismChange(e: Event) {
    const val = (e.currentTarget as HTMLSelectElement).value as MechanismType;
    studio.setMechanismType(val);
  }

  function handlePresetChange(e: Event) {
    const val = (e.currentTarget as HTMLSelectElement).value;
    if (val) studio.loadPreset(val);
  }

  async function handleShareLink() {
    try {
      const doc = studio.toSessionDocument();
      const { url, tooLong, byteLength } = await buildShareUrl(doc);
      if (tooLong) {
        downloadTextFile(
          `linkage-${studio.mechanism.type}.json`,
          JSON.stringify(doc, null, 2) + '\n',
          'application/json',
        );
        studio.showNotice(
          `Share link exceeded 8 kB (${byteLength} B) — downloaded JSON instead`,
          'warning',
          5000,
        );
        return;
      }
      window.history.replaceState(null, '', url);
      const copied = await copyTextToClipboard(url);
      studio.showNotice(
        copied
          ? `Share link copied (${url.split('#')[1]?.length ?? 0} chars)`
          : 'Share link updated in address bar',
        'success',
      );
    } catch (err) {
      studio.showNotice(
        `Failed to create share link: ${err instanceof Error ? err.message : 'unknown error'}`,
        'error',
      );
    }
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
      <button
        type="button"
        id="mode-forward"
        class:active={studio.mode === 'forward'}
        aria-pressed={studio.mode === 'forward'}
        title="Forward simulation mode (1)"
        onclick={() => studio.setMode('forward')}
      >
        Forward
      </button>
      <button
        type="button"
        id="mode-inverse"
        class:active={studio.mode === 'inverse'}
        aria-pressed={studio.mode === 'inverse'}
        title="Inverse path synthesis mode (2)"
        onclick={() => studio.setMode('inverse')}
      >
        Inverse
      </button>
    </div>

    <div class="divider"></div>

    <label class="control-inline">
      <span class="label">Mechanism</span>
      <select
        id="mechanism-select"
        aria-label="Mechanism type"
        value={studio.mechanism.type}
        onchange={handleMechanismChange}
      >
        <optgroup label="4-Bar & Watt 6-Bar (Revolute)">
          <option value="fourbar">4-Bar</option>
          <option value="watt1">Watt I · Binary Input (6-Bar)</option>
          <option value="watt1Ternary">Watt I · Ternary Input (6-Bar)</option>
          <option value="watt2">Watt II · Binary Input (6-Bar)</option>
          <option value="watt2Ternary">Watt II · Ternary Input (6-Bar)</option>
        </optgroup>
        <optgroup label="Stephenson 6-Bar (Revolute)">
          <option value="stephenson1">Stephenson I · Ternary Input</option>
          <option value="stephenson2A">Stephenson II · Ternary (Triad)</option>
          <option value="stephenson2B">Stephenson II · Binary (Triad)</option>
          <option value="stephenson3">Stephenson III · 4-Bar Crank</option>
          <option value="stephenson3B">Stephenson III · Path (Triad)</option>
        </optgroup>
        <optgroup label="Slider & Linear Actuator">
          <option value="sliderCrank">Slider-Crank</option>
          <option value="invertedSliderCrank">Inverted Slider (Whitworth)</option>
          <option value="sixbarSlider">6-Bar Slider</option>
          <option value="actuatorFourBar">Cylinder-Driven 4-Bar</option>
        </optgroup>
        <optgroup label="Custom">
          <option value="custom">Custom Graph</option>
        </optgroup>
      </select>
    </label>

    <button
      type="button"
      id="btn-catalogue"
      class="btn-top"
      title="Browse all 6-bar inversions, schematics, and solve classes"
      onclick={() => (studio.catalogueOpen = true)}
    >
      Catalogue
    </button>

    <button
      type="button"
      id="btn-custom-builder"
      class="btn-top"
      title="Build a custom 1-DOF planar linkage (up to 8 links)"
      onclick={() => (studio.customBuilderOpen = true)}
    >
      Builder
    </button>

    <label class="control-inline">
      <span class="label">Preset</span>
      <select
        id="preset-select"
        aria-label="Linkage preset"
        value={studio.presetId ?? ''}
        onchange={handlePresetChange}
      >
        <option value="" disabled>Custom</option>
        {#each typePresets as preset (preset.id)}
          <option value={preset.id}>{preset.name}</option>
        {/each}
      </select>
    </label>
  </div>

  <div class="group">
    {#if isOffline}
      <span class="offline-pill" id="offline-indicator" role="status" title="Working offline from cached app">
        Offline
      </span>
    {/if}

    {#if updateAvailable && onApplyUpdate}
      <button
        type="button"
        id="btn-sw-update"
        class="btn-top btn-primary"
        onclick={onApplyUpdate}
        title="Reload to apply the latest Linkage Studio update"
      >
        Update
      </button>
    {/if}

    <div class="segmented" role="group" aria-label="Display units">
      <button
        type="button"
        id="unit-mm"
        class:active={studio.unit === 'mm'}
        aria-pressed={studio.unit === 'mm'}
        onclick={() => (studio.unit = 'mm')}
      >
        mm
      </button>
      <button
        type="button"
        id="unit-in"
        class:active={studio.unit === 'in'}
        aria-pressed={studio.unit === 'in'}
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
        disabled={studio.mode === 'inverse' ? !inverse.canUndo : !studio.canUndo}
        onclick={() => (studio.mode === 'inverse' ? inverse.undo() : studio.undo())}
        title="Undo (Ctrl+Z)"
        aria-label="Undo"
      >
        ↶
      </button>
      <button
        type="button"
        id="btn-redo"
        class="btn-icon"
        disabled={studio.mode === 'inverse' ? !inverse.canRedo : !studio.canRedo}
        onclick={() => (studio.mode === 'inverse' ? inverse.redo() : studio.redo())}
        title="Redo (Ctrl+Shift+Z)"
        aria-label="Redo"
      >
        ↷
      </button>
    </div>

    <div class="divider"></div>

    <button
      type="button"
      id="btn-share-link"
      class="btn-top"
      onclick={handleShareLink}
      title="Copy compressed shareable URL"
    >
      Share
    </button>

    <SavesMenu />
    <ExportMenu />

    <a
      id="link-docs"
      class="btn-link"
      href={docsUrl}
      title="Documentation and worked examples"
    >
      Docs
    </a>

    <button
      type="button"
      id="btn-theme"
      class="btn-icon"
      onclick={() => studio.toggleTheme()}
      title="Toggle light/dark theme"
      aria-label={studio.theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme'}
    >
      {studio.theme === 'light' ? '☾' : '☀'}
    </button>
  </div>
</header>

<style>
  .group {
    display: flex;
    align-items: center;
    gap: 8px;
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

  .btn-top {
    height: 28px;
    padding: 0 10px;
    font-size: 12px;
    font-weight: 500;
    white-space: nowrap;
  }

  .undo-group {
    display: flex;
    gap: 4px;
  }

  .btn-link {
    display: inline-flex;
    align-items: center;
    height: 28px;
    padding: 0 10px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-surface);
    color: var(--text-primary);
    text-decoration: none;
    font-size: 12px;
    font-weight: 500;
    white-space: nowrap;
  }

  .btn-link:hover {
    background: var(--bg-hover);
    border-color: var(--border-strong);
  }

  .offline-pill {
    display: inline-flex;
    align-items: center;
    height: 22px;
    padding: 0 8px;
    border-radius: 999px;
    background: var(--warning-soft);
    color: var(--warning);
    font-size: 11px;
    font-weight: 600;
    white-space: nowrap;
  }
</style>
