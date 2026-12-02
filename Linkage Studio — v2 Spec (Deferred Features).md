# Linkage Studio — v2 Spec (Deferred Features)

Dec 1, 2026 · @Alex M

## Overview

v2 adds the eight features deferred from the v1 spec. It turns Linkage Studio from a curve tool into a usable concept-design tool, mainly through motion and torque analysis, physical clearance checks and slider joints. Everything still runs in the browser on GitHub Pages; nothing in v2 needs a backend.

**What v2 adds**

| Feature | Source in v1 spec | Why it matters at work |
| --- | --- | --- |
| Velocity, acceleration, input torque | Future work | Sizing a motor and checking speeds is the next question after "does it trace the path" |
| Joint size and clearance | Open question (answer: "add later") | Real links have width and pins; v1 treats them as lines and points |
| Slider (prismatic) joints | Non-goal | Slider-cranks and guided mechanisms are everywhere in machinery |
| Remaining 6-bar types, general solver | Future work | Covers the other Watt/Stephenson layouts and input choices |
| Exact precision-point synthesis | Future work | Guaranteed hits at a few critical points instead of best-fit |
| Open-target atlas matching | Future work | Faster, better synthesis for partial strokes |
| Image tracing | Non-goal | Start from a photo or scanned sketch |
| CAD hand-off beyond DXF | Open question (answer: "don't know") | Kept small and gated on finding out what your CAD workflow needs |

**Principles carried over from v1**

- One kinematics core shared by the UI, the synthesis workers and the CI atlas build.
- Every result reports its error or uncertainty in real units.
- v1 sessions and share links keep opening unchanged; the schema migrates forward.

**Correction to v1.** The v1 spec said Watt I needs a coupled iterative solve. That's wrong: with a ground-adjacent input, Watt I also solves as two sequential dyads, exactly like Watt II. It was deferred only to keep v1's scope small. It's now in the first v2 milestone, and the v1 doc has been corrected.

## Velocity, acceleration and input torque

This adds analytic velocity and acceleration for every joint and link, plus the crank torque needed to carry user-defined loads. Torque comes from the virtual-work method, so it needs no free-body diagrams. It's a quasi-static estimate: friction is ignored, and inertia is optional.

**Kinematics derivatives.** Each dyad J (|J − P1| = L1, |J − P2| = L2) is differentiated along the same solve plan as positions. Velocity comes from a 2×2 linear solve:

```latex
(J - P_1)\cdot(\dot J - \dot P_1) = 0,\qquad (J - P_2)\cdot(\dot J - \dot P_2) = 0
```

Acceleration comes from the same matrix with a new right-hand side:

```latex
(J - P_1)\cdot(\ddot J - \ddot P_1) = -\lVert \dot J - \dot P_1 \rVert^2,\qquad (J - P_2)\cdot(\ddot J - \ddot P_2) = -\lVert \dot J - \dot P_2 \rVert^2
```

Rigid points use the link's angular velocity ω = ((J2 − J1) × (J̇2 − J̇1)) / |J2 − J1|². The matrix determinant is zero exactly at limit positions (h = 0), where velocities blow up; those angles are flagged rather than plotted.

All derivatives are computed per unit crank angle (d/dθ, d²/dθ²) and scaled by the crank speed ω₂ for display. Changing rpm is then a rescale, not a re-solve. v2 assumes constant crank speed.

**Loads (user-defined)**

- Force at any point: a fixed vector, or normal/tangent to the path. Either can be active over the whole cycle or only over a crank-angle window (e.g. the working stroke).
- Torque on any link (e.g. a rocker driving a load).
- Linear spring between any two points (stiffness k, free length, optional preload).
- Gravity: per-link mass with its centre of gravity (CG) at the link centroid by default, or user-placed.

**Input torque by virtual work**

```latex
T_{in}(\theta) = -\Big(\sum_k \mathbf F_k\cdot\frac{d\mathbf P_k}{d\theta} + \sum_j M_j\,\frac{d\varphi_j}{d\theta} + \sum_s \mathbf F_s\cdot\frac{d\mathbf P_s}{d\theta}\Big)
```

Here the F\_k are applied forces (including gravity, m·g at each CG), the M\_j are applied link torques and the F\_s are spring forces. The sign is such that a positive T\_in is what the motor must supply.

**Optional inertia.** With masses and centroidal inertias entered, the extra torque at constant crank speed is

