# Decisions

Short decision records. Newest last. Format: context, decision, consequences.

## ADR-001: Foundation tooling

- Date: 2026-12-11
- Status: accepted

### Context

The repo needs one entry point for static checks, tests, structure rules, secret scanning and runtime proof, usable by agents and CI from a clean checkout. TypeScript 7 has no JS compiler API, so tools that depend on it (dependency-cruiser, knip, typed ESLint) are out.

### Decision

- Vite+ 1.10.0 (`vite-plus` devDependency, exact) is the only tool runner. It manages Node (`.node-version`: 26.15.0) and pnpm (`packageManager`: pnpm@12.28.0). The global `vp` delegates to the repo-local `vite-plus`.
- `vp run verify` runs, in order: `vp check` (Oxfmt, Oxlint type-aware, tsrs type check), `tsc -b` (TypeScript 7.0.2, the type authority), `vp test`, `ast-grep scan`, `ast-grep test`, `scripts/lint-canaries.ts`, `scripts/tools/gitleaks.ts`.
- `vp run proof <scenario|all> --seed N` runs `proof/run.ts` with Node 26 type stripping. `vp run` passes arguments after the task name through unchanged.
- TypeScript: `tsconfig.base.json` holds the strict options (`module`/`moduleResolution: nodenext`, `allowImportingTsExtensions`, `erasableSyntaxOnly`, `verbatimModuleSyntax`, `composite` + `noEmit`). The root `tsconfig.json` is solution-style; packages join by adding a reference.
- Structure rules: ast-grep 0.51.3 rules in `lint/rules/`, rule tests with `valid`/`invalid` cases and committed snapshots in `lint/rule-tests/`, and known-bad canary files in `lint/canaries/`. `scripts/lint-canaries.ts` copies each canary into a scratch tree at a real repo path and requires exactly the expected rule ids, so the `files`/`ignores` globs are tested too. It also fails if a rule has no rule test with an `invalid` case or no canary.
- Secrets: gitleaks 8.30.1, downloaded per platform by `scripts/tools/gitleaks.ts`, sha256 pinned from the release checksums file, cached in `.cache/tools/` (gitignored), run with `--redact` on the history, staged and unstaged changes.
- CI (GitHub Actions, `ubuntu-latest`): jobs `verify`, `proof`, `workflow-lint` (actionlint 1.7.12 + zizmor 1.33.1 release binaries, sha256-checked); `gate-guard` on `pull_request_target`. All actions pinned by commit SHA; `permissions: contents: read`; checkout without persisted credentials.

### Deviations from the plan

- pnpm 12 blocks dependency build scripts by default. `allowBuilds` permits only `@ast-grep/cli`, whose postinstall replaces a Node shim with the native binary. `runtimeOnFail`/`pmOnFail: ignore` keep pnpm from managing Node or itself next to Vite+, as the Vite+ docs advise.
- `@types/node` 26.6.12 added as a devDependency: the proof runner and scripts use Node APIs, and TypeScript no longer includes `@types/*` by default.
- The type gate is `tsc -b` (build mode with `noEmit`) rather than `tsc --noEmit`, so project references are checked.
- ast-grep rules apply to one language each, so two extra rule ids exist: `001-geom-no-tsx` (no `.tsx` files in parcel-geom, so the TypeScript-only rules cannot be skipped) and `002-no-cast-to-validpolygon-tsx` (the cast ban for React components).
- Rule 001 is an allowlist (`proj4` and relative imports only), which also bans `node:` built-ins in pure code. Rule 003 also bans `performance.now`, `crypto.getRandomValues`, `crypto.randomUUID` and `new Date()`.
- `gate-guard` also covers `lint/canaries/` and `sgconfig.yml`, since changing them can weaken the structure rules.
- zizmor has no checksums file; its sha256 values are the release asset digests shown by GitHub.
- `vp check` type-checks with tsrs 7.1.0-rc.1 (bundled with Vite+ 1.10.0); `tsc` 7.0.2 stays the authority.

### Consequences

- One command per job in CI; the same commands run locally.
- gitleaks does not see untracked files until they are staged; CI scans the full history from a clean checkout.
- `gate-guard` runs the base-branch copy of its workflow, so it first runs on PRs opened after it is merged.
- Updating a rule message changes its snapshot: run `ast-grep test -U` and commit the snapshot with the rule.

## Spike 6: TanStack Start on Cloudflare Workers with `cf`

- Date: 2026-12-11
- Status: pass

### Context

