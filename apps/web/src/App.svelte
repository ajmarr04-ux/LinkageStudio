<script lang="ts">
  import { onMount } from 'svelte';
  import { TWO_PI } from '@linkage-studio/core';
  import { studio } from './lib/state/studio.svelte.js';
  import { inverse } from './lib/state/inverse.svelte.js';
  import { parseSessionFromHash } from './lib/io/shareLink.js';
  import { loadAutosave, saveAutosave } from './lib/io/storage.js';
  import TopBar from './lib/components/TopBar.svelte';
  import LinkageCanvas from './lib/components/LinkageCanvas.svelte';
  import ParametersPanel from './lib/components/ParametersPanel.svelte';
  import DiagnosticsPanel from './lib/components/DiagnosticsPanel.svelte';
  import InversePanel from './lib/components/inverse/InversePanel.svelte';
  import CrankStrip from './lib/components/CrankStrip.svelte';

  let hydrated = $state(false);
  let storageErrorShown = false;

  const forwardTargetError = $derived.by(() => {
    if (
      studio.mode !== 'forward' ||
      !studio.showTargetReference ||
      studio.mechanism.type !== 'fourbar' ||
      !inverse.target
    ) {
      return null;
    }
    return inverse.evaluateForwardReference(studio.mechanism.params);
  });

  // Sync theme attribute on root element
  $effect(() => {
    document.documentElement.setAttribute('data-theme', studio.theme);
  });

  // Debounced autosave to localStorage on every mechanism, unit, target, or constraint change
  $effect(() => {
    void studio.mechanism;
    void studio.unit;
    void inverse.target;
    void inverse.constraints;
    if (!hydrated) return;

    const timer = setTimeout(() => {
      const res = saveAutosave(studio.toSessionDocument());
      if (!res.ok && !storageErrorShown) {
        storageErrorShown = true;
        studio.showNotice(
          `Autosave unavailable: ${res.error ?? 'storage quota or privacy restriction'}`,
          'warning',
          5000,
        );
      }
    }, 300);

    return () => clearTimeout(timer);
  });

  // Animation loop when playing
  $effect(() => {
    if (!studio.playing) return;
    let rafId = 0;
    let lastTime = performance.now();

    function tick(now: number) {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;
      const radPerSec = (studio.rpm / 60) * TWO_PI;
      studio.setThetaRad(studio.theta + radPerSec * dt);
      rafId = requestAnimationFrame(tick);
    }

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  });

  async function hydrateFromHash(): Promise<boolean> {
    if (!window.location.hash.startsWith('#s=')) return false;
    try {
      const doc = await parseSessionFromHash(window.location.hash);
      if (doc) {
        studio.loadSession(doc, false);
        studio.showNotice('Loaded linkage from share link', 'info');
        return true;
      }
    } catch (err) {
      studio.showNotice(
        `Invalid share link: ${err instanceof Error ? err.message : 'could not decode'}`,
        'error',
        5000,
      );
    }
    return false;
  }

  onMount(() => {
    // 1. Hydrate from share link (#s=...) or fallback to autosave
    void (async () => {
      const fromHash = await hydrateFromHash();
      if (!fromHash) {
        const auto = loadAutosave();
        if (auto.ok && auto.value) {
          studio.loadSession(auto.value, false);
        } else if (!auto.ok && auto.error) {
          studio.showNotice(`Could not restore autosave: ${auto.error}`, 'warning');
        }
      }
      hydrated = true;
    })();

    const onHashChange = () => {
      void hydrateFromHash();
    };
    window.addEventListener('hashchange', onHashChange);

    // 2. Global keyboard shortcuts (Space, Left/Right, Ctrl+Z/Shift+Z, F, G, 1/2)
    function handleKeydown(e: KeyboardEvent) {
      const tag = (e.target as HTMLElement | null)?.tagName;
      const isEditingText = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        if (isEditingText && (e.target as HTMLInputElement).type === 'text') return;
        e.preventDefault();
        if (e.shiftKey) studio.redo();
        else studio.undo();
        return;
      }

      if (isEditingText) return;

      if (e.code === 'Space') {
        e.preventDefault();
        studio.togglePlay();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        studio.stepCrankDeg(-1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        studio.stepCrankDeg(1);
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        studio.requestFitView();
      } else if (e.key.toLowerCase() === 'g') {
        e.preventDefault();
        studio.gridSnap = !studio.gridSnap;
      } else if (e.key === '1') {
        e.preventDefault();
        studio.setMode('forward');
      } else if (e.key === '2') {
        e.preventDefault();
        studio.setMode('inverse');
      }
    }

    window.addEventListener('keydown', handleKeydown);
    return () => {
      window.removeEventListener('hashchange', onHashChange);
      window.removeEventListener('keydown', handleKeydown);
    };
  });
