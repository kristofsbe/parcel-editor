/**
 * The cut engine shared by cut(), splitPlan() and the set operations.
 *
 * 1. chordOf(): where a cut line (a polyline) runs through the parcel
 *    interior, exactly. The line must be simple and pass through the interior
 *    in exactly one stretch (a chord: boundary point, bend points strictly
 *    inside, boundary point), else it is refused with a reason. The parts of
 *    the line outside the parcel are dropped (the ends are trimmed).
 * 2. arrange(): the planar arrangement of the parcel boundary and all chords.
 *    Topology (node order along edges and chords, face structure) comes from
 *    exact rational positions; every computed point is then snapped to the grid
 *    once and shared by every face that meets there. Faces are validated after
 *    snapping; nothing invalid is ever returned.
 */
import { ringArea2 } from './area.ts';
import {
  at,
  comparePoints,
  compareRings,
  GRID,
  inExtent,
  isPointList,
  samePoint,
  type GridLine,
  type GridPoint,
} from './grid.ts';
import { ringCovers, ringsOverlap } from './overlaps.ts';
import {
  dot,
  qFromGrid,
  lineSegmentPoint,
  locate,
  locatePoint,
  orient,
  qCompareAlong,
  qCrossingPoint,
  qDotSign,
  qEquals,
  qIsGrid,
  qKey,
  qMid,
  qOrient,
  segmentsIntersect,
  snapToGrid,
  type QPoint,
} from './predicates.ts';
import { validate, type ValidPolygon } from './validate.ts';

/** A point on a ring's boundary: one of its vertices, or the interior of one of its edges. */
export type BoundaryPoint =
  | { readonly kind: 'vertex'; readonly index: number; readonly point: QPoint }
  | { readonly kind: 'edge'; readonly edge: number; readonly point: QPoint };

/**
 * The part of a cut line inside the parcel: from a boundary point, through
 * the line's bend points (all strictly inside), to another boundary point.
 */
export interface Chord {
  readonly from: BoundaryPoint;
  readonly to: BoundaryPoint;
  readonly via: readonly GridPoint[];
}

export const CHORD_REASONS = [
  'non-integer-coordinate',
  'cut-point-count',
  'out-of-extent',
  'cut-degenerate-line',
  'cut-self-intersects',
  'cut-endpoint-inside',
  'cut-along-edge',
  'cut-misses-parcel',
  'cut-more-than-two-pieces',
  'cut-reenters-parcel',
] as const;

export type ChordReason = (typeof CHORD_REASONS)[number];

export type ChordResult =
  | { readonly ok: true; readonly chord: Chord }
  | { readonly ok: false; readonly reason: ChordReason; readonly detail: string };

function chordFail(reason: ChordReason, detail: string): ChordResult {
  return { ok: false, reason, detail };
}

/** The points with consecutive repeats dropped. */
function dropRepeats(line: readonly GridPoint[]): GridPoint[] {
  const out: GridPoint[] = [];
  for (const p of line) {
    const last = out[out.length - 1];
    if (last === undefined || !samePoint(last, p)) out.push(p);
  }
  return out;
}

/**
 * Why the polyline (no consecutive repeats) is not simple, or undefined when it
 * is: two non-adjacent segments share a point, or two adjacent segments fold
 * back over each other.
 */
function selfIntersection(pts: readonly GridPoint[]): string | undefined {
  const m = pts.length - 1;
  for (let i = 0; i < m; i++) {
    const a = pts[i] as GridPoint;
    const b = pts[i + 1] as GridPoint;
    for (let j = i + 1; j < m; j++) {
      const c = pts[j] as GridPoint;
      const d = pts[j + 1] as GridPoint;
      if (j === i + 1) {
        // b is c; the segments overlap beyond it when d lies on the ray from b towards a.
        if (orient(a, b, d) === 0 && dot(b, a, d) > 0n)
          return `segments ${i} and ${j} fold back over each other`;
      } else if (segmentsIntersect(a, b, c, d)) {
        return `segments ${i} and ${j} meet`;
      }
    }
  }
  return undefined;
}

