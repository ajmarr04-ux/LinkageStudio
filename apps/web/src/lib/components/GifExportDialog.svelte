<script lang="ts">
  import { onDestroy } from 'svelte';
  import { studio } from '../state/studio.svelte.js';
  import { inverse } from '../state/inverse.svelte.js';
  import { downloadBlob } from '../io/download.js';

  interface Props {
    open: boolean;
    filename: string;
    onClose: () => void;
  }

  let { open, filename, onClose }: Props = $props();

  let resolution = $state<'480x300' | '640x400' | '800x500'>('640x400');
  let frameCount = $state<number>(48);
  let fps = $state<number>(20);
  let includeTarget = $state<boolean>(true);

  let exporting = $state(false);
  let progressPct = $state(0);
  let progressLabel = $state('');
  let abortCtrl: AbortController | null = null;
  let dialogEl: HTMLDivElement | undefined = $state();

  const durationSec = $derived((frameCount / fps).toFixed(1));

  function parseResolution(res: string): [number, number] {
    const [w, h] = res.split('x').map(Number);
    return [w || 640, h || 400];
  }

  function handleCancelOrClose() {
    if (exporting && abortCtrl) {
      abortCtrl.abort();
      abortCtrl = null;
      exporting = false;
      progressLabel = 'Cancelled';
      return;
    }
    onClose();
  }

  function handleKeydown(e: KeyboardEvent) {
    if (!open) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      handleCancelOrClose();
    }
  }

  $effect(() => {
    if (open && dialogEl) {
      // Focus the dialog container on open for keyboard accessibility
      dialogEl.focus();
    }
  });

  onDestroy(() => {
    abortCtrl?.abort();
  });

  async function handleExport() {
    if (exporting) return;
    exporting = true;
    progressPct = 0;
    progressLabel = 'Preparing…';
    abortCtrl = new AbortController();

    try {
      const [width, height] = parseResolution(resolution);
      const { exportAnimatedGif } = await import('../io/gifExporter.js');
      const blob = await exportAnimatedGif({
        mechanism: studio.mechanism,
        sweep: studio.sweep,
        footprint: studio.diagnostics.footprint,
        locks: studio.locks,
        unit: studio.unit,
        theme: studio.theme,
        width,
        height,
        frameCount,
        fps,
        showJointPaths: studio.showJointPaths,
        showFootprint: studio.showFootprint,
        tickIntervalDeg: studio.tickIntervalDeg,
        includeTargetOverlay: includeTarget && Boolean(inverse.target),
        target: inverse.target,
        resampledTarget: inverse.resampledTarget,
        signal: abortCtrl.signal,
        onProgress: (done, total, phase) => {
          if (phase === 'render') {
            progressPct = Math.round((done / total) * 85);
            progressLabel = `Rendering frame ${done}/${total}…`;
          } else {
            progressPct = 92;
            progressLabel = 'Encoding GIF89a…';
          }
        },
      });

      progressPct = 100;
      downloadBlob(`${filename}.gif`, blob);
      studio.showNotice(
        `Exported animated GIF (${(blob.size / 1024).toFixed(0)} kB, ${frameCount} frames)`,
        'success',
      );
      exporting = false;
      abortCtrl = null;
      onClose();
    } catch (err) {
      exporting = false;
      abortCtrl = null;
      if (err instanceof DOMException && err.name === 'AbortError') {
        studio.showNotice('GIF export cancelled', 'info');
      } else {
        studio.showNotice(
          `GIF export failed: ${err instanceof Error ? err.message : 'unknown error'}`,
          'error',
        );
      }
    }
  }
</script>

<svelte:window onkeydown={handleKeydown} />

