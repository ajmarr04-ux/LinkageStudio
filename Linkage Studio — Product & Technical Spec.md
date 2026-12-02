# Linkage Studio — Product & Technical Spec

Dec 1, 2026 · @Alex M

## Overview

Linkage Studio is a browser-only tool for designing planar 4-bar and 6-bar linkages. It works in two directions: edit link lengths and watch the traced curve update (forward), or supply a target curve and get candidate linkages that trace it (inverse). It ships as a static site on GitHub Pages, built and deployed by GitHub Actions, with no backend.

**Audience.** Practicing mechanical engineers doing concept design. The rigor target sits between a teaching toy and a CAD/MBD package: numerically correct kinematics, units, real constraints, and exports you can take into CAD. It is not a dynamics or stress tool.

**In scope (v1)**

- Kinematics only (positions; velocities as a diagnostic), planar, revolute joints, single DOF.
- Mechanisms: 4-bar, Watt II and Stephenson III 6-bars.
- Forward simulation with live editing, diagnostics and animation.
- Inverse path synthesis with full-rotation, timing, bounding-box, max-link-length and fixed-pivot constraints.
- Target-path import from drawing, SVG and CSV/JSON.
- Save/share via URL, export to JSON, SVG and DXF.

**Non-goals (v1)**

- Forces, torques, inertia, tolerance analysis.
- Prismatic (slider) joints, gears, cams, spatial linkages.
- Accounts, cloud storage or any server-side compute.

## User stories

**Forward**

1. As an engineer, I pick a 4-bar preset, drag the pivots and coupler point, and see the coupler curve redraw in real time.
2. I type exact link lengths in mm and read off the Grashof class, transmission-angle range and any dead points.
3. I switch to a Stephenson III 6-bar and see where the second loop fails to assemble over the crank cycle.
4. I animate the mechanism at a chosen crank speed and scrub to a specific crank angle.
5. I export the linkage as DXF to sketch it in CAD, and as SVG for a report.

**Inverse**

6. I draw or import the path my end effector must follow and get a ranked list of 4-bar linkages that trace it with a fully rotating crank.
7. I tell it the fixed pivots must sit inside a mounting region and no link may exceed 150 mm.
8. I mark that the tool must reach point A at crank 0° and point B at crank 120° (timing).
9. A 4-bar fit is not good enough, so I run the same target against Watt II and Stephenson III and compare errors.
10. I pick a candidate, switch to forward mode with it loaded, and hand-tune it.

**Sharing**

11. I copy a URL that reopens the exact linkage and target for a colleague.

## Supported mechanisms

v1 ships three mechanisms. Both 6-bars were chosen because they are common path generators and because each solves as a chain of two closed-form RR dyads, which keeps the forward solver exact and fast enough for synthesis. (This corrects my earlier suggestion of Watt I: Watt I has a binary ground link and needs a coupled solve, so it moves to later work with Stephenson I/II.)

| Mechanism | Structure | Trace point P | Design variables |
| --- | --- | --- | --- |
| 4-bar | Ground pivots O2, O4; crank O2A, coupler AB, rocker O4B | Any point on coupler ABP | 9: O2(x,y), O4(x,y), a, b, c, P(u,v) in coupler frame |
| Watt II | Two 4-bars in series. Ground is ternary (O2, O4, O6). Rocker O4BE is ternary and drives the second loop E–F–O6 | On second coupler EFP | 15: O2, O4, O6, a, b, c, E(u,v) on rocker, \|EF\|, \|FO6\|, P(u,v) |
| Stephenson III | A 4-bar whose coupler point C drives a dyad C–D–O6 to ground | On link CDP | 15: O2, O4, O6, a, b, c, C(u,v) on coupler, \|CD\|, \|DO6\|, P(u,v) |

Timed synthesis adds one more variable to each: the crank phase offset θ0.

Textbooks don't agree on Watt/Stephenson naming, so the app defines every mechanism by its joint graph and shows a labelled schematic. The name is only a label.

**Data model**

