<script lang="ts">
  import { MECHANISM_CATALOGUE, type MechanismType } from '@linkage-studio/core';
  import { studio } from '../state/studio.svelte.js';
  import MechanismSchematic from './MechanismSchematic.svelte';

  const GROUPS: Array<{ id: string; title: string; categories: string[] }> = [
    { id: 'fourbar', title: '4-Bar Revolute', categories: ['4-bar'] },
    { id: 'watt', title: 'Watt 6-Bar Chain (All Ground & Input Choices)', categories: ['watt'] },
    { id: 'stephenson', title: 'Stephenson 6-Bar Chain (All Ground & Input Choices)', categories: ['stephenson'] },
    { id: 'slider', title: 'Prismatic Sliders & Linear Actuators', categories: ['slider', 'actuator'] },
    { id: 'custom', title: 'Custom Graph Builder', categories: ['custom'] },
  ];

  function selectType(type: MechanismType) {
    studio.catalogueOpen = false;
    if (type === 'custom') {
      studio.customBuilderOpen = true;
      return;
    }
    studio.setMechanismType(type);
  }
</script>

<div
  class="modal-backdrop"
  id="mechanism-catalogue-modal"
  role="dialog"
  aria-modal="true"
  aria-label="Mechanism Catalogue"
  tabindex="-1"
  onclick={(e) => {
    if (e.target === e.currentTarget) studio.catalogueOpen = false;
  }}
  onkeydown={(e) => {
    if (e.key === 'Escape') studio.catalogueOpen = false;
  }}
>
  <div class="modal-sheet">
    <header class="modal-head">
      <div>
        <h2>Mechanism Catalogue</h2>
        <p class="convention-note">
          6-bar inversion labels follow the <strong>Norton / Erdman &amp; Sandor</strong> textbook convention.
        </p>
      </div>
      <button
        type="button"
        class="btn-close"
        aria-label="Close catalogue"
        onclick={() => (studio.catalogueOpen = false)}
      >
        ✕
      </button>
    </header>

    <div class="modal-body">
      {#each GROUPS as grp (grp.id)}
        {@const entries = MECHANISM_CATALOGUE.filter((e) => grp.categories.includes(e.category))}
        <section class="cat-group">
          <h3>{grp.title}</h3>
          <div class="cat-grid">
            {#each entries as entry (entry.type)}
              <button
                type="button"
                class="cat-card"
                class:active={studio.mechanism.type === entry.type}
                data-catalogue-type={entry.type}
                onclick={() => selectType(entry.type)}
              >
                <div class="cat-card-head">
                  <span class="cat-name">{entry.name}</span>
                  <span
                    class="solve-pill"
                    class:iterative={entry.solveClass === 'iterative'}
                  >
                    {entry.solveClass}
                  </span>
                </div>
                <div class="cat-schematic">
                  <MechanismSchematic type={entry.type} />
                </div>
                <p class="cat-desc">{entry.description}</p>
              </button>
            {/each}
          </div>
        </section>
      {/each}
    </div>
  </div>
</div>

<style>
  .modal-backdrop {
    position: fixed;
    inset: 0;
    z-index: 60;
    background: rgba(15, 23, 42, 0.55);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 20px;
  }

  .modal-sheet {
    width: min(980px, 95vw);
    max-height: 88vh;
    background: var(--bg-surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg, 12px);
    box-shadow: 0 20px 50px rgba(0, 0, 0, 0.25);
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  .modal-head {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    padding: 14px 18px;
    border-bottom: 1px solid var(--border);
  }

  .modal-head h2 {
    margin: 0;
    font-size: 16px;
    color: var(--text-primary);
  }

  .convention-note {
    margin: 3px 0 0;
    font-size: 11.5px;
    color: var(--text-muted);
  }

  .btn-close {
    border: 1px solid var(--border);
    background: var(--bg-surface-subtle);
    color: var(--text-primary);
    border-radius: var(--radius-sm);
    width: 28px;
    height: 28px;
    cursor: pointer;
  }

  .modal-body {
    overflow-y: auto;
    padding: 14px 18px 20px;
    display: flex;
    flex-direction: column;
    gap: 18px;
  }

  .cat-group h3 {
    margin: 0 0 8px;
    font-size: 12px;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--text-muted);
  }

  .cat-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
    gap: 10px;
  }

  .cat-card {
    text-align: left;
    padding: 10px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border);
    background: var(--bg-surface);
    color: var(--text-primary);
    cursor: pointer;
    display: flex;
    flex-direction: column;
    gap: 6px;
    transition: border-color 0.15s ease, box-shadow 0.15s ease;
  }

  .cat-card:hover,
  .cat-card.active {
    border-color: var(--accent);
    box-shadow: 0 0 0 2px var(--accent-soft);
  }

  .cat-card-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 6px;
  }

  .cat-name {
    font-size: 12.5px;
    font-weight: 700;
  }

  .solve-pill {
    font-size: 10px;
    font-weight: 600;
    padding: 2px 6px;
    border-radius: 999px;
    background: rgba(15, 118, 110, 0.14);
    color: #0f766e;
    white-space: nowrap;
  }

  .solve-pill.iterative {
    background: rgba(180, 83, 9, 0.16);
    color: #b45309;
  }

  .cat-schematic {
    pointer-events: none;
  }

  .cat-desc {
    margin: 0;
    font-size: 11px;
    color: var(--text-secondary);
    line-height: 1.35;
  }
</style>
