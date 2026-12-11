<!-- draft: needs Gemini pass -->

# @kristofsbe/parcel-geom

Exact geometry for land parcels on a 1 mm grid in EPSG:3812 (Belgian Lambert 2008): validate a parcel, measure its area, cut it, split it with a plan of several lines, divide it by area, and keep neighbours exact while doing so. Pure TypeScript, no DOM, one runtime dependency (proj4, used only at the WGS84 edge).

Area here is planar area in EPSG:3812 on the millimetre grid, exact to 0.5 mm². It is not geodesic area.

## Model

- A `GridPoint` is `[x, y]` in integer millimetres. A parcel is one exterior ring, no holes.
- `validate()` is the only way to get a `ValidPolygon`. It accepts open or closed rings in either orientation and returns the canonical form: counter-clockwise, starting at the smallest (x, then y) vertex, closed, collinear vertices kept.
- All predicates are exact. Coordinates reach about 8e8 mm, so cross products can exceed 2^53; orientation uses doubles only when every difference is below 2^26 and BigInt otherwise. Computed points are exact rationals.
- A computed point (cut meets boundary, two cuts cross) is snapped once, per axis `floor(v + 1/2)` (as JTS `PrecisionModel(1.0)`), and shared by every piece and neighbour that meets there. Every result is validated after snapping; if snapping breaks validity the operation is refused with `cut-snap-invalid`.
- Errors are values: every function returns `{ ok: true, ... } | { ok: false, reason, detail }` and never throws. Arguments are checked for shape before they are read: a malformed point or line (null, NaN, strings, wrong arity) is `non-integer-coordinate` (a cut line with fewer than 2 or more than 64 points is `cut-point-count`), a malformed divide target `divide-invalid-target`, a set that is not an array of `{ id, polygon }` `unknown-parcel`; options that are not an object mean the defaults (`grid.json` `inputShape`). Polygons must come from `validate()`.

The rules, tolerances and reason codes are in [`fixtures/grid.json`](../../fixtures/grid.json) and the fixture schema.

## API

```ts
validate(ring: readonly (readonly number[])[]): { ok: true; polygon: ValidPolygon } | { ok: false; reason: ValidateReason; detail: string }
area2(p: ValidPolygon): bigint                       // exact doubled area in mm²
areaMm2(p: ValidPolygon): number                     // area2 / 2
formatSquareMetres(area2: bigint, decimals = 2): string
formatHectares(area2: bigint, decimals = 4): string

cut(p: ValidPolygon, line: CutLine, opts?: { minAreaMm2?: number }): CutResult
splitPlan(p: ValidPolygon, lines: readonly CutLine[], opts?: { minAreaMm2?: number }): SplitPlanResult
cutInSet(set: readonly SetParcel[], targetId: string, line: CutLine, opts?): CutInSetResult
splitPlanInSet(set: readonly SetParcel[], targetId: string, lines: readonly CutLine[], opts?): SplitPlanInSetResult
divideByArea(p: ValidPolygon, target: { mode: 'split-off'; targetMm2: number } | { mode: 'equal-parts'; parts: number }, opts?: { angleDeg?: number; minAreaMm2?: number }): DivideResult

overlaps(set: readonly ValidPolygon[]): Array<readonly [number, number]>   // pairs whose interiors intersect
interiorsIntersect(a, b): boolean
covers(outer, inner): boolean
sharedEdgeMismatches(set): Array<{ a; b; edgeA; edgeB }>                   // collinear overlaps that are not identical edges
snap(point: GridPoint, set: readonly ValidPolygon[], toleranceMm: number): SnapResult

toGrid(lonLat: LonLat): GridPoint | undefined
fromGrid(p: GridPoint): LonLat                       // degrees rounded to 9 decimals
toGeoJson(p): GeoJsonPolygon       fromGeoJson(input: unknown): ParseResult
toGridJson(p): GridJson            fromGridJson(input: unknown): ParseResult
```

### Cuts

