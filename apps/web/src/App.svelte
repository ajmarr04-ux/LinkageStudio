<script lang="ts">
  import { onMount } from 'svelte';
  import { studio } from './lib/state/studio.svelte.js';
  import { inverse } from './lib/state/inverse.svelte.js';
  import { parseSessionFromHash } from './lib/io/shareLink.js';
  import { loadAutosave, saveAutosave } from './lib/io/storage.js';
  import { loadWorkedExample } from './lib/io/examples.js';
  import { initOfflineSupport } from './lib/io/offline.js';
  import TopBar from './lib/components/TopBar.svelte';
  import LinkageCanvas from './lib/components/LinkageCanvas.svelte';
  import ParametersPanel from './lib/components/ParametersPanel.svelte';
  import DiagnosticsPanel from './lib/components/DiagnosticsPanel.svelte';
  import InversePanel from './lib/components/inverse/InversePanel.svelte';
  import CrankStrip from './lib/components/CrankStrip.svelte';

  let hydrated = $state(false);
  let storageErrorShown = false;
  let isOffline = $state(false);
  let updateAvailable = $state(false);
  let applyUpdateFn: (() => void) | null = null;

  const forwardTargetError = $derived.by(() => {
    if (studio.mode !== 'forward' || !studio.showTargetReference || !inverse.target) {
      return null;
    }
    return inverse.evaluateForwardReferenceMechanism(studio.mechanism);
  });

  // Sync theme attribute on root element
  $effect(() => {
    document.documentElement.setAttribute('data-theme', studio.theme);
  });

  // Debounced autosave to localStorage on every mechanism, unit, loads, rpm, physical, target, or constraint change
  $effect(() => {
    void studio.mechanism;
    void studio.unit;
    void studio.loads;
    void studio.rpm;
    void studio.physical;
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
      studio.advancePlayback(dt);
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

  function hydrateFromExampleQuery(): boolean {
    const params = new URLSearchParams(window.location.search);
    const exId = params.get('example');
    if (!exId) return false;
    const title = loadWorkedExample(exId);
    if (!title) return false;
    studio.showNotice(`Loaded worked example: ${title}`, 'info', 4000);
    return true;
  }

  const FORWARD_TABS = ['parameters', 'diagnostics', 'analysis', 'physical'] as const;

  function handleForwardTabKeydown(e: KeyboardEvent) {
    if (
      e.key !== 'ArrowLeft' &&
      e.key !== 'ArrowRight' &&
      e.key !== 'Home' &&
      e.key !== 'End'
    ) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    const idx = FORWARD_TABS.indexOf(studio.activeTab);
    const nextTab =
      e.key === 'Home'
        ? FORWARD_TABS[0]
        : e.key === 'End'
          ? FORWARD_TABS[FORWARD_TABS.length - 1]!
          : e.key === 'ArrowRight'
            ? FORWARD_TABS[(idx + 1) % FORWARD_TABS.length]!
            : FORWARD_TABS[(idx - 1 + FORWARD_TABS.length) % FORWARD_TABS.length]!;
    studio.activeTab = nextTab;
    document.getElementById(`tab-${nextTab}`)?.focus();
  }

  onMount(() => {
    // 1. Hydrate from share link (#s=...), worked example (?example=...), or autosave
    void (async () => {
      const fromHash = await hydrateFromHash();
      if (!fromHash) {
        const fromExample = hydrateFromExampleQuery();
        if (!fromExample) {
          const auto = loadAutosave();
          if (auto.ok && auto.value) {
            studio.loadSession(auto.value, false);
          } else if (!auto.ok && auto.error) {
            studio.showNotice(`Could not restore autosave: ${auto.error}`, 'warning');
          }
        }
      }
      hydrated = true;
    })();

    const onHashChange = () => {
      void hydrateFromHash();
    };
    window.addEventListener('hashchange', onHashChange);

    // 2. Service Worker & offline status
    const cleanupOffline = initOfflineSupport({
      onOfflineChange: (offline) => {
        isOffline = offline;
      },
      onOfflineReady: () => {
        studio.showNotice('Ready for offline use', 'info', 3000);
      },
      onUpdateAvailable: (apply) => {
        updateAvailable = true;
        applyUpdateFn = apply;
        studio.showNotice('New version available — click Update in the top bar', 'info', 6000);
      },
    });

    // 3. Global keyboard shortcuts (Space, Left/Right, Ctrl+Z/Shift+Z, F, G, 1/2)
    function handleKeydown(e: KeyboardEvent) {
      if (e.defaultPrevented) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      const isEditingText = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        if (isEditingText && (e.target as HTMLInputElement).type === 'text') return;
        e.preventDefault();
        if (studio.mode === 'inverse') {
          if (e.shiftKey) inverse.redo();
          else inverse.undo();
        } else {
          if (e.shiftKey) studio.redo();
          else studio.undo();
        }
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        if (isEditingText && (e.target as HTMLInputElement).type === 'text') return;
        e.preventDefault();
        if (studio.mode === 'inverse') inverse.redo();
        else studio.redo();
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
      cleanupOffline();
      window.removeEventListener('hashchange', onHashChange);
      window.removeEventListener('keydown', handleKeydown);
    };
  });
</script>

<a class="skip-link" href="#main-workspace">Skip to workspace</a>

<div class="studio-shell">
  <TopBar
    {isOffline}
    {updateAvailable}
    onApplyUpdate={() => applyUpdateFn?.()}
  />

  <div class="canvas-column">
    <LinkageCanvas />
    {#if studio.mode === 'forward' && studio.showPlotPanel}
      {#await import('./lib/components/AnalysisPlotPanel.svelte') then { default: AnalysisPlotPanel }}
        <AnalysisPlotPanel />
      {/await}
    {/if}
  </div>

  <aside class="right-panel" aria-label={studio.mode === 'forward' ? 'Mechanism inspector' : 'Inverse synthesis panel'}>
    {#if studio.mode === 'forward'}
      <div
        class="panel-tabs"
        role="tablist"
        aria-label="Forward inspector tabs"
        tabindex="-1"
        onkeydown={handleForwardTabKeydown}
      >
        <button
          type="button"
          role="tab"
          id="tab-parameters"
          aria-selected={studio.activeTab === 'parameters'}
          aria-controls="forward-tabpanel"
          tabindex={studio.activeTab === 'parameters' ? 0 : -1}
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
          aria-controls="forward-tabpanel"
          tabindex={studio.activeTab === 'diagnostics' ? 0 : -1}
          class:active={studio.activeTab === 'diagnostics'}
          onclick={() => (studio.activeTab = 'diagnostics')}
        >
          Diagnostics
          {#if studio.diagnostics.transmissionAngle.warning || !studio.diagnostics.fullRotation}
            <span class="tab-dot" title="Diagnostic attention item" aria-hidden="true"></span>
          {/if}
        </button>
        <button
          type="button"
          role="tab"
          id="tab-analysis"
          aria-selected={studio.activeTab === 'analysis'}
          aria-controls="forward-tabpanel"
          tabindex={studio.activeTab === 'analysis' ? 0 : -1}
          class:active={studio.activeTab === 'analysis'}
          onclick={() => (studio.activeTab = 'analysis')}
        >
          Analysis
        </button>
        <button
          type="button"
          role="tab"
          id="tab-physical"
          aria-selected={studio.activeTab === 'physical'}
          aria-controls="forward-tabpanel"
          tabindex={studio.activeTab === 'physical' ? 0 : -1}
          class:active={studio.activeTab === 'physical'}
          onclick={() => (studio.activeTab = 'physical')}
        >
          Physical
          {#if studio.physicalReport && (studio.physicalReport.hasInterference || studio.physicalReport.clearanceWarning)}
            <span class="tab-dot" title="Physical interference or clearance warning" aria-hidden="true"></span>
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

      <div
        id="forward-tabpanel"
        class="panel-scroll"
        role="tabpanel"
        aria-labelledby={`tab-${studio.activeTab}`}
        tabindex="0"
      >
        {#if studio.activeTab === 'parameters'}
          <ParametersPanel />
        {:else if studio.activeTab === 'diagnostics'}
          <DiagnosticsPanel />
        {:else if studio.activeTab === 'analysis'}
          {#await import('./lib/components/AnalysisPanel.svelte') then { default: AnalysisPanel }}
            <AnalysisPanel />
          {/await}
        {:else}
          {#await import('./lib/components/PhysicalPanel.svelte') then { default: PhysicalPanel }}
            <PhysicalPanel />
          {/await}
        {/if}
      </div>
    {:else}
      <InversePanel />
    {/if}
  </aside>

  <CrankStrip />

  {#if studio.catalogueOpen}
    {#await import('./lib/components/MechanismCatalogueModal.svelte') then { default: MechanismCatalogueModal }}
      <MechanismCatalogueModal />
    {/await}
  {/if}

  {#if studio.customBuilderOpen}
    {#await import('./lib/components/CustomBuilderPanel.svelte') then { default: CustomBuilderPanel }}
      <CustomBuilderPanel />
    {/await}
  {/if}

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
    grid-template-columns: 1fr 1fr 1fr;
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
    background: var(--toast-success-bg);
    color: var(--toast-success-fg);
  }

  .toast-warning {
    background: var(--toast-warning-bg);
    color: var(--toast-warning-fg);
  }

  .toast-error {
    background: var(--toast-error-bg);
    color: var(--toast-error-fg);
  }
</style>
