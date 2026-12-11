# Proof

Each GitHub release has a `proof-pack-vX.Y.Z.zip` asset with:

- `proof.md`: this file;
- `summaries/`: one `summary.json` per proof scenario and seed (commit, seed, versions, assertions, timings), with each browser scenario's `video.webm` and `trace.zip`, plus `screen-reader-transcript.txt` (simulated from the accessibility tree) and `focus-steps.txt` from `no-drag-keyboard`;
- `reports/unit-tests.json`: the Node unit test run (Vitest JSON report);
- `reports/mutation/`: StrykerJS mutation report (`mutation.json` and `mutation.html`) from `heavy.yml` (which also enforces the 30 named critical mutants and 78% floor);
- `reports/property-long/`: 10,000-run `parcel-geom` property logs (fixed seed and random seed);
- `reports/bombadil/`: report-only Bombadil campaign summary (`summary.json`) and capped log (`bombadil.log`) from `heavy.yml` (added on `main` after `v0.3.1`; included in proof packs from the next release onward).

Releases: https://github.com/kristofsbe/parcel-editor/releases

## What is checked (as of fixtures 0.2.0)

| Check                                                                                                                                                                                 | Where                                                                                          | Count / cadence                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Shared fixture cases (validate, cut, split plan, divide, neighbour cut, WGS84 round trip)                                                                                             | `fixtures/`                                                                                    | 124 cases (see `fixtures/README.md`)                                                                         |
| Property and model-based tests (`parcel-geom` properties and editor reducer commands)                                                                                                 | `packages/parcel-geom/test/`, `packages/parcel-editor/src/state/reduce.model.test.ts`          | 1,000 runs per property on every PR; 10,000 fixed seed + 10,000 random seed for `parcel-geom` in `heavy.yml` |
| Mutation testing (StrykerJS on `parcel-geom`, 30 named critical mutants, 78% floor)                                                                                                   | `packages/parcel-geom/mutation/thresholds.json`                                                | 84.52% (30/30 critical detected: 29 killed, 1 timeout) on `v0.3.1`; per release (`heavy.yml`)                |
| Structure rules with canaries                                                                                                                                                         | `lint/rules/`, `lint/canaries/`                                                                | 7 ast-grep rules across 4 files; every rule has rule tests and failing canaries                              |
| Browser tests (WebGL2 map, click-to-place, simulated screen reader, demo pages, axe)                                                                                                  | `packages/parcel-editor/src/**/*.browser.test.{ts,tsx}`, `apps/demo/src/**/*.browser.test.tsx` | 66 tests across 12 files (CI job `browser`)                                                                  |
| Recorded proof scenarios in the demo app (5 browser scenarios with video and axe: pointer, split plan, divide, click-only and keyboard-only, demo workflow; plus non-browser `smoke`) | `proof/scenarios/`                                                                             | 6 scenarios, 82 assertions at seed 1 (`v0.3.1`); CI job `proof`, scenarios selected by the change            |
| Bombadil report-only DOM campaign against the built demo (`@antithesishq/bombadil@0.8.1`, 180 s)                                                                                      | `proof/bombadil/demo-spec.js`, `scripts/bombadil.ts`                                           | Added on `main` after `v0.3.1` (CI run: 1,211 actions in 180.8 s, 0 violations); per release, report-only    |

The screen-reader checks use Guidepup's virtual screen reader and are simulated from the accessibility tree, not a real screen reader.

## Cross-repo differential check

- `parcel-service` vendors `fixtures 0.2.0` (PR #26) and matches `results.json` on all 124 cases against JTS and PostGIS (plus the 1 allowlisted PostGIS validation case).
