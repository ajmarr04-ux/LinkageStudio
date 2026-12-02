<script lang="ts">
  import {
    accelUnitLabel,
    displayToForce,
    displayToMass,
    displayToMm,
    displayToStiffness,
    displayToTorque,
    exportAnalysisCSV,
    forceToDisplay,
    forceUnitLabel,
    getTopologyForMechanism,
    getMovingLinksForMechanism,
    massToDisplay,
    massUnitLabel,
    mmToDisplay,
    radToDeg,
    speedUnitLabel,
    stiffnessToDisplay,
    stiffnessUnitLabel,
    torqueToDisplay,
    torqueUnitLabel,
    type LinkTorqueLoad,
    type MechanismJointId,
    type MovingLinkId,
    type PointForceLoad,
    type SpringLoad,
  } from '@linkage-studio/core';
  import { studio } from '../state/studio.svelte.js';
  import { downloadTextFile } from '../io/download.js';

  const topo = $derived(getTopologyForMechanism(studio.mechanism));
  const movingLinks = $derived(getMovingLinksForMechanism(studio.mechanism.type));
  const summary = $derived(studio.kinetics.summary);

  const unit = $derived(studio.unit);
  const fUnit = $derived(forceUnitLabel(unit));
  const tUnit = $derived(torqueUnitLabel(unit));
  const vUnit = $derived(speedUnitLabel(unit));
  const aUnit = $derived(accelUnitLabel(unit));
  const kUnit = $derived(stiffnessUnitLabel(unit));
  const mUnit = $derived(massUnitLabel(unit));

  let seq = 1;

  function addForce() {
    const f: PointForceLoad = {
      id: `f-${Date.now()}-${seq++}`,
      name: `Force ${studio.loads.forces.length + 1}`,
      enabled: true,
      anchor: { kind: 'joint', jointId: 'P' },
      mode: 'fixed',
      vector: [0, -50],
      angleWindowDeg: null,
    };
    studio.loads = { ...studio.loads, forces: [...studio.loads.forces, f] };
  }

  function updateForce(id: string, patch: Partial<PointForceLoad>) {
    studio.loads = {
      ...studio.loads,
      forces: studio.loads.forces.map((f) => (f.id === id ? { ...f, ...patch } : f)),
    };
  }

  function removeForce(id: string) {
    studio.loads = {
      ...studio.loads,
      forces: studio.loads.forces.filter((f) => f.id !== id),
    };
  }

  function addTorque() {
    const defaultLink: MovingLinkId = movingLinks.some((l) => l.id === 'rocker1')
      ? 'rocker1'
      : 'crank';
    const t: LinkTorqueLoad = {
      id: `t-${Date.now()}-${seq++}`,
      name: `Torque ${studio.loads.torques.length + 1}`,
      enabled: true,
      linkId: defaultLink,
      torqueNm: -2.0,
      angleWindowDeg: null,
    };
    studio.loads = { ...studio.loads, torques: [...studio.loads.torques, t] };
  }

  function updateTorque(id: string, patch: Partial<LinkTorqueLoad>) {
    studio.loads = {
      ...studio.loads,
      torques: studio.loads.torques.map((t) => (t.id === id ? { ...t, ...patch } : t)),
    };
  }

  function removeTorque(id: string) {
    studio.loads = {
      ...studio.loads,
      torques: studio.loads.torques.filter((t) => t.id !== id),
    };
  }

  function addSpring() {
    const s: SpringLoad = {
      id: `s-${Date.now()}-${seq++}`,
      name: `Spring ${studio.loads.springs.length + 1}`,
      enabled: true,
      anchorA: { kind: 'joint', jointId: 'O4' },
      anchorB: { kind: 'joint', jointId: 'P' },
      stiffnessNPerMm: 0.25,
      freeLengthMm: 60,
      preloadN: 0,
    };
    studio.loads = { ...studio.loads, springs: [...studio.loads.springs, s] };
  }

  function updateSpring(id: string, patch: Partial<SpringLoad>) {
    studio.loads = {
      ...studio.loads,
      springs: studio.loads.springs.map((s) => (s.id === id ? { ...s, ...patch } : s)),
    };
  }

  function removeSpring(id: string) {
    studio.loads = {
      ...studio.loads,
      springs: studio.loads.springs.filter((s) => s.id !== id),
    };
  }

  function updateLinkInertia(linkId: MovingLinkId, field: 'massKg' | 'inertiaKgM2', val: number) {
    if (!Number.isFinite(val) || val < 0) return;
    const prev = studio.loads.linkInertias[linkId] ?? {
      massKg: 0,
      inertiaKgM2: 0,
      cgMode: 'centroid' as const,
    };
    studio.loads = {
      ...studio.loads,
      linkInertias: {
        ...studio.loads.linkInertias,
        [linkId]: { ...prev, [field]: val },
      },
    };
  }

  function handleExportAnalysisCSV() {
    const csv = exportAnalysisCSV(
      studio.mechanism,
      studio.sweep,
      studio.kinematics,
      studio.kinetics,
      studio.unit,
    );
    const slug = studio.presetId ?? studio.mechanism.type;
    downloadTextFile(`linkage-${slug}-analysis.csv`, csv, 'text/csv');
    studio.showNotice('Exported motion & torque analysis CSV', 'success');
  }
