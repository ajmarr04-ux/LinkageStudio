<script lang="ts">
  import { studio } from '../state/studio.svelte.js';
  import {
    MAX_NAMED_SAVES,
    deleteNamedSave,
    listNamedSaves,
    putNamedSave,
    type NamedSave,
  } from '../io/storage.js';

  let open = $state(false);
  let menuEl: HTMLDivElement | undefined = $state();
  let triggerEl: HTMLButtonElement | undefined = $state();
  let saveName = $state('');
  let saves = $state<NamedSave[]>([]);

  function refreshSaves() {
    const res = listNamedSaves();
    if (!res.ok && res.error) {
      studio.showNotice(`Storage error: ${res.error}`, 'warning');
    }
    saves = res.value ?? [];
  }

  function closePopover(restoreFocus = false) {
    open = false;
    if (restoreFocus) {
      triggerEl?.focus();
    }
  }

  function toggleOpen() {
    open = !open;
    if (open) {
      refreshSaves();
    }
  }

  function handleSave(e: Event) {
    e.preventDefault();
    const res = putNamedSave(saveName, studio.toSessionDocument());
    if (!res.ok) {
      studio.showNotice(res.error ?? 'Could not save session', 'error');
      return;
    }
    saves = res.value ?? [];
    studio.showNotice(`Saved "${saveName.trim()}"`, 'success');
    saveName = '';
  }

  function handleLoad(item: NamedSave) {
    studio.loadSession(item.doc);
    studio.showNotice(`Loaded "${item.name}"`, 'info');
    closePopover();
  }

  function handleDelete(item: NamedSave) {
    const res = deleteNamedSave(item.id);
    if (!res.ok) {
      studio.showNotice(res.error ?? 'Could not delete save', 'error');
      return;
    }
    saves = res.value ?? [];
  }

  function handleWindowClick(e: MouseEvent) {
    if (open && menuEl && !menuEl.contains(e.target as Node)) {
      closePopover();
    }
  }

  function handlePopoverKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closePopover(true);
    }
  }
</script>

<svelte:window onclick={handleWindowClick} />

<div class="menu-wrap" bind:this={menuEl}>
  <button
    bind:this={triggerEl}
    type="button"
    id="btn-saves-menu"
    class="btn-top"
    aria-haspopup="dialog"
    aria-expanded={open}
    onclick={toggleOpen}
    title="Named browser saves (up to 20)"
  >
    Saves
  </button>

  {#if open}
    <div
      class="popover"
      role="dialog"
      aria-label="Saved linkages"
      tabindex="-1"
      onkeydown={handlePopoverKeydown}
    >
      <div class="pop-header">
        <strong>Saved Linkages</strong>
        <span class="count mono">{saves.length}/{MAX_NAMED_SAVES}</span>
      </div>

      <form class="save-form" onsubmit={handleSave}>
        <input
          id="input-save-name"
          type="text"
          aria-label="Save name"
          placeholder="Name current linkage…"
          maxlength="48"
          bind:value={saveName}
        />
        <button type="submit" id="btn-save-confirm" class="btn-primary" disabled={!saveName.trim()}>
          Save
        </button>
      </form>

      {#if saves.length === 0}
        <p class="empty">No named saves yet. Your current workspace is autosaved automatically.</p>
      {:else}
        <ul class="save-list">
          {#each saves as item (item.id)}
            <li>
              <button type="button" class="load-btn" onclick={() => handleLoad(item)}>
                <span class="save-title">{item.name}</span>
                <span class="save-meta mono">{item.doc.mechanism.type}</span>
              </button>
              <button
                type="button"
                class="del-btn"
                onclick={() => handleDelete(item)}
                title="Delete save"
                aria-label={`Delete ${item.name}`}
              >
                ×
              </button>
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  {/if}
</div>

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

  .popover {
    position: absolute;
    top: calc(100% + 6px);
    right: 0;
    width: 270px;
    background: var(--bg-surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-md);
    padding: 10px;
    z-index: 40;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .pop-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 12px;
  }

  .count {
    font-size: 11px;
    color: var(--text-muted);
  }

  .save-form {
    display: flex;
    gap: 5px;
  }

  .save-form input {
    flex: 1;
    min-width: 0;
    height: 26px;
    padding: 0 8px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-surface);
    font-size: 12px;
  }

  .save-form button {
    height: 26px;
    padding: 0 10px;
    font-size: 12px;
  }

  .empty {
    margin: 0;
    font-size: 11px;
    color: var(--text-muted);
  }

  .save-list {
    list-style: none;
    margin: 0;
    padding: 0;
    max-height: 220px;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .save-list li {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .load-btn {
    flex: 1;
    min-width: 0;
    border: none;
    background: var(--bg-surface-subtle);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding: 5px 8px;
    font-size: 12px;
    text-align: left;
  }

  .load-btn:hover {
    background: var(--bg-hover);
  }

  .save-title {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .save-meta {
    font-size: 10px;
    color: var(--text-muted);
    flex-shrink: 0;
  }

  .del-btn {
    width: 24px;
    height: 24px;
    padding: 0;
    border: none;
    background: transparent;
    color: var(--text-muted);
    font-size: 14px;
    line-height: 1;
  }

  .del-btn:hover {
    color: var(--danger);
    background: var(--danger-soft);
  }
</style>
