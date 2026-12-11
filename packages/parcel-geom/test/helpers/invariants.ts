/** Shared assertions for cut results: pieces tile the parent exactly. */
import { expect } from 'vite-plus/test';
import {
  area2,
  covers,
  interiorsIntersect,
  overlaps,
  validate,
  type GridPoint,
  type InsertedVertex,
  type ValidPolygon,
} from '../../src/index.ts';

export function expectTiles(parent: ValidPolygon, pieces: readonly ValidPolygon[]): void {
  expect(pieces.length).toBeGreaterThanOrEqual(2);
  let sum = 0n;
  for (const piece of pieces) {
    // Every piece is canonical and valid (re-validation is a no-op).
    const again = validate(piece.ring);
    expect(again.ok && again.polygon.ring).toEqual(piece.ring);
    expect(covers(parent, piece)).toBe(true);
    expect(interiorsIntersect(parent, piece)).toBe(true);
    sum += area2(piece);
  }
  expect(overlaps(pieces)).toEqual([]);
  expect(sum).toBe(area2(parent));
}

/** Each inserted boundary vertex is a vertex of the parent; each inserted vertex is a vertex of some piece. */
export function expectInsertedUsed(
  parent: ValidPolygon,
  pieces: readonly ValidPolygon[],
  inserted: readonly InsertedVertex[],
): void {
  const has = (p: ValidPolygon, v: GridPoint): boolean =>
    p.ring.some((q) => q[0] === v[0] && q[1] === v[1]);
  for (const v of inserted) {
    if (v.kind === 'boundary') expect(has(parent, v.point)).toBe(true);
    expect(pieces.some((p) => has(p, v.point))).toBe(true);
  }
}

/**
 * The parent area changes only through snapped boundary vertices: per original
 * edge P-Q with k inserted vertices, |delta area2| <= |PQ| * sqrt(2) / 2 for k = 1
 * and <= |PQ| * sqrt(2) + (k - 1) / 2 in general (grid.json, splitConservation.vsOriginalParent).
 */
export function expectAreaBound(
  original: ValidPolygon,
  parent: ValidPolygon,
  inserted: readonly InsertedVertex[],
): void {
  const delta = area2(parent) - area2(original);
  const abs = delta < 0n ? -delta : delta;
  const perEdge = new Map<string, { len: number; len2: bigint; k: number }>();
  for (const v of inserted) {
    if (v.kind !== 'boundary') continue;
    const [p, q] = v.edge;
    const key = `${p[0]},${p[1]},${q[0]},${q[1]}`;
    const dx = BigInt(q[0] - p[0]);
    const dy = BigInt(q[1] - p[1]);
    const e = perEdge.get(key) ?? {
      len: Math.hypot(q[0] - p[0], q[1] - p[1]),
      len2: dx * dx + dy * dy,
      k: 0,
    };
    e.k++;
    perEdge.set(key, e);
  }
  let bound = 0;
  for (const { len, k } of perEdge.values())
    bound += k === 1 ? (len * Math.SQRT2) / 2 : len * Math.SQRT2 + (k - 1) / 2;
  expect(Number(abs)).toBeLessThanOrEqual(bound + 1e-6 * bound);
  if (perEdge.size === 1) {
    const only = [...perEdge.values()][0];
    if (only !== undefined && only.k === 1) {
      // Exact form for one vertex: 2 * delta^2 <= |PQ|^2.
      expect(2n * abs * abs <= only.len2).toBe(true);
    }
  }
}