```latex
T_{inertia}(\theta) = \tfrac12\,\omega_2^2\,\frac{dI_{eq}}{d\theta},\qquad I_{eq}(\theta) = \sum_i \Big(m_i \Big\lVert \frac{d\mathbf G_i}{d\theta}\Big\rVert^2 + I_{G,i}\Big(\frac{d\varphi_i}{d\theta}\Big)^2\Big)
```

where G\_i is link i's CG and I\_G,i its centroidal moment of inertia. A link's mass and inertia can be auto-estimated from its outline (next section), a material density and a thickness.

**Outputs**

- A plot panel against crank angle with selectable series: trace-point speed and acceleration, link angular velocities and accelerations, input torque (split into load, spring, gravity and inertia parts), and mechanical advantage.
- Summary: peak and RMS torque, peak speed and acceleration, and the crank angle of each peak.
- Canvas overlay: velocity arrows on joints at the current pose.
- CSV export of every series.
- Units: N and N·m (or lbf and in·lbf when inches are selected); rpm for crank speed.

**In synthesis.** "Peak input torque ≤ X" becomes an optional soft constraint, and so does "peak trace-point acceleration ≤ X". Each uses the loads defined in the session.

## Joint size, link outlines and interference

This gives links real width and joints real pin and boss diameters. It adds layers (which links sit at which depth), and checks over the whole cycle for collisions between links that share a layer. v1 behaviour (lines and points) remains the default, so nothing changes until the user turns physical geometry on.

**Geometry model**

- Joint: pin diameter and boss (outer) diameter. Defaults: 6 mm pin, 14 mm boss.
- Binary link: a "stadium" (two boss circles joined by tangent lines) with a configurable bar width. A ternary link is the convex hull of its three bosses, optionally with a user-set fillet.
- Ground: pivot bosses plus an optional user-drawn mounting-plate polygon.
- Layer: an integer per link, like stacking plates. Joints automatically span the layers of the links they connect. A colour-coded layer stack view shows the order.
- Optional per-link thickness and material density, used for the mass/inertia estimate in the previous section.

**Checks over the cycle** (at 1° resolution, refined near contact)

| Check | Rule | Result shown |
| --- | --- | --- |
| Same-layer interference | Outlines of two links on the same layer must not overlap, except at their shared joint | Crank ranges with contact; red highlight at the current pose |
| Pin pass-through | A pin crossing a layer must not sweep through a link on that layer | Same |
| Minimum clearance | Closest distance between same-layer outlines ≥ user value (default 1 mm) | Min clearance and the crank angle where it occurs |
| Envelope | The swept area of all outlines stays inside the bounding box | Replaces the v1 point-based box check when physical geometry is on |
| Ground plate | Moving links on the plate's layer stay off the plate | Same |

**Implementation.** Outlines are convex shapes (stadiums and hulls), so overlap uses the separating-axis test on capsules and convex polygons. A broad phase (axis-aligned box check) skips far-apart pairs. That's about 15 link pairs for a 6-bar × 360 poses, which is cheap.

**In synthesis.** "No same-layer interference" and "min clearance ≥ X" become optional hard constraints. Layers are auto-assigned for each candidate by graph colouring of the links that would otherwise collide, and the result reports how many layers it needs.

**Export.** DXF gains a layer per link stack level containing the true outlines, with circles at the pin diameter. That's enough to laser-cut a cardboard or acrylic prototype directly.

## Slider joints and linear actuators

This adds prismatic (P) joints and a second input type, the linear actuator (cylinder or lead screw). Each new dyad type still has a closed-form solution, so slider mechanisms keep the speed of the v1 solver.

**New solve-plan steps**

| Step | Geometry | Solution |
| --- | --- | --- |
| RRP dyad | Joint J slides on a line (point Q, direction d, fixed or carried by a link) and is linked to known P1 by length L1 | J = Q + s·d with \|Q + s·d − P1\| = L1, a quadratic in s; branch picks the root |
| RPR dyad | A link from P1 passes through a sliding/pivoting block at P2 (inverted slider) | Link direction = (P2 − P1) / \|P2 − P1\|; no branch |
| PRR dyad | Mirror of RRP: the slider line is on the moving side | Same quadratic |
| Actuator input | A link of variable length ℓ between two pivots, ℓ ∈ \[ℓmin, ℓmax\] | Becomes an RRR dyad with ℓ as a given length |

**Presets added**

