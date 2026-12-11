<!-- draft: needs Gemini pass -->

# parcel-editor

![Split plan preview, apply, areas](docs/media/demo.gif)

A React editor for drawing, splitting and naming land parcels on a map. Areas are planar areas in Belgian Lambert 2008 (EPSG:3812) on a 1 mm grid. The editor never produces an invalid or overlapping parcel, and everything works without dragging and without a mouse.

- Live demo: https://parcel-editor.kristofs.be (parcels are stored in the browser; no backend).
- Proof: [`docs/proof.md`](docs/proof.md) and the `proof-pack-vX.Y.Z.zip` asset on each [release](https://github.com/kristofsbe/parcel-editor/releases).

Key numbers (see [`docs/proof.md`](docs/proof.md); v0.3.1 release proof-pack mutation score pending):

- 124 shared fixture cases; parcel-geom output over them published as `results.json`, and parcel-service checks the same cases against JTS.
- Mutation score on parcel-geom (v0.2.1): 86.67 % (floor 78 %), 30 of 30 named critical mutants killed; v0.3.1 mutation run pending.
- Property tests: 1,000 runs per property on every pull request, 10,000 per release.
- Bombadil DOM campaign (report-only): 1,211 actions, 0 violations.
- axe: 0 violations against the WCAG 2.0, 2.1 and 2.2 A and AA rules in every browser test and proof scenario. This is an automatic check, not a conformance claim.

## 1. Recording

- Full walkthrough: [docs/media/demo.mp4](docs/media/demo.mp4) (66 s, 5.4 MB, H.264, 1280×820). Covers address search on Flemish aerial orthophoto tiles, click-only field tracing, a bent polyline cut with undo and redo, a multi-polyline split plan with rename and atomic undo, dividing off 2,500 m², keyboard-only coordinate editing and cutting with subtitles simulated from the accessibility tree (Guidepup virtual screen reader, not a real screen reader), and refusal of a self-crossing cut line with its reason.

## 2. Architecture and claim

```
packages/parcel-geom    pure TypeScript, only proj4; EPSG:3812 integer millimetres
                        validate() -> ValidPolygon, cut(), splitPlan(), divideByArea(), area(), snap(), overlaps()
packages/parcel-editor  React 19 component: one reducer + undo stack
                        map (MapLibre 6 + Terra Draw), corner table, split-plan panel, live region
apps/demo               TanStack Start on Cloudflare Workers; parcel list -> draw -> split -> review -> save
```

- The map, the table and the buttons all send the same commands to one store, so the views cannot disagree.
- Only `validate()` creates a `ValidPolygon`; the editor value never holds anything else.
- A cut point on an edge shared with a neighbour is snapped once and inserted into both parcels in the same command, so shared edges stay exact.
- Limits: areas are planar in Belgian Lambert 2008, exact on the 1 mm grid, not geodesic. One cut line gives exactly two pieces; a line that would give more is refused with a reason.

## 3. Invariants

| Invariant                                                                 | Enforcement layer                                                            | File                                                                                 | Proof command               |
| ------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | --------------------------- |
| The value never holds an invalid polygon                                  | Type (`ValidPolygon` brand) + ast-grep ban on casts                          | `packages/parcel-geom/src/validate.ts`, `lint/rules/002-no-cast-to-validpolygon.yml` | `vp run verify`             |
| One cut gives exactly two pieces, otherwise a reason                      | Property test + fixtures                                                     | `packages/parcel-geom/test/cut.property.test.ts`                                     | `vp test`                   |
| Split plan pieces are disjoint, above minimum area, and sum to the parent | Property test + fixtures + JTS differential (parcel-service)                 | `packages/parcel-geom/test/splitPlan.property.test.ts`                               | `vp test`                   |
| Divide by area hits the target within tolerance                           | Property test                                                                | `packages/parcel-geom/test/divide.property.test.ts`                                  | `vp test`                   |
| No overlaps; shared edges exact after a cut next to a neighbour           | 1 mm grid + topology rule, property test                                     | `packages/parcel-geom/test/topology.property.test.ts`                                | `vp test`                   |
| Undo is exact; no self-intersection after any command sequence            | Model-based test (`fc.commands`) on the reducer                              | `packages/parcel-editor/src/state/reduce.model.test.ts`                              | `vp test`                   |
| Everything works without dragging and without a mouse                     | Proof scenarios (drag counter, keyboard only, simulated screen reader) + axe | `proof/scenarios/`                                                                   | `vp run proof all --seed 1` |
| parcel-geom has no DOM, framework, clock or randomness                    | ast-grep rules with canaries                                                 | `lint/rules/001-*.yml`, `lint/rules/003-*.yml`                                       | `vp run verify`             |

## 4. Reproduce

Requires Node 26 and the Vite+ CLI (`vp`).

```sh
vp install
vp run verify                  # format, lint, tsc -b, unit tests, ast-grep rules + canaries, gitleaks
vp run test:browser            # component and demo tests in Chromium
vp run proof all --seed 1      # recorded scenarios; writes proof/out/<sha>/<scenario>/<seed>/summary.json
vp run demo:dev                # demo on http://localhost:5173
```

Every `summary.json` ends with `"pass": true` when the scenario passed. Videos and Playwright traces are written next to it.

## 5. Numbers

- TODO: fill from the next release proof pack (test counts, scenario timings, tarball sizes, Worker CPU per request).

## 6. Tested matrix and known limits

- Browser: Chromium (Playwright 1.65.2) on macOS and on `ubuntu-latest` with software WebGL2.
- Input: mouse clicks, touch taps, keyboard only. No drag is needed anywhere.
- Screen reader: Guidepup's virtual screen reader, simulated from the accessibility tree.
- Limits: not tested in Firefox or Safari; the map needs WebGL2; the library build expects a bundler that can load the MapLibre worker (tested with Vite).
- What I'd add in production: a manual NVDA and VoiceOver pass, Firefox and Safari runs, import of official parcel data.

## 7. Mutation result and corrections ledger

- StrykerJS on parcel-geom runs before each release: 86.67 % (floor 78 %), 30 of 30 named critical mutants killed. Details in [`docs/decisions.md`](docs/decisions.md) (ADR-007).
- Corrections ledger: the ast-grep rules in [`lint/rules/`](lint/rules/), each with rule tests and a canary that must fail.

## 8. Decisions and how this was built

- Decisions and spikes: [`docs/decisions.md`](docs/decisions.md).
- Built with AI coding agents under fixed gates: `vp run verify`, the proof scenarios, protected `main`, and a `gate-change` label for any change to the gates themselves.
- Example of a caught change: the first cut implementation left a sliver gap when a cut met an edge only partly shared with a neighbour. An adversarial verification pass found it; the fixture `partly-shared-edge-cut-outside-shared-part` now fails on that bug.

## License

MIT
