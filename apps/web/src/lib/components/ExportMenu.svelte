<script lang="ts">
  import {
    exportAnalysisCSV,
    exportMechanismDXF,
    exportMechanismSVG,
    exportParametersCSV,
    exportParametersSolidWorks,
    exportParameterTable,
    exportSweepCSV,
    parseSession,
  } from '@linkage-studio/core';
  import { studio } from '../state/studio.svelte.js';
  import { inverse } from '../state/inverse.svelte.js';
  import { copyTextToClipboard, downloadBlob, downloadTextFile } from '../io/download.js';
  import GifExportDialog from './GifExportDialog.svelte';

  let open = $state(false);
  let gifDialogOpen = $state(false);
  let menuEl: HTMLDivElement | undefined = $state();
  let triggerEl: HTMLButtonElement | undefined = $state();
  let dropdownEl: HTMLDivElement | undefined = $state();
  let fileInputEl: HTMLInputElement | undefined = $state();

  function baseFilename(): string {
    const slug = studio.presetId ?? studio.mechanism.type;
    return `linkage-${slug}`;
  }

  function closeMenu(restoreFocus = false) {
    open = false;
    if (restoreFocus) {
      triggerEl?.focus();
    }
  }

  function handleExportJSON() {
    const doc = studio.toSessionDocument();
    downloadTextFile(`${baseFilename()}.json`, JSON.stringify(doc, null, 2) + '\n', 'application/json');
    studio.showNotice('Exported session JSON', 'success');
    closeMenu();
  }

  function handleExportSVG() {
    const svg = exportMechanismSVG(studio.mechanism, studio.pose, studio.sweep, {
      includeFootprint: studio.showFootprint,
      footprint: studio.diagnostics.footprint,
      includeLabels: true,
    });
    downloadTextFile(`${baseFilename()}.svg`, svg, 'image/svg+xml');
    studio.showNotice('Exported SVG (mm)', 'success');
    closeMenu();
  }

  function handleExportDXF() {
    const phys = studio.physical.enabled ? studio.physicalNormalized : null;
    const dxf = exportMechanismDXF(studio.mechanism, studio.pose, studio.sweep, {
      target: inverse.target
        ? { points: inverse.target.points, closed: inverse.target.closed }
        : null,
      physical: phys,
    });
    downloadTextFile(`${baseFilename()}.dxf`, dxf, 'application/dxf');
    studio.showNotice(
      phys
        ? 'Exported outline DXF with stack layers & pin holes (1 unit = 1 mm)'
        : 'Exported AutoCAD R12 DXF (1 unit = 1 mm)',
      'success',
    );
    closeMenu();
  }

  function handleExportCSV() {
    const csv = exportSweepCSV(studio.mechanism, studio.sweep, studio.unit);
    downloadTextFile(`${baseFilename()}.csv`, csv, 'text/csv');
    studio.showNotice('Exported curve & joint samples CSV', 'success');
    closeMenu();
  }

  function handleExportAnalysisCSV() {
    const csv = exportAnalysisCSV(
      studio.mechanism,
      studio.sweep,
      studio.kinematics,
      studio.kinetics,
      studio.unit,
    );
    downloadTextFile(`${baseFilename()}-analysis.csv`, csv, 'text/csv');
    studio.showNotice('Exported velocity, acceleration & torque CSV', 'success');
    closeMenu();
  }

  function handleExportParamsSW() {
    const phys = studio.physical.enabled ? studio.physicalNormalized : null;
    const txt = exportParametersSolidWorks(studio.mechanism, studio.unit, phys);
    downloadTextFile(`${baseFilename()}-params.txt`, txt, 'text/plain');
    studio.showNotice('Exported CAD parameters (SolidWorks equations)', 'success');
    closeMenu();
  }

  function handleExportParamsCSV() {
    const phys = studio.physical.enabled ? studio.physicalNormalized : null;
    const csv = exportParametersCSV(studio.mechanism, studio.unit, phys);
    downloadTextFile(`${baseFilename()}-params.csv`, csv, 'text/csv');
    studio.showNotice('Exported CAD parameters CSV', 'success');
    closeMenu();
  }

  async function handleExportPNG() {
    closeMenu();
    if (!studio.canvasSnapshotFn) {
      studio.showNotice('Canvas is not ready for snapshot', 'error');
      return;
    }
    const blob = await studio.canvasSnapshotFn();
    if (!blob) {
      studio.showNotice('Failed to capture PNG snapshot', 'error');
      return;
    }
    downloadBlob(`${baseFilename()}.png`, blob);
    studio.showNotice('Exported PNG snapshot', 'success');
  }

  function handleOpenGifDialog() {
    closeMenu();
    gifDialogOpen = true;
  }

  async function handleCopyTable(format: 'markdown' | 'tsv') {
    const text = exportParameterTable(studio.mechanism, studio.diagnostics, studio.unit, format);
    const ok = await copyTextToClipboard(text);
    studio.showNotice(
      ok
        ? `Copied ${format === 'markdown' ? 'Markdown' : 'TSV'} parameter table`
        : 'Clipboard copy failed',
      ok ? 'success' : 'error',
    );
    closeMenu();
  }

  function triggerImportJSON() {
    closeMenu();
    fileInputEl?.click();
  }

  async function handleFileSelected(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const doc = parseSession(JSON.parse(text));
      studio.loadSession(doc);
      studio.showNotice(`Imported ${file.name}`, 'success');
    } catch (err) {
      studio.showNotice(
        `Invalid JSON session: ${err instanceof Error ? err.message : 'parse error'}`,
        'error',
      );
    }
  }

  function handleWindowClick(e: MouseEvent) {
    if (open && menuEl && !menuEl.contains(e.target as Node)) {
      closeMenu();
    }
  }

  function handleMenuKeydown(e: KeyboardEvent) {
    if (!open || !dropdownEl) return;
    const items = Array.from(
      dropdownEl.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]'),
    );
    if (items.length === 0) return;

    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeMenu(true);
      return;
    }

    const idx = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      items[(idx + 1 + items.length) % items.length]?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      items[(idx - 1 + items.length) % items.length]?.focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      items[0]?.focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      items[items.length - 1]?.focus();
    }
  }

  $effect(() => {
    if (open && dropdownEl) {
      dropdownEl.querySelector<HTMLButtonElement>('button[role="menuitem"]')?.focus();
    }
  });