- A mechanism is a graph: joints (id, position) and rigid links (an ordered list of joint ids). One link is ground and one ground-adjacent link is the input crank.
- Each mechanism type has a solve plan: an ordered list of steps (`crank`, `dyad(j1, j2, L1, L2, branch)`, `rigid(point, frame-joints, u, v)`). The forward solver just runs the plan. New topologies that decompose into dyads become new plans, not new solver code.
- Each dyad stores a branch flag (+1/−1) for which of the two circle intersections to take (the assembly mode).

**Conventions**

- World frame in millimetres (display units switchable to inches), +x right, +y up.
- Angles in degrees in the UI and radians internally, CCW positive from +x.
- The crank angle θ is the absolute angle of O2A. One cycle is θ ∈ \[θ0, θ0 + 360°).

## Forward mode requirements

Forward mode takes a fully specified linkage and draws the traced curve live, updating within one animation frame of any edit.

**Editing**

- FR-1: Drag any joint or the trace point on the canvas. Moving a ground pivot changes the ground link. Moving a moving joint changes the lengths of the links attached to it, recomputed at the current crank angle.
- FR-2: A parameter panel shows every design variable as a numeric field and a slider. Edits from canvas and panel stay in sync.
- FR-3: Lock any length or pivot so dragging can't change it.
- FR-4: Snap to a grid (configurable pitch) and to whole-number lengths, both toggleable.
- FR-5: Undo/redo (at least 100 steps).
- FR-6: Presets: crank-rocker, double-crank, Chebyshev straight-line, Hoeken, a Watt II example and a Stephenson III example.

**Curve output**

- FR-7: Sweep the crank through 360° at a configurable resolution (default 720 samples) and draw the trace-point curve. Also optionally draw the paths of every other joint.
- FR-8: Where the mechanism cannot assemble, the curve breaks visibly and the unreachable crank range is shaded on a crank-angle strip.
- FR-9: Tick marks along the curve every N° of crank, plus a direction arrow, so the speed variation along the path is visible.

**Diagnostics panel**

- FR-10: Grashof classification of every 4-bar loop (crank-rocker, double-crank, double-rocker, change-point, non-Grashof).
- FR-11: Full-rotation check for the actual crank, including 6-bar second-loop assembly.
- FR-12: Transmission angle of each loop over the cycle: min/max shown, with a warning below a configurable threshold (default 40°).
- FR-13: Dead points and branch-switch points, listed by crank angle.
- FR-14: Curve stats: bounding box, arc length, and peak trace-point speed per unit crank speed.
- FR-15: Mechanism footprint (bounding box of all joints over the cycle) shown as a dashed rectangle.

**Animation**

- FR-16: Play/pause, speed in rpm, scrub slider for crank angle, step ±1°.
- FR-17: Optional ghost frames (N evenly spaced poses overlaid).
- FR-18: Switch branch (assembly mode) per dyad with a toggle.

## Forward kinematics

Every supported mechanism solves exactly by running its plan: place the crank tip, then solve each dyad by circle–circle intersection, then place rigid points. There's no iteration, so one pose costs about 100 floating-point operations, and a 720-sample curve is well under 0.1 ms.

**Crank**

```latex
A = O_2 + a\,(\cos\theta,\ \sin\theta)
```

**RR dyad.** Known joints P1, P2, lengths L1 (P1→J) and L2 (P2→J), branch σ = ±1:

```latex
d = \lVert P_2 - P_1 \rVert,\quad \hat e = \frac{P_2 - P_1}{d},\quad \hat n = (-\hat e_y,\ \hat e_x)
```

```latex
x = \frac{L_1^2 - L_2^2 + d^2}{2d},\qquad h = \sqrt{L_1^2 - x^2},\qquad J = P_1 + x\,\hat e + \sigma\,h\,\hat n
```

The dyad assembles only if |L1 − L2| ≤ d ≤ L1 + L2. If h² is negative by less than 1e-9 · (scale)², clamp it to 0. Otherwise the pose is infeasible, and that sample is marked unassembled.

**Rigid point.** For a point at local coordinates (u, v) in a link frame defined by joints J1→J2:

```latex
P = J_1 + u\,\hat e_{12} + v\,\hat n_{12}
```

**Solve plans**

| Mechanism | Plan |
| --- | --- |
| 4-bar | crank → A; dyad(A, O4; b, c) → B; rigid(A→B; u, v) → P |
| Watt II | crank → A; dyad(A, O4; b, c) → B; rigid(O4→B; E) → E; dyad(E, O6; \|EF\|, \|FO6\|) → F; rigid(E→F; P) → P |
| Stephenson III | crank → A; dyad(A, O4; b, c) → B; rigid(A→B; C) → C; dyad(C, O6; \|CD\|, \|DO6\|) → D; rigid(C→D; P) → P |

**Branches and limits**

- σ stays fixed while h > 0, so the solution is continuous along a branch.
- When a dyad hits h = 0 inside the sweep, that is a limit position: the crank can't go further. In this case, for the default "crank-driven" view, the curve stops there.
- An optional "trace full circuit" mode reverses the crank at each limit and flips that dyad's σ. This traces the whole closed circuit of double-rocker and 6-bar cases.
- The other branch's circuit is available via the FR-18 toggle and is never mixed in silently.

**Diagnostics formulas**

- Grashof, with s, l the shortest and longest links and p, q the others: crank can rotate fully iff s + l ≤ p + q and s is the crank or ground. Equality is flagged as change-point.
- Transmission angle for a dyad with lengths L1, L2 and spanning distance d:

```latex
\cos\mu = \frac{L_1^2 + L_2^2 - d^2}{2 L_1 L_2}
```

- Trace-point velocity per unit crank speed comes from central differences on the sampled curve. Analytic Jacobians are deferred until accuracy needs them.
- Full rotation for a 6-bar = no unassembled samples on the chosen branch over 360°, checked at 1440 samples plus an analytic bracket check on each dyad's d(θ) extremes.

## Target path input

All importers produce one internal object: a target path in world millimetres, plus optional precision points and optional timing marks. The spline editor and SVG import are the primary routes for engineers; freehand is for quick sketches.

| Method | How it works | Notes |
| --- | --- | --- |
| Spline editor | Click control points; closed or open Catmull–Rom spline; drag to edit | Default. Precise and easy to tweak |
| Freehand | Pointer drawing, smoothed (moving average + Douglas–Peucker), then converted into an editable spline | For rough intent |
| SVG file | First `<path>` (or a user-picked one) sampled with the browser's native `getTotalLength` / `getPointAtLength` | Unit scale from viewBox + user-entered mm-per-unit |
| CSV / JSON | Columns `x,y` (mm), optional `theta` (deg) column for timing | Paste or upload |
| DXF (milestone 3) | LWPOLYLINE, POLYLINE, SPLINE, ARC entities from one layer | Lets CAD sketches come straight in |
| Precision points | Click up to 9 points; each can carry a crank angle | Used alone or alongside a path |

Photo/image tracing is out of scope for v1.

**Timing marks.** The user can pin any point on the target to a crank angle (e.g. P1 at 0°, P2 at 120°). Timing can be:

- **None:** shape only.
- **Partial:** pinned points only.
- **Full:** every sample has a crank angle (CSV with a theta column, or "uniform speed along path").

Angles can be relative: only the differences matter unless θ0 is locked.

**Placement.** The target has move/rotate/scale handles. For synthesis, each of position, orientation and scale is either **fixed** (the linkage must trace it exactly where it is drawn) or **free** (any similar copy is acceptable, and the linkage is transformed to match).

**Preprocessing pipeline**

1. Convert units to mm and drop duplicate points.
2. Decide open vs closed: closed if the endpoint gap is under 2% of path length, overridable.
3. Resample to N points evenly spaced by arc length (N = 128 closed, 64 open).
4. Self-intersecting targets (figure-eights) are allowed. Coupler curves can self-cross.
5. Direction of travel: either direction accepted unless timing is set, in which case the timing defines it.
6. Open targets are matched against the best-fitting sub-arc of the coupler curve, not the whole closed curve. This matters most for real tasks like a pick-and-place stroke where only part of the cycle is functional.

