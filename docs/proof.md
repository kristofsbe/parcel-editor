<!-- draft: needs Gemini pass -->

# Proof

Each GitHub release has a `proof-pack-vX.Y.Z.zip` asset with:

- `proof.md`: this file;
- `summaries/`: one `summary.json` per proof scenario and seed (commit, seed, versions, assertions, timings), with the browser scenarios' `video.webm` and `trace.zip`, and `screen-reader-transcript.txt` from `no-drag-keyboard` (simulated from the accessibility tree);
- `reports/unit-tests.json`: the Node test run (Vitest JSON report);
- `reports/mutation/`: StrykerJS mutation report and critical-mutant check from `heavy.yml`;
- `reports/property-long/`: 10,000-run property logs (fixed seed and random seed);
- `reports/bombadil/`: report-only Bombadil campaign summary (`summary.json`) and capped log (`bombadil.log`) from `heavy.yml`.

Releases: https://github.com/kristofsbe/parcel-editor/releases

## What is checked (as of fixtures 0.2.0)

| Check                                                                                                                                         | Where                                                | Count                                                      |
| --------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- | ---------------------------------------------------------- |
| Shared fixture cases (validate, cut, split plan, divide, neighbour cut, WGS84 round trip)                                                     | `fixtures/`                                          | 124 cases (see `fixtures/README.md`)                       |
| parcel-geom property tests                                                                                                                    | `packages/parcel-geom/test/`                         | 1,000 runs per property on every PR, 10,000 in `test:long` |
| Mutation testing (StrykerJS on parcel-geom, 30 named critical mutants, 78% floor)                                                             | `packages/parcel-geom/mutation/thresholds.json`      | per release (`heavy.yml`)                                  |
| Structure rules with canaries                                                                                                                 | `lint/rules/`, `lint/canaries/`                      | every rule has a failing canary                            |
| Browser tests (WebGL2 map, click-to-place, simulated screen reader)                                                                           | `packages/parcel-editor/src/**/*.browser.test.tsx`   | CI job `browser`                                           |
| Recorded proof scenarios in the demo app (pointer, split plan, divide, click-only and keyboard-only, demo workflow) with video, trace and axe | `proof/scenarios/`                                   | CI job `proof`, scenarios selected by the change           |
| Bombadil report-only DOM campaign against the built demo (`@antithesishq/bombadil@0.8.1`, 180 s)                                              | `proof/bombadil/demo-spec.js`, `scripts/bombadil.ts` | per release (`heavy.yml`, report-only)                     |

The screen-reader checks use Guidepup's virtual screen reader and are simulated from the accessibility tree, not a real screen reader.

## Pending

- Differential results against JTS and PostGIS (parcel-service) for fixtures 0.2.0.
