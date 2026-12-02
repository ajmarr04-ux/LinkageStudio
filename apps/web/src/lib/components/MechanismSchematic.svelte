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
  {:else if type === 'watt1'}
    <svg viewBox="0 0 240 86" width="100%" height="78" role="img" aria-label="Watt I 6-bar schematic">
      <line x1="28" y1="68" x2="118" y2="68" stroke="var(--text-muted)" stroke-dasharray="4 3" stroke-width="1.3" />
      <polygon points="48,30 106,30 82,12" fill="var(--accent-soft)" stroke="var(--text-secondary)" stroke-width="1.3" />
      <polygon points="118,68 106,30 144,48" fill="rgba(15,118,110,0.14)" stroke="#0f766e" stroke-width="1.3" />
      <polygon points="82,12 186,26 144,8" fill="rgba(109,40,217,0.12)" stroke="#6d28d9" stroke-width="1.3" />
      <line x1="28" y1="68" x2="48" y2="30" stroke="var(--accent)" stroke-width="2.3" stroke-linecap="round" />
      <line x1="48" y1="30" x2="106" y2="30" stroke="var(--text-primary)" stroke-width="2.1" stroke-linecap="round" />
      <line x1="118" y1="68" x2="106" y2="30" stroke="#0f766e" stroke-width="2.3" stroke-linecap="round" />
      <line x1="82" y1="12" x2="186" y2="26" stroke="#6d28d9" stroke-width="2.1" stroke-linecap="round" />
      <line x1="144" y1="48" x2="186" y2="26" stroke="#b45309" stroke-width="2.3" stroke-linecap="round" />
      {#each [[28, 68], [118, 68], [48, 30], [106, 30], [82, 12], [144, 48], [186, 26]] as [cx, cy], i (i)}
        <circle {cx} {cy} r="3.2" fill="var(--bg-surface)" stroke="var(--text-primary)" stroke-width="1.4" />
      {/each}
      <circle cx="144" cy="8" r="3.4" fill="var(--curve-color)" />
      <text x="20" y="81" class="lbl">O₂</text>
      <text x="112" y="81" class="lbl">O₄</text>
      <text x="38" y="25" class="lbl">A</text>
      <text x="109" y="26" class="lbl">B</text>
      <text x="74" y="10" class="lbl">C</text>
      <text x="148" y="55" class="lbl">E</text>
      <text x="192" y="26" class="lbl">F</text>
      <text x="150" y="10" class="lbl trace">P</text>
    </svg>
  {:else if type === 'sliderCrank'}
    <svg viewBox="0 0 220 82" width="100%" height="74" role="img" aria-label="Slider-crank schematic">
      <line x1="20" y1="54" x2="200" y2="54" stroke="var(--text-muted)" stroke-dasharray="5 3" stroke-width="1.4" />
      <polygon points="62,24 156,54 114,18" fill="var(--accent-soft)" stroke="var(--text-secondary)" stroke-width="1.2" />
      <line x1="36" y1="54" x2="62" y2="24" stroke="var(--accent)" stroke-width="2.4" stroke-linecap="round" />
      <line x1="62" y1="24" x2="156" y2="54" stroke="var(--text-primary)" stroke-width="2.2" stroke-linecap="round" />
      <rect x="144" y="45" width="24" height="18" rx="2" fill="var(--bg-surface)" stroke="#0f766e" stroke-width="2" />
      <circle cx="36" cy="54" r="3.5" fill="var(--bg-surface)" stroke="var(--text-primary)" stroke-width="1.5" />
      <circle cx="62" cy="24" r="3.5" fill="var(--bg-surface)" stroke="var(--text-primary)" stroke-width="1.5" />
      <circle cx="156" cy="54" r="3.2" fill="var(--bg-surface)" stroke="var(--text-primary)" stroke-width="1.5" />
      <circle cx="114" cy="18" r="3.5" fill="var(--curve-color)" />
      <text x="28" y="70" class="lbl">O₂</text>
      <text x="54" y="18" class="lbl">A</text>
      <text x="152" y="74" class="lbl">B (P-joint)</text>
      <text x="120" y="18" class="lbl trace">P</text>
    </svg>
  {:else if type === 'invertedSliderCrank'}
    <svg viewBox="0 0 220 82" width="100%" height="74" role="img" aria-label="Inverted slider-crank schematic">
      <line x1="60" y1="68" x2="60" y2="42" stroke="var(--text-muted)" stroke-dasharray="4 3" stroke-width="1.3" />
      <line x1="60" y1="42" x2="108" y2="26" stroke="var(--accent)" stroke-width="2.4" stroke-linecap="round" />
      <line x1="60" y1="68" x2="164" y2="16" stroke="#0f766e" stroke-width="2.6" stroke-linecap="round" />
      <rect x="100" y="20" width="16" height="12" rx="2" transform="rotate(-26 108 26)" fill="var(--bg-surface)" stroke="#0f766e" stroke-width="1.8" />
      <circle cx="60" cy="42" r="3.4" fill="var(--bg-surface)" stroke="var(--text-primary)" stroke-width="1.5" />
      <circle cx="60" cy="68" r="3.4" fill="var(--bg-surface)" stroke="var(--text-primary)" stroke-width="1.5" />
      <circle cx="108" cy="26" r="3.2" fill="var(--bg-surface)" stroke="var(--text-primary)" stroke-width="1.4" />
      <circle cx="164" cy="16" r="3.5" fill="var(--curve-color)" />
      <text x="40" y="45" class="lbl">O₂</text>
      <text x="40" y="72" class="lbl">O₄</text>
      <text x="112" y="42" class="lbl">A</text>
      <text x="170" y="18" class="lbl trace">B/P</text>
    </svg>
  {:else if type === 'sixbarSlider'}
    <svg viewBox="0 0 240 86" width="100%" height="78" role="img" aria-label="6-bar slider schematic">
      <line x1="22" y1="68" x2="108" y2="68" stroke="var(--text-muted)" stroke-dasharray="4 3" stroke-width="1.3" />
      <line x1="196" y1="10" x2="196" y2="78" stroke="var(--text-muted)" stroke-dasharray="5 3" stroke-width="1.4" />
      <polygon points="108,68 92,26 136,42" fill="rgba(15,118,110,0.14)" stroke="#0f766e" stroke-width="1.3" />
      <line x1="22" y1="68" x2="40" y2="30" stroke="var(--accent)" stroke-width="2.3" stroke-linecap="round" />
      <line x1="40" y1="30" x2="92" y2="26" stroke="var(--text-primary)" stroke-width="2.1" stroke-linecap="round" />
      <line x1="108" y1="68" x2="92" y2="26" stroke="#0f766e" stroke-width="2.3" stroke-linecap="round" />
      <line x1="136" y1="42" x2="196" y2="32" stroke="#6d28d9" stroke-width="2.1" stroke-linecap="round" />
      <rect x="187" y="20" width="18" height="24" rx="2" fill="var(--bg-surface)" stroke="#b45309" stroke-width="1.9" />
      {#each [[22, 68], [108, 68], [40, 30], [92, 26], [136, 42]] as [cx, cy], i (i)}
        <circle {cx} {cy} r="3.2" fill="var(--bg-surface)" stroke="var(--text-primary)" stroke-width="1.4" />
      {/each}
      <circle cx="196" cy="32" r="3.4" fill="var(--curve-color)" />
      <text x="15" y="81" class="lbl">O₂</text>
      <text x="102" y="81" class="lbl">O₄</text>
      <text x="31" y="24" class="lbl">A</text>
      <text x="89" y="19" class="lbl">B</text>
      <text x="132" y="55" class="lbl">E</text>
      <text x="208" y="35" class="lbl trace">F/P</text>
    </svg>
  {:else if type === 'actuatorFourBar'}
    <svg viewBox="0 0 240 86" width="100%" height="78" role="img" aria-label="Actuator-driven 4-bar schematic">
      <line x1="24" y1="68" x2="210" y2="68" stroke="var(--text-muted)" stroke-dasharray="4 3" stroke-width="1.3" />
      <polygon points="94,26 176,24 138,10" fill="var(--accent-soft)" stroke="var(--text-secondary)" stroke-width="1.3" />
      <!-- Actuator barrel + rod -->
      <line x1="24" y1="68" x2="62" y2="45" stroke="#b45309" stroke-width="5.5" stroke-linecap="butt" />
      <line x1="60" y1="46" x2="94" y2="26" stroke="#d97706" stroke-width="2.4" stroke-linecap="round" />
      <!-- Driven 4-bar -->
      <line x1="108" y1="68" x2="94" y2="26" stroke="var(--accent)" stroke-width="2.3" stroke-linecap="round" />
      <line x1="94" y1="26" x2="176" y2="24" stroke="var(--text-primary)" stroke-width="2.1" stroke-linecap="round" />
      <line x1="204" y1="68" x2="176" y2="24" stroke="#0f766e" stroke-width="2.3" stroke-linecap="round" />
      {#each [[24, 68], [108, 68], [204, 68], [94, 26], [176, 24]] as [cx, cy], i (i)}
        <circle {cx} {cy} r="3.2" fill="var(--bg-surface)" stroke="var(--text-primary)" stroke-width="1.4" />
      {/each}
      <circle cx="138" cy="10" r="3.4" fill="var(--curve-color)" />
      <text x="16" y="81" class="lbl">O₂</text>
      <text x="102" y="81" class="lbl">O₄</text>
      <text x="198" y="81" class="lbl">O₆</text>
      <text x="86" y="21" class="lbl">A</text>
      <text x="180" y="22" class="lbl">B</text>
      <text x="144" y="12" class="lbl trace">P</text>
      <text x="48" y="42" class="dim">ℓ</text>
    </svg>
  {:else if type === 'stephenson3'}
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
  {:else if type === 'watt1Ternary'}
    <svg viewBox="0 0 240 86" width="100%" height="78" role="img" aria-label="Watt I ternary input schematic">
      <line x1="28" y1="68" x2="118" y2="68" stroke="var(--text-muted)" stroke-dasharray="4 3" stroke-width="1.3" />
      <polygon points="118,68 106,30 146,48" fill="var(--accent-soft)" stroke="var(--accent)" stroke-width="1.6" />
      <polygon points="48,30 106,30 82,12" fill="rgba(15,118,110,0.12)" stroke="#0f766e" stroke-width="1.3" />
      <polygon points="82,12 186,26 144,8" fill="rgba(109,40,217,0.12)" stroke="#6d28d9" stroke-width="1.3" />
      <line x1="28" y1="68" x2="48" y2="30" stroke="#0f766e" stroke-width="2.1" stroke-linecap="round" />
      <line x1="48" y1="30" x2="106" y2="30" stroke="var(--text-primary)" stroke-width="2.1" stroke-linecap="round" />
      <line x1="118" y1="68" x2="106" y2="30" stroke="var(--accent)" stroke-width="2.6" stroke-linecap="round" />
      <line x1="82" y1="12" x2="186" y2="26" stroke="#6d28d9" stroke-width="2.1" stroke-linecap="round" />
      <line x1="146" y1="48" x2="186" y2="26" stroke="#b45309" stroke-width="2.1" stroke-linecap="round" />
      {#each [[28, 68], [118, 68], [48, 30], [106, 30], [82, 12], [146, 48], [186, 26]] as [cx, cy], i (i)}
        <circle {cx} {cy} r="3.2" fill="var(--bg-surface)" stroke="var(--text-primary)" stroke-width="1.4" />
      {/each}
      <circle cx="144" cy="8" r="3.4" fill="var(--curve-color)" />
      <text x="20" y="81" class="lbl">O₂</text>
      <text x="112" y="81" class="lbl">O₄ (in)</text>
      <text x="38" y="25" class="lbl">A</text>
      <text x="109" y="26" class="lbl">B</text>
      <text x="74" y="10" class="lbl">C</text>
      <text x="150" y="55" class="lbl">E</text>
      <text x="192" y="26" class="lbl">F</text>
      <text x="150" y="10" class="lbl trace">P</text>
    </svg>
  {:else if type === 'watt2Ternary'}
    <svg viewBox="0 0 240 86" width="100%" height="78" role="img" aria-label="Watt II ternary input schematic">
      <line x1="22" y1="68" x2="112" y2="68" stroke="var(--text-muted)" stroke-dasharray="4 3" stroke-width="1.3" />
      <line x1="112" y1="68" x2="212" y2="66" stroke="var(--text-muted)" stroke-dasharray="4 3" stroke-width="1.3" />
      <polygon points="112,68 94,28 134,38" fill="var(--accent-soft)" stroke="var(--accent)" stroke-width="1.6" />
      <polygon points="134,38 192,26 164,11" fill="rgba(109,40,217,0.12)" stroke="#6d28d9" stroke-width="1.3" />
      <line x1="22" y1="68" x2="42" y2="30" stroke="#0f766e" stroke-width="2.1" stroke-linecap="round" />
      <line x1="42" y1="30" x2="94" y2="28" stroke="var(--text-primary)" stroke-width="2.1" stroke-linecap="round" />
      <line x1="112" y1="68" x2="94" y2="28" stroke="var(--accent)" stroke-width="2.6" stroke-linecap="round" />
      <line x1="134" y1="38" x2="192" y2="26" stroke="#6d28d9" stroke-width="2.1" stroke-linecap="round" />
      <line x1="212" y1="66" x2="192" y2="26" stroke="#b45309" stroke-width="2.1" stroke-linecap="round" />
      {#each [[22, 68], [112, 68], [212, 66], [42, 30], [94, 28], [134, 38], [192, 26]] as [cx, cy], i (i)}
        <circle {cx} {cy} r="3.2" fill="var(--bg-surface)" stroke="var(--text-primary)" stroke-width="1.4" />
      {/each}
      <circle cx="164" cy="11" r="3.4" fill="var(--curve-color)" />
      <text x="15" y="81" class="lbl">O₂</text>
      <text x="102" y="81" class="lbl">O₄ (in)</text>
      <text x="206" y="80" class="lbl">O₆</text>
      <text x="33" y="24" class="lbl">A</text>
      <text x="90" y="20" class="lbl">B</text>
      <text x="132" y="51" class="lbl">E</text>
      <text x="196" y="23" class="lbl">F</text>
      <text x="171" y="13" class="lbl trace">P</text>
    </svg>
  {:else if type === 'stephenson1'}
    <svg viewBox="0 0 240 86" width="100%" height="78" role="img" aria-label="Stephenson I schematic">
      <line x1="34" y1="68" x2="132" y2="68" stroke="var(--text-muted)" stroke-dasharray="4 3" stroke-width="1.3" />
      <polygon points="34,68 54,34 74,52" fill="var(--accent-soft)" stroke="var(--accent)" stroke-width="1.5" />
      <polygon points="132,68 122,30 162,48" fill="rgba(15,118,110,0.14)" stroke="#0f766e" stroke-width="1.3" />
      <polygon points="74,52 190,26 140,12" fill="rgba(109,40,217,0.12)" stroke="#6d28d9" stroke-width="1.3" />
      <line x1="34" y1="68" x2="54" y2="34" stroke="var(--accent)" stroke-width="2.5" stroke-linecap="round" />
      <line x1="54" y1="34" x2="122" y2="30" stroke="var(--text-primary)" stroke-width="2.1" stroke-linecap="round" />
      <line x1="132" y1="68" x2="122" y2="30" stroke="#0f766e" stroke-width="2.2" stroke-linecap="round" />
      <line x1="74" y1="52" x2="190" y2="26" stroke="#6d28d9" stroke-width="2.1" stroke-linecap="round" />
      <line x1="162" y1="48" x2="190" y2="26" stroke="#b45309" stroke-width="2.1" stroke-linecap="round" />
      {#each [[34, 68], [132, 68], [54, 34], [74, 52], [122, 30], [162, 48], [190, 26]] as [cx, cy], i (i)}
        <circle {cx} {cy} r="3.2" fill="var(--bg-surface)" stroke="var(--text-primary)" stroke-width="1.4" />
      {/each}
      <circle cx="140" cy="12" r="3.4" fill="var(--curve-color)" />
      <text x="26" y="81" class="lbl">O₂ (in)</text>
      <text x="126" y="81" class="lbl">O₄</text>
      <text x="44" y="29" class="lbl">A</text>
      <text x="72" y="64" class="lbl">C</text>
      <text x="122" y="24" class="lbl">B</text>
      <text x="166" y="56" class="lbl">E</text>
      <text x="195" y="25" class="lbl">F</text>
      <text x="147" y="14" class="lbl trace">P</text>
    </svg>
  {:else if type === 'stephenson2A'}
    <svg viewBox="0 0 240 86" width="100%" height="78" role="img" aria-label="Stephenson II ternary input triad schematic">
      <line x1="28" y1="68" x2="192" y2="68" stroke="var(--text-muted)" stroke-dasharray="4 3" stroke-width="1.3" />
      <polygon points="28,68 48,38 56,56" fill="var(--accent-soft)" stroke="var(--accent)" stroke-width="1.5" />
      <polygon points="104,22 152,36 130,52" fill="rgba(109,40,217,0.15)" stroke="#6d28d9" stroke-width="1.5" />
      <line x1="28" y1="68" x2="48" y2="38" stroke="var(--accent)" stroke-width="2.5" stroke-linecap="round" />
      <line x1="48" y1="38" x2="104" y2="22" stroke="var(--text-primary)" stroke-width="2.1" stroke-linecap="round" />
      <line x1="56" y1="56" x2="152" y2="36" stroke="#0f766e" stroke-width="2.1" stroke-linecap="round" />
      <line x1="192" y1="68" x2="130" y2="52" stroke="#b45309" stroke-width="2.2" stroke-linecap="round" />
      {#each [[28, 68], [192, 68], [48, 38], [56, 56], [104, 22], [152, 36], [130, 52]] as [cx, cy], i (i)}
        <circle {cx} {cy} r="3.2" fill="var(--bg-surface)" stroke="var(--text-primary)" stroke-width="1.4" />
      {/each}
      <circle cx="132" cy="11" r="3.4" fill="var(--curve-color)" />
      <text x="18" y="81" class="lbl">O₂ (in)</text>
      <text x="186" y="81" class="lbl">O₄</text>
      <text x="100" y="16" class="lbl">B</text>
      <text x="157" y="36" class="lbl">D</text>
      <text x="122" y="63" class="lbl">E</text>
      <text x="139" y="13" class="lbl trace">P</text>
      <text x="164" y="15" class="dim">Triad</text>
    </svg>
  {:else if type === 'stephenson2B'}
    <svg viewBox="0 0 240 86" width="100%" height="78" role="img" aria-label="Stephenson II binary input triad schematic">
      <line x1="34" y1="68" x2="188" y2="68" stroke="var(--text-muted)" stroke-dasharray="4 3" stroke-width="1.3" />
      <polygon points="34,68 42,24 72,44" fill="rgba(15,118,110,0.14)" stroke="#0f766e" stroke-width="1.4" />
      <polygon points="172,46 122,22 138,48" fill="rgba(109,40,217,0.14)" stroke="#6d28d9" stroke-width="1.4" />
      <line x1="188" y1="68" x2="172" y2="46" stroke="var(--accent)" stroke-width="2.6" stroke-linecap="round" />
      <line x1="42" y1="24" x2="122" y2="22" stroke="var(--text-primary)" stroke-width="2.1" stroke-linecap="round" />
      <line x1="72" y1="44" x2="138" y2="48" stroke="#b45309" stroke-width="2.1" stroke-linecap="round" />
      {#each [[34, 68], [188, 68], [42, 24], [72, 44], [172, 46], [122, 22], [138, 48]] as [cx, cy], i (i)}
        <circle {cx} {cy} r="3.2" fill="var(--bg-surface)" stroke="var(--text-primary)" stroke-width="1.4" />
      {/each}
      <circle cx="152" cy="11" r="3.4" fill="var(--curve-color)" />
      <text x="26" y="81" class="lbl">O₂</text>
      <text x="176" y="81" class="lbl">O₄ (in)</text>
      <text x="36" y="19" class="lbl">B</text>
      <text x="118" y="16" class="lbl">D</text>
      <text x="178" y="45" class="lbl">A</text>
      <text x="159" y="13" class="lbl trace">P</text>
      <text x="68" y="16" class="dim">Triad</text>
    </svg>
  {:else if type === 'stephenson3B'}
    <svg viewBox="0 0 240 86" width="100%" height="78" role="img" aria-label="Stephenson III triad path input schematic">
      <line x1="22" y1="68" x2="112" y2="68" stroke="var(--text-muted)" stroke-dasharray="4 3" stroke-width="1.3" />
      <line x1="112" y1="68" x2="212" y2="64" stroke="var(--text-muted)" stroke-dasharray="4 3" stroke-width="1.3" />
      <polygon points="44,34 104,34 80,14" fill="rgba(15,118,110,0.14)" stroke="#0f766e" stroke-width="1.5" />
      <polygon points="80,14 186,28 142,10" fill="rgba(109,40,217,0.12)" stroke="#6d28d9" stroke-width="1.3" />
      <line x1="22" y1="68" x2="44" y2="34" stroke="#0f766e" stroke-width="2.1" stroke-linecap="round" />
      <line x1="112" y1="68" x2="104" y2="34" stroke="#b45309" stroke-width="2.1" stroke-linecap="round" />
      <line x1="80" y1="14" x2="186" y2="28" stroke="#6d28d9" stroke-width="2.1" stroke-linecap="round" />
      <line x1="212" y1="64" x2="186" y2="28" stroke="var(--accent)" stroke-width="2.6" stroke-linecap="round" />
      {#each [[22, 68], [112, 68], [212, 64], [44, 34], [104, 34], [80, 14], [186, 28]] as [cx, cy], i (i)}
        <circle {cx} {cy} r="3.2" fill="var(--bg-surface)" stroke="var(--text-primary)" stroke-width="1.4" />
      {/each}
      <circle cx="142" cy="10" r="3.4" fill="var(--curve-color)" />
      <text x="15" y="81" class="lbl">O₂</text>
      <text x="106" y="81" class="lbl">O₄</text>
      <text x="196" y="79" class="lbl">O₆ (in)</text>
      <text x="33" y="31" class="lbl">A</text>
      <text x="109" y="34" class="lbl">B</text>
      <text x="72" y="11" class="lbl">C</text>
      <text x="192" y="27" class="lbl">D</text>
      <text x="148" y="12" class="lbl trace">P</text>
      <text x="148" y="55" class="dim">Triad</text>
    </svg>
  {:else if type === 'custom'}
    <svg viewBox="0 0 220 82" width="100%" height="74" role="img" aria-label="Custom mechanism graph schematic">
      <line x1="32" y1="62" x2="188" y2="62" stroke="var(--text-muted)" stroke-dasharray="4 3" stroke-width="1.3" />
      <line x1="32" y1="62" x2="62" y2="26" stroke="var(--accent)" stroke-width="2.4" stroke-linecap="round" />
      <line x1="62" y1="26" x2="118" y2="22" stroke="var(--text-primary)" stroke-width="2.1" stroke-linecap="round" />
      <line x1="118" y1="22" x2="156" y2="38" stroke="#6d28d9" stroke-width="2.1" stroke-linecap="round" />
      <line x1="110" y1="62" x2="118" y2="22" stroke="#0f766e" stroke-width="2.1" stroke-linecap="round" />
      <line x1="188" y1="62" x2="156" y2="38" stroke="#b45309" stroke-width="2.1" stroke-linecap="round" />
      {#each [[32, 62], [110, 62], [188, 62], [62, 26], [118, 22], [156, 38]] as [cx, cy], i (i)}
        <circle {cx} {cy} r="3.3" fill="var(--bg-surface)" stroke="var(--text-primary)" stroke-width="1.4" />
      {/each}
      <circle cx="138" cy="12" r="3.4" fill="var(--curve-color)" />
      <text x="20" y="76" class="lbl">Custom Graph (≤ 8 links)</text>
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
