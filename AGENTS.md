# AGENTS.md

parcel-editor: a React parcel editor (draw, split, name land parcels on a map). Claim: it never produces an invalid or overlapping parcel, areas are planar Belgian Lambert 2008 on a 1 mm grid, and everything works without dragging and without a mouse.

- Setup: `vp install`. Gate: `vp run verify` (format, lint, `tsc -b`, `vp test`, ast-grep scan + rule tests + canaries, gitleaks).
- Proof: `vp run proof <scenario...|all> --seed N` runs each scenario in its own process and writes `proof/out/<sha>/<scenario>/<seed>/summary.json`. A scenario exports `covers` (globs that select it on a PR) and registers teardown with `onCleanup`. Arguments after the task name pass straight through; no `--` needed.
- Done = `verify` exits 0 and the proof output of the touched scenarios is attached to the PR, with a green `summary.json`.
- Stop when: all checks pass; the same check fails 3 times with no new hypothesis; or the next step needs a credential, a cloud deploy, a publish, or a new dependency without an ADR in `docs/decisions.md`. Write the question down and stop.
- Gate files need the `gate-change` label and a reason: `.github/`, `lint/`, `proof/`, `scripts/`, `sgconfig.yml`, `tsconfig*.json`, `vite.config.*`, thresholds, root `package.json` scripts (full list: `scripts/gate-paths.ts`). A new package needs a `tsconfig.json` referenced from the root one.
- If you were corrected, add a rule (`lint/rules/NNN-*.yml` + rule test + canary) or a test, not a sentence here.
- `packages/parcel-geom` is pure: only `proj4` and relative imports, no DOM, no clock, no randomness. Only `validate()` mints `ValidPolygon`.

Pointers for fast-moving APIs:

- MapLibre 6 is ESM-only: call `setWorkerUrl` and set `optimizeDeps.exclude: ['maplibre-gl']`; the map is client-only under SSR.
- TypeScript 7 has no JS compiler API: tools that need it (dependency-cruiser, knip, typed ESLint) do not work.
- Node 26 type stripping ignores tsconfig `paths`: use relative imports with `.ts` extensions or workspace packages.
- Tests import from `vite-plus/test`, not `vitest`; run them with `vp test`.
- `vp <cmd>` is a built-in; `vp run <name>` runs a script. The repo-local `vite-plus` (see `vp --version`) is what runs.