/** A point where a segment of the line stops: a boundary contact or a segment end. */
interface Stop {
  readonly q: QPoint;
  readonly boundary: BoundaryPoint | undefined;
  /** Set for the segment ends (points of the line). */
  readonly grid: GridPoint | undefined;
}

/**
 * Compute the chord of `line` through the simple counter-clockwise open ring.
 * `line` is user input: its shape is checked before it is read. Checks, in
 * grid.json checkOrder.cut order: shape, point count, extent, at least two
 * distinct points, simple, ends not inside, no overlap with an edge, then
 * exactly one stretch through the interior.
 */
export function chordOf(ring: readonly GridPoint[], line: unknown): ChordResult {
  if (!isPointList(line))
    return chordFail(
      'non-integer-coordinate',
      'line must be a list of points of two safe integers',
    );
  if (line.length < 2 || line.length > GRID.cutLineMaxPoints) {
    return chordFail(
      'cut-point-count',
      `line has ${line.length} points; a cut line has 2 to ${GRID.cutLineMaxPoints}`,
    );
  }
  for (let i = 0; i < line.length; i++) {
    if (!inExtent(line[i] as GridPoint))
      return chordFail('out-of-extent', `line point ${i} outside the grid extent`);
  }
  const pts = dropRepeats(line);
  if (pts.length < 2) return chordFail('cut-degenerate-line', 'all points of the line are equal');
  const crossing = selfIntersection(pts);
  if (crossing !== undefined) return chordFail('cut-self-intersects', crossing);
  if (locatePoint(pts[0] as GridPoint, ring) === 'inside')
    return chordFail('cut-endpoint-inside', 'first endpoint is inside the parcel');
  if (locatePoint(pts[pts.length - 1] as GridPoint, ring) === 'inside')
    return chordFail('cut-endpoint-inside', 'last endpoint is inside the parcel');

  // Boundary contacts of each segment, ordered along it, with the segment ends.
  const n = ring.length;
  const segments: Stop[][] = [];
  for (let s = 0; s + 1 < pts.length; s++) {
    const a = pts[s] as GridPoint;
    const b = pts[s + 1] as GridPoint;
    const hits = new Map<string, BoundaryPoint>();
    const addVertex = (index: number): void => {
      const point = qFromGrid(at(ring, index));
      hits.set(qKey(point), { kind: 'vertex', index: index % n, point });
    };
    const lengthSq = dot(a, b, b);
    for (let i = 0; i < n; i++) {
      const p = at(ring, i);
      const q = at(ring, i + 1);
      const o1 = orient(a, b, p);
      const o2 = orient(a, b, q);
      if (o1 === 0 && o2 === 0) {
        // Collinear: refuse any overlap of positive length; record a single touching point.
        const tp = dot(a, b, p);
        const tq = dot(a, b, q);
        const mn = tp < tq ? tp : tq;
        const mx = tp < tq ? tq : tp;
        const lo = mn > 0n ? mn : 0n;
        const hi = mx < lengthSq ? mx : lengthSq;
        if (lo < hi) return chordFail('cut-along-edge', `segment ${s} runs along edge ${i}`);
        if (lo === hi) addVertex(tp === lo ? i : i + 1);
        continue;
      }
      if (o1 * o2 > 0) continue;
      if (orient(p, q, a) * orient(p, q, b) > 0) continue;
      if (o1 === 0) addVertex(i);
      else if (o2 === 0) addVertex(i + 1);
      else {
        const point = lineSegmentPoint(a, b, p, q);
        hits.set(qKey(point), { kind: 'edge', edge: i, point });
      }
    }
    const dx = BigInt(b[0] - a[0]);
    const dy = BigInt(b[1] - a[1]);
    const qa = qFromGrid(a);
    const qb = qFromGrid(b);
    const inner = [...hits.values()]
      .filter((h) => !qEquals(h.point, qa) && !qEquals(h.point, qb))
      .sort((u, v) => qCompareAlong(u.point, v.point, dx, dy));
    segments.push([
      { q: qa, boundary: hits.get(qKey(qa)), grid: a },
      ...inner.map((h) => ({ q: h.point, boundary: h, grid: undefined })),
      { q: qb, boundary: hits.get(qKey(qb)), grid: b },
    ]);
  }

  // Walk the line: each stretch between two stops is inside or outside the parcel.
  const runs: Chord[] = [];
  let open: { from: BoundaryPoint; via: GridPoint[] } | undefined;
  for (const [s, stops] of segments.entries()) {
    const chords: number[] = [];
    for (let k = 0; k + 1 < stops.length; k++) {
      const u = stops[k] as Stop;
      const v = stops[k + 1] as Stop;
      if (locate(qMid(u.q, v.q), ring) !== 'inside') continue;
      chords.push(k);
      // A stretch inside starts on the boundary or continues the open run
      // through a bend: the line's first point is not inside.
      const run = open ?? (u.boundary === undefined ? undefined : { from: u.boundary, via: [] });
      if (run === undefined)
        return chordFail('cut-misses-parcel', 'internal: stretch starts inside');
      if (v.boundary === undefined) {
        // v is a bend point strictly inside; the last point of the line is not inside.
        if (v.grid !== undefined) run.via.push(v.grid);
        open = run;
      } else {
        runs.push({ from: run.from, to: v.boundary, via: run.via });
        open = undefined;
      }
    }
    if (chords.length > 1) {
      return chordFail(
        'cut-more-than-two-pieces',
        `segment ${s} passes through the parcel interior ${chords.length} times`,
      );
    }
  }
  if (runs.length === 0)
    return chordFail('cut-misses-parcel', 'line does not cross the parcel interior');
  if (runs.length > 1) {
    return chordFail(
      'cut-reenters-parcel',
      `line is inside the parcel in ${runs.length} separate stretches`,
    );
  }
  return { ok: true, chord: runs[0] as Chord };
}