- One line, two pieces. A cut line (`CutLine`) is a polyline of 2 to 64 grid points; a two-point `GridLine` is a straight cut. It must not cross or touch itself. Its first and last points must be outside the parcel or on its boundary; the parts outside are trimmed. It must cross the boundary exactly twice and stay strictly inside in between; bend points inside become vertices of both pieces. Refusals: `cut-point-count`, `cut-degenerate-line`, `cut-self-intersects`, `cut-endpoint-inside`, `cut-along-edge`, `cut-misses-parcel`, `cut-more-than-two-pieces` (one straight segment crosses the interior more than once, e.g. through both arms of an L), `cut-reenters-parcel` (the line leaves and comes back, or a bend touches the boundary from inside), `cut-snap-invalid`, `piece-below-minimum-area` (default 1 m²). When several apply, the first in `grid.json` `checkOrder` is reported; the minimum area is always last.
- A cut through an existing vertex uses that vertex. Other boundary points are snapped and inserted.
- The pieces tile the parent with its inserted vertices exactly (integer doubled areas add up). The parent's area changes only by snapping, bounded per edge as stated in `grid.json`.
- A split plan checks each line as a cut of the original parcel (`plan-line-invalid` with `lineIndex` and `lineReason`), refuses two lines with the same part inside the parcel (`plan-duplicate-line`), and returns every face of the arrangement of the boundary and all lines. Lines may cross each other more than once, touch and share stretches.

### Neighbours (topology rule)

`cutInSet` and `splitPlanInSet` compute each boundary point once, snap it once and insert it into every parcel whose boundary passes through it, in the same call. A cut that ends at an existing target vertex inserts that vertex into any neighbour edge that strictly contains it. Where a neighbour shares only part of the edge, the ends of the shared part are inserted first (grid points on the edge, so nothing moves) so the snapped vertex lands on an identical edge in both. The resulting set is checked for validity and overlaps (`cut-snap-invalid`, neighbours included) before the minimum area.

### Divide by area

Parallel cuts along an integer direction (default perpendicular to the longest edge), slid by bisection over exact integer offsets until the piece is closest to its target. Every candidate goes through `cut`. Tolerance: `max(0.5 m², perimeter in mm × 1 mm)`. If a cut at the chosen angle would cross the parcel more than once, the result is `divide-angle-not-possible`. Equal parts places n − 1 lines for cumulative targets and applies them as one split plan. The target is checked before the angle. The piece count, sweep side, validity, conservation and tolerance are the contract; the exact cut (this package picks the closest offset) is reference output, since several offsets can meet the tolerance.

### WGS84

`fromGrid` rounds to 9 decimals, half up; `roundtrip.json` holds this package's exact output. Another projection engine may differ by one unit in the 9th decimal near a rounding boundary; `grid.json` `wgs84.crossEngine` allows 2e-9 degree on each axis and requires the grid point after projecting back to match exactly. `grid.json` `proj4WithoutTypeCrs` is the projection string without `+type=crs`, for engines that reject that marker.

## Tests

```sh
pnpm install --ignore-workspace   # standalone; inside the workspace a plain install works
pnpm test                         # FC_RUNS=1000 per property (PR gate)
pnpm test:long                    # FC_RUNS=10000 and FC_RUNS_HEAVY=10000
pnpm typecheck                    # tsc --noEmit (TypeScript 7.0.2), src without Node types
```

- Property tests use fast-check with a fixed seed (`FC_SEED`, default 20261211). A failure prints the seed and the counterexample path; rerun with `FC_SEED=<seed>`.
- `FC_RUNS` sets runs per property. Properties that call `divideByArea` (20 to 60 cuts per call) use `FC_RUNS_HEAVY`, default `FC_RUNS / 10`; the long run sets it to 10,000 too.
- Example tests run every case in `fixtures/` against its hand-written `expected`.
- Default run: about 5 s. Long run: about 3 min.

## Results for other implementations

```sh
node scripts/gen-results.ts results.json
```

Runs every fixture case and writes `results.json` (schema: `fixtures/schema/results.schema.json`) with the generator version, git SHA, fixtures version and the SHA-256 of each fixture file. The output is byte-identical between runs.

## Dependencies

- Runtime: `proj4` 2.23.0 (EPSG:3812 ↔ WGS84).
- Development: `vite-plus` 1.10.0 (runs Vitest 5.1.2 via `vp test`), `fast-check` 4.11.0, `typescript` 7.0.2, `@types/node` 26.6.11 (tests and the results script read files and environment variables; `src/` is type-checked without it).
