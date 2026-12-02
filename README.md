# Linkage Studio

Browser-only planar 4-bar and 6-bar linkage kinematics & synthesis workbench. See [Linkage Studio — Product & Technical Spec.md](./Linkage%20Studio%20%E2%80%94%20Product%20&%20Technical%20Spec.md) for full product and technical details.

## Milestone 1 — 4-Bar Forward Mode

- **Kinematics Core (`packages/core`)**: Pure TypeScript (strict, zero runtime dependencies, `Float64Array` sweeps) implementing closed-form crank + RR dyad + rigid-point solve plans, Grashof classification, full-rotation check, transmission angle extremes, analytic dead points, curve stats, mechanism footprint, and Roberts–Chebyshev cognates.
- **Web Workbench (`apps/web`)**: Svelte 5 + Vite + HTML Canvas 2D retained-scene renderer with live joint dragging, expression & unit-aware numeric inputs (`mm`/`in`), parameter locks, grid & whole-number snapping, 150-step undo/redo, crank-angle scrubber with unassembled ranges, ghost frames, and presets (Crank-Rocker, Double-Crank, Hoeken, Chebyshev, Parallelogram).
- **CI & Pages Deploy (`.github/workflows`)**: Automated lint, typecheck, Vitest kinematics suite, bundle-size budget check (≤ 150 kB gzipped), Playwright smoke tests, and GitHub Pages deployment.

## Milestone 2 — 6-Bar Forward Mode & I/O

- **Watt II & Stephenson III 6-Bars**: Sequential two-dyad solve plans, per-dyad branch toggles, loop-closure & CAD cross-check fixtures.
- **Sharing & Export**: Compressed `#s=` URL share links, `localStorage` autosave + named saves, and JSON / SVG / AutoCAD R12 DXF / CSV / PNG / Markdown table exports.

## Milestone 3 — 4-Bar Inverse Synthesis

- **Target Input & Preprocessing (`packages/core`, `apps/web`)**: Interactive Catmull–Rom spline editor, freehand sketch-to-spline smoothing, SVG `<path>` import (viewBox + CTM transforms), CSV/JSON import, and zero-dependency ASCII DXF import (`LWPOLYLINE`, `POLYLINE`, `SPLINE`, `ARC`, `LINE`) with full DXF round-trip.
- **4-Stage Synthesis Engine (`packages/synth`, `tools/atlas`)**:
  - **Stage 1**: Precomputed 12-byte Fourier shape atlas (`LSAT` binary with float16 params, cached in GitHub Actions) + FFT cross-correlation similarity alignment.
  - **Stage 2**: Multi-worker self-adaptive Differential Evolution (`jDE`, `current-to-best/1/bin`) islands with Deb's feasibility rules, full-rotation, `Lmax`, and mechanism bounding-box constraints.
  - **Stage 3**: Levenberg–Marquardt local refinement (polishes top 10 distinct candidates and powers "Refine current").
  - **Stage 4**: Ranking, 2% parameter deduplication, Roberts–Chebyshev cognates with constraint re-checking, and live deviation overlay.
- **Profiling & WASM Decision**: TypeScript Stage 2 feasible evaluation runs at **~33.9 µs/eval (~29.5k evals/s per worker)** for full 256-sample sweep + 128-pt FFT, and **~60–90k evals/s per worker** effective throughput with cheap Grashof/bounds early rejection. Quick round-trip synthesis achieves **< 0.5% RMS** in ~4 s, so a Rust/WASM kernel is **not required for Milestone 3** (re-evaluate for 6-bar synthesis in Milestone 4).

## Milestone 5 — Polish

- **In-Browser Animated GIF Export (`packages/core`, `apps/web`)**: Zero-dependency pure-TypeScript GIF89a encoder (median-cut 256-color quantization + LZW + Netscape 2.0 looping), lazy-loaded offscreen cycle renderer (2.7 kB gzip), and accessible export modal with resolution/FPS/frame-count controls and cancellation.
- **Offline PWA Mode (`apps/web/public/sw.js`, `manifest.webmanifest`)**: Build-time precache manifest for the app shell and docs page, lazy cache-first caching for shape atlases, offline indicator, and update prompt — fully compatible with GitHub Pages subpaths.
- **WCAG 2.1 AA Accessibility Pass**: Semantic `<main>` landmark, skip-to-workspace link, WCAG AA light/dark contrast tokens (including toast notifications), ARIA tablist & menu keyboard navigation, conflict-free keyboard joint nudging with live announcements, and `prefers-reduced-motion` support.
- **Documentation & Worked Examples (`apps/web/docs.html`)**: Standalone multi-page engineering guide with 4 worked 4-bar, 6-bar, and inverse synthesis examples that deep-link directly into Linkage Studio (`?example=<id>`).
- **Automated Lighthouse Gate (`scripts/check-lighthouse.mjs`)**: Verified in CI at **Performance ≥ 90** and **Accessibility ≥ 90** for both `/` (98 / 100) and `/docs.html` (100 / 100).

## Development

```bash
pnpm install
pnpm atlas:build --preset small   # Generate local 4-bar shape atlas (use --count 150000 for full)
pnpm dev                          # Start Vite dev server
pnpm test                         # Run @linkage-studio/core & @linkage-studio/synth tests (Vitest)
pnpm bench                        # Run Stage 2 fitness evaluation benchmark
pnpm typecheck                    # TypeScript + svelte-check
pnpm lint                         # ESLint
pnpm build                        # Production build
pnpm check:size                   # Verify JS gzip size <= 150 kB
pnpm test:e2e                     # Run Playwright smoke, inverse & polish E2E tests against vite preview
pnpm check:lighthouse             # Verify Lighthouse Performance & Accessibility >= 90
```