</script>

<div class="analysis-panel">
  <!-- Controls & Plot Toggle -->
  <section class="card">
    <div class="section-head">
      <h3>Motion &amp; Plot</h3>
      <button
        type="button"
        id="btn-toggle-plot-panel"
        class="btn-accent"
        onclick={() => (studio.showPlotPanel = !studio.showPlotPanel)}
      >
        {studio.showPlotPanel ? 'Hide Plots' : 'Show Plots'}
      </button>
    </div>

    <div class="row">
      <label for="analysis-rpm">{studio.isActuator ? 'Stroke rate (cpm)' : 'Crank speed (rpm)'}</label>
      <input
        id="analysis-rpm"
        type="number"
        class="num-input mono"
        step="5"
        min="-10000"
        max="10000"
        value={studio.rpm}
        onchange={(e) => {
          const v = Number((e.currentTarget as HTMLInputElement).value);
          if (Number.isFinite(v)) studio.rpm = v;
        }}
      />
    </div>

    <label class="check-row">
      <span>Show velocity arrows on joints</span>
      <input
        id="toggle-velocity-vectors"
        type="checkbox"
        checked={studio.showVelocityVectors}
        onchange={(e) =>
          (studio.showVelocityVectors = (e.currentTarget as HTMLInputElement).checked)}
      />
    </label>

    {#if studio.showVelocityVectors}
      <div class="row">
        <label for="vel-scale">Arrow scale</label>
        <input
          id="vel-scale"
          type="range"
          min="0.4"
          max="2.5"
          step="0.1"
          value={studio.velocityScale}
          oninput={(e) => (studio.velocityScale = Number((e.currentTarget as HTMLInputElement).value))}
        />
      </div>
    {/if}
  </section>

  <!-- Summary KPIs -->
  <section class="card">
    <div class="section-head">
      <h3>Cycle Summary</h3>
      <button type="button" id="btn-export-analysis-csv" class="btn-sm" onclick={handleExportAnalysisCSV}>
        Export CSV
      </button>
    </div>

    <div class="kpi-grid">
      <button
        type="button"
        class="kpi-card"
        id="kpi-peak-torque"
        title={studio.isActuator ? 'Jump to peak force stroke' : 'Jump to peak torque crank angle'}
        onclick={() => {
          studio.playing = false;
          if (studio.isActuator) {
            studio.setStrokeMm(summary.peakTorqueTheta);
          } else {
            studio.setThetaRad(summary.peakTorqueTheta);
          }
        }}
      >
        <span class="kpi-label">{studio.isActuator ? 'Peak Force' : 'Peak Torque'}</span>
        <span class="kpi-val mono">
          {#if studio.isActuator}
            {forceToDisplay(summary.peakTorqueNm, unit).toFixed(1)} {fUnit}
          {:else}
            {torqueToDisplay(summary.peakTorqueNm, unit).toFixed(2)} {tUnit}
          {/if}
        </span>
        <span class="kpi-sub mono">
          {#if studio.isActuator}
            @ {mmToDisplay(summary.peakTorqueTheta, unit).toFixed(1)} {unit}
          {:else}
            @ {radToDeg(summary.peakTorqueTheta).toFixed(1)}°
          {/if}
        </span>
      </button>

      <div class="kpi-card" id="kpi-rms-torque">
        <span class="kpi-label">{studio.isActuator ? 'RMS Force' : 'RMS Torque'}</span>
        <span class="kpi-val mono">
          {#if studio.isActuator}
            {forceToDisplay(summary.rmsTorqueNm, unit).toFixed(1)} {fUnit}
          {:else}
            {torqueToDisplay(summary.rmsTorqueNm, unit).toFixed(2)} {tUnit}
          {/if}
        </span>
        <span class="kpi-sub mono">{studio.rpm.toFixed(0)} {studio.isActuator ? 'cpm' : 'rpm'}</span>
      </div>

      <button
        type="button"
        class="kpi-card"
        id="kpi-peak-speed"
        title={studio.isActuator ? 'Jump to peak speed stroke' : 'Jump to peak speed crank angle'}
        onclick={() => {
          studio.playing = false;
          if (studio.isActuator) {
            studio.setStrokeMm(summary.peakSpeedTheta);
          } else {
            studio.setThetaRad(summary.peakSpeedTheta);
          }
        }}
      >
        <span class="kpi-label">Peak Speed |v_P|</span>
        <span class="kpi-val mono">
          {mmToDisplay(summary.peakSpeedMmS, unit).toFixed(1)} {vUnit}
        </span>
        <span class="kpi-sub mono">
          {#if studio.isActuator}
            @ {mmToDisplay(summary.peakSpeedTheta, unit).toFixed(1)} {unit}
          {:else}
            @ {radToDeg(summary.peakSpeedTheta).toFixed(1)}°
          {/if}
        </span>
      </button>

      <button
        type="button"
        class="kpi-card"
        id="kpi-peak-accel"
        title={studio.isActuator ? 'Jump to peak acceleration stroke' : 'Jump to peak acceleration crank angle'}
        onclick={() => {
          studio.playing = false;
          if (studio.isActuator) {
            studio.setStrokeMm(summary.peakAccelTheta);
          } else {
            studio.setThetaRad(summary.peakAccelTheta);
          }
        }}
      >
        <span class="kpi-label">Peak Accel |a_P|</span>
        <span class="kpi-val mono">
          {mmToDisplay(summary.peakAccelMmS2, unit).toFixed(0)} {aUnit}
        </span>
        <span class="kpi-sub mono">
          {#if studio.isActuator}
            @ {mmToDisplay(summary.peakAccelTheta, unit).toFixed(1)} {unit}
          {:else}
            @ {radToDeg(summary.peakAccelTheta).toFixed(1)}°
          {/if}
        </span>
      </button>
    </div>

    {#if summary.singularCount > 0}
      <p class="warn-note">
        {summary.singularCount} singular (limit) sample(s) flagged and omitted from plots.
      </p>
    {/if}
  </section>

  <!-- Point Forces -->
  <section class="card">
    <div class="section-head">
      <h3>Point Forces ({studio.loads.forces.length})</h3>
      <button type="button" id="btn-add-force" class="btn-sm" onclick={addForce}>+ Force</button>
    </div>

    {#if studio.loads.forces.length === 0}
      <p class="empty-hint">No point forces defined.</p>
    {:else}
      {#each studio.loads.forces as f (f.id)}
        <div class="load-item">
          <div class="load-head">
            <label class="load-enable">
              <input
                type="checkbox"
                checked={f.enabled}
                onchange={(e) =>
                  updateForce(f.id, { enabled: (e.currentTarget as HTMLInputElement).checked })}
              />
              <strong>{f.name}</strong>
            </label>
            <button type="button" class="btn-del" onclick={() => removeForce(f.id)} title="Remove force">
              ×
            </button>
          </div>
          <div class="load-grid">
            <label>
              <span>Joint</span>
              <select
                value={f.anchor.kind === 'joint' ? f.anchor.jointId : 'P'}
                onchange={(e) =>
                  updateForce(f.id, {
                    anchor: {
                      kind: 'joint',
                      jointId: (e.currentTarget as HTMLSelectElement).value as MechanismJointId,
                    },
                  })}
              >
                {#each topo.movingJoints as jid (jid)}
                  <option value={jid}>{jid}</option>
                {/each}
              </select>
            </label>
            <label>
              <span>Frame</span>
              <select
                value={f.mode}
                onchange={(e) =>
                  updateForce(f.id, {
                    mode: (e.currentTarget as HTMLSelectElement).value as 'fixed' | 'path',
                  })}
              >
                <option value="fixed">Global (Fx, Fy)</option>
                <option value="path">Path (Ft, Fn)</option>
              </select>
            </label>
            <label>
              <span>{f.mode === 'fixed' ? `Fx (${fUnit})` : `Ft (${fUnit})`}</span>
              <input
                type="number"
                class="mono"
                step="5"
                value={Number(forceToDisplay(f.vector[0], unit).toFixed(3))}
                onchange={(e) => {
                  const v = Number((e.currentTarget as HTMLInputElement).value);
                  if (Number.isFinite(v)) {
                    updateForce(f.id, { vector: [displayToForce(v, unit), f.vector[1]] });
                  }
                }}
              />
            </label>
            <label>
              <span>{f.mode === 'fixed' ? `Fy (${fUnit})` : `Fn (${fUnit})`}</span>
              <input
                type="number"
                class="mono"
                step="5"
                value={Number(forceToDisplay(f.vector[1], unit).toFixed(3))}
                onchange={(e) => {
                  const v = Number((e.currentTarget as HTMLInputElement).value);
                  if (Number.isFinite(v)) {
                    updateForce(f.id, { vector: [f.vector[0], displayToForce(v, unit)] });
                  }
                }}
              />
            </label>
          </div>
          <div class="window-row">
            <label class="load-enable">
              <input
                type="checkbox"
                checked={Boolean(f.angleWindowDeg)}
                onchange={(e) =>
                  updateForce(f.id, {
                    angleWindowDeg: (e.currentTarget as HTMLInputElement).checked ? [0, 180] : null,
                  })}
              />
              <span>Active window (°)</span>
            </label>
            {#if f.angleWindowDeg}
              <div class="win-inputs">
                <input
                  type="number"
                  class="mono"
                  step="5"
                  value={f.angleWindowDeg[0]}
                  onchange={(e) => {
                    const v = Number((e.currentTarget as HTMLInputElement).value);
                    if (Number.isFinite(v) && f.angleWindowDeg) {
                      updateForce(f.id, { angleWindowDeg: [v, f.angleWindowDeg[1]] });
                    }
                  }}
                />
                <span>to</span>
                <input
                  type="number"
                  class="mono"
                  step="5"
                  value={f.angleWindowDeg[1]}
                  onchange={(e) => {
                    const v = Number((e.currentTarget as HTMLInputElement).value);
                    if (Number.isFinite(v) && f.angleWindowDeg) {
                      updateForce(f.id, { angleWindowDeg: [f.angleWindowDeg[0], v] });
                    }
                  }}
                />
              </div>
            {/if}
          </div>
        </div>
      {/each}
    {/if}
  </section>

  <!-- Link Torques -->
  <section class="card">
    <div class="section-head">
      <h3>Link Torques ({studio.loads.torques.length})</h3>
      <button type="button" id="btn-add-torque" class="btn-sm" onclick={addTorque}>+ Torque</button>
    </div>

    {#if studio.loads.torques.length === 0}
      <p class="empty-hint">No link torques defined.</p>
    {:else}
      {#each studio.loads.torques as t (t.id)}
        <div class="load-item">
          <div class="load-head">
            <label class="load-enable">
              <input
                type="checkbox"
                checked={t.enabled}
                onchange={(e) =>
                  updateTorque(t.id, { enabled: (e.currentTarget as HTMLInputElement).checked })}
              />
              <strong>{t.name}</strong>
            </label>
            <button type="button" class="btn-del" onclick={() => removeTorque(t.id)} title="Remove torque">
              ×
            </button>
          </div>
          <div class="load-grid">
            <label>
              <span>Link</span>
              <select
                value={t.linkId}
                onchange={(e) =>
                  updateTorque(t.id, {
                    linkId: (e.currentTarget as HTMLSelectElement).value as MovingLinkId,
                  })}
              >
                {#each movingLinks as ml (ml.id)}
                  <option value={ml.id}>{ml.label}</option>
                {/each}
              </select>
            </label>
            <label>
              <span>Torque ({tUnit})</span>
              <input
                type="number"
                class="mono"
                step="0.5"
                value={Number(torqueToDisplay(t.torqueNm, unit).toFixed(3))}
                onchange={(e) => {
                  const v = Number((e.currentTarget as HTMLInputElement).value);
                  if (Number.isFinite(v)) updateTorque(t.id, { torqueNm: displayToTorque(v, unit) });
                }}
              />
            </label>
          </div>
        </div>
      {/each}
    {/if}
  </section>

  <!-- Linear Springs -->
  <section class="card">
    <div class="section-head">
      <h3>Springs ({studio.loads.springs.length})</h3>
      <button type="button" id="btn-add-spring" class="btn-sm" onclick={addSpring}>+ Spring</button>
    </div>

    {#if studio.loads.springs.length === 0}
      <p class="empty-hint">No springs defined.</p>
    {:else}
      {#each studio.loads.springs as s (s.id)}
        <div class="load-item">
          <div class="load-head">
            <label class="load-enable">
              <input
                type="checkbox"
                checked={s.enabled}
                onchange={(e) =>
                  updateSpring(s.id, { enabled: (e.currentTarget as HTMLInputElement).checked })}
              />
              <strong>{s.name}</strong>
            </label>
            <button type="button" class="btn-del" onclick={() => removeSpring(s.id)} title="Remove spring">
              ×
            </button>
          </div>
          <div class="load-grid">
            <label>
              <span>Anchor A</span>
              <select
                value={s.anchorA.kind === 'joint' ? s.anchorA.jointId : 'O4'}
                onchange={(e) =>
                  updateSpring(s.id, {
                    anchorA: {
                      kind: 'joint',
                      jointId: (e.currentTarget as HTMLSelectElement).value as MechanismJointId,
                    },
                  })}
              >
                {#each topo.allJoints as jid (jid)}
                  <option value={jid}>{jid}</option>
                {/each}
              </select>
            </label>
            <label>
              <span>Anchor B</span>
              <select
                value={s.anchorB.kind === 'joint' ? s.anchorB.jointId : 'P'}
                onchange={(e) =>
                  updateSpring(s.id, {
                    anchorB: {
                      kind: 'joint',
                      jointId: (e.currentTarget as HTMLSelectElement).value as MechanismJointId,
                    },
                  })}
              >
                {#each topo.allJoints as jid (jid)}
                  <option value={jid}>{jid}</option>
                {/each}
              </select>
            </label>
            <label>
              <span>k ({kUnit})</span>
              <input
                type="number"
                class="mono"
                min="0"
                step="0.1"
                value={Number(stiffnessToDisplay(s.stiffnessNPerMm, unit).toFixed(4))}
                onchange={(e) => {
                  const v = Number((e.currentTarget as HTMLInputElement).value);
                  if (Number.isFinite(v) && v >= 0) {
                    updateSpring(s.id, { stiffnessNPerMm: displayToStiffness(v, unit) });
                  }
                }}
              />
            </label>
            <label>
              <span>Free L₀ ({unit})</span>
              <input
                type="number"
                class="mono"
                min="0"
                step="5"
                value={Number(mmToDisplay(s.freeLengthMm, unit).toFixed(2))}
                onchange={(e) => {
                  const v = Number((e.currentTarget as HTMLInputElement).value);
                  if (Number.isFinite(v) && v >= 0) {
                    updateSpring(s.id, { freeLengthMm: displayToMm(v, unit) });
                  }
                }}
              />
            </label>
            <label>
              <span>Preload ({fUnit})</span>
              <input
                type="number"
                class="mono"
                step="2"
                value={Number(forceToDisplay(s.preloadN ?? 0, unit).toFixed(2))}
                onchange={(e) => {
                  const v = Number((e.currentTarget as HTMLInputElement).value);
                  if (Number.isFinite(v)) {
                    updateSpring(s.id, { preloadN: displayToForce(v, unit) });
                  }
                }}
              />
            </label>
          </div>
        </div>
      {/each}
    {/if}
  </section>

  <!-- Gravity & Inertia -->
  <section class="card">
    <h3>Gravity &amp; Link Inertia</h3>
    <label class="check-row">
      <span>Include gravity (−Y, 9.81 m/s²)</span>
      <input
        id="toggle-gravity"
        type="checkbox"
        checked={studio.loads.gravityEnabled}
        onchange={(e) =>
          (studio.loads = {
            ...studio.loads,
            gravityEnabled: (e.currentTarget as HTMLInputElement).checked,
          })}
      />
    </label>
    <label class="check-row">
      <span>Include inertial torque (½ ω² dI_eq/dθ)</span>
      <input
        id="toggle-inertia"
        type="checkbox"
        checked={studio.loads.inertiaEnabled}
        onchange={(e) =>
          (studio.loads = {
            ...studio.loads,
            inertiaEnabled: (e.currentTarget as HTMLInputElement).checked,
          })}
      />
    </label>

    {#if studio.loads.gravityEnabled || studio.loads.inertiaEnabled}
      <div class="inertia-table">
        <div class="inertia-hdr">
          <span>Link</span>
          <span>Mass ({mUnit})</span>
          <span>I_G (kg·m²)</span>
        </div>
        {#each movingLinks as ml (ml.id)}
          {@const props = studio.loads.linkInertias[ml.id]}
          <div class="inertia-row">
            <span class="link-lbl" title={ml.label}>{ml.id}</span>
            <input
              type="number"
              class="mono"
              min="0"
              step="0.1"
              value={Number(massToDisplay(props?.massKg ?? 0, unit).toFixed(3))}
              onchange={(e) => {
                const v = Number((e.currentTarget as HTMLInputElement).value);
                if (Number.isFinite(v) && v >= 0) {
                  updateLinkInertia(ml.id, 'massKg', displayToMass(v, unit));
                }
              }}
            />
            <input
              type="number"
              class="mono"
              min="0"
              step="0.0005"
              value={props?.inertiaKgM2 ?? 0}
              onchange={(e) => {
                const v = Number((e.currentTarget as HTMLInputElement).value);
                if (Number.isFinite(v) && v >= 0) {
                  updateLinkInertia(ml.id, 'inertiaKgM2', v);
                }
              }}
            />
          </div>
        {/each}
      </div>
    {/if}
  </section>
</div>

<style>
  .analysis-panel {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 12px;
  }

  .card {
    background: var(--bg-surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .card h3 {
    margin: 0;
    font-size: 12px;
    font-weight: 600;
    color: var(--text-primary);
  }

  .section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .btn-accent {
    background: var(--accent);
    color: #ffffff;
    border-color: var(--accent);
    font-size: 11px;
    font-weight: 600;
    padding: 4px 9px;
  }

  .btn-accent:hover {
    background: var(--accent-hover);
    border-color: var(--accent-hover);
  }

  .btn-sm {
    font-size: 11px;
    padding: 2px 8px;
  }

  .row,
  .check-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 12px;
    color: var(--text-secondary);
  }

  .num-input {
    width: 82px;
    padding: 3px 6px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-surface-subtle);
    font-size: 12px;
  }

  .kpi-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
  }

  .kpi-card {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
    padding: 7px 8px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-surface-subtle);
    text-align: left;
  }

  .kpi-label {
    font-size: 10px;
    color: var(--text-muted);
    text-transform: uppercase;
    letter-spacing: 0.03em;
  }

  .kpi-val {
    font-size: 13px;
    font-weight: 700;
    color: var(--text-primary);
  }

  .kpi-sub {
    font-size: 10px;
    color: var(--text-muted);
  }

  .warn-note {
    margin: 0;
    font-size: 11px;
    color: var(--warning);
  }

  .empty-hint {
    margin: 0;
    font-size: 11px;
    color: var(--text-muted);
  }

  .load-item {
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    padding: 7px;
    background: var(--bg-surface-subtle);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .load-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .load-enable {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 11px;
  }

  .btn-del {
    padding: 0 6px;
    font-size: 13px;
    line-height: 1.2;
    color: var(--text-muted);
    border: none;
    background: transparent;
  }

  .btn-del:hover {
    color: var(--danger);
    background: var(--danger-soft);
  }

  .load-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
  }

  .load-grid label {
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: 10px;
    color: var(--text-muted);
  }

  .load-grid input,
  .load-grid select {
    width: 100%;
    padding: 3px 5px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-surface);
    font-size: 11px;
    color: var(--text-primary);
  }

  .window-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    font-size: 11px;
  }

  .win-inputs {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }

  .win-inputs input {
    width: 52px;
    padding: 2px 4px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-surface);
    font-size: 11px;
  }

  .inertia-table {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin-top: 4px;
  }

  .inertia-hdr,
  .inertia-row {
    display: grid;
    grid-template-columns: 64px 1fr 1fr;
    gap: 6px;
    align-items: center;
    font-size: 11px;
  }

  .inertia-hdr {
    font-size: 10px;
    color: var(--text-muted);
  }

  .link-lbl {
    font-family: var(--font-mono);
    font-size: 11px;
    color: var(--text-secondary);
  }

  .inertia-row input {
    width: 100%;
    padding: 2px 5px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-surface-subtle);
    font-size: 11px;
  }
</style>
