<script lang="ts">
  import { degToRad, mmToDisplay, radToDeg, TWO_PI } from '@linkage-studio/core';
  import { inverse } from '../state/inverse.svelte.js';
  import { studio } from '../state/studio.svelte.js';

  const isActuator = $derived(studio.isActuator);
  const actBounds = $derived<readonly [number, number]>(studio.actuatorBounds ?? [50, 105]);
  const thetaDeg = $derived(radToDeg(studio.theta));
  const strokeDisp = $derived(mmToDisplay(studio.theta, studio.unit));

  function handleScrub(e: Event) {
    const val = Number((e.currentTarget as HTMLInputElement).value);
    studio.playing = false;
    if (isActuator) {
      studio.setStrokeMm(val);
    } else {
      studio.setThetaRad(degToRad(val));
    }
  }

  function handleRpmInput(e: Event) {
    const val = Number((e.currentTarget as HTMLInputElement).value);
    if (Number.isFinite(val)) {
      studio.rpm = Math.max(-180, Math.min(180, val));
    }
  }

  const unassembledSegments = $derived.by(() => {
    const segs: Array<{ left: number; width: number; failedDyad: 1 | 2 }> = [];
    const span = isActuator ? Math.max(1e-6, actBounds[1] - actBounds[0]) : TWO_PI;
    const base = isActuator ? actBounds[0] : 0;
    for (const r of studio.diagnostics.unassembledRanges) {
      const s = ((r.start - base) / span) * 100;
      const e = ((r.end - base) / span) * 100;
      if (e <= 100) {
        segs.push({ left: Math.max(0, s), width: Math.max(0.5, e - s), failedDyad: r.failedDyad });
      } else {
        segs.push({ left: Math.max(0, s), width: 100 - s, failedDyad: r.failedDyad });
        if (!isActuator) {
          segs.push({ left: 0, width: e - 100, failedDyad: r.failedDyad });
        }
      }
    }
    return segs;
  });

  const deadPointPercents = $derived.by(() => {
    const span = isActuator ? Math.max(1e-6, actBounds[1] - actBounds[0]) : TWO_PI;
    const base = isActuator ? actBounds[0] : 0;
    return studio.diagnostics.deadPoints.map((dp) => ({
      pct: ((dp.theta - base) / span) * 100,
      deg: isActuator
        ? `${mmToDisplay(dp.theta, studio.unit).toFixed(1)} ${studio.unit}`
        : `${radToDeg(dp.theta).toFixed(1)}°`,
      kind: dp.kind,
      loop: dp.dyadIndex + 1,
    }));
  });

  const interferenceSegments = $derived.by(() => {
    const segs: Array<{ left: number; width: number }> = [];
    const rep = studio.physicalReport;
    if (!studio.physical.enabled || !rep || !rep.hasInterference) return segs;
    const span = isActuator ? Math.max(1e-6, actBounds[1] - actBounds[0]) : TWO_PI;
    const base = isActuator ? actBounds[0] : 0;
    for (const ev of rep.events) {
      for (const r of ev.ranges) {
        const s = ((r.start - base) / span) * 100;
        const e = ((r.end - base) / span) * 100;
        if (e <= 100) {
          segs.push({ left: Math.max(0, s), width: Math.max(0.6, e - s) });
        } else {
          segs.push({ left: Math.max(0, s), width: 100 - s });
          if (!isActuator) segs.push({ left: 0, width: e - 100 });
        }
      }
    }
    return segs;
  });

  const timingPinPercents = $derived.by(() => {
    const pins: Array<{ pct: number; deg: number }> = [];
    if (isActuator) return pins;
    const t = inverse.target;
    if (!t) return pins;
    for (const tm of t.timing ?? []) {
      const norm = ((tm.theta % 360) + 360) % 360;
      pins.push({ pct: (norm / 360) * 100, deg: tm.theta });
    }
    for (const pr of t.precision ?? []) {
      if (pr.theta !== undefined) {
        const norm = ((pr.theta % 360) + 360) % 360;
        pins.push({ pct: (norm / 360) * 100, deg: pr.theta });
      }
    }
    return pins;
  });
</script>

