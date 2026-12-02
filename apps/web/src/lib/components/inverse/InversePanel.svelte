<script lang="ts">
  import { inverse } from '../../state/inverse.svelte.js';
  import TargetTab from './TargetTab.svelte';
  import ConstraintsTab from './ConstraintsTab.svelte';
  import RunTab from './RunTab.svelte';
  import ResultsTab from './ResultsTab.svelte';

  const tabs = ['target', 'constraints', 'run', 'results'] as const;
  type InvTab = (typeof tabs)[number];

  const tabIdMap: Record<InvTab, string> = {
    target: 'inv-tab-target',
    constraints: 'inv-tab-constraints',
    run: 'inv-tab-run',
    results: 'inv-tab-results',
  };

  function handleTabKeydown(e: KeyboardEvent) {
    const idx = tabs.indexOf(inverse.activeTab);
    let nextIdx = -1;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = tabs.length - 1;
    if (nextIdx === -1) return;

    e.preventDefault();
    e.stopPropagation();
    const nextTab = tabs[nextIdx]!;
    inverse.activeTab = nextTab;
    document.getElementById(tabIdMap[nextTab])?.focus();
  }
</script>

<div
  class="inv-tabs"
  role="tablist"
  aria-label="Inverse synthesis tabs"
  tabindex="-1"
  onkeydown={handleTabKeydown}
>
  <button
    type="button"
    role="tab"
    id="inv-tab-target"
    aria-selected={inverse.activeTab === 'target'}
    aria-controls="inv-tabpanel"
    tabindex={inverse.activeTab === 'target' ? 0 : -1}
    class:active={inverse.activeTab === 'target'}
    onclick={() => (inverse.activeTab = 'target')}
  >
    Target
  </button>
  <button
    type="button"
    role="tab"
    id="inv-tab-constraints"
    aria-selected={inverse.activeTab === 'constraints'}
    aria-controls="inv-tabpanel"
    tabindex={inverse.activeTab === 'constraints' ? 0 : -1}
    class:active={inverse.activeTab === 'constraints'}
    onclick={() => (inverse.activeTab = 'constraints')}
  >
    Limits
    {#if inverse.constraintWarnings.length > 0}
      <span class="tab-dot" title="Constraint warning" aria-hidden="true"></span>
    {/if}
  </button>
  <button
    type="button"
    role="tab"
    id="inv-tab-run"
    aria-selected={inverse.activeTab === 'run'}
    aria-controls="inv-tabpanel"
    tabindex={inverse.activeTab === 'run' ? 0 : -1}
    class:active={inverse.activeTab === 'run'}
    onclick={() => (inverse.activeTab = 'run')}
  >
    Run
  </button>
  <button
    type="button"
    role="tab"
    id="inv-tab-results"
    aria-selected={inverse.activeTab === 'results'}
    aria-controls="inv-tabpanel"
    tabindex={inverse.activeTab === 'results' ? 0 : -1}
    class:active={inverse.activeTab === 'results'}
    onclick={() => (inverse.activeTab = 'results')}
  >
    Results
    {#if inverse.candidates.length > 0}
      <span class="count">{inverse.candidates.length}</span>
    {/if}
  </button>
</div>

<div
  id="inv-tabpanel"
  class="panel-scroll"
  role="tabpanel"
  aria-labelledby={tabIdMap[inverse.activeTab]}
  tabindex="0"
>
  {#if inverse.activeTab === 'target'}
    <TargetTab />
  {:else if inverse.activeTab === 'constraints'}
    <ConstraintsTab />
  {:else if inverse.activeTab === 'run'}
    <RunTab />
  {:else}
    <ResultsTab />
  {/if}
</div>

<style>
  .inv-tabs {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    border-bottom: 1px solid var(--border);
    background: var(--bg-surface-subtle);
  }

  .inv-tabs button {
    border: none;
    border-radius: 0;
    border-bottom: 2px solid transparent;
    background: transparent;
    padding: 10px 4px;
    font-size: 11px;
    font-weight: 600;
    color: var(--text-secondary);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
  }

  .inv-tabs button.active {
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

  .count {
    font-size: 10px;
    padding: 0 4px;
    border-radius: 999px;
    background: var(--accent);
    color: #fff;
  }
</style>
