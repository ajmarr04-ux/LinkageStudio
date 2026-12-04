<script lang="ts">
  import {
    compileSolvePlan,
    validateMobility,
    type GraphJoint,
    type GraphLink,
    type MechanismGraph,
    type Vec2,
  } from '@linkage-studio/core';
  import { studio } from '../state/studio.svelte.js';

  interface BuilderJoint {
    id: string;
    ground: boolean;
    x: number;
    y: number;
  }

  interface BuilderLink {
    id: string;
    j1: string;
    j2: string;
    length: number;
  }

  let mechName = $state('Custom Linkage');
  let joints = $state<BuilderJoint[]>([
    { id: 'O2', ground: true, x: 0, y: 0 },
    { id: 'O4', ground: true, x: 80, y: 0 },
    { id: 'A', ground: false, x: 25, y: 0 },
    { id: 'B', ground: false, x: 70, y: 55 },
  ]);
  let links = $state<BuilderLink[]>([
    { id: 'L1', j1: 'O2', j2: 'A', length: 25 },
    { id: 'L2', j1: 'A', j2: 'B', length: 70 },
    { id: 'L3', j1: 'O4', j2: 'B', length: 55 },
  ]);
  let inputPivot = $state('O2');
  let inputJoint = $state('A');
  let traceJoint = $state('B');

  let newJ1 = $state('O4');
  let newJ2 = $state('B');
  let newLen = $state(60);

  function loadTemplate(kind: '4bar' | '0dof' | '2dof' | '6bar') {
    if (kind === '4bar') {
      mechName = 'Custom 4-Bar';
      joints = [
        { id: 'O2', ground: true, x: 0, y: 0 },
        { id: 'O4', ground: true, x: 80, y: 0 },
        { id: 'A', ground: false, x: 25, y: 0 },
        { id: 'B', ground: false, x: 70, y: 55 },
      ];
      links = [
        { id: 'L1', j1: 'O2', j2: 'A', length: 25 },
        { id: 'L2', j1: 'A', j2: 'B', length: 70 },
        { id: 'L3', j1: 'O4', j2: 'B', length: 55 },
      ];
      inputPivot = 'O2';
      inputJoint = 'A';
      traceJoint = 'B';
    } else if (kind === '0dof') {
      mechName = 'Rigid 3-Bar Truss (0 DOF)';
      joints = [
        { id: 'O2', ground: true, x: 0, y: 0 },
        { id: 'O4', ground: true, x: 80, y: 0 },
        { id: 'A', ground: false, x: 40, y: 50 },
      ];
      links = [
        { id: 'L1', j1: 'O2', j2: 'A', length: 64 },
        { id: 'L2', j1: 'O4', j2: 'A', length: 64 },
      ];
      inputPivot = 'O2';
      inputJoint = 'A';
      traceJoint = 'A';
    } else if (kind === '2dof') {
      mechName = 'Underconstrained 5-Bar (2 DOF)';
      joints = [
        { id: 'O2', ground: true, x: 0, y: 0 },
        { id: 'O4', ground: true, x: 100, y: 0 },
        { id: 'A', ground: false, x: 20, y: 30 },
        { id: 'B', ground: false, x: 55, y: 60 },
        { id: 'C', ground: false, x: 90, y: 35 },
      ];
      links = [
        { id: 'L1', j1: 'O2', j2: 'A', length: 36 },
        { id: 'L2', j1: 'A', j2: 'B', length: 46 },
        { id: 'L3', j1: 'B', j2: 'C', length: 43 },
        { id: 'L4', j1: 'O4', j2: 'C', length: 36 },
      ];
      inputPivot = 'O2';
      inputJoint = 'A';
      traceJoint = 'B';
    } else {
      mechName = 'Custom 6-Bar Dyad Chain';
      joints = [
        { id: 'O2', ground: true, x: 0, y: 0 },
        { id: 'O4', ground: true, x: 80, y: 0 },
        { id: 'O6', ground: true, x: 155, y: 0 },
        { id: 'A', ground: false, x: 22, y: 0 },
        { id: 'B', ground: false, x: 75, y: 55 },
        { id: 'C', ground: false, x: 145, y: 60 },
      ];
      links = [
        { id: 'L1', j1: 'O2', j2: 'A', length: 22 },
        { id: 'L2', j1: 'A', j2: 'B', length: 72 },
        { id: 'L3', j1: 'O4', j2: 'B', length: 58 },
        { id: 'L4', j1: 'B', j2: 'C', length: 75 },
        { id: 'L5', j1: 'O6', j2: 'C', length: 62 },
      ];
      inputPivot = 'O2';
      inputJoint = 'A';
      traceJoint = 'C';
    }
  }

  function addJoint(ground: boolean) {
    const idx = joints.length + 1;
    const id = ground ? `O${idx * 2}` : `J${idx}`;
    joints = [...joints, { id, ground, x: 40 + idx * 15, y: ground ? 0 : 45 }];
  }

  function removeJoint(id: string) {
    joints = joints.filter((j) => j.id !== id);
    links = links.filter((l) => l.j1 !== id && l.j2 !== id);
  }

  function addLink() {
    if (links.length + 1 >= 8) return; // +1 for ground link => max 8 links
    if (newJ1 === newJ2) return;
    const id = `L${links.length + 1}`;
    links = [...links, { id, j1: newJ1, j2: newJ2, length: Math.max(2, newLen) }];
  }

  function removeLink(id: string) {
    links = links.filter((l) => l.id !== id);
  }

  const builtGraph = $derived.by<MechanismGraph>(() => {
    const gJoints: GraphJoint[] = joints.map((j) => ({
      id: j.id,
      kind: 'R',
      ...(j.ground ? { ground: true, pos: [j.x, j.y] as Vec2 } : { pos: [j.x, j.y] as Vec2 }),
    }));
    const groundIds = joints.filter((j) => j.ground).map((j) => j.id);
    const gLinks: GraphLink[] = [
      { id: 'ground1', label: 'Ground', group: 'ground', jointIds: groundIds },
      ...links.map((lk, idx) => ({
        id: lk.id,
        label: `Link ${lk.id} (${lk.j1}${lk.j2})`,
        group: (idx === 0 ? 'crank' : idx === 1 ? 'coupler1' : idx === 2 ? 'rocker1' : idx % 2 === 1 ? 'coupler2' : 'rocker2') as GraphLink['group'],
        jointIds: [lk.j1, lk.j2],
        lengths: [[lk.j1, lk.j2, lk.length] as [string, string, number]],
      })),
    ];
    const crankLink = links.find(
      (l) =>
        (l.j1 === inputPivot && l.j2 === inputJoint) ||
        (l.j2 === inputPivot && l.j1 === inputJoint),
    );
    return {
      joints: gJoints,
      links: gLinks,
      input: {
        kind: 'rotary',
        pivot: inputPivot,
        out: inputJoint,
        length: crankLink ? crankLink.length : 25,
        theta0: 0,
      },
      branches: Array.from({ length: Math.max(1, links.length) }, () => 1 as const),
      traceJoint,
    };
  });

  const validation = $derived.by(() => {
    const g = builtGraph;
    if (g.links.length > 8) {
      return {
        valid: false,
        dof: 0,
        solveClass: null as string | null,
        message: `Too many links (${g.links.length}). Custom builder supports up to 8 links.`,
      };
    }
    for (const l of links) {
      if (!Number.isFinite(l.length) || l.length <= 1e-6) {
        return {
          valid: false,
          dof: 0,
          solveClass: null as string | null,
          message: `Link ${l.id} (${l.j1}–${l.j2}) must have a positive length (> 0 mm).`,
        };
      }
    }
    for (let i = 0; i < joints.length; i++) {
      for (let k = i + 1; k < joints.length; k++) {
        const ji = joints[i]!;
        const jk = joints[k]!;
        if (Math.hypot(ji.x - jk.x, ji.y - jk.y) < 1e-3) {
          return {
            valid: false,
            dof: 0,
            solveClass: null as string | null,
            message: `Joints ${ji.id} and ${jk.id} have identical coordinates (${ji.x}, ${ji.y}).`,
          };
        }
      }
    }
    const mob = validateMobility(g);
    if (!mob.valid) {
      return {
        valid: false,
        dof: mob.dof,
        solveClass: null as string | null,
        message: mob.reason ?? `Invalid DOF (${mob.dof})`,
      };
    }
    try {
      const plan = compileSolvePlan(g, 'custom');
      if (plan.unresolvedJoints && plan.unresolvedJoints.length > 0) {
        return {
          valid: false,
          dof: mob.dof,
          solveClass: plan.solveClass,
          message: `Overconstrained or disconnected loop (unresolved: ${plan.unresolvedJoints.join(', ')})`,
        };
      }
      return {
        valid: true,
        dof: mob.dof,
        solveClass: plan.solveClass,
        message: `Valid 1-DOF mechanism (${mob.linkCount} links, ${mob.jointCount} joints) — ${plan.solveClass}`,
      };
    } catch (err) {
      return {
        valid: false,
        dof: mob.dof,
        solveClass: null as string | null,
        message: err instanceof Error ? err.message : 'Compilation failed',
      };
    }
  });

  function handleSimulate() {
    if (!validation.valid) return;
    const seed: Record<string, Vec2> = {};
    for (const j of joints) {
      seed[j.id] = [j.x, j.y];
    }
    studio.applyCustomMechanism(mechName, builtGraph, seed);
  }