</script>

<svelte:window onclick={handleWindowClick} />

<div class="menu-wrap" bind:this={menuEl}>
  <button
    bind:this={triggerEl}
    type="button"
    id="btn-export-menu"
    class="btn-top"
    aria-haspopup="menu"
    aria-expanded={open}
    onclick={() => (open = !open)}
  >
    Export ▾
  </button>

  <input
    bind:this={fileInputEl}
    type="file"
    accept=".json,application/json"
    class="sr-only"
    aria-label="Import session JSON file"
    onchange={handleFileSelected}
  />

  {#if open}
    <div
      bind:this={dropdownEl}
      class="dropdown"
      role="menu"
      aria-label="Export options"
      tabindex="-1"
      onkeydown={handleMenuKeydown}
    >
      <button type="button" id="export-dxf" role="menuitem" onclick={handleExportDXF}>
        <span>DXF (R12 CAD)</span>
        <span class="ext">.dxf</span>
      </button>
      <button type="button" id="export-svg" role="menuitem" onclick={handleExportSVG}>
        <span>SVG Vector (mm)</span>
        <span class="ext">.svg</span>
      </button>
      <button type="button" id="export-csv" role="menuitem" onclick={handleExportCSV}>
        <span>Curve &amp; Joints CSV</span>
        <span class="ext">.csv</span>
      </button>
      <button type="button" id="export-analysis-csv" role="menuitem" onclick={handleExportAnalysisCSV}>
        <span>Motion &amp; Torque CSV</span>
        <span class="ext">.csv</span>
      </button>
      <button type="button" id="export-params-sw" role="menuitem" onclick={handleExportParamsSW}>
        <span>CAD Parameters (SolidWorks)</span>
        <span class="ext">.txt</span>
      </button>
      <button type="button" id="export-params-csv" role="menuitem" onclick={handleExportParamsCSV}>
        <span>CAD Parameters (CSV)</span>
        <span class="ext">.csv</span>
      </button>
      <button type="button" id="export-png" role="menuitem" onclick={handleExportPNG}>
        <span>PNG Snapshot</span>
        <span class="ext">.png</span>
      </button>
      <button type="button" id="export-gif" role="menuitem" onclick={handleOpenGifDialog}>
        <span>Animated GIF…</span>
        <span class="ext">.gif</span>
      </button>
      <div class="sep" role="separator"></div>
      <button type="button" id="export-json" role="menuitem" onclick={handleExportJSON}>
        <span>Save Session JSON</span>
        <span class="ext">.json</span>
      </button>
      <button type="button" id="import-json" role="menuitem" onclick={triggerImportJSON}>
        <span>Import Session JSON…</span>
        <span class="ext">↑</span>
      </button>
      <div class="sep" role="separator"></div>
      <button type="button" id="copy-md-table" role="menuitem" onclick={() => handleCopyTable('markdown')}>
        <span>Copy Table (Markdown)</span>
        <span class="ext">MD</span>
      </button>
      <button type="button" id="copy-tsv-table" role="menuitem" onclick={() => handleCopyTable('tsv')}>
        <span>Copy Table (TSV)</span>
        <span class="ext">TSV</span>
      </button>
    </div>
  {/if}
</div>

<GifExportDialog
  open={gifDialogOpen}
  filename={baseFilename()}
  onClose={() => {
    gifDialogOpen = false;
    triggerEl?.focus();
  }}
/>

<style>
  .menu-wrap {
    position: relative;
  }

  .btn-top {
    height: 28px;
    padding: 0 10px;
    font-size: 12px;
    font-weight: 500;
    white-space: nowrap;
  }

  .dropdown {
    position: absolute;
    top: calc(100% + 6px);
    right: 0;
    min-width: 210px;
    background: var(--bg-surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-md);
    padding: 4px;
    z-index: 40;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .dropdown button {
    border: none;
    background: transparent;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 6px 8px;
    font-size: 12px;
    text-align: left;
    border-radius: var(--radius-sm);
  }

  .dropdown button:hover {
    background: var(--bg-hover);
  }

  .ext {
    font-family: var(--font-mono);
    font-size: 10px;
    color: var(--text-muted);
  }

  .sep {
    height: 1px;
    background: var(--border);
    margin: 3px 4px;
  }

  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
</style>
