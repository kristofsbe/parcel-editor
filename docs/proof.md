<!-- draft: needs Gemini pass -->

# Proof

Each GitHub release has a `proof-pack-vX.Y.Z.zip` asset with:

- `proof.md`: this file;
- `summaries/`: one `summary.json` per proof scenario and seed (commit, seed, versions, assertions, timings);
- `reports/unit-tests.json`: the Node test run (Vitest JSON report).

Releases: https://github.com/kristofsbe/parcel-editor/releases

## What is checked (as of fixtures 0.1.1)

| Check                                                                                     | Where                                              | Count                                                      |
| ----------------------------------------------------------------------------------------- | -------------------------------------------------- | ---------------------------------------------------------- |
| Shared fixture cases (validate, cut, split plan, divide, neighbour cut, WGS84 round trip) | `fixtures/`                                        | see `fixtures/README.md`                                   |
| parcel-geom property tests                                                                | `packages/parcel-geom/test/`                       | 1,000 runs per property on every PR, 10,000 in `test:long` |
| Structure rules with canaries                                                             | `lint/rules/`, `lint/canaries/`                    | every rule has a failing canary                            |
| Browser tests (WebGL2 map, click-to-place, simulated screen reader)                       | `packages/parcel-editor/src/**/*.browser.test.tsx` | CI job `browser`                                           |

The screen-reader checks use Guidepup's virtual screen reader and are simulated from the accessibility tree, not a real screen reader.

## Pending

- Recorded proof scenarios (pointer, split plan, divide by area, click-only and keyboard-only, demo workflow) with Playwright traces, axe results and the simulated screen-reader transcript.
- Mutation testing (StrykerJS on parcel-geom, named critical mutants).
- Differential results against JTS and PostGIS (parcel-service).