## Inverse mode requirements

Inverse mode returns a ranked set of candidate linkages that best approximate the target while satisfying every hard constraint. It does not promise an exact match. An arbitrary curve generally can't be traced exactly by a 4- or 6-bar, so every result reports its error in millimetres.

**Constraints.** All the constraints you asked for are in v1. Hard constraints reject a candidate; soft ones add a weighted penalty.

| Constraint | Default | Type | Enforcement |
| --- | --- | --- | --- |
| Full crank rotation | On | Hard | Every dyad assembles over 360° on one branch. Grashof pre-check rejects 4-bars cheaply before simulation |
| Timing pins | Off | Hard (tolerance) or soft | Trace point within tol (default 0.5 mm) of each pinned point at its crank angle, with free or locked θ0 |
| Crank direction | Either | Hard | CW / CCW / either |
| Max link length | Off | Hard | Every link and every rigid offset (u, v distance) ≤ Lmax |
| Min link length | 2 mm | Hard | Avoids degenerate links |
| Max length ratio | 20 | Soft | Longest/shortest link. Keeps designs buildable |
| Mechanism bounding box | Off | Hard | All joints and links stay in a rectangle over the whole cycle |
| Ground-pivot region | Off | Hard | Each of O2/O4/O6 inside its own rectangle, or locked to an exact point |
| Min transmission angle | 30° | Soft (hard optional) | Penalty below threshold, for each loop |
| Precision points | Off | Hard (tolerance) | Curve passes within tol (default 0.05 mm) of each point, in order |

All constraints can be combined. The UI warns when the combination is very tight, e.g. a box smaller than the target, or Lmax shorter than half the target's span.

**About precision points.** Classical theory allows up to 9 precision points for an untimed 4-bar, and 5 with timing. v1 doesn't ship exact Burmester/homotopy solvers. Instead it honors precision points inside the optimizer as tight-tolerance constraints and reports the achieved residual. If more points are requested than the theory allows, the app warns that an exact fit is generally impossible.

**Running a synthesis**

- IR-1: Choose one or more mechanism types. Each runs in its own worker in parallel.
- IR-2: Effort presets: Quick (\~5 s), Normal (\~30 s), Thorough (\~2 min), each with a configurable cap. Show a progress bar and a live best-error chart, with Cancel; partial results are kept.
- IR-3: Results stream in as found. The list holds the top 10 *distinct* candidates per type (duplicates and near-cognates are collapsed by parameter distance).
- IR-4: "Refine current" runs only the local optimizer, starting from the linkage open in forward mode.
- IR-5: A seed field makes runs reproducible.

**Results**

- IR-6: Each candidate shows a thumbnail overlay, RMS and max deviation (mm and % of target size), min transmission angle, footprint, and which soft constraints it violates.
- IR-7: Selecting a candidate overlays its curve and animated mechanism on the target, with a colour-coded deviation plot along the path.
- IR-8: "Open in forward mode" loads the candidate for hand tuning. The target stays visible as a reference, and the error readout stays live while you edit.

## Synthesis algorithm

Synthesis is a four-stage pipeline: a fast shape lookup in a precomputed atlas gives good starting points, a constrained global search explores from them, a local least-squares polish tightens the best few, and a final pass ranks and deduplicates. Because every candidate evaluation is a closed-form forward solve (\~20 µs), a Normal run evaluates millions of linkages.

### Stage 1 — Atlas lookup (shape seeding)

