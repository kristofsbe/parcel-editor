/**
 * Generators for property tests. Shapes live around a realistic EPSG:3812
 * origin (x 650 km, y 670 km). The convex hull and angle sort here are written
 * independently of src/ (plain BigInt cross products).
 */
import fc from 'fast-check';
import {
  locatePoint,
  validate,
  type CutLine,
  type GridLine,
  type GridPoint,
  type ValidPolygon,
} from '../../src/index.ts';

export const ORIGIN: GridPoint = [650_000_000, 670_000_000];

export function at0(x: number, y: number): GridPoint {
  return [ORIGIN[0] + x, ORIGIN[1] + y];
}

function crossB(o: GridPoint, a: GridPoint, b: GridPoint): bigint {
  return (
    (BigInt(a[0]) - BigInt(o[0])) * (BigInt(b[1]) - BigInt(o[1])) -
    (BigInt(a[1]) - BigInt(o[1])) * (BigInt(b[0]) - BigInt(o[0]))
  );
}

/** Andrew's monotone chain, strictly convex (collinear points dropped), counter-clockwise. */
export function convexHull(points: readonly GridPoint[]): GridPoint[] {
  const pts = [...new Map(points.map((p) => [`${p[0]},${p[1]}`, p])).values()].sort((a, b) =>
    a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1],
  );
  if (pts.length < 3) return pts;
  const lower: GridPoint[] = [];
  for (const p of pts) {
    while (
      lower.length >= 2 &&
      crossB(lower[lower.length - 2] as GridPoint, lower[lower.length - 1] as GridPoint, p) <= 0n
    )
      lower.pop();
    lower.push(p);
  }
  const upper: GridPoint[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i] as GridPoint;
    while (
      upper.length >= 2 &&
      crossB(upper[upper.length - 2] as GridPoint, upper[upper.length - 1] as GridPoint, p) <= 0n
    )
      upper.pop();
    upper.push(p);
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

function mustValidate(ring: readonly GridPoint[]): ValidPolygon | undefined {
  const r = validate(ring);
  return r.ok ? r.polygon : undefined;
}

/** Local offsets in [-size, size] mm. */
export const localPoint = (size: number): fc.Arbitrary<GridPoint> =>
  fc
    .tuple(fc.integer({ min: -size, max: size }), fc.integer({ min: -size, max: size }))
    .map(([x, y]) => at0(x, y));

/** Convex polygon with 3+ vertices, up to ~2 * size across. */
export const convexPolygon = (size = 150_000, maxPoints = 12): fc.Arbitrary<ValidPolygon> =>
  fc
    .array(localPoint(size), { minLength: 3, maxLength: maxPoints })
    .map((pts) => convexHull(pts))
    .filter((h) => h.length >= 3)
    .map((h) => mustValidate(h))
    .filter((p): p is ValidPolygon => p !== undefined);

/**
 * Star-shaped polygon around the origin: integer directions sorted by angle,
 * each scaled by an integer factor. Usually concave; always simple when valid.
 */
export const starPolygon = (maxVertices = 14): fc.Arbitrary<ValidPolygon> =>
  fc
    .array(
      fc.tuple(
        fc.integer({ min: -1000, max: 1000 }),
        fc.integer({ min: -1000, max: 1000 }),
        fc.integer({ min: 20, max: 150 }),
      ),
      { minLength: 3, maxLength: maxVertices },
    )
    .map((spokes) => {
      const half = (x: number, y: number): number => (y > 0 || (y === 0 && x > 0) ? 0 : 1);
      const usable = spokes.filter(([x, y]) => x !== 0 || y !== 0);
      usable.sort(([ax, ay], [bx, by]) => {
        const h = half(ax, ay) - half(bx, by);
        if (h !== 0) return h;
        const c = ax * by - ay * bx;
        return c > 0 ? -1 : c < 0 ? 1 : 0;
      });
      const pts: GridPoint[] = [];
      let prev: [number, number] | undefined;
      for (const [x, y, k] of usable) {
        if (prev !== undefined && prev[0] * y - prev[1] * x === 0 && prev[0] * x + prev[1] * y > 0)
          continue; // same direction
        pts.push(at0(x * k, y * k));
        prev = [x, y];
      }
      return mustValidate(pts);
    })
    .filter((p): p is ValidPolygon => p !== undefined);

export const anyPolygon = (): fc.Arbitrary<ValidPolygon> =>
  fc.oneof(convexPolygon(), starPolygon());

