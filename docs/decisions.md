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
4. The point is snapped once (per axis `floor(v + 1/2)`, computed exactly) and inserted into the target and every neighbour whose edge contains it, in the same command. A chord end point at an existing target vertex is not snapped, but it is inserted into every neighbour edge that strictly contains it (added in fixtures 0.1.1 after review: before, such a neighbour kept an edge that ran past the cut end).
5. The resulting set is validated: every polygon valid, no interiors intersect, pieces tile the parent with its inserted vertices exactly. The minimum area is checked last, so `cut-snap-invalid` comes before `piece-below-minimum-area` as `checkOrder.cut` states (fixed in 0.1.1).

### Finding

Inserting the snapped vertex into both parcels is not enough at a T-junction (fixture `partly-shared-slanted-edge`): the snapped point lies 0.3 mm off the line and the two remaining sub-edges diverge, which leaves a sliver overlap or gap. Step 3 fixes it.

### Evidence

- `fixtures/neighbour-cut.json`: 11 cases with hand-computed areas, all pass (the 11th, `partly-shared-edge-cut-outside-shared-part`, came from the PR verifier and fixed a real gap in the conforming step). Fixtures 0.1.1 adds 3 cases (cut and plan through a target vertex inside a neighbour edge, check order); all 4 changed expectations fail on 0.1.0.
- `test/topology.property.test.ts`: jittered conforming grids and brick tilings with slanted, partly shared edges; random cuts and 1-3 line plans; no overlaps, shared edges identical, rule holds, area changes only by snapped vertices on unshared edges. 10,000 runs each in `test:long`.
- Removing step 3 fails the T-junction fixture and both tiling properties; removing neighbour insertion fails 5 fixtures and all 4 topology properties.

### Limits

- Input sets must not overlap (`set-overlap`); gaps already in the input are not detected.
- `snap()` to an edge rounds the foot point to the grid, so a new neighbour drawn against a slanted edge does not share it exactly. Vertex snapping does.
- The JTS side of spike 9 belongs to parcel-service.
- A neighbour that touches the cut edge at a single corner makes some cuts within about 10 mm of that corner fail with `cut-snap-invalid`. This follows the rule as stated; conforming such corners would be a rule change and is parked.
- Parked: an oblique divide of a 100 m square in an extent corner (for example at 30 degrees) returns `cut-snap-invalid`. The sweep line is clipped to the extent, and its end points must be grid points on the line, which lie about 1 km apart for that direction, so the last one inside the extent can fall inside the parcel (`cut-endpoint-inside` on every probe). 0, 45 and 90 degrees work there. No code change in 0.1.1.

## ADR-003: Release assets and the shared contract

Date: 2026-12-11. Status: accepted.

### Context

parcel-service (Java) and alert-fanout pin parcel-editor outputs by release URL and sha256, with no npm publish and no Node in the Java build.

### Decision

- A tag `vX.Y.Z` runs `.github/workflows/release.yml`: `vp run proof all --seed 1`, then `scripts/release-assets.ts`, then `gh release create`.
- Assets: `results.json` (parcel-geom over the fixture corpus), `parcel-fixtures-X.Y.Z.tar.gz`, one `pnpm pack` tarball per non-private package, `proof-pack-vX.Y.Z.zip` and `SHA256SUMS`.
- The tag must equal every packed package version. The fixtures keep their own version (`fixtures/VERSION`), which names the fixtures tarball, so a package-only release does not bump the fixtures (changed 2026-12-11 for the first editor release).
- The fixtures tarball is written in-process (ustar, sorted names, zero mtime and owner), so it does not depend on GNU tar and a rebuild of one commit gives the same tar bytes.
- The shared rules (grid, snapping, shared-edge rule, WGS84 round trip, split conservation, reason codes) live in `fixtures/grid.json`, the schemas and `fixtures/README.md`.

### Consequences

- Changing a fixture or a rule means a new fixtures version and a new release; consumers move by changing URL and hash.
- The release only publishes a tag whose commit is on `main` and has green `verify`, `proof`, `workflow-lint` and `browser` runs (it waits up to 20 minutes for them). Assets are built with read-only permissions; only the `publish` job, which checks `SHA256SUMS` and uploads, gets `contents: write`.

## Spike 1: MapLibre 6 and Terra Draw in a React 19 component

- Date: 2026-12-11
- Status: pass

### Setup

- `packages/parcel-editor` (`@kristofsbe/parcel-editor` 0.0.1): MapLibre GL JS 6.22.0, Terra Draw 1.40.0, terra-draw-maplibre-gl-adapter 1.5.0; React 19.3.1 as a peer (`^19.3.0`). No wrapper library.
- `src/map/useMapLibre.ts` creates the map in an effect and removes it in the cleanup. `src/map/terraDraw.ts` starts Terra Draw with two modes: `polygon` and `cut` (a LineString mode with `finishOnNthCoordinate: 2`). `src/ParcelEditor.tsx` renders the container and reports each placed point as `[lng, lat]` through `onPlace`, and the finished shape through `onFinish`.
- Offline style: one background layer, no sources, no network.
- Worker: `import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'` and `setWorkerUrl(workerUrl)` (the spike 6 setup); `optimizeDeps.exclude: ['maplibre-gl']`. Without them MapLibre 6 looks for the worker next to its own module (`new URL('./maplibre-gl-worker.mjs', import.meta.url)`), which does not exist after pre-bundling.
- Tests: Vitest 5.1.2 browser mode through Vite+, Playwright provider, Chromium headless shell 159. Imports: `vite-plus/test`, `vite-plus/test/browser/context` (`userEvent`) and `vite-plus/test/browser-playwright` (provider, in `vite.config.ts`). Clicks are `userEvent.click(canvas, { position })`, which Playwright sends as move, press and release at one point (no drag).

### Result

- StrictMode mount, unmount and mount again: one live map and one Terra Draw instance after each mount, zero after unmount, one canvas in the container, no `console.error`.
- Four single clicks place four corners; each reported `[lng, lat]` matches an independent Web Mercator calculation (512 px tiles) to 7 decimals. A click on the first corner closes the ring and places no fifth corner.
- Two single clicks place both cut end points; the finished line has exactly those two points.
- Evidence: `packages/parcel-editor/src/ParcelEditor.browser.test.tsx`, 3 tests, about 1 s.

### Findings

- Effect cleanups run in hook order, so a separate Terra Draw effect ran after `map.remove()` and threw in the adapter (`setData` of a removed source). `useMapLibre` therefore takes an `attach(map)` callback; its teardown runs before `map.remove()`.
- Terra Draw reports finished features, not single clicks. The two modes subclass Terra Draw's modes and call a hook after `onClick`; a click that closes the polygon is not reported as a corner.
- Terra Draw rewinds the finished ring to counter-clockwise (RFC 7946) and rounds coordinates to 9 decimals. The editor must treat the placed points, not Terra Draw's ring order, as its input; `parcel-geom` snaps them to the grid anyway.
- terra-draw's `.d.ts` files use extensionless relative imports, which `moduleResolution: nodenext` cannot follow (its classes lose their base type). The editor package uses `module: preserve` and `moduleResolution: bundler`; it is only consumed through Vite.
- pnpm 12's minimum release age held back `maplibre-gl@6.22.0` (published 2026-12-10); `vp add` added it to `minimumReleaseAgeExclude`.

