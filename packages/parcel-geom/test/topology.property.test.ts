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
  direction,
  jitteredGrid,
  lineThrough,
  lineThroughCentre,
  tJunctionGrid,
  type Tiling,
} from './helpers/arbitraries.ts';
import { FC_RUNS } from './helpers/fc.ts';
import { expectTiles } from './helpers/invariants.ts';
import { expectOracleTiling } from './helpers/oracle.ts';

const noMinimum = { minAreaMm2: 0 };

/** A tiling, the index of the target parcel and minLines..maxLines lines through it. */
const scenario = (tiling: fc.Arbitrary<Tiling>, minLines: number, maxLines: number) =>
  tiling.chain((t) =>
    fc.integer({ min: 0, max: t.parcels.length - 1 }).chain((i) => {
      const target = (t.parcels[i] as SetParcel).polygon;
      return fc.tuple(
        fc.constant(t),
        fc.constant(i),
        fc.array(lineThroughCentre(target), { minLength: minLines, maxLength: maxLines }),
      );
    }),
  );

/** Run the independent oracle on every 25th success (about 40 cases per 1,000 runs). */
const ORACLE_EVERY = 25;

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

function check(
  t: Tiling,
  index: number,
  lines: readonly GridLine[],
  conforming: boolean,
  oracle = false,
): boolean {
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
  if (oracle)
    expectOracleTiling(
      r.parent,
      r.pieces,
      r.neighbours.map((p) => p.polygon),
    );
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
        scenario(jitteredGrid(), 1, 1),
        ([t, i, lines]) => void (check(t, i, lines, true, ok % ORACLE_EVERY === 0) && ok++),
      ),
    );
    expect(ok).toBeGreaterThan(FC_RUNS * 0.95);
  });

  it('conforming grid of fields, random split plan (2 or 3 lines) of one field', () => {
    let ok = 0;
    fc.assert(
      fc.property(
        scenario(jitteredGrid(), 2, 3),
        ([t, i, lines]) => void (check(t, i, lines, true, ok % ORACLE_EVERY === 0) && ok++),
      ),
    );
    expect(ok).toBeGreaterThan(FC_RUNS * 0.8);
  });

  it('brick tiling with slanted, partly shared edges (T-junctions): no overlaps, rule holds', () => {
    let ok = 0;
    fc.assert(
      fc.property(
        scenario(brickTiling(), 1, 1),
        ([t, i, lines]) => void (check(t, i, lines, false, ok % ORACLE_EVERY === 0) && ok++),
      ),
    );
    expect(ok).toBeGreaterThan(FC_RUNS * 0.95);
  });

  it('brick tiling, random split plan (2 or 3 lines) of one field', () => {
    let ok = 0;
    fc.assert(
      fc.property(
        scenario(brickTiling(), 2, 3),
        ([t, i, lines]) => void (check(t, i, lines, false, ok % ORACLE_EVERY === 0) && ok++),
      ),
    );
    expect(ok).toBeGreaterThan(FC_RUNS * 0.8);
  });
});

describe('cuts through an existing target vertex inside a neighbour edge', () => {
  // The target has a vertex w strictly inside an edge it shares with a
  // neighbour that has no vertex there (the only T-junction in the set). A cut
  // through w must insert w into the neighbour (grid.json
  // sharedEdgeRule.chordEndAtTargetVertex), so afterwards the set conforms.
  const throughW = (extra: number) =>
    tJunctionGrid().chain((s) => {
      const target = s.parcels.find((p) => p.id === s.targetId) as SetParcel;
      return fc.tuple(
        fc.constant(s),
        direction(),
        fc.array(lineThroughCentre(target.polygon), { minLength: extra, maxLength: extra }),
      );
    });

  const run = (extra: number): void => {
    let ok = 0;
    fc.assert(
      fc.property(throughW(extra), ([s, dir, others]) => {
        const [p, q] = s.edge;
        // Not along the edge (that is cut-along-edge).
        fc.pre(dir[0] * (q[1] - p[1]) - dir[1] * (q[0] - p[0]) !== 0);
        const target = s.parcels.find((x) => x.id === s.targetId) as SetParcel;
        expect(sharedEdgeMismatches(s.parcels.map((x) => x.polygon)).length).toBeGreaterThan(0);
        const lines = [lineThrough(target.polygon, s.w, dir), ...others];
        const r =
          lines.length === 1
            ? cutInSet(s.parcels, s.targetId, lines[0] as GridLine, noMinimum)
            : splitPlanInSet(s.parcels, s.targetId, lines, noMinimum);
        if (!r.ok) {
          expect(['cut-snap-invalid', 'plan-line-invalid', 'plan-duplicate-line']).toContain(
            r.reason,
          );
          return;
        }
        ok++;
        const all = [...r.pieces, ...r.neighbours.map((x) => x.polygon)];
        expect(sharedEdgeMismatches(all)).toEqual([]);
        expect(overlaps(all)).toEqual([]);
        expect(r.changed).toContain(s.neighbourId);
        const n = r.neighbours.find((x) => x.id === s.neighbourId);
        expect(n?.polygon.ring).toContainEqual(s.w);
        expectTiles(r.parent, r.pieces);
        if (ok % ORACLE_EVERY === 1)
          expectOracleTiling(
            r.parent,
            r.pieces,
            r.neighbours.map((x) => x.polygon),
          );
      }),
    );
    expect(ok).toBeGreaterThan(FC_RUNS * (extra === 0 ? 0.9 : 0.7));
  };

  it('a single cut through w: shared edges identical afterwards', () => run(0));
  it('a split plan with a line through w and 1 or 2 more lines', () => {
    run(1);
    run(2);
  });
});