function bbox(p: ValidPolygon): { minX: number; minY: number; maxX: number; maxY: number } {
  const xs = p.ring.map((v) => v[0]);
  const ys = p.ring.map((v) => v[1]);
  return {
    minX: Math.min(...xs),
    minY: Math.min(...ys),
    maxX: Math.max(...xs),
    maxY: Math.max(...ys),
  };
}

/** A line through `through` with integer direction `dir`, extended past the polygon's bounding box. */
export function lineThrough(
  p: ValidPolygon,
  through: GridPoint,
  dir: readonly [number, number],
): GridLine {
  const b = bbox(p);
  const span = b.maxX - b.minX + (b.maxY - b.minY) + 10;
  const len = Math.max(Math.abs(dir[0]), Math.abs(dir[1]));
  const t = Math.ceil(span / len) + 1;
  return [
    [through[0] - t * dir[0], through[1] - t * dir[1]],
    [through[0] + t * dir[0], through[1] + t * dir[1]],
  ];
}

export const direction = (): fc.Arbitrary<readonly [number, number]> =>
  fc
    .tuple(fc.integer({ min: -1000, max: 1000 }), fc.integer({ min: -1000, max: 1000 }))
    .filter(([x, y]) => x !== 0 || y !== 0);

/** A random point of the polygon's bounding box (may be outside a concave polygon). */
export const pointInBox = (p: ValidPolygon): fc.Arbitrary<GridPoint> => {
  const b = bbox(p);
  return fc.tuple(
    fc.integer({ min: b.minX, max: b.maxX }),
    fc.integer({ min: b.minY, max: b.maxY }),
  );
};

/** Line through a random point of the bounding box in a random direction. */
export const lineAcross = (p: ValidPolygon): fc.Arbitrary<GridLine> =>
  fc.tuple(pointInBox(p), direction()).map(([q, d]) => lineThrough(p, q, d));

/** A grid point near the centroid of three distinct vertices (inside a strictly convex polygon unless very thin). */
export const centrePoint = (p: ValidPolygon): fc.Arbitrary<GridPoint> => {
  const ring = p.ring.slice(0, -1);
  const n = ring.length;
  return fc
    .tuple(
      fc.integer({ min: 0, max: n - 1 }),
      fc.integer({ min: 1, max: n - 2 }),
      fc.integer({ min: 1, max: n - 2 }),
    )
    .map(([i, a0, b0]) => {
      const a = Math.min(a0, b0);
      const b = Math.max(a0, b0) + 1; // 1 <= a < b <= n - 1
      const u = ring[i] as GridPoint;
      const v = ring[(i + a) % n] as GridPoint;
      const w = ring[(i + b) % n] as GridPoint;
      return [
        Math.round((u[0] + v[0] + w[0]) / 3),
        Math.round((u[1] + v[1] + w[1]) / 3),
      ] as GridPoint;
    });
};

/** Line through a point near the centre of a convex polygon, in a random direction. */
export const lineThroughCentre = (p: ValidPolygon): fc.Arbitrary<GridLine> =>
  fc.tuple(centrePoint(p), direction()).map(([c, d]) => lineThrough(p, c, d));

// ---------------------------------------------------------------------------
// Polyline cut lines

/** A point outside the bounding box, beyond `from` in direction `dir`. */
function beyondBox(p: ValidPolygon, from: GridPoint, dir: readonly [number, number]): GridPoint {
  return lineThrough(p, from, dir)[1];
}

/**
 * A polyline whose 1-6 bend points lie inside the polygon (rejection-sampled
 * from the bounding box) and whose ends lie outside the bounding box. In a
 * convex polygon such a line is a valid cut whenever it is simple.
 */
export const polylineThrough = (p: ValidPolygon, maxBends = 6): fc.Arbitrary<CutLine> => {
  const ring = p.ring.slice(0, -1);
  const inside = pointInBox(p).filter((q) => locatePoint(q, ring) === 'inside');
  return fc
    .tuple(fc.array(inside, { minLength: 1, maxLength: maxBends }), direction(), direction())
    .map(([bends, d0, d1]) => {
      const first = bends[0] as GridPoint;
      const last = bends[bends.length - 1] as GridPoint;
      return [beyondBox(p, first, d0), ...bends, beyondBox(p, last, d1)];
    });
};

/** A polyline of 2-8 points anywhere in the bounding box grown by half its size. */
export const polylineAnywhere = (p: ValidPolygon): fc.Arbitrary<CutLine> => {
  const b = bbox(p);
  const gx = Math.ceil((b.maxX - b.minX) / 2) + 1;
  const gy = Math.ceil((b.maxY - b.minY) / 2) + 1;
  const pt = fc.tuple(
    fc.integer({ min: b.minX - gx, max: b.maxX + gx }),
    fc.integer({ min: b.minY - gy, max: b.maxY + gy }),
  );
  return fc.array(pt, { minLength: 2, maxLength: 8 });
};