/** The chord's points from start to end: boundary point, bend points, boundary point. */
export function chordPath(c: Chord): QPoint[] {
  return [c.from.point, ...c.via.map(qFromGrid), c.to.point];
}

/**
 * A key that is equal for two chords exactly when they cover the same point
 * set: straight-through bend points are dropped and the direction is ignored.
 */
export function chordKey(c: Chord): string {
  const path = chordPath(c);
  const kept: QPoint[] = [];
  for (let i = 0; i < path.length; i++) {
    const p = path[i] as QPoint;
    const prev = kept[kept.length - 1];
    const next = path[i + 1];
    // The chord is simple, so a collinear bend point always goes straight through.
    if (prev !== undefined && next !== undefined && qOrient(prev, p, next) === 0) continue;
    kept.push(p);
  }
  const forward = kept.map(qKey).join(' ');
  const backward = kept.map(qKey).reverse().join(' ');
  return forward < backward ? forward : backward;
}

// ---------------------------------------------------------------------------

/** A vertex created by a cut: on the parcel boundary, or where two cut lines cross. */
export type InsertedVertex =
  | { readonly kind: 'boundary'; readonly point: GridPoint; readonly edge: GridLine }
  | { readonly kind: 'crossing'; readonly point: GridPoint };

export interface Arrangement {
  /** The faces, canonical and sorted by ring. */
  readonly pieces: readonly ValidPolygon[];
  /** The parcel with every boundary vertex inserted. */
  readonly parent: ValidPolygon;
  readonly inserted: readonly InsertedVertex[];
  /** Exact boundary points that were not vertices, with the grid point they snapped to. */
  readonly boundarySnaps: ReadonlyArray<{ readonly exact: QPoint; readonly grid: GridPoint }>;
}

