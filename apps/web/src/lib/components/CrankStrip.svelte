<script lang="ts">
  import { degToRad, radToDeg, TWO_PI } from '@linkage-studio/core';
  import { studio } from '../state/studio.svelte.js';

  const thetaDeg = $derived(radToDeg(studio.theta));

  function handleScrub(e: Event) {
    const val = Number((e.currentTarget as HTMLInputElement).value);
    studio.playing = false;
    studio.setThetaRad(degToRad(val));
  }

  function handleRpmInput(e: Event) {
    const val = Number((e.currentTarget as HTMLInputElement).value);
    if (Number.isFinite(val)) {
      studio.rpm = Math.max(-180, Math.min(180, val));
    }
  }

  /** Convert angle ranges [0, 2pi) into CSS percentage segments for the scrubber track */
  const unassembledSegments = $derived.by(() => {
    const segs: Array<{ left: number; width: number }> = [];
    for (const r of studio.diagnostics.unassembledRanges) {
      const s = (r.start / TWO_PI) * 100;
      const e = (r.end / TWO_PI) * 100;
      if (e <= 100) {
        segs.push({ left: s, width: Math.max(0.5, e - s) });
      } else {
        segs.push({ left: s, width: 100 - s });
        segs.push({ left: 0, width: e - 100 });
      }
    }
    return segs;
  });

  const deadPointPercents = $derived(
    studio.diagnostics.deadPoints.map((dp) => ({
      pct: (dp.theta / TWO_PI) * 100,
      deg: radToDeg(dp.theta).toFixed(1),
      kind: dp.kind,
    })),
  );
</script>

<footer class="crank-strip" aria-label="Crank animation controls">
  <div class="transport">
    <button
      type="button"
      id="btn-play-pause"
      class="btn-primary play-btn"
      onclick={() => studio.togglePlay()}
      title="Play / Pause (Space)"
      aria-label={studio.playing ? 'Pause animation' : 'Play animation'}
    >
      {studio.playing ? '❚❚' : '▶'}
    </button>

    <button
      type="button"
      id="btn-step-back"
      class="btn-icon"
      onclick={() => studio.stepCrankDeg(-1)}
      title="Step -1° (Left arrow)"
      aria-label="Step crank minus 1 degree"
    >
      −1°
    </button>
    <button
      type="button"
      id="btn-step-fwd"
      class="btn-icon"
      onclick={() => studio.stepCrankDeg(1)}
      title="Step +1° (Right arrow)"
      aria-label="Step crank plus 1 degree"
    >
      +1°
    </button>
  </div>

  <div class="scrubber-wrap">
    <div class="scrubber-header">
      <span class="angle-readout mono" id="crank-angle-readout">
        θ = {thetaDeg.toFixed(1)}°
      </span>
      {#if !studio.pose.assembled}
        <span class="badge badge-danger">Unassembled at θ</span>
      {:else}
        <span class="mu-readout mono">
          μ = {radToDeg(studio.pose.mu).toFixed(1)}°
        </span>
      {/if}
    </div>

    <div class="track-container">
      <div class="track-bg">
        {#each unassembledSegments as seg, idx (idx)}
          <div
            class="track-unassembled"
            style="left: {seg.left}%; width: {seg.width}%"
            title="Unassembled crank range"
          ></div>
        {/each}
        {#each deadPointPercents as dp, idx (idx)}
          <div
            class="track-deadpoint"
            style="left: {dp.pct}%"
            title="Limit position ({dp.kind}) at {dp.deg}°"
          ></div>
        {/each}
      </div>

      <input
        id="crank-scrubber"
        type="range"
        min="0"
        max="360"
        step="0.5"
        value={thetaDeg}
        oninput={handleScrub}
        aria-label="Crank angle in degrees"
      />
    </div>
  </div>

  <label class="rpm-control">
    <span class="rpm-label">Speed</span>
    <input
      id="rpm-input"
      type="number"
      class="mono"
      min="-180"
      max="180"
      step="5"
      value={studio.rpm}
      oninput={handleRpmInput}
      aria-label="Crank speed in RPM"
    />
    <span class="rpm-unit">rpm</span>
  </label>
</footer>

<style>
  .transport {
    display: flex;
    align-items: center;
    gap: 5px;
  }

  .play-btn {
    width: 34px;
    height: 28px;
    padding: 0;
    font-size: 12px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .scrubber-wrap {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 180px;
  }

  .scrubber-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 11px;
  }

  .angle-readout {
    font-weight: 600;
    color: var(--text-primary);
  }

  .mu-readout {
    color: var(--text-secondary);
  }

  .track-container {
    position: relative;
    height: 18px;
    display: flex;
    align-items: center;
  }

  .track-bg {
    position: absolute;
    left: 0;
    right: 0;
    height: 6px;
    border-radius: 3px;
    background: var(--border);
    overflow: hidden;
    pointer-events: none;
  }

  .track-unassembled {
    position: absolute;
    top: 0;
    bottom: 0;
    background: repeating-linear-gradient(
      -45deg,
      var(--danger-soft),
      var(--danger-soft) 4px,
      var(--danger) 4px,
      var(--danger) 5px
    );
    opacity: 0.75;
  }

  .track-deadpoint {
    position: absolute;
    top: -1px;
    bottom: -1px;
    width: 2px;
    background: var(--warning);
    transform: translateX(-1px);
  }

  .track-container input[type='range'] {
    position: relative;
    z-index: 2;
    margin: 0;
    background: transparent;
  }

  .rpm-control {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .rpm-label,
  .rpm-unit {
    font-size: 11px;
    color: var(--text-muted);
  }

  .rpm-control input {
    width: 58px;
    height: 26px;
    padding: 0 6px;
    text-align: right;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-surface);
    font-size: 12px;
  }
</style>
