# parcel-editor

![Split plan preview, apply, areas](docs/media/demo.gif)

A React editor for drawing, splitting and naming land parcels on a map. Areas are planar areas in Belgian Lambert 2008 (EPSG:3812) on a 1 mm grid. The editor never produces an invalid or overlapping parcel, and everything works without dragging and without a mouse.

- Live demo: https://parcel-editor.kristofs.be (parcels are stored in the browser; no backend).
- Full walkthrough: [docs/media/demo.mp4](docs/media/demo.mp4) (66 s, 5.6 MB, H.264, 1280×820).
- Proof: [`docs/proof.md`](docs/proof.md) and the `proof-pack-vX.Y.Z.zip` asset on each [release](https://github.com/kristofsbe/parcel-editor/releases).

Key numbers (release [v0.3.1](https://github.com/kristofsbe/parcel-editor/releases/tag/v0.3.1), see [`docs/proof.md`](docs/proof.md)):

- 124 shared fixture cases (`fixtures 0.2.0`, polyline cut lines included); `parcel-geom` publishes `results.json` and `parcel-service` checks all 124 cases against JTS and PostGIS.
- Mutation score on `parcel-geom`: 84.52% (floor 78%), 30 of 30 named critical mutants detected (29 killed, 1 timeout under the documented scoring rule; 1,666 killed, 103 timeout, 274 survived, 50 no coverage; 2,093 total).
- Property tests: 1,000 runs per property on every pull request; 10,000 fixed seed + 10,000 random seed per release.
- axe: 0 violations against the WCAG 2.0, 2.1 and 2.2 A and AA rules across all scanned states in the browser tests and UI proof scenarios (not run in the non-browser `smoke` scenario). This is an automatic check, not a conformance claim.

Added on `main` after `v0.3.1` (not in `proof-pack-v0.3.1.zip`):

- Bombadil DOM campaign (report-only, `ubuntu-latest`): 1,211 actions in 180.8 s, 0 violations. Wired into `heavy.yml` and included in proof packs from the next release.
- Optional REST `ParcelStore` adapter for `parcel-service` `contract-v0.4.1` (the live demo remains browser-only).

## 1. Recording

- Full walkthrough: [docs/media/demo.mp4](docs/media/demo.mp4) (66 s, 5.6 MB, H.264, 1280×820). Covers address search on Flemish aerial orthophoto tiles, click-only field tracing, a bent polyline cut with undo and redo, a multi-polyline split plan with rename and atomic undo, dividing off 2,500 m², keyboard-only coordinate editing and cutting with subtitles simulated from the accessibility tree (Guidepup virtual screen reader, not a real screen reader), and refusal of a self-crossing cut line with its reason.

## 2. Architecture and claim

```
packages/parcel-geom    pure TypeScript, only proj4; EPSG:3812 integer millimetres
                        validate() -> ValidPolygon, cut(), splitPlan(), divideByArea(), areaMm2(), snap(), overlaps()
packages/parcel-editor  React 19 component: one reducer + undo stack
                        map (MapLibre 6 + Terra Draw), corner table, split-plan panel, live region
apps/demo               TanStack Start on Cloudflare Workers; parcel list -> draw -> split -> review -> save
                        browser localStorage by default (optional REST adapter for parcel-service on main)
```

- The map, the tables and the buttons all send the same commands to one store, so the views cannot disagree.
- Only `validate()` creates a `ValidPolygon`; the editor value never holds anything else.
- A cut point on an edge shared with a neighbour is snapped once and inserted into both parcels in the same command, so shared edges stay exact.
- Limits: areas are planar in Belgian Lambert 2008, exact on the 1 mm grid, not geodesic. One cut line gives exactly two pieces; a line that would give more is refused with a reason.

## 3. Invariants

| Invariant                                                                 | Enforcement layer                                                            | File                                                                                 | Proof command                |
| ------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ---------------------------- |
| The value never holds an invalid polygon                                  | Type (`ValidPolygon` brand) + ast-grep ban on casts                          | `packages/parcel-geom/src/validate.ts`, `lint/rules/002-no-cast-to-validpolygon.yml` | `vp run verify`              |
| One cut gives exactly two pieces, otherwise a reason                      | Property test + fixtures                                                     | `packages/parcel-geom/test/cut.property.test.ts`                                     | `vp test --project 'unit:*'` |
| Split plan pieces are disjoint, above minimum area, and sum to the parent | Property test + fixtures + JTS differential (`parcel-service`)               | `packages/parcel-geom/test/splitPlan.property.test.ts`                               | `vp test --project 'unit:*'` |
| Divide by area hits the target within tolerance                           | Property test                                                                | `packages/parcel-geom/test/divide.property.test.ts`                                  | `vp test --project 'unit:*'` |
| No overlaps; shared edges exact after a cut next to a neighbour           | 1 mm grid + topology rule, property test                                     | `packages/parcel-geom/test/topology.property.test.ts`                                | `vp test --project 'unit:*'` |
| Undo is exact; no self-intersection after any command sequence            | Model-based test (`fc.commands`) on the reducer                              | `packages/parcel-editor/src/state/reduce.model.test.ts`                              | `vp test --project 'unit:*'` |
| Everything works without dragging and without a mouse                     | Proof scenarios (drag counter, keyboard only, simulated screen reader) + axe | `proof/scenarios/`                                                                   | `vp run proof all --seed 1`  |
| `parcel-geom` and editor state have no DOM, framework, clock or random IO | ast-grep rules with canaries                                                 | `lint/rules/001-*.yml`, `lint/rules/003-*.yml`, `lint/rules/004-*.yml`               | `vp run verify`              |

## 4. Reproduce

Requires Node 26 and the Vite+ CLI (`vp`).

```sh
vp install
vp run verify                  # format, lint, tsc -b, TS coverage, unit tests, ast-grep rules + canaries, gitleaks
vp run test:browser            # component and demo tests in Chromium
vp run proof all --seed 1      # recorded scenarios; writes proof/out/<sha>/<scenario>/<seed>/summary.json
vp run demo:dev                # demo on http://localhost:5173
```

Every `summary.json` ends with `"pass": true` when the scenario passed. Videos and Playwright traces are written next to it.

## 5. Numbers

From the [v0.3.1](https://github.com/kristofsbe/parcel-editor/releases/tag/v0.3.1) release proof pack (`proof-pack-v0.3.1.zip`, 35.2 MB):

- **Unit tests:** 433 passed (`v0.3.1`); **Browser tests (Chromium):** 66 passed across 12 test files.
- **Proof scenarios (`vp run proof all --seed 1`, `ubuntu-latest`):**
  - `pointer`: 16 assertions, 6.2 s
  - `split-plan`: 12 assertions, 7.9 s
  - `divide`: 13 assertions, 5.5 s
  - `no-drag-keyboard` (with Guidepup simulated transcript): 18 assertions, 13.3 s
  - `demo-workflow`: 19 assertions, 11.6 s
  - `smoke`: 4 assertions, 2 ms
- **Release assets (`v0.3.1`):** `kristofsbe-parcel-editor-0.3.1.tgz` 76.6 kB (`76,645` bytes), `kristofsbe-parcel-geom-0.3.1.tgz` 35.8 kB (`35,835` bytes), `parcel-fixtures-0.2.0.tar.gz` 30.6 kB (`30,579` bytes), `results.json` 101.6 kB (`101,635` bytes), `proof-pack-v0.3.1.zip` 35.2 MB (`35,205,643` bytes).

Added on `main` after `v0.3.1`:

- **Unit tests:** 446 passed across 40 test files (13 added with the optional `parcel-service` `contract-v0.4.1` REST adapter); **Browser tests (Chromium):** 66 passed across 12 test files.
- **Bombadil campaign (report-only, `ubuntu-latest`):** 1,211 actions in 180.8 s, 0 violations (will be packed into `reports/bombadil/` from the next release).

## 6. Tested matrix and known limits

- Browser: Chromium (Playwright 1.65.2) on macOS and on `ubuntu-latest` with software WebGL2.
- Input: mouse clicks, touch taps, keyboard only. No drag is needed anywhere.
- Screen reader: Guidepup's virtual screen reader, simulated from the accessibility tree.
- Limits: not tested in Firefox or Safari; the map needs WebGL2; the library build expects a bundler that can load the MapLibre worker (tested with Vite).
- What I'd add in production: a manual NVDA and VoiceOver pass, Firefox and Safari runs, import of official parcel data.

## 7. Mutation result and corrections ledger

- StrykerJS on `parcel-geom` runs before each release: 84.52% on `v0.3.1` (floor 78%), 30 of 30 named critical mutants detected (29 killed, 1 timeout under the documented scoring rule; 1,666 killed, 103 timeout, 274 survived, 50 no coverage; 2,093 total). Details in [`docs/decisions.md`](docs/decisions.md) (ADR-007).
- Corrections ledger: the 7 ast-grep rules in [`lint/rules/`](lint/rules/), each with rule tests and failing canaries in [`lint/canaries/`](lint/canaries/).

## 8. Decisions and how this was built

- Decisions and spikes: [`docs/decisions.md`](docs/decisions.md).
- Built with AI coding agents under fixed gates: `vp run verify`, the proof scenarios, protected `main`, and a `gate-change` label for any change to the gates themselves.
- Caught changes recorded in [`docs/decisions.md`](docs/decisions.md):
  - **Conforming step gap (Spike 9):** a PR verification pass found that cutting an edge only partly shared with a neighbour, outside the shared part, missed inserting the junction vertex first, which let the snapped cut point pull the edge off the neighbour's boundary. The fixture `partly-shared-edge-cut-outside-shared-part` in `fixtures/neighbour-cut.json` now guards against that bug.
  - **Surviving critical mutants (ADR-007):** 7 of the 30 named critical mutants survived the initial test suite (endpoint touches, bounding-box touches, reflex-corner collinear cuts, exact minimum area in a set, duplicate ids, exact snap tolerance) and were killed by `packages/parcel-geom/test/boundaries.test.ts`.
  - **Gate gaps (ADR-002):** a foundation review caught that `gate-guard` protected rules but not the scripts and configs running them, that proof runs could pass on early exit, and that untracked `.ts` files could bypass `tsc -b`. Those checks are now enforced in CI.

## License

MIT
