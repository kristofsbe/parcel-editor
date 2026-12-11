/**
 * Set-level checks the reducer runs after every geometry change: shared
 * boundaries stay conforming, no two parcels overlap, no parcel falls below
 * the minimum area. All exact on the grid.
 */
import {
  area2,
  GRID,
  interiorsIntersect,
  samePoint,
  validate,
  vertices,
  type GridPoint,
  type ValidPolygon,
} from '@kristofsbe/parcel-geom';
import type { Parcel, Refusal } from './types.ts';

/** Smallest parcel or piece the editor keeps, in mm² (parcel-geom's default, 1 m²). */
export const MIN_AREA_MM2 = GRID.minAreaMm2Default;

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

/** Closed boxes meet (touching counts). */
function boxesMeet(a: Box, b: Box): boolean {
  return a.minX <= b.maxX && b.minX <= a.maxX && a.minY <= b.maxY && b.minY <= a.maxY;
}

/** True when grid point p lies on segment a-b, not at either end. Exact. */
export function strictlyOnEdge(a: GridPoint, b: GridPoint, p: GridPoint): boolean {
  if (samePoint(a, p) || samePoint(b, p)) return false;
  const ax = BigInt(a[0]);
  const ay = BigInt(a[1]);
  const ex = BigInt(b[0]) - ax;
  const ey = BigInt(b[1]) - ay;
  const px = BigInt(p[0]) - ax;
  const py = BigInt(p[1]) - ay;
  if (ex * py - ey * px !== 0n) return false;
  const t = ex * px + ey * py;
  return t > 0n && t < ex * ex + ey * ey;
}

function along(a: GridPoint, b: GridPoint, p: GridPoint): bigint {
  return (
    (BigInt(b[0]) - BigInt(a[0])) * (BigInt(p[0]) - BigInt(a[0])) +
    (BigInt(b[1]) - BigInt(a[1])) * (BigInt(p[1]) - BigInt(a[1]))
  );
}

function refuse(reason: Refusal['reason'], detail: string): Refusal {
  return { ok: false, reason, detail };
}

export type SetResult =
  | {
      readonly ok: true;
      readonly parcels: readonly Parcel[];
      readonly changed: ReadonlySet<string>;
    }
  | Refusal;

/**
 * Conforming step: every vertex of a changed parcel that lies exactly inside an
 * edge of another parcel is inserted into that edge, and the other way round.
 * The points are on the edges, so no shape moves; afterwards every shared
 * stretch of boundary is an identical edge in both parcels.
 */
export function conform(parcels: readonly Parcel[], changed: ReadonlySet<string>): SetResult {
  const rings = parcels.map((p) => vertices(p.polygon));
  const boxes = rings.map(box);
  const extra = rings.map(() => new Map<number, GridPoint[]>());
  const isChanged = parcels.map((p) => changed.has(p.id));

  const addOnEdges = (from: number, into: number): void => {
    const ring = rings[into] as readonly GridPoint[];
    const target = extra[into] as Map<number, GridPoint[]>;
    for (const p of rings[from] as readonly GridPoint[]) {
      for (let e = 0; e < ring.length; e++) {
        const a = ring[e] as GridPoint;
        const b = ring[(e + 1) % ring.length] as GridPoint;
        if (!strictlyOnEdge(a, b, p)) continue;
        const list = target.get(e) ?? [];
        if (!list.some((q) => samePoint(q, p))) list.push(p);
        target.set(e, list);
      }
    }
  };

  for (let i = 0; i < parcels.length; i++) {
    if (!isChanged[i]) continue;
    for (let j = 0; j < parcels.length; j++) {
      if (i === j || (isChanged[j] && j < i)) continue;
      if (!boxesMeet(boxes[i] as Box, boxes[j] as Box)) continue;
      addOnEdges(i, j);
      addOnEdges(j, i);
    }
  }

  const out: Parcel[] = [...parcels];
  const nowChanged = new Set(changed);
  for (let k = 0; k < parcels.length; k++) {
    const edges = extra[k] as Map<number, GridPoint[]>;
    if (edges.size === 0) continue;
    const ring = rings[k] as readonly GridPoint[];
    const next: GridPoint[] = [];
    for (let e = 0; e < ring.length; e++) {
      const a = ring[e] as GridPoint;
      const b = ring[(e + 1) % ring.length] as GridPoint;
      next.push(a);
      const list = [...(edges.get(e) ?? [])];
      list.sort((u, v) => {
        const d = along(a, b, u) - along(a, b, v);
        return d < 0n ? -1 : d > 0n ? 1 : 0;
      });
      next.push(...list);
    }
    const parcel = parcels[k] as Parcel;
    const v = validate(next);
    if (!v.ok) return refuse(v.reason, `${parcel.name}: ${v.detail}`);
    out[k] = { ...parcel, polygon: v.polygon };
    nowChanged.add(parcel.id);
  }
  return { ok: true, parcels: out, changed: nowChanged };
}

/** Changed parcels must keep the minimum area and must not overlap any other parcel. */
export function checkChanged(
  parcels: readonly Parcel[],
  changed: ReadonlySet<string>,
): Refusal | undefined {
  const min2 = 2n * BigInt(MIN_AREA_MM2);
  const boxes = parcels.map((p) => box(vertices(p.polygon)));
  for (let i = 0; i < parcels.length; i++) {
    const a = parcels[i] as Parcel;
    if (!changed.has(a.id)) continue;
    if (area2(a.polygon) < min2) {
      return refuse('below-minimum-area', `${a.name} would be smaller than the minimum area`);
    }
    for (let j = 0; j < parcels.length; j++) {
      const b = parcels[j] as Parcel;
      if (i === j || (changed.has(b.id) && j < i)) continue;
      if (!boxesMeet(boxes[i] as Box, boxes[j] as Box)) continue;
      if (interiorsIntersect(a.polygon, b.polygon)) {
        return refuse('would-overlap', `${a.name} would overlap ${b.name}`);
      }
    }
  }
  return undefined;
}

/** Conform, then check. The single gate every geometry change passes. */
export function settle(parcels: readonly Parcel[], changed: ReadonlySet<string>): SetResult {
  const c = conform(parcels, changed);
  if (!c.ok) return c;
  const problem = checkChanged(c.parcels, c.changed);
  return problem ?? c;
}

/** Index of grid point p among the polygon's vertices, or -1. */
export function vertexIndex(polygon: ValidPolygon, p: GridPoint): number {
  return vertices(polygon).findIndex((q) => samePoint(q, p));
}

/** Two polygons with the same canonical ring. */
export function samePolygon(a: ValidPolygon, b: ValidPolygon): boolean {
  if (a === b) return true;
  if (a.ring.length !== b.ring.length) return false;
  return a.ring.every((p, i) => samePoint(p, b.ring[i] as GridPoint));
}