/** Random polylines: through the inside, or anywhere. */
export const polylineAcross = (p: ValidPolygon): fc.Arbitrary<CutLine> =>
  fc.oneof(polylineThrough(p), polylineAnywhere(p), lineAcross(p));

/**
 * A polyline that is never simple: two of its segments pass through a common
 * point m (a crossing), or a point lies on an earlier segment (a touch), or the
 * line folds back along itself. Extra points before and after.
 */
export const selfCrossingPolyline = (p: ValidPolygon): fc.Arbitrary<CutLine> => {
  const d = direction();
  const k = fc.integer({ min: 1, max: 200 });
  return fc
    .record({
      m: pointInBox(p),
      u: d,
      v: d,
      s: k,
      t: k,
      r: k,
      q: k,
      kind: fc.constantFrom('cross', 'touch', 'fold'),
      before: fc.array(pointInBox(p), { maxLength: 2 }),
      after: fc.array(pointInBox(p), { maxLength: 2 }),
    })
    .filter(({ u, v }) => u[0] * v[1] - u[1] * v[0] !== 0)
    .map(({ m, u, v, s, t, r, q, kind, before, after }) => {
      const at = (w: readonly [number, number], f: number): GridPoint => [
        m[0] + f * w[0],
        m[1] + f * w[1],
      ];
      const core: GridPoint[] =
        kind === 'cross'
          ? [at(u, -s), at(u, t), at(v, r), at(v, -q)]
          : kind === 'touch'
            ? [at(u, -s), at(u, t), at(v, r), m]
            : [at(u, -s), at(u, t), at(u, -Math.min(s, r))];
      return [...before, ...core, ...after];
    });
};

// ---------------------------------------------------------------------------
// Parcel sets

export interface Tiling {
  readonly parcels: ReadonlyArray<{ readonly id: string; readonly polygon: ValidPolygon }>;
}

/**
 * Conforming tiling: a rows x cols grid of quads on a jittered lattice. Every
 * shared edge is the same segment in both parcels.
 */
export const jitteredGrid = (): fc.Arbitrary<Tiling> =>
  fc
    .record({
      rows: fc.integer({ min: 1, max: 3 }),
      cols: fc.integer({ min: 2, max: 3 }),
      cell: fc.integer({ min: 30_000, max: 120_000 }),
      jitter: fc.array(
        fc.tuple(fc.integer({ min: -9000, max: 9000 }), fc.integer({ min: -9000, max: 9000 })),
        { minLength: 16, maxLength: 16 },
      ),
    })
    .map(({ rows, cols, cell, jitter }) => {
      const node = (r: number, c: number): GridPoint => {
        const interior = r > 0 && r < rows && c > 0 && c < cols;
        const [jx, jy] = interior ? (jitter[(r * 4 + c) % 16] as [number, number]) : [0, 0];
        return at0(c * cell + jx, r * cell + jy);
      };
      const parcels: Array<{ id: string; polygon: ValidPolygon }> = [];
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const v = validate([node(r, c), node(r, c + 1), node(r + 1, c + 1), node(r + 1, c)]);
          if (v.ok) parcels.push({ id: `p${r}-${c}`, polygon: v.polygon });
        }
      }
      return { parcels };
    })
    .filter((t) => t.parcels.length >= 2);

/**
 * Brick tiling with slanted row boundaries: rows are bands between parallel
 * lines of slope 3/10; each row has its own vertical breaks, so neighbours in
 * adjacent rows share only parts of edges (T-junctions).
 */
export const brickTiling = (): fc.Arbitrary<Tiling> =>
  fc
    .record({
      rows: fc.integer({ min: 2, max: 3 }),
      height: fc.integer({ min: 20_000, max: 80_000 }),
      unit: fc.integer({ min: 1_000, max: 3_000 }),
      breaks: fc.array(
        fc.uniqueArray(fc.integer({ min: 1, max: 9 }), { minLength: 1, maxLength: 3 }),
        { minLength: 3, maxLength: 3 },
      ),
    })
    .map(({ rows, height, unit, breaks }) => {
      const step = 10 * unit; // x positions are multiples of 10 * unit, so y = 3 * x / 10 is an integer
      const width = 10 * step;
      const boundary = (r: number, x: number): GridPoint => at0(x, r * height + (3 * x) / 10);
      const parcels: Array<{ id: string; polygon: ValidPolygon }> = [];
      for (let r = 0; r < rows; r++) {
        const xs = [0, ...[...(breaks[r] ?? [])].sort((a, b) => a - b).map((k) => k * step), width];
        for (let i = 0; i + 1 < xs.length; i++) {
          const x0 = xs[i] as number;
          const x1 = xs[i + 1] as number;
          const v = validate([
            boundary(r, x0),
            boundary(r, x1),
            boundary(r + 1, x1),
            boundary(r + 1, x0),
          ]);
          if (v.ok) parcels.push({ id: `r${r}-${i}`, polygon: v.polygon });
        }
      }
      return { parcels };
    });

