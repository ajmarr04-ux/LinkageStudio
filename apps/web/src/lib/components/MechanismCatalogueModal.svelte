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
                  <div class="cat-pills">
                    <span class="speed-pill speed-{entry.speedTier}">
                      {entry.speedTier === 'fast' ? 'Fast' : entry.speedTier === 'medium' ? 'Med' : 'Slow ~5×'}
                    </span>
                    <span
                      class="solve-pill"
                      class:iterative={entry.solveClass === 'iterative'}
                    >
                      {entry.solveClass}
                    </span>
                  </div>
                </div>
                <div class="cat-schematic">
                  <MechanismSchematic type={entry.type} />
                </div>
                <p class="cat-desc">{entry.description}</p>
                <div class="cat-guidance">
                  <div class="guide-row">
                    <span class="guide-label good">Good at</span>
                    <ul>
                      {#each entry.bestFor as b (b)}
                        <li>{b}</li>
                      {/each}
                    </ul>
                  </div>
                  <div class="guide-row">
                    <span class="guide-label limit">Limits</span>
                    <ul>
                      {#each entry.limitations as l (l)}
                        <li>{l}</li>
                      {/each}
                    </ul>
                  </div>
                </div>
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
    width: min(1040px, 95vw);
    max-height: 88vh;
    background: var(--bg-panel);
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
    background: var(--bg-surface);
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
    font-size: 11.5px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--text-secondary);
    padding: 4px 8px;
    border-radius: var(--radius-sm);
    background: var(--bg-section-tint);
  }

  .cat-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(290px, 1fr));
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
    box-shadow: var(--shadow-sm);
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

  .cat-pills {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }

  .speed-pill {
    font-size: 9.5px;
    font-weight: 700;
    padding: 2px 6px;
    border-radius: 999px;
    white-space: nowrap;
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
    background: var(--warning-soft);
    color: var(--warning);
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

  .cat-guidance {
    display: flex;
    flex-direction: column;
    gap: 5px;
    margin-top: 2px;
    padding: 7px 8px;
    border-radius: var(--radius-sm);
    background: var(--bg-surface-subtle);
    border: 1px solid var(--border);
    font-size: 10.5px;
    line-height: 1.35;
  }

  .guide-row ul {
    margin: 2px 0 0 14px;
    padding: 0;
    color: var(--text-secondary);
  }

  .guide-row li {
    margin-bottom: 1.5px;
  }

  .guide-label {
    font-size: 10px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.03em;
  }

  .guide-label.good {
    color: var(--success);
  }

  .guide-label.limit {
    color: var(--warning);
  }
</style>
