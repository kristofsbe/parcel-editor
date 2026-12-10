# Geometry fixtures

Shared test cases for parcel geometry. `packages/parcel-geom` is tested against them, and other implementations (JTS, PostGIS) can use them without Node.

- `VERSION`: fixtures version (semver). Every file carries the same `version`.
- `grid.json`: the grid and every rule the cases depend on: EPSG:3812 in integer millimetres, the proj4 string, the extent, ring encoding and canonical form, validity rules, snapping (round half up, as JTS `PrecisionModel(1.0)`), the WGS84 round-trip rule (9 decimals), the cut area bound, the default minimum area and the divide-by-area tolerance.
- `schema/fixtures.schema.json`: JSON Schema (2020-12) for the case files, including every reason code.
- `schema/results.schema.json`: JSON Schema for `results.json`, the output of `packages/parcel-geom/scripts/gen-results.ts` over these cases.

## Case files

| File | Cases | What |
|---|---|---|
| `validate.json` | 31 | Valid and invalid rings, canonical form, exactness on long edges |
| `cut.json` | 24 | Single cuts: convex, concave, through vertices, along edges, snapping, minimum area |
| `split-plan.json` | 14 | Several lines at once: crossings, concurrent lines, parallel lines, refusals |
| `divide.json` | 10 | Split off an area, equal parts, concave angle refusal |
| `neighbour-cut.json` | 10 | Cuts next to neighbours: shared and partly shared edges, T-junctions |
| `roundtrip.json` | 9 | Grid points and their WGS84 form |

Each case has a stable kebab-case `id`, a `description`, an `input` in grid millimetres and an `expected` outcome. Expected values were worked out by hand from the rules in `grid.json` (checked with a separate BigInt calculation), not taken from the implementation. Where a case has no hand-computable value (for example `pieceAreas2Mm2` on a slanted field), only the checkable parts are given (piece count, tolerance).

Conventions:

- Areas are doubled areas in mm², written as decimal strings (`area2Mm2`), so they stay exact. `pieceAreas2Mm2` lists are sorted ascending.
- `inserted` lists the grid points a cut adds as vertices, sorted by x, then y.
- `validate.json` cases carry `jtsValid`: what JTS `IsValidOp` says for the same ring. It differs from `ok` only where a parcel rule is stricter (out of extent, non-integer coordinates, empty ring).
- `roundtrip.json` WGS84 values were produced with proj4 2.23.0 and the proj4 string in `grid.json`; the projection origin case is exact by definition.
- All shapes are synthetic. They sit near x 650 km, y 670 km in EPSG:3812 only to use realistic coordinate sizes.