- Slider-crank, centred and offset.
- Inverted slider-crank (Whitworth quick-return).
- Crank-rocker driving a slider through a dyad (a common 6-bar press/feeder layout).
- Cylinder-driven 4-bar (actuator replaces the crank, as in clamps, lifts and dump mechanisms).

**Drawing and editing.** A slider shows as a block on a dashed guide line. The guide's angle and offset are editable and can be dragged. An actuator draws as a cylinder whose barrel and rod lengths show the stroke.

**Cycle definition.** A rotary input still sweeps 360°. An actuator input sweeps its stroke from ℓmin to ℓmax and back, and every plot's x-axis switches from crank angle to stroke position.

**New diagnostics**

- Slider stroke and its endpoint positions.
- Time ratio (quick-return ratio) for crank-driven sliders.
- Pressure angle at each slider (the angle between the push force and the slide direction), with a warning threshold. Default 30°, configurable like the transmission angle.
- For actuator inputs: required actuator force over the stroke (from the virtual-work method in the velocity/torque section, with force replacing torque), and the stroke needed to reach the target pose range.

**In synthesis.** Slider line angle and offset become design variables. For actuator-driven mechanisms, "full rotation" is replaced by "the stroke range covers the target" and "actuator length stays within \[ℓmin, ℓmax\]". Catalogue cylinder sizes are entered as these bounds.

## Remaining 6-bar types and a general solver

Instead of hand-writing a solve plan for each new mechanism, v2 compiles the plan from the joint graph. That covers every Watt and Stephenson layout and input choice, slider variants and user-built mechanisms. Mechanisms that reduce to dyads keep the closed-form speed; only those containing a triad fall back to Newton iteration.

**Plan compiler**

1. Validate mobility with Grübler's equation and reject anything that isn't 1 DOF.

```latex
M = 3(n - 1) - 2j
```

(n links including ground, j single-DOF joints; revolute and prismatic both count as one.)

2. Mark ground joints and the input as known.
3. Repeat: if an unknown joint connects through two links to two known points, emit a dyad step (RRR, RRP, RPR or PRR). If a link has two known joints, emit rigid steps for its other points.
4. If unknowns remain with no dyad available, the rest is a higher-class group, in practice a triad for 6-bars. Emit a Newton step for just that group's loop-closure equations.
5. Store the plan with its class ("closed form" or "iterative") and show it in the mechanism info panel.

Example: in a Stephenson 6-bar with a ternary ground, driving the crank gives two sequential dyads (the v1 case). Driving the binary link in the two-link path between the ternaries leaves the floating ternary tied to three moving or fixed points: a triad.

**Newton step (triad groups)**

- Unknowns: the group's joint coordinates. Residuals: its link-length (and slider) equations. Solved with damped Newton–Raphson and an analytic Jacobian.
- Start from the previous pose. The first pose is the one the user drew or dragged, so a valid start always exists.
- Step-halving if residuals grow. Convergence: < 1e-10 mm within 20 iterations, otherwise the sample is marked unassembled.
- Branch tracking: a triad can have up to 6 assembly modes. Continuity from the previous pose keeps one mode. A sign change in the Jacobian determinant flags a singularity, as h = 0 does for dyads.
- "Find other assemblies" runs multi-start Newton at the current crank angle and lists the distinct poses found.
- Velocity and acceleration reuse the converged Jacobian, so they stay exact.

**Catalogue and custom builder**

- The mechanism picker lists every 1-DOF 6-bar revolute layout with a ground-adjacent input: both chains (Watt and Stephenson), each choice of ground and input. Each entry has a schematic and its solve class.
- Textbooks name these inversions differently. The app shows a name only as a label, with a note on which convention it follows (see open questions).
- Custom builder: place joints and draw links (up to 8 links). The compiler validates and solves it, or explains why not (wrong DOF, overconstrained loop).

**In synthesis.** Each newly supported type gets a CI-built atlas. Iterative types cost about 5–10× more per evaluation, so their effort presets stretch accordingly, and the UI shows the expected run time before starting.

## Exact precision-point synthesis

This adds classical exact synthesis for 4-bars with timed precision points (2 to 5 points), using the complex-number standard dyad form. Exact points also combine with v1's optimizer, so a design can hit critical points exactly while best-fitting the rest of the path. Untimed 9-point synthesis and exact 6-bar synthesis remain out of scope; both need large polynomial-homotopy solves that aren't practical in a browser.

**Formulation.** Each side of the 4-bar is a dyad with ground-pivot-to-joint vector W and joint-to-trace-point vector Z (complex numbers). For each position j relative to position 1, with path displacement δ\_j:

```latex
W\,(e^{i\beta_j} - 1) + Z\,(e^{i\alpha_j} - 1) = \delta_j
```

The crank side uses the prescribed crank rotations β\_j (the timing) and the coupler rotations α\_j. The rocker side uses the same α\_j and its own free rotations γ\_j.

| Timed points | Free choices per dyad | Method | Solutions |
| --- | --- | --- | --- |
| 2–3 | 2 angles (3 points) | Pick free angles, then a linear complex solve | Infinite; user or optimizer picks the free choices |
| 4 | 1 parameter | Burmester circle-point / centre-point curves, sampled | A 1-parameter family; drawn on the canvas for picking pivots |
| 5 | 0 | Burmester points: intersect two compatibility conditions by sweep + bisection + Newton | Finite (up to 4 per side) |

**Defect filtering.** Exact solutions often look right at the points but fail in motion. Every candidate goes through the forward solver and is rejected or flagged for:

- **Branch defect:** the points lie on different assembly branches.
- **Order defect:** the points are reached out of sequence.
- **Rotation defect:** the crank can't turn fully, when full rotation is required.

All v1 constraints (box, Lmax, pivot regions, transmission angle) are then applied as filters.

**Hybrid mode (exact points + best fit).** For 2–4 timed points, the free choices become the design variables for the v1 jDE + LM pipeline. Every candidate passes exactly through the precision points by construction, and the optimizer only minimizes the fit error on the rest of the target. v1's tolerance-based handling of precision points remains for untimed points and 6-bars.

**UI**

- In the Target tab, precision points gain a "timed, exact" option.
- With 4 points, the circle-point and centre-point curves draw on the canvas. Clicking a point on a centre-point curve picks that ground pivot and shows the resulting linkage.
- With 5 points, the Burmester-point solutions are listed as candidates, each marked with its defect status.

**Optional, new (not a v1 deferral): rigid-body guidance.** The same equations with the coupler rotations α\_j prescribed instead of β\_j guide a body through 2–5 given poses (position + angle). This is the classic "move a part from here to there in this orientation" problem and costs little extra, so it's included as optional scope.

## Open-target atlas matching

Open targets (a stroke covered by only part of the cycle) get the same atlas seeding that closed targets have in v1. It works by matching the target against sub-arcs of atlas curves. Storing every possible sub-arc would blow the download budget, so v2 uses a two-tier search: a small precomputed filter, then curves regenerated on the fly from their stored parameters.

**Signature: the turning function.** For an open curve, take the tangent angle as a function of normalized arc length s ∈ \[0, 1\], minus its mean. This is invariant to translation, scale and rotation. A 16-term DCT of it, quantized to 8 bits, is the compact signature.

**Tier 1: coarse filter (precomputed)**

