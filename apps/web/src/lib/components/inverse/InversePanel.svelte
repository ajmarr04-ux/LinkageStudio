<script lang="ts">
  import { inverse } from '../../state/inverse.svelte.js';
  import TargetTab from './TargetTab.svelte';
  import ConstraintsTab from './ConstraintsTab.svelte';
  import RunTab from './RunTab.svelte';
  import ResultsTab from './ResultsTab.svelte';
</script>

<div class="inv-tabs" role="tablist" aria-label="Inverse synthesis tabs">
  <button
    type="button"
    role="tab"
    id="inv-tab-target"
    aria-selected={inverse.activeTab === 'target'}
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
    class:active={inverse.activeTab === 'constraints'}
    onclick={() => (inverse.activeTab = 'constraints')}
  >
    Limits
    {#if inverse.constraintWarnings.length > 0}
      <span class="tab-dot" title="Constraint warning"></span>
    {/if}
  </button>
  <button
    type="button"
    role="tab"
    id="inv-tab-run"
    aria-selected={inverse.activeTab === 'run'}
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
    class:active={inverse.activeTab === 'results'}
    onclick={() => (inverse.activeTab = 'results')}
  >
    Results
    {#if inverse.candidates.length > 0}
      <span class="count">{inverse.candidates.length}</span>
    {/if}
  </button>
</div>

<div class="panel-scroll" role="tabpanel">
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
