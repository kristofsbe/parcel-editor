# Geometry fixtures

Shared test cases for parcel geometry. `packages/parcel-geom` is tested against them, and other implementations (JTS, PostGIS) can use them without Node.

- `VERSION`: fixtures version (semver). Every file carries the same `version`.
- `grid.json`: the grid and every rule the cases depend on: EPSG:3812 in integer millimetres, the proj4 string, the extent, ring encoding and canonical form, validity rules, snapping (round half up, as JTS `PrecisionModel(1.0)`), the WGS84 round-trip rule (9 decimals), the cut area bound, the default minimum area and the divide-by-area tolerance.
- `schema/fixtures.schema.json`: JSON Schema (2020-12) for the case files, including every reason code.
- `schema/results.schema.json`: JSON Schema for `results.json`, the output of `packages/parcel-geom/scripts/gen-results.ts` over these cases.
- `schema/grid.schema.json`: JSON Schema for `grid.json`.

## Case files

| File                 | Cases | What                                                                                |
| -------------------- | ----- | ----------------------------------------------------------------------------------- |
| `validate.json`      | 31    | Valid and invalid rings, canonical form, exactness on long edges                    |
| `cut.json`           | 25    | Single cuts: convex, concave, through vertices, along edges, snapping, minimum area |
| `split-plan.json`    | 14    | Several lines at once: crossings, concurrent lines, parallel lines, refusals        |
| `divide.json`        | 10    | Split off an area, equal parts, concave angle refusal                               |
| `neighbour-cut.json` | 11    | Cuts next to neighbours: shared and partly shared edges, T-junctions                |
| `roundtrip.json`     | 9     | Grid points and their WGS84 form                                                    |

Each case has a stable kebab-case `id`, a `description`, an `input` in grid millimetres and an `expected` outcome. Expected values were worked out by hand from the rules in `grid.json` (checked with a separate BigInt calculation), not taken from the implementation. Where a case has no hand-computable value (for example `pieceAreas2Mm2` on a slanted field), only the checkable parts are given (piece count, tolerance).

Conventions:

- Areas are doubled areas in mm², written as decimal strings (`area2Mm2`), so they stay exact. `pieceAreas2Mm2` lists are sorted ascending.
- `inserted` lists the grid points a cut adds as vertices, sorted by x, then y: points where a line meets an edge (snapped) and crossings of plan lines. Vertices copied from a neighbour to conform a partly shared edge are not listed; they lie exactly on the edge and do not change any area.
- `validate.json` cases carry `jtsValid`: what JTS `IsValidOp` says for the same ring. It differs from `ok` only where a parcel rule is stricter (out of extent, non-integer coordinates, empty ring).
- `roundtrip.json` WGS84 values were produced with proj4 2.23.0 and the proj4 string in `grid.json`; the projection origin case is exact by definition.
- All shapes are synthetic. They sit near x 650 km, y 670 km in EPSG:3812 only to use realistic coordinate sizes.

## Shared rules

These are the rules another implementation (for example JTS and PostGIS) has to follow to reproduce the results. `grid.json` states each one as a field; the field name is given in brackets.

### Units: millimetres here, metres in the parcel-service API (`metres`)

Fixtures use EPSG:3812 in integer millimetres. parcel-service's API uses EPSG:3812 in metres. 1 mm = 0.001 m, so a grid coordinate in metres has exactly 3 decimals (650058333 mm = 650058.333 m). Convert as decimals (`BigDecimal.valueOf(mm, 3)`, `movePointRight(3)`), not by floating-point arithmetic. A metre value with more than 3 decimals is not a grid point.

### Snapping and shared edges (`snapping`, `sharedEdgeRule`)

- A point computed by a cut (where a cut meets a boundary, or where two cuts cross) is rounded to the 1 mm grid once, per axis, with floor(v + 1/2): round half toward +infinity (50000.5 becomes 50001, -0.5 becomes 0). This is Java `Math.round` and JTS `PrecisionModel(1.0)`, applied to the exact value. Compute the intersection exactly (rationals) before rounding; a double can land on the wrong side of a tie. Intersections at existing vertices are used as they are.
- The same snapped vertex is inserted into every ring whose boundary contains the exact point: both pieces, the parent and every neighbour sharing that edge, in the same operation.
- If a neighbour shares only part of the edge, the end points of the shared part are first inserted into both edges (they lie exactly on the edge, so nothing moves); the snapped vertex then goes into identical edges. This holds for every edge that gets a snapped vertex, also when the exact point lies outside the shared part.
- Afterwards every ring must be valid and no two interiors may intersect, or the whole operation is refused (`cut-snap-invalid`).