export const ARRANGE_REASONS = ['cut-snap-invalid', 'piece-below-minimum-area'] as const;
export type ArrangeReason = (typeof ARRANGE_REASONS)[number];

export type ArrangeResult =
  | { readonly ok: true; readonly value: Arrangement }
  | { readonly ok: false; readonly reason: ArrangeReason; readonly detail: string };

interface Node {
  readonly q: QPoint;
  readonly grid: GridPoint;
}

function direction(a: QPoint, b: QPoint): [bigint, bigint] {
  return [b.x * a.d - a.x * b.d, b.y * a.d - a.y * b.d];
}

function halfPlane(x: bigint, y: bigint): number {
  return y > 0n || (y === 0n && x > 0n) ? 0 : 1;
}

/**
 * Build the faces of the ring cut by the chords. The ring is a simple
 * counter-clockwise open ring; chords come from chordOf() on that ring and
 * cover pairwise different point sets (chordKey). Chords may cross, touch and
 * share stretches; every point where two of them meet becomes a node.
 */
export function arrange(
  ring: readonly GridPoint[],
  chords: readonly Chord[],
  minArea2: bigint,
): ArrangeResult {
  const nodes: Node[] = [];
  const index = new Map<string, number>();
  const nodeOf = (q: QPoint): number => {
    const key = qKey(q);
    const found = index.get(key);
    if (found !== undefined) return found;
    nodes.push({ q, grid: snapToGrid(q) });
    index.set(key, nodes.length - 1);
    return nodes.length - 1;
  };

  const n = ring.length;
  const vertexIds = ring.map((p) => nodeOf(qFromGrid(p)));
  const onEdge: number[][] = ring.map(() => []);
  for (const c of chords) {
    for (const bp of [c.from, c.to]) {
      if (bp.kind !== 'edge') continue;
      const id = nodeOf(bp.point);
      const list = onEdge[bp.edge] as number[];
      if (!list.includes(id)) list.push(id);
    }
  }
  const boundary: number[] = [];
  for (let i = 0; i < n; i++) {
    const p = at(ring, i);
    const q = at(ring, i + 1);
    const dx = BigInt(q[0] - p[0]);
    const dy = BigInt(q[1] - p[1]);
    const list = onEdge[i] as number[];
    list.sort((u, v) => qCompareAlong((nodes[u] as Node).q, (nodes[v] as Node).q, dx, dy));
    boundary.push(vertexIds[i] as number, ...list);
  }

  // Chord segments, each with every node that lies on it: its ends, crossings
  // with other chords, and points where another chord touches or overlaps it.
  const segs: Array<{ readonly chord: number; readonly a: QPoint; readonly b: QPoint }> = [];
  chords.forEach((c, k) => {
    const path = chordPath(c);
    for (let i = 0; i + 1 < path.length; i++)
      segs.push({ chord: k, a: path[i] as QPoint, b: path[i + 1] as QPoint });
  });
  const segNodes: number[][] = segs.map((g) => [nodeOf(g.a), nodeOf(g.b)]);
  for (let i = 0; i < segs.length; i++) {
    const si = segs[i] as (typeof segs)[number];
    for (let j = i + 1; j < segs.length; j++) {
      const sj = segs[j] as (typeof segs)[number];
      // Segments of one chord meet only at shared bend points (the line is simple).
      if (si.chord === sj.chord) continue;
      const o1 = qOrient(si.a, si.b, sj.a);
      const o2 = qOrient(si.a, si.b, sj.b);
      const o3 = qOrient(sj.a, sj.b, si.a);
      const o4 = qOrient(sj.a, sj.b, si.b);
      if (o1 * o2 < 0 && o3 * o4 < 0) {
        const id = nodeOf(qCrossingPoint(si.a, si.b, sj.a, sj.b));
        (segNodes[i] as number[]).push(id);
        (segNodes[j] as number[]).push(id);
        continue;
      }
      // Touching or collinear: an end of one segment that lies on the other.
      if (o1 === 0 && onQSegment(si.a, si.b, sj.a)) (segNodes[i] as number[]).push(nodeOf(sj.a));
      if (o2 === 0 && onQSegment(si.a, si.b, sj.b)) (segNodes[i] as number[]).push(nodeOf(sj.b));
      if (o3 === 0 && onQSegment(sj.a, sj.b, si.a)) (segNodes[j] as number[]).push(nodeOf(si.a));
      if (o4 === 0 && onQSegment(sj.a, sj.b, si.b)) (segNodes[j] as number[]).push(nodeOf(si.b));
    }
  }

  // Half-edges: 2k is u → v, 2k + 1 is v → u. Reverse boundary half-edges bound the outer face.
  const origin: number[] = [];
  const outer: boolean[] = [];
  const edgeKeys = new Set<string>();
  const addEdge = (u: number, v: number, isBoundary: boolean): void => {
    // A stretch shared by two chords is one edge.
    const key = u < v ? `${u},${v}` : `${v},${u}`;
    if (edgeKeys.has(key)) return;
    edgeKeys.add(key);
    origin.push(u, v);
    outer.push(false, isBoundary);
  };
  for (let k = 0; k < boundary.length; k++) addEdge(at(boundary, k), at(boundary, k + 1), true);
  for (let i = 0; i < segs.length; i++) {
    const g = segs[i] as (typeof segs)[number];
    const [dx, dy] = direction(g.a, g.b);
    const list = [...new Set(segNodes[i] as number[])];
    list.sort((u, v) => qCompareAlong((nodes[u] as Node).q, (nodes[v] as Node).q, dx, dy));
    for (let k = 0; k + 1 < list.length; k++)
      addEdge(list[k] as number, list[k + 1] as number, false);
  }
  const halfCount = origin.length;
  const dest = (h: number): number => origin[h ^ 1] as number;

  const outgoing: number[][] = nodes.map(() => []);
  for (let h = 0; h < halfCount; h++) (outgoing[origin[h] as number] as number[]).push(h);
  const position = new Array<number>(halfCount).fill(0);
  for (const list of outgoing) {
    const dirs = new Map<number, [bigint, bigint]>();
    for (const h of list)
      dirs.set(h, direction((nodes[origin[h] as number] as Node).q, (nodes[dest(h)] as Node).q));
    list.sort((h1, h2) => {
      const [x1, y1] = dirs.get(h1) as [bigint, bigint];
      const [x2, y2] = dirs.get(h2) as [bigint, bigint];
      const d = halfPlane(x1, y1) - halfPlane(x2, y2);
      if (d !== 0) return d;
      const c = x1 * y2 - y1 * x2;
      return c > 0n ? -1 : c < 0n ? 1 : 0;
    });
    list.forEach((h, i) => {
      position[h] = i;
    });
  }
  const next = (h: number): number => {
    const list = outgoing[dest(h)] as number[];
    const i = position[h ^ 1] as number;
    return list[(i - 1 + list.length) % list.length] as number;
  };

  const faces: number[][] = [];
  const visited = new Uint8Array(halfCount);
  for (let h = 0; h < halfCount; h++) {
    if (outer[h] || visited[h]) continue;
    const face: number[] = [];
    let e = h;
    do {
      visited[e] = 1;
      face.push(origin[e] as number);
      e = next(e);
      if (outer[e] || face.length > halfCount)
        return snapFail('internal: face walk left the parcel');
    } while (e !== h);
    faces.push(face);
  }
  const edgeCount = halfCount / 2;
  if (faces.length !== edgeCount - nodes.length + 1)
    return snapFail('internal: face count mismatch');

  const parentResult = validate(boundary.map((id) => (nodes[id] as Node).grid));
  if (!parentResult.ok) return snapFail(`parcel with inserted vertices: ${parentResult.detail}`);
  const parent = parentResult.polygon;
  const parentRing = parent.ring.slice(0, -1);

  const pieces: ValidPolygon[] = [];
  for (const face of faces) {
    const r = validate(face.map((id) => (nodes[id] as Node).grid));
    if (!r.ok) return snapFail(`piece after snapping: ${r.detail}`);
    pieces.push(r.polygon);
  }
  pieces.sort((p, q) => compareRings(p.ring, q.ring));
  const rings = pieces.map((p) => p.ring.slice(0, -1));
  let sum = 0n;
  for (let i = 0; i < rings.length; i++) {
    const ri = rings[i] as GridPoint[];
    sum += ringArea2(ri);
    if (!ringCovers(parentRing, ri)) return snapFail(`piece ${i} leaves the parcel after snapping`);
    for (let j = i + 1; j < rings.length; j++) {
      if (ringsOverlap(ri, rings[j] as GridPoint[]))
        return snapFail(`pieces ${i} and ${j} overlap after snapping`);
    }
  }
  if (sum !== ringArea2(parentRing)) return snapFail('piece areas do not add up after snapping');
  for (let i = 0; i < rings.length; i++) {
    const a2 = ringArea2(rings[i] as GridPoint[]);
    if (a2 < minArea2) {
      return {
        ok: false,
        reason: 'piece-below-minimum-area',
        detail: `piece ${i} has doubled area ${a2} mm², minimum is ${minArea2}`,
      };
    }
  }

  const vertexKeys = new Set(ring.map((p) => `${p[0]},${p[1]}`));
  const seen = new Set<string>();
  const inserted: InsertedVertex[] = [];
  const boundarySnaps: Array<{ exact: QPoint; grid: GridPoint }> = [];
  for (let i = 0; i < n; i++) {
    for (const id of onEdge[i] as number[]) {
      const node = nodes[id] as Node;
      boundarySnaps.push({ exact: node.q, grid: node.grid });
      const key = `${node.grid[0]},${node.grid[1]}`;
      if (vertexKeys.has(key) || seen.has(key)) continue;
      seen.add(key);
      inserted.push({ kind: 'boundary', point: node.grid, edge: [at(ring, i), at(ring, i + 1)] });
    }
  }
  // Crossings of chords; bend points are points of the lines, not computed.
  const boundaryIds = new Set(boundary);
  const bendKeys = new Set(chords.flatMap((c) => c.via.map((p) => `${p[0]},${p[1]}`)));
  for (let id = 0; id < nodes.length; id++) {
    if (boundaryIds.has(id)) continue;
    const node = nodes[id] as Node;
    const key = `${node.grid[0]},${node.grid[1]}`;
    if (vertexKeys.has(key) || seen.has(key) || (qIsGrid(node.q) && bendKeys.has(key))) continue;
    seen.add(key);
    inserted.push({ kind: 'crossing', point: node.grid });
  }
  inserted.sort((u, v) => comparePoints(u.point, v.point));

  return { ok: true, value: { pieces, parent, inserted, boundarySnaps } };
}

/** True when the rational point x, collinear with a–b, lies on the closed segment a–b. */
function onQSegment(a: QPoint, b: QPoint, x: QPoint): boolean {
  return qDotSign(a, b, x) >= 0 && qDotSign(b, a, x) >= 0;
}

function snapFail(detail: string): ArrangeResult {
  return { ok: false, reason: 'cut-snap-invalid', detail };
}

/** Convert a minimum area in mm² to the doubled-area threshold (pieces need area2 >= this). */
export function minArea2Of(minAreaMm2: number | undefined, fallback: number): bigint {
  const v =
    minAreaMm2 !== undefined && Number.isFinite(minAreaMm2) && minAreaMm2 >= 0
      ? minAreaMm2
      : fallback;
  const doubled = Math.ceil(2 * v);
  // 2 * v overflows to Infinity only for huge minimums; any piece is then too small.
  return Number.isFinite(doubled) ? BigInt(doubled) : 2n * BigInt(Math.ceil(v));
}