The live demo runs TanStack Start with server rendering on Cloudflare Workers (Free plan: 10 ms CPU per request, 25 MiB per static file), deployed with the `cf` CLI rather than Wrangler. The spike checks the build, the deploy, a direct load of a deep route, the MapLibre web worker and a style that needs no network.

### Setup

- A throwaway app outside this repo: TanStack Start 1.170.1, TanStack Router 1.171.0, React 19.3.1, Vite 8.4.2, MapLibre GL JS 6.22.0, `cf` 1.1.0, `@cloudflare/vite-plugin` 2.0.
- `cf init .` detected TanStack Start. It added `@cloudflare/vite-plugin` and `cloudflare.config.ts` (entrypoint `@tanstack/react-start/server-entry`) and appended `cloudflare({ viteEnvironment: { name: "ssr" } })` to the Vite plugins. Wrangler is not installed. `.cloudflare/` must be added to `.gitignore` by hand.
- Routes: `/` and `/parcels/$id`. The loader reports whether it ran on the server or the client.
- Map: client-only through `<ClientOnly>` and a dynamic `import("maplibre-gl")`. The worker is bundled with `import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url"` and passed to `setWorkerUrl`. `optimizeDeps.exclude: ["maplibre-gl"]`.
- Offline style: background layer plus one GeoJSON source served from `public/`. No tiles, glyphs or sprites.
- Check: a Playwright 1.65.2 script (Chromium, SwiftShader WebGL2) against the local workerd preview, the deployed `*.workers.dev` URL and the custom domain.

### Result