## Spike 5: WebGL2 in the CI browser

- Date: 2026-12-11
- Status: pass

### Setup

- `packages/parcel-editor/src/map/webgl2.browser.test.ts`: creates a WebGL2 context, then renders a MapLibre map with a blue background and a red GeoJSON square (the square goes through the worker) and `canvasContextAttributes: { preserveDrawingBuffer: true }`. It waits for `idle`, checks `map.loaded()` and that `map.painter.context.gl` is a `WebGL2RenderingContext`, and reads the centre and corner pixels with `readPixels`.
- Playwright 1.65.2 (exact). `@vitest/browser-playwright` 5.1.2 accepts any `playwright` version. Browser: `chromium-headless-shell` 159.0.8154.6, the default for `headless: true`.
- Chromium flags: none added. Playwright's default switches already include `--enable-unsafe-swiftshader`, and the headless shell renders WebGL2 through ANGLE on SwiftShader (Vulkan) without a GPU.
- CI job `browser` in `.github/workflows/ci.yml`: Playwright browsers cached on the lockfile hash (`actions/cache` v6.1.0), `playwright install --with-deps --only-shell chromium` on a cache miss and `playwright install-deps chromium` on a hit, then `vp run test:browser --reporter=verbose`.

### Result

- Renderer on `ubuntu-latest`: `ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)`, user agent `HeadlessChrome/159.0.8154.6` on X11 Linux x86_64. Locally (macOS arm64) the headless shell also uses SwiftShader (`LLVM 10.0.0` device).
- Centre pixel `[255, 0, 0, 255]`, corner pixel `[0, 0, 255, 255]`.
- CI (PR #4, first run, cache miss): job `browser` 34 s in total; Playwright install with system packages 14 s, 7 browser tests in 2.7 s.

## Spike 7: Guidepup virtual screen reader with a controlled React input

- Date: 2026-12-11
- Status: pass

### Setup

- `@guidepup/virtual-screen-reader` 0.32.1 (exact) in Vitest browser mode (Chromium). Test: `packages/parcel-editor/src/a11y/virtualScreenReader.browser.test.tsx`, a controlled `<input>` and an `aria-live="polite"` paragraph in StrictMode.
- All transcripts are simulated from the accessibility tree, not taken from a real screen reader.

### Result

- `virtual.start()`, `virtual.next()` to the text box, `virtual.type('North field')`: the controlled value updates and the spoken-phrase log contains `polite: Parcel name set to North field` (one live-region phrase per keystroke, then `textbox, Parcel name, North field`).
- After `virtual.start()`, Playwright typing through `userEvent.type()` also updates the controlled value, and the live-region phrase is logged.
- 0.33.0 passed the same two tests in Chromium; the reported break (typing into controlled React inputs after `start()`) did not reproduce in browser mode. The pin stays at 0.32.1 as planned; revisit before upgrading.

## Spike 2: Bombadil on non-canvas controls

- Date: 2026-12-11
- Status: pass (report-only, not in CI)

### Setup

- Bombadil 0.8.1 (`@antithesishq/bombadil`), run with `vp dlx @antithesishq/bombadil@0.8.1` (not a dependency). The npm package ships native binaries for linux-x64, linux-arm64 and darwin-arm64 only, and the specification modules are built into the binary.
- Fixture: `spikes/bombadil/parcels.html`, a static page with buttons (add, remove, clear names) and a table with text inputs. It has a planted bug: "Remove last parcel" on an empty table still lowers the count. Opened as a `file://` origin, so no server is needed.
- Specification: `spikes/bombadil/spec.js` (JavaScript: the package is not installed, so it is kept out of the type check and lint), the default properties plus `count_matches_rows` (shown count equals table rows). `always` comes from `@antithesishq/bombadil`, not from `/browser` as the package README shows; importing it from `/browser` fails with `TypeError: not a callable function`.
- Command: `bombadil browser test --headless --time-limit 90s file://<repo>/spikes/bombadil/parcels.html spikes/bombadil/spec.js`.

### Result

- 90 s campaign, about 4,300 actions (clicks, typing random Unicode, keys, reloads). The planted bug was found 0.2 s in (`shownCount = -1, rowCount = 0`); exit code 2 with violations, a 28 MB trace and a `--reproduce` command. No other default property fired.
- Bombadil finds Chrome on its own (`/Applications/Google Chrome.app` on macOS, `google-chrome`/`chromium` on Linux, or the `CHROME` variable). A nightly job needs a Chrome on the runner or `CHROME` pointing at Playwright's Chromium.
- Time used: about 10 minutes of the 45-minute box. Nightly use stays as planned: report-only, aimed at the table and split-plan panel; findings become Playwright regressions.

## ADR-004: Editor dependencies and test projects

Date: 2026-12-11. Status: accepted.

### Decision

- `packages/parcel-editor` depends on maplibre-gl 6.22.0, terra-draw 1.40.0 and terra-draw-maplibre-gl-adapter 1.5.0, with React 19.3 as a peer. These are the plan's choices; spikes 1 and 5 confirm them.
- Test-only: @guidepup/virtual-screen-reader 0.32.1 (spike 7), playwright 1.65.2 and @vitest/browser-playwright 5.1.2 (browser mode, spike 5). Bombadil runs through `vp dlx` and is not a dependency.
- Vitest projects: every package keeps its own `vite.config.ts`. Project names start with `unit:` (Node; `vp run verify` runs `--project 'unit:*'`) or `browser:` (Chromium; `vp run test:browser` and the CI `browser` job). A package's setup files and seeds therefore always apply.
- `@kristofsbe/parcel-editor` stays `private` until it has a build, so the release script does not pack it yet.

## ADR-005: Editor state, value format and parcel-geom in development

Date: 2026-12-11. Status: accepted.

### Context

The editor needs one store that the map, the parcel table and the panels render from, built on parcel-geom. parcel-geom's `exports` point at `./dist`, which only the release build creates.

### Decision

- Resolution without a build step: parcel-geom's `exports` has a custom condition `@kristofsbe/source` pointing at `./src/index.ts`, listed first. parcel-editor sets TypeScript `customConditions`, Vite `resolve.conditions` in its browser project and `ssr.resolve.conditions` in its Node unit project (Vitest runs Node tests in the SSR environment; `resolve.conditions` alone does not reach them), each followed by Vite's default conditions. `publishConfig.exports` drops the condition from the `pnpm pack` tarball, so consumers only see `./dist`. The scoped name avoids picking up another package's `source` entry. There is no project reference: `tsc -b` checks parcel-geom's source inside the editor project as well.
- `packages/parcel-editor/src/state/` is pure. Rules `004-editor-state-pure` and `004-editor-state-no-tsx` allow only relative imports and `@kristofsbe/parcel-geom`, and ban DOM and runtime globals, the clock and randomness. Tests in that directory are exempt.
- `reduce(state, command)` returns `{ state, outcome }`. A refused command returns the same state object and a reason code (parcel-geom's or the editor's). A thrown error becomes `internal-error`; the model-based test fails on it.
- Every geometry change passes one gate, `settle()`: vertices of a changed parcel that lie exactly on another parcel's edge are inserted there (and the other way round), then the change is refused if a changed parcel overlaps another or is below 1 m². A shared corner moves or is removed in every parcel that has it; an inserted corner goes into every parcel with that edge. Cuts and split plans use `cutInSet` and `splitPlanInSet`.
- parcel-geom has no set-level divide. The editor runs `divideByArea` on the parcel and applies the resulting lines with `splitPlanInSet`, so neighbours get the same snapped vertices; the pieces keep `divideByArea`'s sweep order.
- History stores snapshots of the document (the parcels only), at most 200 steps. Ids come from a counter in the state that does not rewind on undo, so an id is never reused for a different parcel.
- Value format for `value`/`onChange`: a GeoJSON FeatureCollection in WGS84 (RFC 7946), one Feature per parcel with `id` and the properties `name`, `description`, `parentId` and `declaredAreaMm2` (`null` when absent). alert-fanout and parcel-service consume GeoJSON and any GIS tool reads it. The fixture rule `toGrid(fromGrid(p)) == p` makes the value round-trip exactly. Measured areas are not stored; they are always computed from the shape. Grid JSON stays available in parcel-geom.
- The declared-area warning fires when the measured area differs from the declared area by more than 2 % of the declared area (`DECLARED_AREA_TOLERANCE`). Announcements show whole m² below 1 ha and hectares with 2 decimals from 1 ha. All user-facing text is in `src/state/text.ts`.
- Tests: Vitest project `unit:parcel-editor` (`packages/parcel-editor/vitest.unit.config.ts`, listed in the root projects), so `vp run verify` runs it. fast-check 4.11.0 is a dev dependency of the editor (already in the lockfile through parcel-geom). `FC_RUNS` defaults to 1,000; `vp run test:long` in the package uses 10,000; `FC_SEED` defaults to 20261211.

### Consequences

- A corner moved onto a neighbour's edge becomes a shared corner, so later moves of it change both parcels.
- `validate()` keeps rings in canonical order, so corner indices can change after an edit. Effects report the new index of the edited corner.
- Overlaps are refused; gaps are not detected. The model-based test checks that every edge a split parcel shared with a neighbour stays shared with its pieces.
- `load` (a new controlled value) replaces the document and clears the history.

## ADR-006: Editor views, styles and library build

Date: 2026-12-11. Status: accepted.

### Context

The editor needs its views on top of the ADR-005 store: the map, the parcel and corner tables, the split-plan and divide panel, undo and redo, and announcements. Every action must work with single clicks (WCAG 2.2 SC 2.5.7) and with the keyboard only. alert-fanout installs the editor from a release tarball, and parcel-geom is not on npm.

### Decision

- `<ParcelEditor>` uses one `useParcelEditorStore`. The map, the tables, the panels, the buttons and the shortcuts all dispatch the same domain commands; no view keeps its own copy of the parcels.
- Map: MapLibre draws everything from the store through GeoJSON sources (`map/mapData.ts`, `map/layers.ts`): parcels, the selected outline and corners, the drawing in progress, plan or divide lines and preview pieces. Terra Draw only turns clicks into points. Its polygon is dropped after every committed corner, so each click gives one `placeCorner`. A click within the snap distance (10 px by default, converted to mm at the current zoom) of the first corner closes the shape. Two clicks give a cut line: `cut` on the selected parcel, or `addPlanLine` while a split plan is open. (Superseded by ADR-011 and ADR-012: cut lines are polylines of 2 to 64 points with click-to-place bends, live preview and editable point tables.) Corners and cut ends snap to existing corners and edges. A click in select mode selects the parcel under it. WGS84 is converted only through parcel-geom's `toGrid`/`fromGrid`.
- Keyboard: the map canvas takes focus (arrow keys pan, + and - zoom) and has zoom buttons. Everything else has native labelled controls: radio buttons for the click mode, text fields that apply on Enter or blur and restore on Escape, buttons with visible text extended by screen-reader text so the accessible name starts with the visible label (SC 2.5.3). Coordinates are typed as EPSG:3812 metres with up to 3 decimals and converted to integer mm without floating-point arithmetic.
- Focus: after a command, focus goes to the element the command asks for, using the effect of the outcome (for example the corner index after `validate()` reorders the ring, or the first piece's name after a split). If the focused element disappears, focus goes to the Parcels heading. Undo and Redo use `aria-disabled`, not `disabled`, so they keep focus when they run out of steps.
- Shortcuts: Ctrl/Cmd+Z undo, Shift+Ctrl/Cmd+Z redo, Escape cancels a drawing, plan or divide preview. They are listed in the UI and set as `aria-keyshortcuts`. They do nothing while a text field holds unapplied text, so the browser's own text undo still works there.
- Announcements: one `role="status"` (`aria-live="polite"`) region for results and one `role="alert"` region for refusals and input errors, fed by the store's announcement text. Panels also show their own refusals inline. A repeated identical message is announced again.
- Controlled semantics: `value` is compared by identity. A new `value` that differs from the document replaces it and clears the history; the value the host passes back from `onChange` is recognised and keeps the history. If the host ignores `onChange` and keeps passing the same `value` object, the editor keeps its edits and keeps reporting them (it behaves like an uncontrolled input until the host passes a new value). A new object with old content on every render would discard the edits, so hosts must pass a stable object. `name` adds a hidden input with the value as GeoJSON text, for a React 19 `<form action>`.
- Styles: Tailwind 4.3.5 (`tailwindcss` and `@tailwindcss/vite`, exact) with the prefix `pe` and without preflight, compiled in `src/styles.css` together with MapLibre's CSS. Hosts import `@kristofsbe/parcel-editor/styles.css` and need no Tailwind. Focus rings are always visible on keyboard focus; text and map colours were chosen for at least 4.5:1 (text) and 3:1 (graphics) contrast. The Tailwind plugin's types come from the `vite` package, so the package `vite.config.ts` casts it to Vite+'s `PluginOption`.
- Library build: `pnpm run build` builds parcel-geom, then runs `vp pack` (tsdown 0.23.9 in Vite+) for `dist/index.js` and a bundled `dist/index.d.ts`, then `vp build` for `dist/styles.css`. `tsconfig.build.json` resolves parcel-geom to its built `dist`, so its declarations are bundled as they are (tsdown's declaration step with TypeScript 7.0 cannot emit declarations for source outside the package). parcel-geom moves to `devDependencies` and is bundled in; `deps.onlyBundle: []` fails the build if anything else from `node_modules` would be bundled. React and React DOM stay peers; maplibre-gl, terra-draw, terra-draw-maplibre-gl-adapter and proj4 2.23.0 (parcel-geom's only dependency, already in the lockfile) are dependencies. `exports` keeps the `@kristofsbe/source` condition for development; `publishConfig.exports` drops it. `sideEffects` lists `*.css`. The package stays `private` at 0.0.1 until release.
- The MapLibre worker import (`maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url`) stays an import in `dist/index.js`, so the host's Vite emits the worker. The editor therefore needs a Vite host (with `optimizeDeps.exclude: ['maplibre-gl']`, as in spike 1).
- Server import (changed 2026-12-11 for 0.2.1): the worker URL is a dynamic `import()` inside the map effect, not a static import. In 0.2.0 the static import made Node run the worker module when an SSR framework imported the package (`ReferenceError: self is not defined`). Importing the package now has no side effects on a server; maplibre-gl, terra-draw and its adapter import cleanly in Node, so they stay static. The map is created once the URL has loaded (at once after the first load); an unmount before that creates no map, and StrictMode still leaves one map. `src/package.test.ts` builds and packs the package, imports it in a plain Node process and renders `<ParcelEditor>` with `renderToString`; the map container renders empty. `src/map/workerLoad.browser.test.tsx` mounts maps while the URL loads.
- Host guidance and types (added 2026-12-11 for 0.2.1): the tarball ships `README.md` (install from the release URL with the `SHA256SUMS` check, Vite config, stylesheet, client-only rendering in SSR frameworks, value format, props) and `dist/styles.css.d.ts`, the `types` entry of the `./styles.css` export, so the stylesheet import type-checks under TypeScript 7's `noUncheckedSideEffectImports` without bundler CSS types. `src/package.test.ts` packs the tarball, unpacks it into a temporary consumer outside any `node_modules` (tsc skips the side-effect import check there) and checks the files, the Node server render and both tsc results (with the declaration: no error; without it: TS2882).
- Host values (added 2026-12-11 for 0.2.1): `value` and `defaultValue` accept numeric feature ids (RFC 7946) and turn them into their JavaScript string form, so `onChange` reports strings and an echoed value still matches; the input type is `ParcelEditorValueInput`. A blank name is refused (`invalid-name`) in `checkDocument`, so a value and a `load` follow the same rule as a name typed in the editor; names are not trimmed. A refused value is announced in the `role="alert"` region and also stays visible.
- Duplicate names (added 2026-12-11 for 0.2.1): when two parcels have names that read the same (case and spacing ignored), their name field, declared-area field and Select button get the position in the list in their accessible name, for example `Select Field (parcel 2)`. Unique names are unchanged.
- Tests: axe-core 4.14.1 (exact devDependency, already listed) checks the editor in Vitest browser mode against the WCAG 2.0, 2.1 and 2.2 A and AA rules. The keyboard-only test records a transcript from Guidepup's virtual screen reader and writes it to `reports/parcel-editor-keyboard-transcript.txt` through Vitest's `commands.writeFile`. The transcript is simulated from the accessibility tree, not taken from a real screen reader.

### Evidence

- Browser tests in `packages/parcel-editor/src`: click-only flow (draw with clicks, close on the first corner, cut with two clicks, undo and redo, no pointer move with a button held and no drag events), map selection, snapping, refused L-shaped cut (map and plan, inline and announced), split plan with three crossing lines typed in (7 pieces, applied as one undo step, focus on the first piece's name), divide into 4 equal parts and split off 2,500 m², keyboard-only flow (tab into the corner table, change a coordinate, the map source follows, focus returns to the reported index, undo and redo by shortcut, refusal announced as an alert), controlled round trip, host that ignores `onChange`, React 19 form action, StrictMode remount. axe: 0 violations in the empty, drawing, selected, split-plan, divide-preview and declared-area-warning states.
- `pnpm pack` gives a 64,585-byte tarball (`dist/index.js` 167 kB, `dist/index.d.ts` 20 kB, `dist/styles.css` 79 kB, no parcel-geom import left). A scratch Vite 8.4.2 app outside the repo installed it from the file, drew a parcel with clicks in both `vite` dev and `vite build` output, loaded the MapLibre worker and logged no console errors.

### Consequences

- A view that needs a new action needs a new domain command in the reducer, with tests; it cannot change the parcels itself.
- Non-Vite hosts would need another way to load the MapLibre worker; parked until one exists.
- Never claim full WCAG conformance: the checks are automatic (axe) and simulated (Guidepup). A manual pass with NVDA and VoiceOver is still to do.

## ADR-007: Mutation testing and long property runs, per release

Date: 2026-12-11. Status: accepted.

### Context

Mutation testing and 10,000-run property suites are too slow for pull requests. The plan put them in a nightly run; for a demo repo they run once per release instead (Kristof, 2026-12-11), still with a mutation gate made of named critical mutants and a floor that is raised by hand, not an automatic ratchet.

### Decision

- `.github/workflows/heavy.yml` is a reusable workflow with no schedule. `release.yml` calls it after its `gate` job (tag on `main`, green CI) and before `build`; the build downloads its reports into the release proof pack (`reports/mutation/`, `reports/property-long/`). It also runs on `workflow_dispatch` and on pull requests that change the workflow, the Stryker config, `packages/parcel-geom/mutation/` or the checker script. Jobs: `heavy-mutation` (timeout 150 min) and `heavy-property-long`; the prefix keeps their check names apart from the required CI checks, which the release gate looks up by name. Every proof scenario and the browser tests already run in CI and in the release build, so they are not repeated here. `contents: read`, actions pinned by SHA, no persisted credentials. Each job writes its numbers and seeds to the job summary.
- StrykerJS 10.1.1 (`@stryker-mutator/core` and `@stryker-mutator/vitest-runner`, exact devDependencies of parcel-geom). Config: `packages/parcel-geom/stryker.config.mjs`. `vp run mutation` runs it with `FC_RUNS=100`, then `scripts/check-critical-mutants.ts`. JSON and HTML reports go to `packages/parcel-geom/reports/mutation/` (gitignored, uploaded as an artifact).
- Wiring Stryker to the Vitest inside Vite+:
  - parcel-geom pins `vitest` 5.1.2 (the version Vite+ bundles) and aliases `vite` to `npm:@voidzero-dev/vite-plus-core@8.4.2000`, as the Vite+ docs advise. pnpm then resolves one Vitest copy for both the runner and `vite-plus/test`. Without the alias the runner got a second copy built against plain Vite.
  - Stryker looks for `@stryker-mutator/*` plugins next to its own package, which pnpm hides, so the config loads the runner through `import.meta.resolve`.
  - `checkers: []`: the TypeScript checker needs the TS JS API, which TypeScript 7 lacks. Stryker's sandbox tsconfig rewrite uses the same API, so `tsconfigFile` points at a file that does not exist and the rewrite is skipped.
  - The sandbox is `.stryker-tmp/` at the repo root, two levels deep like the package, so the tests' relative path to `fixtures/` still holds.
  - `coverageAnalysis: perTest`, `ignoreStatic: true`, `incremental: false`, `concurrency: 4` (ubuntu-latest has 4 vCPUs; `STRYKER_CONCURRENCY` overrides it). Many test files build fixtures at module load, so 80% of mutants also counted as static, and Stryker estimated hours to rerun every test file for each. With `ignoreStatic` they run only the tests that cover them; 1 mutant was reported as ignored.
  - The staircase timing test in `test/adversarial.test.ts` is skipped under Stryker (`STRYKER_MUTATOR_WORKER` set): the instrumented code took 17 s against its 10 s limit.
- Scope: `predicates`, `area`, `validate`, `overlaps`, `arrangement`, `cut`, `splitPlan`, `topology` and `snap`. A run over every module took 29 min on mini-m4 with 4 workers (2,710 mutants, score 77.68%), likely over 40 min on a hosted runner. `divide`, `geojson`, `crs` and `grid` are left out.
- Critical mutants live in `packages/parcel-geom/mutation/thresholds.json` (a `thresholds*.json` file, so gate-guard covers it). Each entry names a mutant by file, enclosing top-level function, Stryker mutator name, original source text and replacement, never by Stryker id or line. The checker fails when a matched mutant was not killed (`Killed` and `Timeout` count as killed), when an entry matches no mutant (so the list cannot rot), or when the score is below the floor. 30 entries cover the orientation sign and cross products, closed-segment and touching checks, proper crossings, the snap rule `floor(v + 1/2)`, point location, the shoelace sum and halving, validity (vertex count, self-intersection, bounding-box touch), canonical orientation, the overlap predicate, one cut = two pieces, cuts along a collinear edge, minimum area (cut and set), per-line plan checks, the topology conforming step and neighbour insertion, unique ids and the snap tolerance.
- Floor: 78%. The run with this scope measured 80.12% (1,876 mutants: 1,480 killed, 23 timed out, 307 survived, 66 without coverage) in 20 min 27 s on mini-m4.
- `heavy-property-long` runs parcel-geom `test:long` (`FC_RUNS` and `FC_RUNS_HEAVY` 10,000) with the fixed seed, then again with a random seed printed in the job summary. It took 139 s locally and about 8 min on a hosted runner; both logs go into the proof pack.
- First hosted run (PR #18): score 86.67% against the 78% floor, 30/30 critical mutants killed, 87.7 min for the mutation job. That is why its timeout is 150 min.

### Tests added

Seven critical mutants survived the existing suite. `packages/parcel-geom/test/boundaries.test.ts` kills them: a segment end point touching the other segment (each of the four checks), a vertex touching a vertical or horizontal edge where the bounding boxes only touch (all rotations and both directions), a cut along the extension of an edge from a reflex corner, a piece exactly at the minimum area in `cutInSet`, a repeated parcel id, and a point exactly at the snap tolerance.

### Consequences

- The score and floor are per scope; widening the scope means measuring again and setting a new floor.
- Changing the code under a critical mutant can make its entry stale; the next release then fails until the entry is updated in a `gate-change` PR.
- Report-only Bombadil campaign (added 2026-12-11, Spike 2 follow-up): `heavy-bombadil` in `.github/workflows/heavy.yml` (timeout 20 min) installs full Playwright Chromium (`playwright install --with-deps chromium`, no cache because `release.yml` calls `heavy.yml`), builds the demo and runs `node scripts/bombadil.ts --time-limit 180s --out reports/bombadil`.
  - Why full Chromium instead of `--only-shell`: `playwright`'s `chromium.executablePath()` always points at full Chromium (`chromium-*`), and Bombadil 0.8.1's default `--chrome-variant full` ignores `chrome-headless-shell` with a warning (its `headless-shell` variant is marked experimental). On Linux (`ubuntu-latest`), `scripts/bombadil.ts` passes `--no-sandbox`.
  - Target and spec: `proof/bombadil/demo-spec.js` (plain `.js`, excluded from Oxlint like `spikes/bombadil/` because `@antithesishq/bombadil` runs via `vp dlx @antithesishq/bombadil@0.8.1` and is not a dependency) exports Bombadil's browser defaults plus four DOM invariants on `/edit/sample`: `main#main` stays rendered without `#error-title`, no `NaN` or `undefined` in `td`/`p`/`li` inside `main`, every parcel row has a name input (non-empty when committed, i.e. not `data-pe-dirty="true"`) and a non-empty measured area cell, and no duplicate element `id`s inside `.pe-root`.
  - Viewport: `1280x1400` so the parcel table and panels stay visible below the MapLibre canvas (which captures wheel-scroll events over its centre at `1024x768`).
  - Report size and exit policy: the raw Bombadil trace is written to a temporary directory and deleted after extracting counts; `reports/bombadil/` keeps only `summary.json` and a capped `bombadil.log` (well under 1 MiB), uploaded as `bombadil-report` and downloaded into `reports/bombadil` by `release.yml` for `proof-pack-vX.Y.Z.zip`. Exits 0 on Bombadil exit 0 (clean) or 2 (violations reported); exits non-zero only on harness failure.

## ADR-008: Demo app (TanStack Start on Cloudflare Workers)

Date: 2026-12-11. Status: accepted.

### Context

The live demo shows the editor in a real app: a list of parcel sets, the editor, review and save, and recovery after a reload. It has no backend; parcels are saved in the browser. Spike 6 chose TanStack Start with server rendering on Cloudflare Workers (Free plan: 10 ms CPU per request), configured for the `cf` CLI.

### Decision

- `apps/demo` (private workspace package, joined to the root `tsconfig.json`). Dependencies, exact: `@tanstack/react-start` 1.170.1 and `@tanstack/react-router` 1.171.0 (the version react-start 1.170.1 pins), React 19.3.1. Dev: `vite` 8.4.2 (already in the lockfile through `@tailwindcss/vite`), `@vitejs/plugin-react` 6.3.1, `@cloudflare/vite-plugin` 2.0.3, `cf` 1.1.0, `tailwindcss` and `@tailwindcss/vite` 4.3.5 (as in ADR-006), `axe-core` 4.14.1 (browser tests, as in ADR-006).
- The app runs on plain Vite (`vite dev`, `vite build`, `vite preview`), not `vp dev`: the TanStack Start and Cloudflare plugins are written against the `vite` package. Tests use Vite+ like the rest of the repo.
- `cloudflare.config.ts` is the file `cf init` writes: Worker `parcel-editor`, entrypoint `@tanstack/react-start/server-entry`, `domains: ["parcel-editor.kristofs.be"]`, no account id. `@cloudflare/vite-plugin` loads it with Node and needs `cf/config`, so `cf` is a dev dependency. `cf init` was not run (the CLI was not installed on the build machine); the file was written by hand from spike 6. No Wrangler. The build writes the Build Output to `apps/demo/.cloudflare/output/v1/` (ignored by git).
- pnpm: `workerd` may run its install script (`allowBuilds`). The Cloudflare packages published on 2026-12-10 are in `minimumReleaseAgeExclude`, as maplibre-gl was in spike 1. TanStack's agent skills stay unapproved.
- Server rendering stays light: the server renders the page frame and loading text. The storage adapter, parcel-geom, the editor and the map load in the browser through dynamic imports (`<ClientOnly>` and `lazy`), so the Worker bundle does not run them.
- Storage port `ParcelStore` (`src/store/ParcelStore.ts`): list, load, create, save, remove, reset, with result objects instead of exceptions. A set is saved whole, split pieces included, with a revision check (like `If-Match`). Drafts for reload recovery are a separate `DraftStore`, always in the browser. The localStorage adapter keeps all sets under one versioned key (`parcel-editor-demo/v1/sets`), so every save is one `setItem`; unreadable data (`corrupt`) and another format version (`version-mismatch`) are reported and never overwritten, and the page offers to delete the demo's keys. Values are checked with the editor's `fromValue` before every write. A REST adapter for parcel-service contract v0.3.1 is a stub with notes (`src/store/restStore.ts`).
- Workspace packages resolve to their TypeScript source through the `@kristofsbe/source` condition in dev, build and tests (ADR-005), so the demo needs no package build first.
- Tests: Vitest projects `unit:demo` (store adapter, Node) and `browser:demo` (the pages under a test router, real Chromium, axe).

### Consequences

- The deploy needs `cf deploy` run by hand from `apps/demo` after `vp run demo:build`; nothing in CI deploys.
- If server rendering ever exceeds the CPU limit (error 1102), serve the routes as prerendered or SPA output.
- Data lives in one browser profile only; clearing site data deletes it.

## ADR-009: Browser proof scenarios

Date: 2026-12-11. Status: accepted.

### Context

Proof scenarios 1 to 3 (pointer, split plan, divide) must show the editor working in the real demo app, with recorded evidence, through the existing runner (one process per scenario, `onCleanup` teardown). Scenarios 4 and 5 will use the same harness.

### Decision

- `proof/browser.ts` drives the demo with the `playwright` package already in the root devDependencies (1.65.2, headless shell, no extra Chromium flags, as in spike 5). No new dependency: `@playwright/test` and `@axe-core/playwright` are not added.
- The demo is served as its production build in the local workerd preview (`vite preview` on a free port on 127.0.0.1), the same Worker that is deployed. The build is reused while a hash of its inputs (`apps/demo`, `packages`, root `package.json`, `pnpm-lock.yaml`, tracked and untracked files) matches the stamp in `apps/demo/.cloudflare/`; otherwise the harness builds it. CI builds it in a separate step with `node proof/browser.ts build`.
- The server runs in its own process group; teardown sends SIGTERM to that group id (SIGKILL after 5 s), so workerd stops too. The browser and context are closed in teardown as well.
- Each scenario gets a new browser context (empty localStorage), viewport 1100x900, locale en-GB, time zone Europe/Brussels, reduced motion. It records `video.webm` (880x720) and a Playwright trace (`trace.zip`, screenshots and DOM snapshots) into its output directory, and asserts that both exist and are under 25 MiB. A scenario that throws leaves `failure.png`.
- axe-core 4.14.1 (already a dev dependency of the demo and the editor) is injected with `page.addScriptTag` from `axe-core/axe.min.js` and run on the whole document with the WCAG 2.0, 2.1 and 2.2 A and AA tags, as in the package browser tests.
- Every scenario asserts no console error, page error, failed request or unexpected dialog, and the harness counts drag events (pointer moves with a button held, `dragstart`).
- Network (added 2026-12-11, ADR-010): the demo may only talk to its own origin. `proof/network.ts` answers the two hosts the live demo uses with stubs (a plain 256 px tile for the aerial photo, one fixed place for the geocoder) and blocks every other host; a blocked request is an error, so `noErrors` fails. Tile requests that the map cancels itself (`net::ERR_ABORTED` on a tile) are counted, not errors. The `noErrors` detail lists the stubbed and blocked counts.
- Scenarios assert on what a user sees (live-region text, parcel and corner tables) and on the value the editor reported to the app (the demo's unsaved-changes draft in localStorage). Exact areas come from the corner tables (EPSG:3812 metres with 3 decimals, so whole millimetres); conservation and divide tolerances follow `fixtures/grid.json`.
- `scripts/select-proof.ts` also writes `browser=true` when a selected scenario imports `proof/browser.ts` or `proof/demo.ts`; only then does the CI `proof` job install Chromium (cached like the `browser` job) and build the demo.
- Scenario 4 (`no-drag-keyboard`) runs Guidepup's virtual screen reader 0.32.1 (already a dependency of the editor, spike 7) inside the page: `proof/screen-reader.ts` serves the package's own self-contained browser build (`lib/esm/index.browser.js`) on the demo origin with `page.route` and imports it as a module, so there is no bundling step. The transcript goes to `screen-reader-transcript.txt` in the scenario's output directory, with a header saying it is simulated from the accessibility tree. The init script also counts mouse, pointer, touch and wheel input (a keyboard-activated click has `detail` 0 and is not counted), so the keyboard-only part can assert none.
- Scenario 5 (`demo-workflow`) handles dialogs itself: it accepts the leave prompt on a reload with unsaved changes and counts it.

### Consequences

- A browser scenario takes a few seconds once the build exists; the first one after a change also builds the demo.
- The scenarios depend on the demo's visible texts and accessible names; a text change in the demo or the editor selects them through `covers` or the `packages/` rule.

## ADR-010: Scope change: real map and polyline cuts (2026-12-11)

Date: 2026-12-11. Status: accepted.

### Context

The first demo lacked the map context needed to find the farm by address, see the fields on an aerial photo and trace an actual field. The demo had a plain background, a made-up sample on an empty grid and a large gap above a 24rem map. Cutting along a ditch or a bent field edge needs more than a straight line.

### Decision

A (this change):

- `<ParcelEditor>` takes a `basemap` prop: `'none'` (default, the offline background, so unit, browser and proof runs stay deterministic) or a `RasterBasemap` (`kind: 'raster'`, `label`, `tiles`, `attribution`, optional `tileSize`, `minzoom`, `maxzoom`, `bounds`). The raster layer sits under the editor layers; the editor then shows a "Map background" radio group (the basemap or None) and the attribution as text on the map while the basemap is visible. A hidden basemap requests no tiles. Read once, like `center`.
- `ref` gives a `ParcelEditorHandle` with `showArea({ bounds } | { center, zoom? })`: the map moves without animation and takes keyboard focus. The editor has no network code of its own.
- The map height is the CSS variable `--pe-map-height` (default 24rem). Parcel outlines get a white casing so they stay visible on a photo.
- Demo: the Flemish orthophoto mosaic from Digitaal Vlaanderen (`OMWRGBMRVL`, WMTS `GoogleMapsVL`, CORS open, no key, free reuse with attribution), limited to the layer's bounding box, up to zoom 19.
- Demo address search: Nominatim (`countrycodes=be`, `format=jsonv2`, `limit=5`), a labelled field and a Search button, no autocomplete, one request per search, the same query again reuses the answer, OpenStreetMap attribution with the results. The first place takes focus; choosing a place calls `showArea` and announces the move. The geocoder and the basemap are passed into the edit page by the route; tests pass stubs or nothing.
- Sample set: five fields traced roughly on field edges of the aerial photo in Haspengouw (whole metres in EPSG:3812, shared corners, still checked by `validate()` and the set checks). Names and crops stay made up. The proof scenarios that used the old rectangle now compute their lines from the field's corner table.
- Layout: a compact header (title, set name and Save on one row), live regions without empty space, a wider page, and a map of `max(22rem, 100dvh - 12rem)`.
- Proof harness: only the demo's origin, with stubbed tiles and geocoder (ADR-009, Network). `demo-workflow` searches once and checks the request count, focus and attribution.
- No new dependency.

B (next change): cut lines become polylines of 2 to 64 points, simple (no self-crossing), with a new refusal reason `cut-self-intersects`; split plans accept crossing polylines; divide keeps straight lines.

The REST storage adapter followed in ADR-013.

Out of scope: importing parcels from government data.

### Consequences

- The live demo depends on two outside services; when either is down the map falls back to the plain background or the search reports that it did not answer.
- Outside Flanders there is no aerial photo; the Walloon orthophoto (geoservices.wallonie.be) is parked until its CORS and tile grid are checked.
- Hosts that set a Content Security Policy must allow their tile host in `img-src` and `connect-src`; the demo sets none.

## ADR-011: Polyline cut lines

Date: 2026-12-11. Status: accepted. Supersedes the two-point cut line of ADR-006 (Map: "Two clicks give a cut line") and spike 1 (`finishOnNthCoordinate: 2`) for the geometry; the editor UI for bent lines follows in a later change. Aligned with parcel-service contract-v0.4.0 (polyline CutLines).

### Context

ADR-010 B: cutting along a ditch or a bent field edge needs more than a straight line. The fixtures are the shared contract with parcel-service (ADR-003), so the rule, the reason codes and their order must be exact.

### Decision

- A cut line (`CutLine`, `readonly GridPoint[]`) is a polyline of 2 to 64 integer grid points (`GRID.cutLineMaxPoints`, `grid.json` `cutLine`). `GridLine` stays the two-point type for edges and divide lines; a `GridLine` is a `CutLine`. `cut`, `splitPlan`, `cutInSet` and `splitPlanInSet` take `CutLine`s.
- The count is taken as given; consecutive repeated points are then dropped. The line must be simple: no two non-adjacent segments share a point, no two adjacent segments fold back.
- The first and last points lie outside the parcel or on its boundary. The parts outside are dropped (the ends are trimmed to the boundary). A valid cut crosses the boundary exactly twice and stays strictly inside in between; that chord runs from a boundary point through the bend points to a boundary point. Bend points inside become vertices of both pieces unchanged and are not listed in `inserted`.
- Topology rule unchanged (Spike 9): each boundary crossing is computed once, snapped once and inserted into every parcel that has it on an edge, neighbours included, in the same command.
- Reasons, in `checkOrder.cut` order: `non-integer-coordinate`, `cut-point-count` (new: fewer than 2 or more than 64 points), `out-of-extent`, `cut-degenerate-line` (all points equal), `cut-self-intersects` (new), `cut-endpoint-inside` (first or last point: the line does not fully cross), `cut-along-edge` (any segment), `cut-misses-parcel`, `cut-more-than-two-pieces` (one straight segment is inside more than once: crosses too often), `cut-reenters-parcel` (new: every segment inside at most once, but the line is inside in two or more stretches: it leaves and comes back, or a bend touches the boundary from inside), `cut-snap-invalid`, `piece-below-minimum-area`. One reason per refusal. Two-point lines get the same reasons as before.
- Split plans: each polyline alone must be a valid two-piece cut (`plan-line-invalid` with `lineIndex` and `lineReason`, as before). Lines may cross each other any number of times, touch and share stretches; `arrange()` nodes every point where two chord segments meet (crossings snapped once, touches and overlap ends as they are) and merges shared stretches into one edge. Pieces are the faces; they are validated, disjoint and add up to the parent exactly, as before. `plan-duplicate-line` means two lines with the same chord (ignoring direction and straight-through bend points). Minimum area rule unchanged.
- Divide by area keeps straight parallel cuts.
- Fixtures 0.2.0: `cutLine` in `grid.json`, the schema allows lines of 2 or more points (refused inputs with more than 64 points fit), 19 new cases (124 in total), every 0.1.2 case unchanged. The parcel-geom package version is bumped at release.
- Mutation gate: the critical mutants in `chordOf` (`chords.length > 1`, now per segment, and `lo < hi`) keep their identities.

### Consequences

- parcel-service must apply the same checks in the same order for contract-v0.4.0; a one-point line is now `cut-point-count`, not `non-integer-coordinate`.
- The arrangement is quadratic in the number of chord segments of a plan (at most 63 per line); plans in the editor stay small.
- B2 (editor): implemented in ADR-012 (bend clicks, Finish line via Enter/last-point click/button, cut-line point tables, live preview, updated proof scenarios).

## ADR-012: Polyline cut-line UI

Date: 2026-12-11. Status: accepted. Completes the editor UI for ADR-011 (polyline cut lines of 2 to 64 points).

### Context

ADR-011 added polyline cut lines to `@kristofsbe/parcel-geom` and fixtures 0.2.0, but the editor still stopped after two clicks (`finishOnNthCoordinate: 2`) and accepted only two-point lines in its state and split-plan form.

### Decision

- **State (`packages/parcel-editor/src/state/`):** `cut` and `addPlanLine` accept `CutLine` (2 to 64 grid points, checked in `checkOrder.cut` order). The store holds the active cut line so map clicks, keyboard shortcuts and tables stay in sync:
  - Single cut draft: `draft.kind === 'cutting'` with `{ targetId, points, preview }` (live `cutInSet` preview from 2 points onward).
  - Split plan draft: `draft.kind === 'split-plan'` keeps `lines: readonly CutLine[]`, `preview`, plus `pendingLine` and `pendingPreview` (live `splitPlanInSet` preview of `[...lines, pendingLine]` from 2 points onward).
  - Pure reducer commands for the active cut line: `placeCutPoint` (with snapping and 64-point limit), `setCutPointCoordinate`, `insertCutPoint` (midpoint when omitted), `removeCutPoint`, `removeLastCutPoint`, `finishCutLine` (applies split or appends plan line; keeps draft open on refusal with exact reason), `cancelCutLine` (clears `pendingLine` in a split plan or cancels `cutting`).
  - Committed plan lines are editable in place via `setPlanLinePoint`, `insertPlanLinePoint` and `removePlanLinePoint` (keeping every committed line a valid two-piece cut).
- **Map & Terra Draw:** `CutClickMode` drops `finishOnNthCoordinate: 2`, and `resetAfterPlace` resets Terra Draw after every `cut-end` click just like `corner`, so every map click reports one point to `<ParcelEditor>`. Clicking within `snapPixels` of the last placed point when at least 2 points are placed calls `finishCutLine`; otherwise `placeCutPoint`. `mapData.ts` and `layers.ts` render the active cut line in `draft` (highlighting the last point from 2 points onward) and live preview pieces in `preview`.
- **Keyboard & views:** `CutPanel` (single cut) and `SplitPanel` (pending line and collapsible `Edit points` tables per committed line) share `CutLinePointsTable` (`CommitInput` cells, WGS84 read-only, Add after / Remove buttons) and `CutPointAddForm` (East/North + Add point). Pressing `Enter` outside inputs/buttons/controls finishes an active cut line with at least 2 points; `Escape` clears `pendingLine` first in a split plan before cancelling the plan.
- **Proof scenarios:** `pointer`, `split-plan`, `no-drag-keyboard` and `demo-workflow` exercise bent polyline cuts, live previews, keyboard-only entry and area conservation with zero drags and zero axe violations.

### Consequences

- Every single cut and split-plan line can be placed with single clicks or typed, bent and edited completely by keyboard.
- Finishing a straight two-point cut on the map now requires clicking the last point again, pressing `Enter`, or pressing `Finish line`, matching polygon closing and enabling arbitrary bends.

## ADR-013: REST storage adapter for parcel-service contract v0.4.1

Date: 2026-12-11. Status: accepted. Completes ADR-010 C.

### Context

`apps/demo/src/store/restStore.ts` was a stub waiting for `parcel-service` polyline `CutLine` support (`contract-v0.4.0`, superseded by `contract-v0.4.1`, which aligns `checkOrder.cut` with `fixtures 0.2.0`: `cut-point-count`, `cut-reenters-parcel`, fold-backs as `cut-self-intersects`). The editor value (`ParcelEditorValue`) carries resulting pieces rather than the cut polylines that produced them, and `contract-v0.4.1` has no dataset list, rename or delete endpoint.

### Decision

- **Pinned contract:** `parcel-service` release `contract-v0.4.1` (`https://github.com/kristofsbe/parcel-service/releases/tag/contract-v0.4.1`, `openapi.yaml` sha256 `314e74975b94cba28dcff42da578f13a8a25791b7080fdb3a72bd3e88c7b48bf`).
- **Split-operation reporting (`packages/parcel-editor`):**
  - The `'split'` variant of `Effect` carries `readonly lines: readonly CutLine[]` for all four split paths (`cut`, `finishCutLine`, `applySplitPlan`, `divideByArea`), keeping `packages/parcel-editor/src/state/` pure.
  - `<ParcelEditor>` exposes an optional `onSplit?: (event: ParcelSplitEvent) => void` prop (`{ via, parentId, pieceIds, lines }`), exported from `@kristofsbe/parcel-editor`.
- **Store port and workspace (`apps/demo`):**
  - `SaveInput` adds optional `operations?: readonly SplitOperation[]` (`{ kind: 'split', parentId, pieceIds, lines }`); `browserStore` ignores it.
  - `SetWorkspace` records `onSplit` events and filters them on save by backwards reachability from the current feature ids (since editor piece ids never rewind on undo), so undone splits are excluded and redone or chained splits replay cleanly. When `store.save` returns server-assigned ids, `SetWorkspace` adopts the returned value; when content matches (`browserStore`), it keeps the existing value reference so the editor does not reload.
  - `useParcelStore` keeps `browserStore` as the default (zero extra code loaded in the Cloudflare demo). When `import.meta.env.VITE_PARCEL_SERVICE_URL` is non-empty, sets use `createRestStore({ baseUrl, storage })` while `DraftStore` stays in browser localStorage.
- **REST adapter (`apps/demo/src/store/restStore.ts`):**
  - `createRestStore(options)` returns `RestParcelStore` (`ParcelStore` plus `getRules()` for `GET /rules`).
  - Local dataset index: created dataset ids live under `parcel-editor-demo/v1/rest-datasets` in Web Storage when `storage` is provided, or in memory otherwise. `list()` fetches summaries and skips/prunes 404s; `remove(id)` removes the id from the local index and cache; `reset()` clears both.
  - Conversion: WGS84 GeoJSON (default `crs`), `declaredAreaM2 = declaredAreaMm2 == null ? null : declaredAreaMm2 / 1_000_000` (and `Math.round(m2 * 1_000_000)` on read), `description: description || null` (and `description ?? ''` on read).
  - Concurrency and split replay: every parcel caches its strong `ETag` (`"<version>"`) and canonical `ValidPolygon` snapshot. `save()` checks `baseRevision` and refuses dataset renames (`canRenameSet: false`, with the Set name field shown read-only in the UI). Before replaying splits, it deletes removed non-split parcels and applies pre-split geometry edits (both shrinking neighbours and widened split parents recorded in `SplitOperation.parentPolygon`, ordered with `orderUpdates`) so cuts through an added strip run against the updated server polygon. It then replays each split operation atomically via `POST /datasets/{id}/parcels/{parentId}/split` with `If-Match` and WGS84 `LineString` polylines (`fromGrid`), refreshes `updatedNeighbours` ETags, matches server-assigned piece UUIDs to local piece ids by canonical grid polygon (falling back to descendant coverage for chained splits), and diffs remaining changes as `DELETE` -> non-overlapping-first `PUT` (both with `If-Match`) -> `POST`. If a non-atomic follow-up fails partway through, the cache is refreshed from the server and the returned error notes which earlier changes were already applied.
  - Error mapping: RFC 9457 `application/problem+json` maps `412`/`409`/`428` -> `conflict` (including `currentVersion` and reason tag), `422` (`invalid-geometry`, `overlap`, `invalid-split`, accepting unknown future codes) and `400` -> `invalid-value`, `404` -> `not-found`, and network/5xx errors -> `unavailable`.

### Consequences

- The public demo saves sets locally. Aerial tiles and address search still require network access.
- Dataset names are read-only in REST mode (`canRenameSet: false`) until `parcel-service` adds a dataset update endpoint, so the UI never pretends to save a rename that would revert on reload.
- Non-split multi-parcel edits remain separate HTTP calls; partial failures refresh the cached snapshot and instruct the caller to reload.

### Saving while connected to a service

The server can assign IDs to new parcels. A second save or another edit while the first request is pending could be overwritten by the response. The workspace holds the submitted edit still and ignores additional save clicks until it has the result. In REST mode, removing a set only removes it from the local list. The [page tests](../apps/demo/src/pages.browser.test.tsx) cover both behaviours.