### WGS84 round trip (`wgs84`)

- grid to WGS84: inverse projection, then round the degrees to 9 decimals, half up on the binary value (`toFixed(9)`, `new BigDecimal(double).setScale(9, HALF_UP)`).
- WGS84 to grid: project, multiply metres by 1000, round half toward +infinity (`Math.round`).
- With these rules toGrid(fromGrid(p)) == p for every grid point in the extent, so WGS84 → 3812 → grid → WGS84 → grid always lands on the same grid point. 9 decimals is the smallest count that guarantees this: 1e-9 degree is at most 0.11 mm on the ground, so the rounding stays within 0.06 mm; with 8 decimals the error reaches 0.56 mm.

### Area conservation for cuts and split plans (`splitConservation`)

- Against the parent with inserted vertices: exact. The doubled areas of the pieces add up to the doubled area of the parent with every inserted boundary vertex (tolerance 0).
- Against the original parent: the area changes only where a snapped vertex is inserted into the boundary. For an original edge P-Q that gets one snapped vertex, the doubled area changes by at most |PQ| × √2 / 2 mm² (exact check: 2 × delta² ≤ |PQ|²); with k vertices on one edge, by at most |PQ| × √2 + (k − 1) / 2. The total change is at most the sum over the edges.

### Reason codes (`reasonCodes`, schema `$defs/reasonCode`)

Stable strings. When several checks fail, the first in `grid.json` `checkOrder` is reported.

| Code                        | Used by                      | Meaning                                                                                                     |
| --------------------------- | ---------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `non-integer-coordinate`    | validate, cut                | A coordinate is not a safe integer number of millimetres (or a point is not two numbers).                   |
| `out-of-extent`             | validate, cut                | A point lies outside extentMm.                                                                              |
| `too-few-vertices`          | validate                     | Fewer than 3 distinct vertices.                                                                             |
| `duplicate-vertex`          | validate                     | A vertex is visited twice, not consecutively (the ring touches itself at a vertex).                         |
| `zero-area`                 | validate                     | All vertices are collinear.                                                                                 |
| `self-intersection`         | validate                     | Two non-adjacent edges cross or touch, or two adjacent edges fold back over each other (spike).             |
| `cut-degenerate-line`       | cut                          | The two endpoints of the cut line are the same point.                                                       |
| `cut-endpoint-inside`       | cut                          | A cut endpoint lies strictly inside the parcel; endpoints must be outside or on the boundary.               |
| `cut-along-edge`            | cut                          | The cut line overlaps a boundary edge over a positive length.                                               |
| `cut-misses-parcel`         | cut                          | The cut line does not pass through the parcel interior.                                                     |
| `cut-more-than-two-pieces`  | cut                          | The cut line passes through the interior more than once, so it would make three or more pieces.             |
| `cut-snap-invalid`          | cut, split plan, set, divide | After snapping, a piece, the parent or a neighbour would be invalid, or two of them would overlap.          |
| `piece-below-minimum-area`  | cut, split plan, set, divide | A resulting piece is smaller than the minimum area.                                                         |
| `plan-empty`                | split plan                   | The split plan has no lines.                                                                                |
| `plan-line-invalid`         | split plan                   | One line is not a valid two-piece cut of the original parcel; lineIndex and lineReason name it.             |
| `plan-duplicate-line`       | split plan                   | Two lines cut along the same chord of the parcel (identical or overlapping collinear lines).                |
| `unknown-parcel`            | set                          | The target id is not in the set.                                                                            |
| `duplicate-parcel-id`       | set                          | Two parcels in the set have the same id.                                                                    |
| `set-overlap`               | set                          | The input set already contains two parcels whose interiors intersect.                                       |
| `divide-invalid-target`     | divide                       | The target area is not between 0 and the parcel area, or parts is not an integer from 2 to 1000.            |
| `divide-invalid-angle`      | divide                       | The angle is not a finite number.                                                                           |
| `divide-angle-not-possible` | divide                       | A cut at this angle would cross the parcel more than once (concave parcel); choose another angle.           |
| `divide-tolerance-not-met`  | divide                       | No cut at this angle gets within the tolerance of the target.                                               |
| `geojson-invalid`           | parse                        | Not a GeoJSON Polygon (or a Feature holding one) with finite [lon, lat] positions and at least 4 positions. |
| `grid-json-invalid`         | parse                        | Not a grid-JSON object { crs: "EPSG:3812", unit: "mm", ring: [[x, y], ...] }.                               |
| `not-closed`                | parse                        | The first and last positions of a GeoJSON ring differ.                                                      |
| `holes-not-supported`       | parse                        | The polygon has interior rings; parcels have no holes.                                                      |