| Check                                            | Result                                                                                                                                                |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cf build`                                       | pass. Build Output in `.cloudflare/output/v1/`; the MapLibre worker is a separate static asset                                                        |
| `cf deploy`                                      | pass. 948 KiB upload (208 KiB gzip), Worker startup 17-23 ms                                                                                          |
| Custom domain                                    | pass. `domains: ["parcel-editor.kristofs.be"]` in `cloudflare.config.ts` created one DNS record and the certificate; all checks below also pass there |
| Direct load of `/parcels/p-42`                   | 200, rendered on the server                                                                                                                           |
| Client navigation, then reload of the deep route | 200, rendered on the server again                                                                                                                     |
| MapLibre worker                                  | loaded from `/assets/maplibre-gl-worker-*.js`; map reached `idle` with the GeoJSON features                                                           |
| Offline style                                    | no request left the demo's origin                                                                                                                     |
| CPU per request (Workers observability)          | warm SSR 2-5 ms; the first two requests after the deploy took 19 and 28 ms. All outcomes `ok`, no CPU-limit (1102) errors                             |

### Decision

- The demo uses TanStack Start SSR on Workers, deployed with `cf deploy` as the Worker `parcel-editor` on `parcel-editor.kristofs.be`. No Wrangler. The spike app holds the hostname until the first real demo deploy replaces it.
- Keep server rendering light. The map and all geometry run in the browser.
- Watch for 1102 errors after each deploy. If SSR exceeds the CPU limit, serve the demo routes as prerendered or SPA output instead.

## ADR-002: Gate hardening

- Date: 2026-12-11
- Status: accepted

### Context

A review of the foundation found gaps: gate-guard protected the rules but not the code that runs them, CI always ran one fixed proof scenario, the proof runner could report a pass for a scenario that exited early, and nothing checked that every TypeScript file is type-checked.

### Decision

- gate-guard also covers `proof/` (except `proof/out/`), `scripts/`, `tsconfig*.json` and `vite.config.*`/`vitest.config.*` at any level, `.gitleaks.toml`, `.gitleaksignore` and Oxlint/Oxfmt config files. `package.json` and lockfiles stay label-free, but a change to the root `package.json` `scripts` needs the label: gate-guard reads both versions through the API as data. The path rules live inline in the workflow (it runs base-branch code without a checkout); `scripts/gate-paths.ts` mirrors them and its test runs both copies on the same cases.
- Proof selection: `scripts/select-proof.ts` maps the PR diff (`git diff --no-renames`, so a rename checks both paths) to scenarios. Each scenario exports `covers` globs, read from the source without running it. Changes under `proof/` or `packages/`, and any non-docs path no scenario covers, select all scenarios. Removing a scenario that exists on the base fails unless the PR has the `gate-change` label. Pushes to main run all scenarios.
- The runner fails closed: each scenario runs in its own Node process with a timeout. The runner deletes the scenario output first and passes only if the process exits 0 and leaves a `summary.json` from this run (matching run id) with `completed: true`. Otherwise it writes a failed summary with `completed: false`.
- Scenarios register teardown with `onCleanup`; a teardown error fails the scenario.
- Rule 001 also bans `import x = require()`, non-literal `import()` arguments and the runtime globals `process`, `require`, `Buffer`, `fetch`, `self`, `navigator`, `localStorage`, `sessionStorage` and `XMLHttpRequest`. New canaries cover bare and `node:` built-ins, subpaths, dynamic `import()`, `require()`, re-exports and import-equals.
- `scripts/check-ts-coverage.ts` (in `verify`, after `tsc -b`) walks the project references from the root `tsconfig.json` and fails if a tracked or new `.ts`/`.tsx`/`.mts`/`.cts` file outside `lint/canaries/` is in no project.

### Consequences

- PRs that add a package `tsconfig.json` or `vite.config.ts` need the `gate-change` label.
- A new package must be referenced from the root `tsconfig.json`, or `verify` fails.
- A new scenario must export `covers`; docs-only PRs run no scenario and upload no proof artifact.
- The CI proof job reads the label at the time of the push; adding the label later needs a re-run.

## Spike 9: grid and topology rule for a cut next to a neighbour (parcel-geom side)

Date: 2026-12-11. Status: PASS.

### Rule

`cutInSet` and `splitPlanInSet` in `packages/parcel-geom/src/topology.ts`:

1. Each line is checked as a cut of the original target (same validator as `cut`).
2. Each exact point where a cut meets the target boundary (not at a vertex) is computed once, as a rational.
3. Conforming step: where a neighbour shares only part of an edge, the end points of the shared part are inserted into both edges first. They are grid points on the edge, so nothing moves.
4. The point is snapped once (per axis `floor(v + 1/2)`, computed exactly) and inserted into the target and every neighbour whose edge contains it, in the same command.
5. The resulting set is validated: every polygon valid, no interiors intersect, pieces tile the parent with its inserted vertices exactly.

### Finding

Inserting the snapped vertex into both parcels is not enough at a T-junction (fixture `partly-shared-slanted-edge`): the snapped point lies 0.3 mm off the line and the two remaining sub-edges diverge, which leaves a sliver overlap or gap. Step 3 fixes it.

### Evidence

- `fixtures/neighbour-cut.json`: 11 cases with hand-computed areas, all pass (the 11th, `partly-shared-edge-cut-outside-shared-part`, came from the PR verifier and fixed a real gap in the conforming step).
- `test/topology.property.test.ts`: jittered conforming grids and brick tilings with slanted, partly shared edges; random cuts and 1-3 line plans; no overlaps, shared edges identical, rule holds, area changes only by snapped vertices on unshared edges. 10,000 runs each in `test:long`.
- Removing step 3 fails the T-junction fixture and both tiling properties; removing neighbour insertion fails 5 fixtures and all 4 topology properties.

### Limits

- Input sets must not overlap (`set-overlap`); gaps already in the input are not detected.
- `snap()` to an edge rounds the foot point to the grid, so a new neighbour drawn against a slanted edge does not share it exactly. Vertex snapping does.
- The JTS side of spike 9 belongs to parcel-service.
- A neighbour that touches the cut edge at a single corner makes some cuts within about 10 mm of that corner fail with `cut-snap-invalid`. This follows the rule as stated; conforming such corners would be a rule change and is parked.

## ADR-003: Release assets and the shared contract

Date: 2026-12-11. Status: accepted.

### Context

parcel-service (Java) and alert-fanout pin parcel-editor outputs by release URL and sha256, with no npm publish and no Node in the Java build.

### Decision

- A tag `vX.Y.Z` runs `.github/workflows/release.yml`: `vp run proof all --seed 1`, then `scripts/release-assets.ts`, then `gh release create`.
- Assets: `results.json` (parcel-geom over the fixture corpus), `parcel-fixtures-X.Y.Z.tar.gz`, one `pnpm pack` tarball per non-private package, `proof-pack-vX.Y.Z.zip` and `SHA256SUMS`.
- The tag must equal `fixtures/VERSION` and every packed package version.
- The fixtures tarball is written in-process (ustar, sorted names, zero mtime and owner), so it does not depend on GNU tar and a rebuild of one commit gives the same tar bytes.
- The shared rules (grid, snapping, shared-edge rule, WGS84 round trip, split conservation, reason codes) live in `fixtures/grid.json`, the schemas and `fixtures/README.md`.

### Consequences

- Changing a fixture or a rule means a new fixtures version and a new release; consumers move by changing URL and hash.

## Rejected agent changes

Agent changes that a gate or review rejected, with the check that caught them.

- None yet.