</script>

<div
  class="modal-backdrop"
  id="custom-builder-modal"
  role="dialog"
  aria-modal="true"
  aria-label="Custom Mechanism Builder"
  tabindex="-1"
  onclick={(e) => {
    if (e.target === e.currentTarget) studio.customBuilderOpen = false;
  }}
  onkeydown={(e) => {
    if (e.key === 'Escape') studio.customBuilderOpen = false;
  }}
>
  <div class="builder-sheet">
    <header class="modal-head">
      <div>
        <h2>Custom Mechanism Builder (up to 8 links)</h2>
        <p class="sub">Define ground pivots, moving joints, and links. Live Grübler check: M = 3(n − 1) − 2j.</p>
      </div>
      <button
        type="button"
        class="btn-close"
        aria-label="Close builder"
        onclick={() => (studio.customBuilderOpen = false)}
      >
        ✕
      </button>
    </header>

    <div class="builder-body">
      <div class="template-bar">
        <span>Templates:</span>
        <button type="button" id="tpl-4bar" onclick={() => loadTemplate('4bar')}>4-Bar (1 DOF)</button>
        <button type="button" id="tpl-6bar" onclick={() => loadTemplate('6bar')}>6-Bar (1 DOF)</button>
        <button type="button" id="tpl-0dof" onclick={() => loadTemplate('0dof')}>0-DOF Truss</button>
        <button type="button" id="tpl-2dof" onclick={() => loadTemplate('2dof')}>2-DOF 5-Bar</button>
      </div>

      <div
        id="builder-dof-status"
        class="dof-banner"
        class:valid={validation.valid}
        class:invalid={!validation.valid}
        role="status"
      >
        <strong>{validation.valid ? '✓ Ready to Solve' : '✕ Invalid Mechanism'}:</strong>
        <span>{validation.message}</span>
      </div>

      <div class="builder-grid">
        <div class="col">
          <div class="col-head">
            <h3>Joints ({joints.length})</h3>
            <div class="btn-row">
              <button type="button" onclick={() => addJoint(true)}>+ Ground</button>
              <button type="button" onclick={() => addJoint(false)}>+ Moving</button>
            </div>
          </div>
          <div class="list">
            {#each joints as j (j.id)}
              <div class="row-item">
                <span class="tag" class:ground={j.ground}>{j.id}</span>
                <label class="mini">
                  x <input type="number" bind:value={j.x} step="5" />
                </label>
                <label class="mini">
                  y <input type="number" bind:value={j.y} step="5" />
                </label>
                <button type="button" class="del" onclick={() => removeJoint(j.id)} aria-label="Remove {j.id}">×</button>
              </div>
            {/each}
          </div>
        </div>

        <div class="col">
          <div class="col-head">
            <h3>Moving Links ({links.length} / 7 + Ground)</h3>
          </div>
          <div class="add-link-row">
            <select bind:value={newJ1} aria-label="Link start joint">
              {#each joints as j (j.id)}<option value={j.id}>{j.id}</option>{/each}
            </select>
            <span>—</span>
            <select bind:value={newJ2} aria-label="Link end joint">
              {#each joints as j (j.id)}<option value={j.id}>{j.id}</option>{/each}
            </select>
            <input type="number" bind:value={newLen} min="2" step="5" class="len-in" aria-label="Link length mm" />
            <button type="button" onclick={addLink} disabled={links.length >= 7}>+ Link</button>
          </div>
          <div class="list">
            {#each links as lk (lk.id)}
              <div class="row-item">
                <span class="tag">{lk.id}</span>
                <span class="mono">{lk.j1}–{lk.j2}</span>
                <label class="mini">
                  L <input type="number" bind:value={lk.length} min="2" step="1" /> mm
                </label>
                <button type="button" class="del" onclick={() => removeLink(lk.id)} aria-label="Remove {lk.id}">×</button>
              </div>
            {/each}
          </div>
        </div>
      </div>

      <div class="io-row">
        <label>
          Name
          <input type="text" bind:value={mechName} />
        </label>
        <label>
          Input Pivot
          <select bind:value={inputPivot}>
            {#each joints.filter((j) => j.ground) as j (j.id)}<option value={j.id}>{j.id}</option>{/each}
          </select>
        </label>
        <label>
          Driven Joint
          <select bind:value={inputJoint}>
            {#each joints.filter((j) => !j.ground) as j (j.id)}<option value={j.id}>{j.id}</option>{/each}
          </select>
        </label>
        <label>
          Trace Point
          <select bind:value={traceJoint}>
            {#each joints.filter((j) => !j.ground) as j (j.id)}<option value={j.id}>{j.id}</option>{/each}
          </select>
        </label>
      </div>
    </div>

    <footer class="modal-foot">
      <button type="button" class="btn-sec" onclick={() => (studio.customBuilderOpen = false)}>Cancel</button>
      <button
        type="button"
        id="btn-builder-simulate"
        class="btn-pri"
        disabled={!validation.valid}
        onclick={handleSimulate}
      >
        Compile &amp; Simulate
      </button>
    </footer>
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

  .builder-sheet {
    width: min(760px, 95vw);
    max-height: 88vh;
    background: var(--bg-surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg, 12px);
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

  .modal-head h2 { margin: 0; font-size: 16px; }
  .sub { margin: 3px 0 0; font-size: 11.5px; color: var(--text-muted); }

  .btn-close {
    border: 1px solid var(--border);
    background: var(--bg-surface-subtle);
    color: var(--text-primary);
    border-radius: var(--radius-sm);
    width: 28px;
    height: 28px;
    cursor: pointer;
  }

  .builder-body {
    padding: 14px 18px;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .template-bar {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    font-size: 12px;
  }

  .template-bar button {
    padding: 4px 8px;
    font-size: 11.5px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-surface-subtle);
    color: var(--text-primary);
    cursor: pointer;
  }

  .dof-banner {
    padding: 8px 12px;
    border-radius: var(--radius-sm);
    font-size: 12px;
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
  }

  .dof-banner.valid {
    background: rgba(15, 118, 110, 0.14);
    color: #0f766e;
    border: 1px solid rgba(15, 118, 110, 0.35);
  }

  .dof-banner.invalid {
    background: rgba(220, 38, 38, 0.12);
    color: #dc2626;
    border: 1px solid rgba(220, 38, 38, 0.35);
  }

  .builder-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
  }

  .col {
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .col-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }

  .col-head h3 { margin: 0; font-size: 12.5px; }

  .btn-row { display: flex; gap: 4px; }
  .btn-row button, .add-link-row button {
    padding: 3px 7px;
    font-size: 11px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-surface-subtle);
    color: var(--text-primary);
    cursor: pointer;
  }

  .add-link-row {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .len-in { width: 56px; }

  .list {
    display: flex;
    flex-direction: column;
    gap: 5px;
    max-height: 200px;
    overflow-y: auto;
  }

  .row-item {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 11.5px;
  }

  .tag {
    font-weight: 700;
    padding: 1px 6px;
    border-radius: 4px;
    background: var(--bg-surface-subtle);
    border: 1px solid var(--border);
    min-width: 28px;
    text-align: center;
  }

  .tag.ground {
    background: var(--accent-soft);
    color: var(--accent);
    border-color: var(--accent);
  }

  .mini { display: flex; align-items: center; gap: 3px; font-size: 11px; }
  .mini input { width: 54px; padding: 2px 4px; font-size: 11px; }

  .del {
    margin-left: auto;
    border: none;
    background: transparent;
    color: var(--text-muted);
    cursor: pointer;
    font-size: 14px;
  }

  .io-row {
    display: grid;
    grid-template-columns: 1.5fr 1fr 1fr 1fr;
    gap: 8px;
    font-size: 11.5px;
  }

  .io-row label {
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .modal-foot {
    padding: 12px 18px;
    border-top: 1px solid var(--border);
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }

  .btn-sec {
    padding: 6px 12px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border);
    background: var(--bg-surface-subtle);
    color: var(--text-primary);
    cursor: pointer;
  }

  .btn-pri {
    padding: 6px 14px;
    border-radius: var(--radius-sm);
    border: none;
    background: var(--accent);
    color: #fff;
    font-weight: 600;
    cursor: pointer;
  }

  .btn-pri:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
</style>