</script>

<div class="studio-shell">
  <TopBar />
  <LinkageCanvas />

  <aside class="right-panel" aria-label={studio.mode === 'forward' ? 'Mechanism inspector' : 'Inverse synthesis panel'}>
    {#if studio.mode === 'forward'}
      <div class="panel-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          id="tab-parameters"
          aria-selected={studio.activeTab === 'parameters'}
          class:active={studio.activeTab === 'parameters'}
          onclick={() => (studio.activeTab = 'parameters')}
        >
          Parameters
        </button>
        <button
          type="button"
          role="tab"
          id="tab-diagnostics"
          aria-selected={studio.activeTab === 'diagnostics'}
          class:active={studio.activeTab === 'diagnostics'}
          onclick={() => (studio.activeTab = 'diagnostics')}
        >
          Diagnostics
          {#if studio.diagnostics.transmissionAngle.warning || !studio.diagnostics.fullRotation}
            <span class="tab-dot" title="Diagnostic attention item"></span>
          {/if}
        </button>
      </div>

      {#if forwardTargetError}
        <div class="target-ref-bar" id="forward-target-error">
          <span>
            Target RMS: <strong>{forwardTargetError.rmsMm.toFixed(2)} mm</strong>
            ({forwardTargetError.rmsPercent.toFixed(2)}%) · Max {forwardTargetError.maxMm.toFixed(2)} mm
          </span>
          <button
            type="button"
            class="ref-hide-btn"
            onclick={() => (studio.showTargetReference = false)}
            title="Hide target overlay in Forward mode"
          >
            Hide
          </button>
        </div>
      {/if}

      <div class="panel-scroll" role="tabpanel">
        {#if studio.activeTab === 'parameters'}
          <ParametersPanel />
        {:else}
          <DiagnosticsPanel />
        {/if}
      </div>
    {:else}
      <InversePanel />
    {/if}
  </aside>

  <CrankStrip />

  {#if studio.notice}
    <div
      id="studio-toast"
      class="toast toast-{studio.notice.kind}"
      role="status"
      aria-live="polite"
    >
      {studio.notice.message}
    </div>
  {/if}
</div>

<style>
  .panel-tabs {
    display: grid;
    grid-template-columns: 1fr 1fr;
    border-bottom: 1px solid var(--border);
    background: var(--bg-surface-subtle);
  }

  .panel-tabs button {
    border: none;
    border-radius: 0;
    border-bottom: 2px solid transparent;
    background: transparent;
    padding: 10px 12px;
    font-size: 12px;
    font-weight: 600;
    color: var(--text-secondary);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
  }

  .panel-tabs button.active {
    background: var(--bg-surface);
    color: var(--text-primary);
    border-bottom-color: var(--accent);
  }

  .tab-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--warning);
  }

  .target-ref-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 12px;
    font-size: 11px;
    font-variant-numeric: tabular-nums;
    background: rgba(16, 185, 129, 0.1);
    border-bottom: 1px solid var(--border);
    color: var(--text-primary);
  }

  .ref-hide-btn {
    padding: 2px 6px;
    font-size: 10px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-surface);
    color: var(--text-secondary);
  }

  .toast {
    position: fixed;
    bottom: 68px;
    left: 50%;
    transform: translateX(-50%);
    padding: 7px 14px;
    border-radius: var(--radius-md);
    font-size: 12px;
    font-weight: 500;
    background: var(--text-primary);
    color: var(--bg-surface);
    box-shadow: var(--shadow-md);
    z-index: 60;
    pointer-events: none;
  }

  .toast-success {
    background: var(--success);
    color: #ffffff;
  }

  .toast-warning {
    background: var(--warning);
    color: #ffffff;
  }

  .toast-error {
    background: var(--danger);
    color: #ffffff;
  }
</style>
