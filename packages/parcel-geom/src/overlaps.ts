/**
 * Exact overlap tests between simple polygons. Two polygons overlap when their
 * interiors intersect; touching along edges or at points is fine.
 *
 * Method: if no pair of edges crosses properly, every intersection point of the
 * two boundaries is a vertex of one of them. Split each edge at the other
 * polygon's vertices; every sub-edge then lies wholly inside, outside or on the
 * other boundary, so its midpoint decides. A shared sub-edge traversed in the
 * same direction by both (counter-clockwise) rings means both interiors are on
 * the same side.
 */
import { at, comparePoints, samePoint, type GridPoint } from './grid.ts';
import {
  dot,
  qFromGrid,
  locate,
  onSegment,
  properlyCross,
  qMid,
  qOrient,
  type QPoint,
} from './predicates.ts';
import { vertices, type ValidPolygon } from './validate.ts';

interface Box {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

function box(ring: readonly GridPoint[]): Box {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of ring) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY };
}

interface SubEdge {
  readonly from: GridPoint;
  readonly to: GridPoint;
  readonly mid: QPoint;
}

/** Edges of `ring` split at every vertex of `other` lying strictly inside them. */
function subEdges(ring: readonly GridPoint[], other: readonly GridPoint[]): SubEdge[] {
  const out: SubEdge[] = [];
  for (let i = 0; i < ring.length; i++) {
    const p = at(ring, i);
    const q = at(ring, i + 1);
    const cuts = other.filter((v) => !samePoint(v, p) && !samePoint(v, q) && onSegment(p, q, v));
    cuts.sort((a, b) => {
      const d = dot(p, a, q) - dot(p, b, q);
      return d < 0n ? -1 : d > 0n ? 1 : comparePoints(a, b);
    });
    const chain = [p, ...cuts, q];
    for (let k = 0; k + 1 < chain.length; k++) {
      const from = chain[k] as GridPoint;
      const to = chain[k + 1] as GridPoint;
      out.push({ from, to, mid: qMid(qFromGrid(from), qFromGrid(to)) });
    }
  }
  return out;
}

function anyProperCrossing(a: readonly GridPoint[], b: readonly GridPoint[]): boolean {
  for (let i = 0; i < a.length; i++) {
    const p = at(a, i);
    const q = at(a, i + 1);
    for (let j = 0; j < b.length; j++) {
      if (properlyCross(p, q, at(b, j), at(b, j + 1))) return true;
    }
  }
  return false;
}

/** Direction sign of the edge of `ring` that carries `mid`, relative to from → to. */
function sharedEdgeSameDirection(e: SubEdge, ring: readonly GridPoint[]): boolean {
  for (let i = 0; i < ring.length; i++) {
    const u = at(ring, i);
    const v = at(ring, i + 1);
    if (qOrient(qFromGrid(u), qFromGrid(v), e.mid) !== 0) continue;
    if (!onSegment(u, v, e.from) || !onSegment(u, v, e.to)) continue;
    const dx = BigInt(e.to[0] - e.from[0]) * BigInt(v[0] - u[0]);
    const dy = BigInt(e.to[1] - e.from[1]) * BigInt(v[1] - u[1]);
    return dx + dy > 0n;
  }
  return false;
}

/** True when the interiors of two simple counter-clockwise open rings intersect. */
export function ringsOverlap(a: readonly GridPoint[], b: readonly GridPoint[]): boolean {
  const ba = box(a);
  const bb = box(b);
  if (ba.maxX <= bb.minX || bb.maxX <= ba.minX || ba.maxY <= bb.minY || bb.maxY <= ba.minY)
    return false;
  if (anyProperCrossing(a, b)) return true;
  for (const e of subEdges(a, b)) {
    const loc = locate(e.mid, b);
    if (loc === 'inside') return true;
    if (loc === 'boundary' && sharedEdgeSameDirection(e, b)) return true;
  }
  for (const e of subEdges(b, a)) {
    if (locate(e.mid, a) === 'inside') return true;
  }
  return false;
}

/** True when `inner` lies within the closure of `outer` (both simple open rings). */
export function ringCovers(outer: readonly GridPoint[], inner: readonly GridPoint[]): boolean {
  if (anyProperCrossing(outer, inner)) return false;
  for (const e of subEdges(inner, outer)) {
    if (locate(e.mid, outer) === 'outside') return false;
  }
  return true;
}

export function interiorsIntersect(a: ValidPolygon, b: ValidPolygon): boolean {
  return ringsOverlap(vertices(a), vertices(b));
}

export function covers(outer: ValidPolygon, inner: ValidPolygon): boolean {
  return ringCovers(vertices(outer), vertices(inner));
}

/** Every pair [i, j] (i < j) of polygons in the set whose interiors intersect. */
export function overlaps(set: readonly ValidPolygon[]): Array<readonly [number, number]> {
  const rings = set.map(vertices);
  const out: Array<readonly [number, number]> = [];
  for (let i = 0; i < rings.length; i++) {
    for (let j = i + 1; j < rings.length; j++) {
      if (ringsOverlap(rings[i] as GridPoint[], rings[j] as GridPoint[])) out.push([i, j]);
    }
  }
  return out;
}