- The target is resampled to N complex points z\_k = x\_k + i·y\_k and transformed with an FFT to Fourier coefficients Z\_n.
- **Shape signature** (invariant to position, rotation, scale and start point): magnitudes |Z\_n| for n = ±1…±6, divided by |Z\_1|. These 12 numbers are quantized to 8 bits. Mirror direction is handled by also testing the signature with n and −n swapped.
- The atlas is a precomputed table of normalized linkages, each stored with its curve's signature. Lookup is a brute-force L2 scan; \~150k entries × 12 bytes takes under 10 ms in a worker, so no spatial index is needed.
- For the best 500 signature matches, the exact alignment is computed in closed form. For every cyclic start shift s, the optimal complex scale-rotation is c\_s = ⟨w\_s, z⟩ / ⟨w\_s, w\_s⟩ (w = candidate curve, centred). All shifts are evaluated at once via FFT cross-correlation.
- Each match's linkage is transformed by its optimal similarity so it lands on the target. It is then checked against hard constraints, and the best \~200 become seeds.
- **Timed targets:** atlas curves are also stored sampled at uniform crank angle, so the same alignment runs with the shift tied to θ0.
- **Open targets:** v1 skips the atlas and relies on Stage 2 with a larger budget. Sub-arc atlas matching is future work.

### Stage 2 — Global search (differential evolution)

- **Algorithm:** self-adaptive DE (jDE, current-to-best/1/bin), population 10·D where D = 9–16 variables. Initial population = atlas seeds + uniform random samples within bounds.
- **Bounds** come from the target and constraints. Pivots lie within the ground-pivot regions, or within 3× the target's extent if none is set. Lengths lie in \[Lmin, min(Lmax, 4× the target diagonal)\].
- **Constraint handling:** Deb's feasibility rules. A feasible candidate always beats an infeasible one, and between infeasible ones the smaller total violation wins. This avoids hand-tuning penalty weights for hard constraints. Soft constraints add weighted penalties to the fit error.
- **Early rejection:** cheap checks run before the full sweep (Grashof for the 4-bar loop, Lmax, pivot regions). A sweep aborts at the first unassembled sample, which removes most infeasible candidates fast.
- **Parallelism:** one worker per selected mechanism type, plus extra independent DE islands when cores allow (`navigator.hardwareConcurrency`), migrating best individuals every 50 generations.

### Fit error by target kind

| Target | Error E (mm) |
| --- | --- |
| Closed, untimed | Simulate 256 samples, resample the curve by arc length to N, then take the min over cyclic shift and direction of the RMS point distance (FFT). Also report max deviation |
| Open, untimed | One-sided distance from each target point to the nearest point on the curve polyline. The matched curve parameters must be monotonic, and the matched sub-arc length must be within ±20% of the target length. The rest of the cycle (the return stroke) is free but still bound by the bounding box |
| Timed (partial or full) | RMS of \|P(θ\_i + θ0) − T\_i\| over timed points. θ0 is a design variable, or solved by a 1-D golden-section inner search |
| Precision points | Hard constraint: min distance from each point to the curve ≤ tol, in the given order. Points not met add to violation |
| Scale free | The optimal scale of the target is solved in closed form inside E, and the result reports it |

### Stage 3 — Local refinement

- The 10 best distinct candidates from Stage 2 are polished with Levenberg–Marquardt on the residual vector (fit residuals + soft-penalty residuals). It uses a finite-difference Jacobian and projects back into bounds after each step.
- A candidate that becomes infeasible during polishing reverts to its last feasible point.

### Stage 4 — Rank, dedupe, cognates

- Rank by fit error, then by min transmission angle as the tie-break.
- Collapse near-duplicates whose normalized parameter vectors are closer than 2%.
- For 4-bar results, "Show cognates" computes the two Roberts–Chebyshev cognates analytically. They trace the identical curve with different pivots and lengths, and often satisfy a packaging constraint the original misses. Each cognate is re-checked against all constraints.

### Expected performance

| Run | Budget | Rough evaluations (4 workers) |
| --- | --- | --- |
| Quick | \~5 s | \~1M |
| Normal | \~30 s | \~6M |
| Thorough | \~2 min | \~24M |

These assume \~50k evaluations/s per worker in TypeScript. Stage 2 profiling in milestone 3 decides whether a Rust/WASM kernel is needed (see Architecture).

## UI layout and interactions

One screen with a large canvas, a right-hand panel that changes with the mode, and a crank-angle strip along the bottom. It is designed desktop-first for 1280 px and wider; on tablets it is usable for viewing, and synthesis still runs.

