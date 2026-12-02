# Linkage Studio

Browser-only planar 4-bar and 6-bar linkage kinematics & synthesis workbench. See [Linkage Studio — Product & Technical Spec.md](./Linkage%20Studio%20%E2%80%94%20Product%20&%20Technical%20Spec.md) for full product and technical details.

## Milestone 1 — 4-Bar Forward Mode

- **Kinematics Core (`packages/core`)**: Pure TypeScript (strict, zero runtime dependencies, `Float64Array` sweeps) implementing closed-form crank + RR dyad + rigid-point solve plans, Grashof classification, full-rotation check, transmission angle extremes, analytic dead points, curve stats, mechanism footprint, and Roberts–Chebyshev cognates.
- **Web Workbench (`apps/web`)**: Svelte 5 + Vite + HTML Canvas 2D retained-scene renderer with live joint dragging, expression & unit-aware numeric inputs (`mm`/`in`), parameter locks, grid & whole-number snapping, 150-step undo/redo, crank-angle scrubber with unassembled ranges, ghost frames, and presets (Crank-Rocker, Double-Crank, Hoeken, Chebyshev, Parallelogram).
- **CI & Pages Deploy (`.github/workflows`)**: Automated lint, typecheck, Vitest kinematics suite, bundle-size budget check (≤ 150 kB gzipped), Playwright smoke tests, and GitHub Pages deployment.

## Development

```bash
pnpm install
pnpm dev          # Start Vite dev server
pnpm test         # Run packages/core kinematics test suite (Vitest)
pnpm typecheck    # TypeScript + svelte-check
pnpm lint         # ESLint
pnpm build        # Production build
pnpm check:size   # Verify initial JS gzip size <= 150 kB
pnpm test:e2e     # Run Playwright smoke tests against vite preview
```