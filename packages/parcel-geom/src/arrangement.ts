/**
 * The cut engine shared by cut(), splitPlan() and the set operations.
 *
 * 1. chordOf(): where a cut line runs through the parcel interior, exactly.
 *    The line must cross the interior in exactly one piece (a chord), else it
 *    is refused with a reason.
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
  inExtent,
  isGridLine,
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
  qKey,
  qMid,
  qOrient,
  snapToGrid,
  type QPoint,
} from './predicates.ts';
import { validate, type ValidPolygon } from './validate.ts';

/** A point on a ring's boundary: one of its vertices, or the interior of one of its edges. */
export type BoundaryPoint =
  | { readonly kind: 'vertex'; readonly index: number; readonly point: QPoint }
  | { readonly kind: 'edge'; readonly edge: number; readonly point: QPoint };

/** The part of a cut line inside the parcel: a segment from boundary to boundary. */
export interface Chord {
  readonly from: BoundaryPoint;
  readonly to: BoundaryPoint;
}

export const CHORD_REASONS = [
  'non-integer-coordinate',
  'out-of-extent',
  'cut-degenerate-line',
  'cut-endpoint-inside',
  'cut-along-edge',
  'cut-misses-parcel',
  'cut-more-than-two-pieces',
] as const;

export type ChordReason = (typeof CHORD_REASONS)[number];

export type ChordResult =
  | { readonly ok: true; readonly chord: Chord }
  | { readonly ok: false; readonly reason: ChordReason; readonly detail: string };

function chordFail(reason: ChordReason, detail: string): ChordResult {
  return { ok: false, reason, detail };
}

/**
 * Compute the chord of `line` through the simple counter-clockwise open ring.
 * `line` is user input: its shape is checked before it is read.
 */
export function chordOf(ring: readonly GridPoint[], line: unknown): ChordResult {
  if (!isGridLine(line))
    return chordFail('non-integer-coordinate', 'line must be two points of two safe integers each');
  const [a, b] = line;
  if (!inExtent(a) || !inExtent(b))
    return chordFail('out-of-extent', 'line endpoint outside the grid extent');
  if (samePoint(a, b)) return chordFail('cut-degenerate-line', 'line endpoints are equal');
  if (locatePoint(a, ring) === 'inside')
    return chordFail('cut-endpoint-inside', 'first endpoint is inside the parcel');
  if (locatePoint(b, ring) === 'inside')
    return chordFail('cut-endpoint-inside', 'second endpoint is inside the parcel');

  const hits = new Map<string, BoundaryPoint>();
  const addVertex = (index: number): void => {
    const point = qFromGrid(at(ring, index));
    hits.set(qKey(point), { kind: 'vertex', index: index % ring.length, point });
  };
  const lengthSq = dot(a, b, b);
  const n = ring.length;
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
      if (lo < hi) return chordFail('cut-along-edge', `line runs along edge ${i}`);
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
  const sorted = [...hits.values()].sort((u, v) => qCompareAlong(u.point, v.point, dx, dy));
  const chords: Chord[] = [];
  for (let k = 0; k + 1 < sorted.length; k++) {
    const from = sorted[k] as BoundaryPoint;
    const to = sorted[k + 1] as BoundaryPoint;
    if (locate(qMid(from.point, to.point), ring) === 'inside') chords.push({ from, to });
  }
  if (chords.length === 0)
    return chordFail('cut-misses-parcel', 'line does not cross the parcel interior');
  if (chords.length > 1) {
    return chordFail(
      'cut-more-than-two-pieces',
      `line crosses the parcel interior ${chords.length} times`,
    );
  }
  return { ok: true, chord: chords[0] as Chord };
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
 * counter-clockwise open ring; chords come from chordOf() on that ring and are
 * pairwise distinct.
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

  const chordNodes: number[][] = chords.map((c) => [nodeOf(c.from.point), nodeOf(c.to.point)]);
  for (let i = 0; i < chords.length; i++) {
    const ci = chords[i] as Chord;
    for (let j = i + 1; j < chords.length; j++) {
      const cj = chords[j] as Chord;
      const o1 = qOrient(ci.from.point, ci.to.point, cj.from.point);
      const o2 = qOrient(ci.from.point, ci.to.point, cj.to.point);
      const o3 = qOrient(cj.from.point, cj.to.point, ci.from.point);
      const o4 = qOrient(cj.from.point, cj.to.point, ci.to.point);
      if (o1 * o2 < 0 && o3 * o4 < 0) {
        const id = nodeOf(qCrossingPoint(ci.from.point, ci.to.point, cj.from.point, cj.to.point));
        (chordNodes[i] as number[]).push(id);
        (chordNodes[j] as number[]).push(id);
      }
    }
  }
  for (let i = 0; i < chords.length; i++) {
    const c = chords[i] as Chord;
    const [dx, dy] = direction(c.from.point, c.to.point);
    const list = [...new Set(chordNodes[i] as number[])];
    list.sort((u, v) => qCompareAlong((nodes[u] as Node).q, (nodes[v] as Node).q, dx, dy));
    chordNodes[i] = list;
  }

  // Half-edges: 2k is u → v, 2k + 1 is v → u. Reverse boundary half-edges bound the outer face.
  const origin: number[] = [];
  const outer: boolean[] = [];
  const addEdge = (u: number, v: number, isBoundary: boolean): void => {
    origin.push(u, v);
    outer.push(false, isBoundary);
  };
  for (let k = 0; k < boundary.length; k++) addEdge(at(boundary, k), at(boundary, k + 1), true);
  for (const list of chordNodes) {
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
  const boundaryIds = new Set(boundary);
  for (let id = 0; id < nodes.length; id++) {
    if (boundaryIds.has(id)) continue;
    const node = nodes[id] as Node;
    const key = `${node.grid[0]},${node.grid[1]}`;
    if (vertexKeys.has(key) || seen.has(key)) continue;
    seen.add(key);
    inserted.push({ kind: 'crossing', point: node.grid });
  }
  inserted.sort((u, v) => comparePoints(u.point, v.point));

  return { ok: true, value: { pieces, parent, inserted, boundarySnaps } };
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