| Region | Contents |
| --- | --- |
| Top bar | Forward / Inverse mode toggle, mechanism type, units (mm/in), undo/redo, Share link, Export menu, theme |
| Canvas | Pan/zoom (wheel, pinch, drag on empty space), grid with rulers, linkage, curve, target, constraint regions (boxes as dashed rectangles, pivot regions as tinted areas), deviation colouring |
| Right panel — Forward | Tabs: **Parameters** (all variables, lock toggles, branch toggles) and **Diagnostics** (FR-10–15) |
| Right panel — Inverse | Tabs: **Target** (import, edit, timing pins, placement free/fixed), **Constraints** (table from the inverse section, each with on/off and value), **Run** (types, effort, seed, progress + best-error chart), **Results** (ranked candidate cards) |
| Bottom strip | Crank angle scrubber, play/pause, rpm, unassembled ranges shaded, timing pins shown as markers |

**Interactions**

- Hovering a joint shows its coordinates; hovering a link shows its length; hovering the curve shows the crank angle at that point.
- Constraint boxes and pivot regions are drawn and resized directly on the canvas.
- Keyboard: Space play/pause, ←/→ step 1°, Ctrl+Z / Ctrl+Shift+Z undo/redo, F fit view, G grid snap, 1/2 switch mode.
- Numeric fields accept simple expressions (`120/2+5`) and unit suffixes (`3in`).
- The canvas has keyboard-focusable joints; panel controls are fully labelled for screen readers. Colour is never the only carrier of meaning: deviation uses colour plus a width scale.

## Data formats, sharing and export

One versioned JSON document describes a session. URLs, saved files and autosave all use it.

```json
{
  "schema": "linkage-studio/1",
  "units": "mm",
  "mechanism": {
    "type": "fourbar",
    "params": {"O2": [0, 0], "O4": [80, 0], "a": 25, "b": 70, "c": 60, "P": [35, 20]},
    "branches": [1],
    "theta0": 0
  },
  "target": {
    "closed": true,
    "points": [[10, 40], [12, 44]],
    "timing": [{"index": 0, "theta": 0}],
    "precision": [],
    "placement": {"position": "fixed", "rotation": "fixed", "scale": "fixed"}
  },
  "constraints": {"fullRotation": true, "maxLink": 150, "box": [[-50, -50], [200, 150]]},
  "view": {"center": [60, 20], "zoom": 3}
}
```