<footer class="crank-strip" aria-label={isActuator ? 'Actuator stroke animation controls' : 'Crank animation controls'}>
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
      title={isActuator ? 'Step -1 mm (Left arrow)' : 'Step -1° (Left arrow)'}
      aria-label={isActuator ? 'Step actuator minus 1 mm' : 'Step crank minus 1 degree'}
    >
      {isActuator ? '−1' : '−1°'}
    </button>
    <button
      type="button"
      id="btn-step-fwd"
      class="btn-icon"
      onclick={() => studio.stepCrankDeg(1)}
      title={isActuator ? 'Step +1 mm (Right arrow)' : 'Step +1° (Right arrow)'}
      aria-label={isActuator ? 'Step actuator plus 1 mm' : 'Step crank plus 1 degree'}
    >
      {isActuator ? '+1' : '+1°'}
    </button>
  </div>

  <div class="scrubber-wrap">
    <div class="scrubber-header">
      <span class="angle-readout mono" id="crank-angle-readout">
        {#if isActuator}
          ℓ = {strokeDisp.toFixed(studio.unit === 'in' ? 3 : 1)} {studio.unit}
        {:else}
          θ = {thetaDeg.toFixed(1)}°
        {/if}
      </span>
      {#if !studio.pose.assembled}
        <span class="badge badge-danger" id="crank-unassembled-badge">
          {studio.pose.failedDyad === 1 ? 'Loop 2 unassembled' : 'Loop 1 unassembled'}
        </span>
      {:else if studio.pose.mu.length === 1 && Number.isFinite(studio.pose.mu[0])}
        <span class="mu-readout mono">
          μ = {radToDeg(studio.pose.mu[0]!).toFixed(1)}°
        </span>
      {:else if studio.pose.mu.length >= 2 && (Number.isFinite(studio.pose.mu[0]) || Number.isFinite(studio.pose.mu[1]))}
        <span class="mu-readout mono">
          {#if Number.isFinite(studio.pose.mu[0]) && Number.isFinite(studio.pose.mu[1])}
            μ₁ = {radToDeg(studio.pose.mu[0]!).toFixed(1)}° · μ₂ = {radToDeg(studio.pose.mu[1]!).toFixed(1)}°
          {:else if Number.isFinite(studio.pose.mu[0])}
            μ₁ = {radToDeg(studio.pose.mu[0]!).toFixed(1)}°
          {:else}
            μ₂ = {radToDeg(studio.pose.mu[1]!).toFixed(1)}°
          {/if}
        </span>
      {/if}
    </div>

    <div class="track-container">
      <div class="track-bg">
        {#each unassembledSegments as seg, idx (idx)}
          <div
            class="track-unassembled"
            class:loop2={seg.failedDyad === 2}
            style="left: {seg.left}%; width: {seg.width}%"
            title={seg.failedDyad === 2
              ? 'Loop 2 unassembled range'
              : 'Loop 1 unassembled range'}
          ></div>
        {/each}
        {#each interferenceSegments as seg, idx (idx)}
          <div
            class="track-interference"
            style="left: {seg.left}%; width: {seg.width}%"
            title="Physical interference range"
          ></div>
        {/each}
        {#each deadPointPercents as dp, idx (idx)}
          <div
            class="track-deadpoint"
            class:loop2={dp.loop === 2}
            style="left: {dp.pct}%"
            title="Loop {dp.loop} limit ({dp.kind}) at {dp.deg}"
          ></div>
        {/each}
        {#each timingPinPercents as tp, idx (idx)}
          <div
            class="track-timing-pin"
            style="left: {tp.pct}%"
            title="Timing pin at {tp.deg.toFixed(0)}°"
          ></div>
        {/each}
      </div>

      {#if isActuator}
        <input
          id="crank-scrubber"
          type="range"
          min={actBounds[0]}
          max={actBounds[1]}
          step="0.5"
          value={studio.theta}
          oninput={handleScrub}
          aria-label="Actuator stroke length"
          aria-valuetext={`${strokeDisp.toFixed(1)} ${studio.unit}`}
        />
      {:else}
        <input
          id="crank-scrubber"
          type="range"
          min="0"
          max="360"
          step="0.5"
          value={thetaDeg}
          oninput={handleScrub}
          aria-label="Crank angle in degrees"
          aria-valuetext={`${thetaDeg.toFixed(1)} degrees`}
        />
      {/if}
    </div>
  </div>

  <div class="rpm-control">
    <label for="input-rpm">Speed</label>
    <input
      id="input-rpm"
      type="number"
      class="mono"
      min="-180"
      max="180"
      step="5"
      value={studio.rpm}
      onchange={handleRpmInput}
    />
    <span class="rpm-unit">{isActuator ? 'cpm' : 'rpm'}</span>
  </div>
</footer>

<style>
  .transport {
    display: flex;
    align-items: center;
    gap: 5px;
    flex-shrink: 0;
  }

  .play-btn {
    width: 34px;
    height: 28px;
    padding: 0;
    font-size: 11px;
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
    height: 8px;
    border-radius: 4px;
    background: var(--bg-surface-subtle);
    border: 1px solid var(--border);
    overflow: hidden;
    pointer-events: none;
  }

  .track-unassembled {
    position: absolute;
    top: 0;
    bottom: 0;
    background: repeating-linear-gradient(
      -45deg,
      rgba(190, 18, 60, 0.25),
      rgba(190, 18, 60, 0.25) 4px,
      rgba(190, 18, 60, 0.1) 4px,
      rgba(190, 18, 60, 0.1) 8px
    );
  }

  .track-unassembled.loop2 {
    background: repeating-linear-gradient(
      -45deg,
      rgba(180, 83, 9, 0.34),
      rgba(180, 83, 9, 0.34) 4px,
      rgba(180, 83, 9, 0.12) 4px,
      rgba(180, 83, 9, 0.12) 8px
    );
  }

  .track-interference {
    position: absolute;
    top: 0;
    bottom: 0;
    background: rgba(220, 38, 38, 0.52);
  }

  .track-deadpoint {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 2px;
    background: var(--danger);
    transform: translateX(-1px);
  }

  .track-deadpoint.loop2 {
    background: var(--warning);
  }

  .track-timing-pin {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 3px;
    background: #f59e0b;
    transform: translateX(-1.5px);
  }

  .track-container input[type='range'] {
    position: relative;
    z-index: 1;
    width: 100%;
    background: transparent;
    margin: 0;
  }

  .rpm-control {
    display: flex;
    align-items: center;
    gap: 5px;
    flex-shrink: 0;
    font-size: 12px;
    color: var(--text-secondary);
  }

  .rpm-control input {
    width: 56px;
    height: 28px;
    padding: 0 6px;
    text-align: right;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-surface);
    font-size: 12px;
  }

  .rpm-unit {
    font-size: 11px;
    color: var(--text-muted);
  }
</style>