{#if open}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="modal-backdrop"
    onclick={(e) => {
      if (e.target === e.currentTarget && !exporting) onClose();
    }}
  >
    <div
      bind:this={dialogEl}
      id="gif-export-dialog"
      class="modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="gif-dialog-title"
      tabindex="-1"
    >
      <div class="modal-header">
        <h2 id="gif-dialog-title">Export Animated GIF</h2>
        <button
          type="button"
          class="btn-icon close-btn"
          aria-label="Close GIF export dialog"
          disabled={exporting}
          onclick={onClose}
        >
          ×
        </button>
      </div>

      <div class="modal-body">
        <label class="field">
          <span>Resolution</span>
          <select id="gif-resolution" bind:value={resolution} disabled={exporting}>
            <option value="480x300">480 × 300 (Compact)</option>
            <option value="640x400">640 × 400 (Standard)</option>
            <option value="800x500">800 × 500 (High)</option>
          </select>
        </label>

        <div class="field-row">
          <label class="field">
            <span>Frames (360° cycle)</span>
            <select id="gif-frames" bind:value={frameCount} disabled={exporting}>
              <option value={12}>12 frames (fast)</option>
              <option value={24}>24 frames</option>
              <option value={48}>48 frames (smooth)</option>
              <option value={72}>72 frames (fine)</option>
            </select>
          </label>

          <label class="field">
            <span>Frame rate</span>
            <select id="gif-fps" bind:value={fps} disabled={exporting}>
              <option value={12}>12 fps</option>
              <option value={20}>20 fps</option>
              <option value={30}>30 fps</option>
            </select>
          </label>
        </div>

        <p class="hint mono">Cycle duration: {durationSec} s · Infinite loop · GIF89a</p>

        {#if inverse.target}
          <label class="check-row">
            <input type="checkbox" bind:checked={includeTarget} disabled={exporting} />
            <span>Include target curve overlay</span>
          </label>
        {/if}

        {#if exporting}
          <div class="progress-wrap" role="status" aria-live="polite">
            <div class="progress-bar">
              <div class="progress-fill" style="width: {progressPct}%"></div>
            </div>
            <span class="progress-text mono">{progressLabel} ({progressPct}%)</span>
          </div>
        {/if}
      </div>

      <div class="modal-footer">
        <button type="button" id="gif-btn-cancel" onclick={handleCancelOrClose}>
          {exporting ? 'Abort' : 'Cancel'}
        </button>
        <button
          type="button"
          id="gif-btn-export"
          class="btn-primary"
          disabled={exporting}
          onclick={handleExport}
        >
          {exporting ? 'Exporting…' : 'Export .gif'}
        </button>
      </div>
    </div>
  </div>
{/if}

<style>
  .modal-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(15, 23, 42, 0.5);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 80;
    padding: 16px;
  }

  .modal {
    width: 100%;
    max-width: 380px;
    background: var(--bg-surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-md);
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .modal:focus {
    outline: none;
  }

  .modal-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 12px 14px;
    border-bottom: 1px solid var(--border);
  }

  .modal-header h2 {
    margin: 0;
    font-size: 14px;
    font-weight: 600;
  }

  .close-btn {
    border: none;
    background: transparent;
    font-size: 16px;
    line-height: 1;
  }

  .modal-body {
    padding: 14px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .field-row {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 12px;
    color: var(--text-secondary);
  }

  .field select {
    height: 30px;
    padding: 0 8px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-surface);
    color: var(--text-primary);
    font-size: 12px;
  }

  .hint {
    margin: 0;
    font-size: 11px;
    color: var(--text-muted);
  }

  .check-row {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 12px;
    color: var(--text-primary);
  }

  .progress-wrap {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .progress-bar {
    height: 6px;
    border-radius: 999px;
    background: var(--bg-surface-subtle);
    border: 1px solid var(--border);
    overflow: hidden;
  }

  .progress-fill {
    height: 100%;
    background: var(--accent);
    transition: width 120ms ease;
  }

  .progress-text {
    font-size: 11px;
    color: var(--text-secondary);
  }

  .modal-footer {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    padding: 10px 14px;
    border-top: 1px solid var(--border);
    background: var(--bg-surface-subtle);
  }
</style>
