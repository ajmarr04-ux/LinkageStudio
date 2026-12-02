<script lang="ts">
  import type { MechanismType } from '@linkage-studio/core';

  interface Props {
    type: MechanismType;
  }

  let { type }: Props = $props();
</script>

<div class="schematic-card" aria-label="Mechanism kinematic schematic">
  {#if type === 'fourbar'}
    <svg viewBox="0 0 220 82" width="100%" height="74" role="img" aria-label="4-bar schematic">
      <!-- Ground -->
      <line x1="34" y1="64" x2="178" y2="64" stroke="var(--text-muted)" stroke-dasharray="4 3" stroke-width="1.4" />
      <!-- Coupler triangle -->
      <polygon points="64,26 146,24 108,10" fill="var(--accent-soft)" stroke="var(--text-secondary)" stroke-width="1.3" />
      <!-- Links -->
      <line x1="34" y1="64" x2="64" y2="26" stroke="var(--accent)" stroke-width="2.4" stroke-linecap="round" />
      <line x1="64" y1="26" x2="146" y2="24" stroke="var(--text-primary)" stroke-width="2.2" stroke-linecap="round" />
      <line x1="178" y1="64" x2="146" y2="24" stroke="#0f766e" stroke-width="2.4" stroke-linecap="round" />
      <!-- Joints -->
      <circle cx="34" cy="64" r="3.5" fill="var(--bg-surface)" stroke="var(--text-primary)" stroke-width="1.5" />
      <circle cx="178" cy="64" r="3.5" fill="var(--bg-surface)" stroke="var(--text-primary)" stroke-width="1.5" />
      <circle cx="64" cy="26" r="3.5" fill="var(--bg-surface)" stroke="var(--text-primary)" stroke-width="1.5" />
      <circle cx="146" cy="24" r="3.5" fill="var(--bg-surface)" stroke="var(--text-primary)" stroke-width="1.5" />
      <circle cx="108" cy="10" r="3.5" fill="var(--curve-color)" />
      <!-- Labels -->
      <text x="26" y="77" class="lbl">O₂</text>
      <text x="172" y="77" class="lbl">O₄</text>
      <text x="53" y="22" class="lbl">A</text>
      <text x="150" y="21" class="lbl">B</text>
      <text x="115" y="13" class="lbl trace">P</text>
      <text x="38" y="45" class="dim">a</text>
      <text x="103" y="36" class="dim">b</text>
      <text x="167" y="45" class="dim">c</text>
    </svg>
  {:else if type === 'watt2'}
    <svg viewBox="0 0 240 86" width="100%" height="78" role="img" aria-label="Watt II 6-bar schematic">
      <!-- Ground O2-O4-O6 -->
      <line x1="22" y1="68" x2="108" y2="68" stroke="var(--text-muted)" stroke-dasharray="4 3" stroke-width="1.3" />
      <line x1="108" y1="68" x2="212" y2="66" stroke="var(--text-muted)" stroke-dasharray="4 3" stroke-width="1.3" />
      <!-- Ternary rocker O4-B-E -->
      <polygon points="108,68 92,26 132,38" fill="rgba(15,118,110,0.14)" stroke="#0f766e" stroke-width="1.3" />
      <!-- Coupler 2 triangle E-F-P -->
      <polygon points="132,38 192,26 164,11" fill="rgba(109,40,217,0.12)" stroke="#6d28d9" stroke-width="1.3" />
      <!-- Links -->
      <line x1="22" y1="68" x2="40" y2="30" stroke="var(--accent)" stroke-width="2.3" stroke-linecap="round" />
      <line x1="40" y1="30" x2="92" y2="26" stroke="var(--text-primary)" stroke-width="2.1" stroke-linecap="round" />
      <line x1="108" y1="68" x2="92" y2="26" stroke="#0f766e" stroke-width="2.3" stroke-linecap="round" />
      <line x1="132" y1="38" x2="192" y2="26" stroke="#6d28d9" stroke-width="2.1" stroke-linecap="round" />
      <line x1="212" y1="66" x2="192" y2="26" stroke="#b45309" stroke-width="2.3" stroke-linecap="round" />
      <!-- Joints -->
      {#each [[22, 68], [108, 68], [212, 66], [40, 30], [92, 26], [132, 38], [192, 26]] as [cx, cy], i (i)}
        <circle {cx} {cy} r="3.2" fill="var(--bg-surface)" stroke="var(--text-primary)" stroke-width="1.4" />
      {/each}
      <circle cx="164" cy="11" r="3.4" fill="var(--curve-color)" />
      <!-- Labels -->
      <text x="15" y="81" class="lbl">O₂</text>
      <text x="102" y="81" class="lbl">O₄</text>
      <text x="206" y="80" class="lbl">O₆</text>
      <text x="31" y="24" class="lbl">A</text>
      <text x="89" y="19" class="lbl">B</text>
      <text x="129" y="51" class="lbl">E</text>
      <text x="196" y="23" class="lbl">F</text>
      <text x="171" y="13" class="lbl trace">P</text>
      <text x="22" y="49" class="dim">a</text>
      <text x="64" y="22" class="dim">b</text>
      <text x="89" y="50" class="dim">c</text>
      <text x="160" y="41" class="dim">e</text>
      <text x="207" y="48" class="dim">f</text>
    </svg>
  {:else}
    <svg viewBox="0 0 240 86" width="100%" height="78" role="img" aria-label="Stephenson III 6-bar schematic">
      <!-- Ground O2-O4-O6 -->
      <line x1="22" y1="68" x2="112" y2="68" stroke="var(--text-muted)" stroke-dasharray="4 3" stroke-width="1.3" />
      <line x1="112" y1="68" x2="212" y2="64" stroke="var(--text-muted)" stroke-dasharray="4 3" stroke-width="1.3" />
      <!-- Ternary coupler A-B-C -->
      <polygon points="44,34 104,34 80,14" fill="var(--accent-soft)" stroke="var(--text-secondary)" stroke-width="1.3" />
      <!-- Coupler 2 triangle C-D-P -->
      <polygon points="80,14 186,28 142,10" fill="rgba(109,40,217,0.12)" stroke="#6d28d9" stroke-width="1.3" />
      <!-- Links -->
      <line x1="22" y1="68" x2="44" y2="34" stroke="var(--accent)" stroke-width="2.3" stroke-linecap="round" />
      <line x1="44" y1="34" x2="104" y2="34" stroke="var(--text-primary)" stroke-width="2.1" stroke-linecap="round" />
      <line x1="112" y1="68" x2="104" y2="34" stroke="#0f766e" stroke-width="2.3" stroke-linecap="round" />
      <line x1="80" y1="14" x2="186" y2="28" stroke="#6d28d9" stroke-width="2.1" stroke-linecap="round" />
      <line x1="212" y1="64" x2="186" y2="28" stroke="#b45309" stroke-width="2.3" stroke-linecap="round" />
      <!-- Joints -->
      {#each [[22, 68], [112, 68], [212, 64], [44, 34], [104, 34], [80, 14], [186, 28]] as [cx, cy], i (i)}
        <circle {cx} {cy} r="3.2" fill="var(--bg-surface)" stroke="var(--text-primary)" stroke-width="1.4" />
      {/each}
      <circle cx="142" cy="10" r="3.4" fill="var(--curve-color)" />
      <!-- Labels -->
      <text x="15" y="81" class="lbl">O₂</text>
      <text x="106" y="81" class="lbl">O₄</text>
      <text x="206" y="79" class="lbl">O₆</text>
      <text x="33" y="31" class="lbl">A</text>
      <text x="109" y="34" class="lbl">B</text>
      <text x="72" y="11" class="lbl">C</text>
      <text x="192" y="27" class="lbl">D</text>
      <text x="148" y="12" class="lbl trace">P</text>
      <text x="24" y="51" class="dim">a</text>
      <text x="72" y="45" class="dim">b</text>
      <text x="113" y="53" class="dim">c</text>
      <text x="132" y="33" class="dim">d₂</text>
      <text x="204" y="47" class="dim">f</text>
    </svg>
  {/if}
</div>

<style>
  .schematic-card {
    background: var(--bg-surface-subtle);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: 6px 8px;
  }

  .lbl {
    font-size: 9px;
    font-weight: 700;
    fill: var(--text-primary);
    font-family: var(--font-sans);
  }

  .lbl.trace {
    fill: var(--curve-color);
  }

  .dim {
    font-size: 8.5px;
    font-style: italic;
    fill: var(--text-muted);
    font-family: var(--font-mono);
  }
</style>
