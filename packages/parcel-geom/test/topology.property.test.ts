import fc from 'fast-check';
import { describe, expect, it } from 'vite-plus/test';
import {
  area2,
  cutInSet,
  locatePoint,
  overlaps,
  ringArea2,
  sharedEdgeMismatches,
  splitPlanInSet,
  type GridLine,
  type GridPoint,
  type InsertedVertex,
  type SetParcel,
  type ValidPolygon,
} from '../src/index.ts';
import { locate, qPoint } from '../src/predicates.ts';
import {
  brickTiling,
  jitteredGrid,
  lineThroughCentre,
  type Tiling,
} from './helpers/arbitraries.ts';
import { FC_RUNS } from './helpers/fc.ts';
import { expectTiles } from './helpers/invariants.ts';

const noMinimum = { minAreaMm2: 0 };

/** A tiling, the index of the target parcel and 1..maxLines lines through it. */
const scenario = (tiling: fc.Arbitrary<Tiling>, maxLines: number) =>
  tiling.chain((t) =>
    fc.integer({ min: 0, max: t.parcels.length - 1 }).chain((i) => {
      const target = (t.parcels[i] as SetParcel).polygon;
      return fc.tuple(
        fc.constant(t),
        fc.constant(i),
        fc.array(lineThroughCentre(target), { minLength: 1, maxLength: maxLines }),
      );
    }),
  );

/** The topology rule: every inserted boundary vertex is a vertex of every parcel whose boundary passes through it. */
function expectRule(all: readonly ValidPolygon[], inserted: readonly InsertedVertex[]): void {
  for (const v of inserted) {
    if (v.kind !== 'boundary') continue;
    for (const p of all) {
      const ring = p.ring.slice(0, -1);
      if (locatePoint(v.point, ring) === 'boundary') expect(p.ring).toContainEqual(v.point);
    }
  }
}

function check(t: Tiling, index: number, lines: readonly GridLine[], conforming: boolean): boolean {
  const target = t.parcels[index] as SetParcel;
  const r =
    lines.length === 1
      ? cutInSet(t.parcels, target.id, lines[0] as GridLine, noMinimum)
      : splitPlanInSet(t.parcels, target.id, lines, noMinimum);
  if (!r.ok) {
    expect(['cut-snap-invalid', 'plan-line-invalid', 'plan-duplicate-line']).toContain(r.reason);
    return false;
  }
  const all = [...r.pieces, ...r.neighbours.map((p) => p.polygon)];
  expect(overlaps(all)).toEqual([]);
  expectRule(all, r.inserted);
  if (conforming) expect(sharedEdgeMismatches(all)).toEqual([]);
  expectTiles(r.parent, r.pieces);
  // Unchanged neighbours are returned as is.
  for (const p of r.neighbours) {
    if (!r.changed.includes(p.id))
      expect(p.polygon).toBe(t.parcels.find((q) => q.id === p.id)?.polygon);
  }
  // No gaps either: area only moves between parcels along shared edges, so the
  // total changes exactly by the snapped vertices on edges no neighbour shares.
  const others = t.parcels
    .filter((p) => p.id !== target.id)
    .map((p) => p.polygon.ring.slice(0, -1));
  const parentRing = r.parent.ring.slice(0, -1);
  const done = new Set<string>();
  let expected = 0n;
  for (const v of r.inserted) {
    if (v.kind !== 'boundary') continue;
    const [p, q] = v.edge;
    const key = `${p[0]},${p[1]},${q[0]},${q[1]}`;
    if (done.has(key)) continue;
    done.add(key);
    const mid = qPoint(BigInt(p[0]) + BigInt(q[0]), BigInt(p[1]) + BigInt(q[1]), 2n);
    if (others.some((ring) => locate(mid, ring) === 'boundary')) continue;
    // The parent's chain from P to Q replaces the straight edge; its closed area is the change.
    const start = parentRing.findIndex((w) => w[0] === p[0] && w[1] === p[1]);
    const chain: GridPoint[] = [];
    for (let k = start; ; k = (k + 1) % parentRing.length) {
      const w = parentRing[k] as GridPoint;
      chain.push(w);
      if (w[0] === q[0] && w[1] === q[1]) break;
    }
    expected += ringArea2(chain);
  }
  const before = t.parcels.reduce((s, p) => s + area2(p.polygon), 0n);
  const after = all.reduce((s, p) => s + area2(p), 0n);
  expect(after - before).toBe(expected);
  return true;
}

describe('cuts inside a set (topology rule)', () => {
  it('conforming grid of fields, random cut of one field: no overlaps, shared edges equal, rule holds', () => {
    let ok = 0;
    fc.assert(
      fc.property(
        scenario(jitteredGrid(), 1),
        ([t, i, lines]) => void (check(t, i, lines, true) && ok++),
      ),
    );
    expect(ok).toBeGreaterThan(FC_RUNS * 0.95);
  });

  it('conforming grid of fields, random split plan of one field', () => {
    fc.assert(
      fc.property(scenario(jitteredGrid(), 3), ([t, i, lines]) => void check(t, i, lines, true)),
    );
  });

  it('brick tiling with slanted, partly shared edges (T-junctions): no overlaps, rule holds', () => {
    let ok = 0;
    fc.assert(
      fc.property(
        scenario(brickTiling(), 1),
        ([t, i, lines]) => void (check(t, i, lines, false) && ok++),
      ),
    );
    expect(ok).toBeGreaterThan(FC_RUNS * 0.95);
  });

  it('brick tiling, random split plan of one field', () => {
    fc.assert(
      fc.property(scenario(brickTiling(), 3), ([t, i, lines]) => void check(t, i, lines, false)),
    );
  });
});