**Share link.** The JSON is compressed (deflate via the browser's `CompressionStream`) and base64url-encoded into the URL hash (`#s=…`), so nothing is sent to a server. A typical 4-bar is under 200 characters. Long targets are simplified to at most 64 spline control points before encoding; if the link would still exceed \~8 kB, the user gets a JSON download instead.

**Autosave.** The current session is saved to `localStorage` on every change, plus a list of up to 20 named saves. Storage failures are caught and shown as a notice, never a crash.

**Exports**

| Format | Contents |
| --- | --- |
| JSON | Full session (above) |
| SVG | Mechanism at the current pose, the curve, optional target and dimensions, in mm |
| DXF (R12 ASCII) | Layers: LINKS (lines between joints), PIVOTS (circles), CURVE (polyline), TARGET. 1 unit = 1 mm. Opens in SolidWorks, Fusion, Onshape, AutoCAD |
| CSV | Curve samples: theta, Px, Py, and every joint's x, y |
| PNG / GIF | Snapshot, or animated cycle (GIF via an in-browser encoder) |
| Parameter table | Copy as Markdown/TSV for pasting into a report |

## Architecture and tech stack

The stack is TypeScript end to end, with a framework-free kinematics core shared by the UI, the synthesis workers and the CI atlas generator, so the same code produces every curve. "Speed" is read two ways: fast to build (small, familiar tools, no backend) and fast to run (canvas rendering, workers, closed-form solver).

| Layer | Choice | Why |
| --- | --- | --- |
| Build | Vite | Instant dev server, static output for Pages |
| Language | TypeScript (strict) | One language for app, workers and CI scripts |
| UI | Svelte 5 | Small bundle, fine-grained reactivity for live sliders, little boilerplate |
| Rendering | HTML Canvas 2D with a retained scene and a dirty-flag redraw | Thousands of curve points at 60 fps. SVG only for export |
| Core | `packages/core`: mechanisms, solve plans, diagnostics, error metrics, Fourier tools. Pure functions on `Float64Array`, no DOM | Testable in Node; reused in workers and CI |
| Synthesis | `packages/synth`: atlas lookup, jDE, LM, running in Web Workers via Comlink | Keeps the UI responsive; parallel across cores |
| FFT | Small in-house radix-2 FFT (N ≤ 512) | No dependency; N is tiny |
| File parsing | Native SVG DOM for paths; `dxf-parser` for DXF (milestone 3) |  |
| Optional accelerator | Rust → WASM kernel for the Stage 2 evaluation loop | Only if profiling shows TS below \~30k evals/s per worker |

**Repository layout**

```
/apps/web            Svelte app (Vite)
/packages/core       kinematics + metrics (no deps)
/packages/synth      synthesis pipeline + worker entry
/tools/atlas         Node script that generates atlas binaries
/tests/fixtures      reference linkages and expected curves
/.github/workflows   ci.yml, deploy.yml, atlas.yml
```

**Performance budgets**

| Metric | Budget |
| --- | --- |
| Initial JS (gzip), excluding atlas | ≤ 150 kB |
| Atlas files (gzip), lazy-loaded when inverse mode opens | ≤ 3 MB per mechanism type |
| Forward re-solve + redraw after an edit | ≤ 8 ms at 720 samples |
| Time to interactive on a mid-range laptop | ≤ 1.5 s |
| Atlas lookup | ≤ 50 ms |
| Single fitness evaluation | ≤ 25 µs (TS), ≤ 8 µs (WASM) |

The atlas is cached by the browser (fingerprinted file names, long cache headers) and optionally by a service worker for offline use.

## Build and deployment

The site deploys to GitHub Pages from GitHub Actions on every push to `main`. The atlas is regenerated only when the kinematics core or the generator changes, and is cached otherwise.

&#91;embedded content: deploy pipeline · 5 steps, 1 cache check\]

Pull requests run the same lint and test job but don't deploy. The atlas cache key is a hash of `packages/core/**` and `tools/atlas/**`, so a solver change always rebuilds the atlas with matching code.

**Workflows**

| File | Trigger | Steps |
| --- | --- | --- |
| `ci.yml` | pull\_request, push | pnpm install (cached), ESLint, `tsc --noEmit`, Vitest, build, Playwright smoke tests against `vite preview`, bundle-size check vs budget |
| `deploy.yml` | push to main, manual | Run ci job → restore atlas from `actions/cache` (or generate on a miss) → `vite build` with `base: '/<repo>/'` → `actions/upload-pages-artifact` → `actions/deploy-pages`. Permissions `pages: write`, `id-token: write`; concurrency group `pages` |
| `atlas.yml` | manual dispatch | Force-regenerate the atlas (e.g. new density settings) and attach it as a workflow artifact for inspection |

**Repo setup:** Settings → Pages → Source = "GitHub Actions". No secrets are required.

**Atlas generation** (`tools/atlas`, Node, uses `packages/core`)

- 4-bar: ground length normalized to 1. Link lengths a, b, c are sampled log-uniform in \[0.1, 5\]. Kept only if the crank rotates fully and the min transmission angle is ≥ 20°. Coupler points (u, v) come from a grid over \[−2, 2\]².
- Watt II and Stephenson III: same approach over their 15-variable space, with full-rotation filtering on both loops.
- Entries closer than a threshold in signature space are deduplicated, keeping \~150k per type.
- A fixed RNG seed makes builds reproducible. Target runtime is under 15 minutes on a standard runner, parallelized with `worker_threads`.
- Output: one binary per type (header + int8 signatures + float16 parameters), plus a JSON manifest with the version, seed and counts.

## Testing and validation

Correctness of the kinematics core is the priority, because every curve, atlas entry and synthesis result depends on it. It is validated against independent references, not just against itself.

**Kinematics core (Vitest)**

- Loop-closure check: for random valid linkages, every solved pose satisfies all link lengths to 1e-9 relative error.
- Reference mechanisms with known curves: the Chebyshev and Hoeken straight-line linkages (straightness within published tolerance over the stated crank range), and a parallelogram linkage (coupler points trace circles).
- Roberts–Chebyshev cognates trace identical curves (max difference < 1e-6 mm).
- Grashof classification over an enumerated table of all link-length orderings.
- Branch continuity: no jumps larger than a small multiple of the step size along any sweep.
- Cross-check: 20 fixture linkages exported from a CAD/MBD tool (e.g. a SolidWorks or Onshape sketch) with joint positions at 10° steps, agreeing to 1e-4 mm.

**Synthesis (Vitest, longer suite)**

- Round-trip: generate a curve from a known linkage, run synthesis on it, and require RMS error < 0.5% of target size on Quick for 4-bars and on Normal for 6-bars.
- Every hard constraint has a test where it is active and binding, and the returned candidates satisfy it.
- Timing round-trip: pins taken from a known linkage are recovered with θ0 within 0.5°.
- Determinism: same seed and inputs give identical top results.

**Import / export**

- SVG paths with arcs, transforms and relative commands; CSV with and without theta; DXF round-trip (export, re-import, compare).
- Share links round-trip losslessly for all presets.

**End-to-end (Playwright)**

- Load a preset, drag a joint, verify the diagnostics update.
- Draw a target, run Quick synthesis, open the top result in forward mode.
- Open a share link in a fresh browser and get the same state.

**Benchmarks** run in CI and fail the build if forward re-solve or fitness evaluation regresses by more than 25% against the stored baseline.

## Milestones, future work and open questions

The build is sequenced so each milestone ships a usable tool to Pages. 4-bar forward mode is useful on its own after milestone 1, and the hardest risk (synthesis quality) is tested by milestone 3.

| # | Milestone | Scope | Exit criteria |
| --- | --- | --- | --- |
| 1 | 4-bar forward | Core solver, canvas, editing, diagnostics, animation, presets, CI + Pages deploy | Kinematics test suite green; live at the Pages URL |
| 2 | 6-bar forward + I/O | Watt II and Stephenson III plans, branch toggles, share links, autosave, JSON/SVG/DXF/CSV export | Both 6-bars pass loop-closure and CAD cross-check fixtures |
| 3 | 4-bar synthesis | Target import (spline, freehand, SVG, CSV), atlas pipeline, jDE + LM in workers, full-rotation, Lmax and box constraints, results UI, cognates, DXF import | Round-trip test < 0.5% RMS on Quick; profiling decision on WASM |
| 4 | Full constraints + 6-bar synthesis | Timing pins, precision points, pivot regions, transmission angle, open targets, 6-bar atlases | All constraint tests green; 6-bar round-trip on Normal |
| 5 | Polish | GIF export, service-worker offline mode, accessibility pass, docs page with worked examples | Lighthouse ≥ 90 on performance and accessibility |

**Future work (post-v1)**

- Watt I and Stephenson I/II (need a coupled two-loop Newton solve rather than sequential dyads).
- Exact precision-point synthesis (Burmester for 4-bars; homotopy continuation for higher counts).
- Slider (prismatic) joints, i.e. slider-crank-based 6-bars.
- Sub-arc atlas matching for open targets.
- Velocity/acceleration plots and a simple quasi-static torque estimate.
- Image tracing of a target from a photo or drawing.

**Open questions**

- [ ] Default units: mm, or should the app remember a per-user preference? - Answer: mm default, include inches as a selection
- [ ] Is DXF the right CAD hand-off, or does your team's CAD prefer STEP sketches or a parameter table driving a template part? - Answer: I don't know
- [ ] Should pin/joint diameters be modelled for clearance (a physical-size check in the box constraint), or treat joints as points in v1? - Answer: For v1, treat joints as points. Clearance can be added on later.
- [ ] Is a public GitHub Pages site acceptable for work use, or does it need to be a private repo with Pages access restricted (GitHub Enterprise)? - Answer: Maybe but for now its just going to be me using it so it shouldnt matter.