function gcdInt(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) [x, y] = [y, x % y];
  return x;
}

/**
 * A conforming grid of quads whose node offsets are multiples of m (2..6), so
 * every edge holds grid points strictly inside it. One parcel (the target) gets
 * an extra collinear vertex `w` strictly inside an edge it shares with a
 * neighbour, which has no vertex there: the only T-junction of the set.
 */
export interface TJunction {
  readonly parcels: ReadonlyArray<{ readonly id: string; readonly polygon: ValidPolygon }>;
  readonly targetId: string;
  readonly neighbourId: string;
  readonly w: GridPoint;
  /** The shared edge that holds w. */
  readonly edge: GridLine;
}

export const tJunctionGrid = (): fc.Arbitrary<TJunction> =>
  fc
    .record({
      rows: fc.integer({ min: 1, max: 2 }),
      cols: fc.integer({ min: 2, max: 3 }),
      m: fc.integer({ min: 2, max: 6 }),
      cell: fc.integer({ min: 6_000, max: 20_000 }),
      jitter: fc.array(
        fc.tuple(fc.integer({ min: -1500, max: 1500 }), fc.integer({ min: -1500, max: 1500 })),
        { minLength: 16, maxLength: 16 },
      ),
      pick: fc.nat(),
      edgePick: fc.nat(),
      along: fc.nat(),
    })
    .map(({ rows, cols, m, cell, jitter, pick, edgePick, along }): TJunction | undefined => {
      const node = (r: number, c: number): GridPoint => {
        const interior = r > 0 && r < rows && c > 0 && c < cols;
        const [jx, jy] = interior ? (jitter[(r * 4 + c) % 16] as [number, number]) : [0, 0];
        return at0(m * (c * cell + jx), m * (r * cell + jy));
      };
      const parcels: Array<{ id: string; polygon: ValidPolygon }> = [];
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const v = validate([node(r, c), node(r, c + 1), node(r + 1, c + 1), node(r + 1, c)]);
          if (v.ok) parcels.push({ id: `p${r}-${c}`, polygon: v.polygon });
        }
      }
      if (parcels.length < 2) return undefined;
      const t = pick % parcels.length;
      const target = parcels[t] as { id: string; polygon: ValidPolygon };
      const ring = target.polygon.ring.slice(0, -1);
      const key = (p: GridPoint, q: GridPoint): string => `${p[0]},${p[1]},${q[0]},${q[1]}`;
      const shared: Array<{ i: number; neighbour: string }> = [];
      for (let i = 0; i < ring.length; i++) {
        const p = ring[i] as GridPoint;
        const q = ring[(i + 1) % ring.length] as GridPoint;
        for (const o of parcels) {
          if (o.id === target.id) continue;
          const oring = o.polygon.ring.slice(0, -1);
          for (let j = 0; j < oring.length; j++) {
            const u = oring[j] as GridPoint;
            const v = oring[(j + 1) % oring.length] as GridPoint;
            if (key(p, q) === key(v, u)) shared.push({ i, neighbour: o.id });
          }
        }
      }
      const chosen = shared[edgePick % Math.max(shared.length, 1)];
      if (chosen === undefined) return undefined;
      const p = ring[chosen.i] as GridPoint;
      const q = ring[(chosen.i + 1) % ring.length] as GridPoint;
      const g = gcdInt(q[0] - p[0], q[1] - p[1]);
      const k = 1 + (along % (g - 1));
      const w: GridPoint = [p[0] + ((q[0] - p[0]) / g) * k, p[1] + ((q[1] - p[1]) / g) * k];
      const withW = [...ring.slice(0, chosen.i + 1), w, ...ring.slice(chosen.i + 1)];
      const v = validate(withW);
      if (!v.ok) return undefined;
      parcels[t] = { id: target.id, polygon: v.polygon };
      return {
        parcels,
        targetId: target.id,
        neighbourId: chosen.neighbour,
        w,
        edge: [p, q] as GridLine,
      };
    })
    .filter((s): s is TJunction => s !== undefined);
