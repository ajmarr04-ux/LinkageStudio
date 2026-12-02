<script lang="ts">
  import { mmToDisplay, parseLengthExpression, type Unit } from '@linkage-studio/core';

  interface Props {
    valueMm: number;
    unit: Unit;
    id?: string;
    ariaLabel: string;
    disabled?: boolean;
    minMm?: number;
    onCommit: (nextMm: number) => void;
  }

  let { valueMm, unit, id, ariaLabel, disabled = false, minMm, onCommit }: Props = $props();

  let editing = $state(false);
  let draft = $state('');
  let invalid = $state(false);

  const formatted = $derived(
    mmToDisplay(valueMm, unit).toFixed(unit === 'in' ? 3 : 2).replace(/\.?0+$/, '') || '0',
  );

  function handleFocus(e: FocusEvent) {
    editing = true;
    draft = formatted;
    invalid = false;
    (e.currentTarget as HTMLInputElement).select();
  }

  function commitDraft() {
    if (!editing) return;
    const parsed = parseLengthExpression(draft, unit);
    if (parsed !== null && (minMm === undefined || parsed >= minMm)) {
      invalid = false;
      onCommit(parsed);
    } else {
      invalid = true;
    }
    editing = false;
  }

  function handleKeydown(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      e.preventDefault();
      commitDraft();
      (e.currentTarget as HTMLInputElement).blur();
    } else if (e.key === 'Escape') {
      editing = false;
      invalid = false;
      (e.currentTarget as HTMLInputElement).blur();
    }
  }
</script>

<input
  {id}
  type="text"
  class="num-input mono"
  class:invalid
  aria-label={ariaLabel}
  {disabled}
  value={editing ? draft : formatted}
  onfocus={handleFocus}
  oninput={(e) => (draft = (e.currentTarget as HTMLInputElement).value)}
  onblur={commitDraft}
  onkeydown={handleKeydown}
  title="Supports expressions (e.g. 120/2+5) and unit suffixes (e.g. 3in)"
/>

<style>
  .num-input {
    width: 74px;
    height: 24px;
    padding: 0 6px;
    text-align: right;
    font-size: 12px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-surface);
  }

  .num-input:disabled {
    background: var(--bg-surface-subtle);
    color: var(--text-muted);
  }

  .num-input.invalid {
    border-color: var(--danger);
    background: var(--danger-soft);
  }
</style>