- Each atlas curve stores a 16-bin histogram of curvature × local arc length, plus its total absolute turning. That's an extra \~17 bytes per entry, about 2.5 MB for 150k entries, in a separate file loaded only for open targets.
- Score: how well the target's curvature budget "fits inside" the curve's (a sub-arc can't turn more, or bend more sharply, than its parent curve). Keep the top 2000 curves.

**Tier 2: exact sub-arc match (computed in the browser)**

- Regenerate each of the 2000 curves from its stored linkage parameters with the forward solver (256 samples each, a few ms in total).
- For window lengths covering 10–90% of the perimeter in 12 steps, compare the target's turning function against every start offset. This uses FFT cross-correlation, in both directions of travel.
- Take the best 200 (curve, window) pairs, compute each one's similarity transform (Procrustes, as in v1), check hard constraints, and pass them to Stage 2 as seeds.

**Timed open targets.** When the target carries timing, the window is fixed in crank-angle span rather than arc length, which shrinks the search to one window length.

**Expected effect.** v1 sends open targets straight to differential evolution with a larger budget. Seeding should cut time-to-good-result substantially on strokes like the J-hook and S-curve test shapes. The test suite measures this rather than assuming it (see Testing).

**Budget.** Tier 1 is under 10 ms; Tier 2 is under 1.5 s in one worker. Both run before Stage 2 and are shown in the progress bar.

## Image tracing

The user drops in a photo or scan of a sketch, picks the curve, sets the scale with two clicks, and gets an editable target spline. Tracing is done with a small in-house pipeline rather than OpenCV.js, which would add \~8 MB for a few functions. Images never leave the browser.

**Pipeline**

1. **Load and straighten.** Load PNG, JPEG or WebP (plus HEIC in Safari, the only browser that decodes it) and downscale to at most 2000 px on the long side. Optional 4-corner perspective correction for photos of paper taken at an angle.
2. **Clean up.** Convert to greyscale, blur lightly, and run adaptive thresholding (local mean) so uneven lighting doesn't break lines. Sliders control threshold and line thickness.
3. **Thin lines.** Skeletonize (Zhang–Suen) so a pen stroke becomes a 1-px centre line instead of two edges.
4. **Trace.** Walk the skeleton into polylines, splitting at junctions. Short spurs are removed (length threshold).
5. **Pick.** Candidate curves draw over the image; the user clicks one (or several to join). A lasso can restrict the search to a region.
6. **Fit.** Simplify (Douglas–Peucker), fit a spline, and hand off to the normal target editor.
7. **Scale.** Click two points and enter the real distance between them (e.g. a ruler in the photo). Axis directions can be set by a third click if the image is rotated.

**Accuracy expectations.** For a clean pen line on white paper scanned at 300 dpi, the trace should sit within one pen width of the drawn line. Phone photos depend on lighting and angle, so the UI keeps the image underlaid at adjustable opacity while editing, and the user can correct the spline by eye.

**Out of scope.** Photos of physical mechanisms (identifying links from a picture), multi-colour drawings with overlapping curves, and handwriting recognition of dimensions.

## CAD hand-off beyond DXF

The right hand-off depends on which CAD package your team uses, which is still open. So v2 commits only to a cheap, CAD-neutral parameter export. Anything CAD-specific waits until that question is answered.

**Committed: parameter export**

- A plain-text file of named values: link lengths, pivot coordinates, trace-point offsets, slider angles, pin and boss diameters, and layer numbers. All in the session's units, one `"name" = value` per line.
- That format matches SolidWorks' linked equation files, so a template part or assembly can be driven directly. Other CAD tools can read the same names from the CSV variant.
- Names are stable across sessions (e.g. `L_crank`, `O2_x`), so one template keeps working for every design.

**Candidates, pending the CAD question**

| Option | What it gives | Effort | Notes |
| --- | --- | --- | --- |
| DXF with true outlines | Laser-cut or sketch-ready link profiles | Small | Already covered by the joint-size section |
| Template assembly | A ready-made parametric assembly in your CAD that reads the parameter file | Small in this app; done once in CAD | Best fit if the team standardizes on one CAD |
| Per-pose DXF set | Mechanism outlines at N crank angles on separate layers | Small | Quick interference review in 2D CAD |
| STEP (extruded links) | 3D solids at a chosen pose | Medium to large | Needs a geometry kernel in the browser; only worth it if 2D hand-offs fall short |

Whichever is chosen, exports stay in-browser and never upload anything.

## Architecture and schema changes

The v1 stack stays: Vite, TypeScript, Svelte 5, Canvas and Web Workers. Most v2 work lands in the shared core as new modules, plus one new package for image processing. The biggest structural change is that solve plans are compiled from the graph instead of hand-written per mechanism.

| Area | Change |
| --- | --- |
| `packages/core` | Plan compiler; new step types (RRP, RPR, PRR, actuator, Newton group); analytic derivatives; virtual-work torque; geometry and collision module; Burmester/standard-form solvers |
| `packages/synth` | Variables generated from the graph instead of fixed per type; new constraints (torque, accel, clearance, actuator stroke); hybrid exact-point mode; two-tier open-target seeding |
| `packages/trace` (new) | Thresholding, skeletonization, tracing and spline fit. Loaded only when the user opens image import |
| `tools/atlas` | Atlases for each new mechanism type plus the open-target histogram file. Same cache-key rule (hash of core + tools) |
| UI | Plot panel, loads editor, layer stack view, mechanism catalogue and custom builder, Burmester curve overlay, image-trace wizard |

**Schema `linkage-studio/2`**

- `mechanism` becomes a graph: `joints` (id, kind R or P, position, slider axis), `links` (joint ids, layer, width, thickness, mass), `ground`, `input` (kind rotary or actuator, with stroke limits).
- New top-level blocks: `loads`, `physical` (pin/boss defaults, clearance), `analysis` (rpm, plot selections).
- A pure migration function turns any v1 document into v2. v1 share links are migrated on open and keep working forever. Migration tests cover every v1 preset.

**Performance budgets (additions to v1)**

| Metric | Budget |
| --- | --- |
| Velocity + acceleration + torque over 720 samples | ≤ 3 ms |
| Interference check over a full cycle, 6-bar | ≤ 20 ms |
| Newton step per sample, triad | ≤ 20 µs typical |
| Initial JS increase | ≤ 40 kB gzip (trace package and plots lazy-loaded) |
| Image trace end to end, 2000 px image | ≤ 1.5 s |

## Testing

Each feature is checked against an independent reference: a textbook case, an identity that must hold, or a CAD/MBD result. The v1 suite and the 28-shape test set keep running unchanged.

| Feature | Key tests |
| --- | --- |
| Velocity / acceleration | Analytic results match central differences to 1e-6. Crank-tip speed = a·ω exactly. Spot checks against a textbook worked example and one MBD run (e.g. SolidWorks Motion) |
| Torque | Energy balance: ∮ T\_in dθ = net work of the loads over a cycle (springs and gravity integrate to zero). A static case checked by hand with free-body diagrams |
| Interference | Hand-built colliding and near-miss cases; contact angles match a brute-force polygon-clipping reference |
| Sliders / actuators | Slider-crank position against the closed-form formula; quick-return ratio against the textbook formula |
| Plan compiler | Every catalogue entry compiles. Grübler rejects 0- and 2-DOF graphs. Compiled plans reproduce the hand-written v1 plans exactly |
| Newton triads | Loop closure to 1e-10. Branch continuity over 360°. Agreement with a dyad-solvable inversion of the same chain at shared poses |
| Exact synthesis | 3/4/5-point textbook problems (e.g. from Erdman & Sandor) reproduce published solutions. Every returned solution hits its points to 1e-6 mm. Defect filter catches seeded branch/order defects |
| Open-target atlas | On the open test shapes (arc, J-hook, S-curve, straight line), seeded runs reach a given error in less time than unseeded v1 runs. If they don't, the feature is reworked or dropped |
| Image tracing | Synthetic images (rendered test shapes, plus noise, blur, tilt and shading) traced back within 1 px RMS. A small set of real scans and photos checked by hand |
| Migration | Every v1 preset and saved fixture opens in v2 with an identical curve |

## Prioritization and milestones

The order is set by value to day-to-day engineering work against build effort. Motion and torque analysis plus the parameter export ship first, then slider joints and clearance checks. The heavier solver and synthesis work comes after.

&#91;embedded content: v2 features · value at work vs build effort (my estimate)\]

Placements are judgment calls, not measurements. The exact-synthesis and general-solver items sit right because both need new numerical machinery; sliders and clearance reuse the existing solver.

| # | Milestone | Scope | Exit criteria |
| --- | --- | --- | --- |
| v2.1 | Analysis | Velocity, acceleration, loads, virtual-work torque, plot panel, parameter export | Energy-balance and MBD spot-check tests pass |
| v2.2 | Compiler + sliders | Plan compiler (dyad steps), RRP/RPR/PRR, actuator input, slider presets, Watt I, schema v2 + migration | Compiled plans equal v1 plans; every v1 link still opens |
| v2.3 | Physical geometry | Pins, bosses, outlines, layers, interference and clearance checks, outline DXF, synthesis constraints | Interference suite passes; cycle check ≤ 20 ms |
| v2.4 | Full catalogue | Newton triad steps, every 6-bar inversion and input, custom builder, new atlases | All catalogue entries compile and close loops to 1e-10 |
| v2.5 | Exact synthesis | Standard-form dyads, Burmester curves and points, defect filter, hybrid mode, optional body guidance | Textbook problems reproduced |
| v2.6 | Open targets + tracing | Two-tier open-target seeding, image-trace wizard | Seeded beats unseeded on the open test shapes; trace within 1 px on synthetic images |

**Open questions**

- [ ] Which CAD package does your team use? This decides the CAD hand-off beyond the parameter export.
- [ ] Which textbook naming convention should the 6-bar labels follow (e.g. Norton, Erdman & Sandor, or McCarthy)? Sources disagree, and the v1 "Stephenson III" label should be checked against the one you use.
- [ ] Is constant crank speed enough for torque estimates, or do you need a motor speed–torque curve?
- [ ] Keep rigid-body guidance (moving a part through given poses) in v2.5, or drop it to keep scope tight?
- [ ] For interference checks, should links default to all on separate layers (no collisions possible) or to one layer (every overlap flagged)?
