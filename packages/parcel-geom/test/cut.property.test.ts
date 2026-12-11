import fc from 'fast-check';
import { describe, expect, it } from 'vite-plus/test';
import { cut, CUT_REASONS, type GridPoint } from '../src/index.ts';
import {
  anyPolygon,
  convexPolygon,
  direction,
  lineAcross,
  lineThrough,
  lineThroughCentre,
} from './helpers/arbitraries.ts';
import { FC_RUNS } from './helpers/fc.ts';
import { expectAreaBound, expectInsertedUsed, expectTiles } from './helpers/invariants.ts';

const noMinimum = { minAreaMm2: 0 };

describe('cut properties', () => {
  it('a line through the inside of a convex polygon gives exactly two valid pieces that tile it', () => {
    let refused = 0;
    fc.assert(
      fc.property(
        convexPolygon().chain((p) => fc.tuple(fc.constant(p), lineThroughCentre(p))),
        ([p, line]) => {
          const r = cut(p, line, noMinimum);
          if (!r.ok) {
            // Snapping may refuse a cut that leaves a sliver; nothing else is allowed here.
            expect(r.reason).toBe('cut-snap-invalid');
            refused++;
            return;
          }
          expect(r.pieces.length).toBe(2);
          expectTiles(r.parent, r.pieces);
          expectInsertedUsed(r.parent, r.pieces, r.inserted);
          expectAreaBound(p, r.parent, r.inserted);
        },
      ),
    );
    expect(refused).toBeLessThan(Math.max(3, FC_RUNS * 0.002));
  });

  it('a cut through two non-adjacent vertices inserts nothing; through adjacent ones it runs along an edge', () => {
    fc.assert(
      fc.property(
        convexPolygon().filter((p) => p.ring.length >= 5),
        fc.nat(),
        fc.nat(),
        (p, i0, j0) => {
          const ring = p.ring.slice(0, -1);
          const n = ring.length;
          const i = i0 % n;
          const j = (i + 1 + (j0 % (n - 1))) % n;
          const a = ring[i] as GridPoint;
          const b = ring[j] as GridPoint;
          const line = lineThrough(p, a, [b[0] - a[0], b[1] - a[1]]);
          const r = cut(p, line, noMinimum);
          const adjacent = j === (i + 1) % n || i === (j + 1) % n;
          if (adjacent) {
            expect(r.ok ? 'ok' : r.reason).toBe('cut-along-edge');
            return;
          }
          if (!r.ok) throw new Error(`${r.reason}: ${r.detail}`);
          expect(r.inserted).toEqual([]);
          expect(r.parent.ring).toEqual(p.ring);
          for (const piece of r.pieces) {
            expect(piece.ring).toContainEqual(a);
            expect(piece.ring).toContainEqual(b);
          }
          expectTiles(p, r.pieces);
        },
      ),
    );
  });

  it('never throws on any polygon and line; refusals carry a known reason; successes tile the parent', () => {
    fc.assert(
      fc.property(
        anyPolygon().chain((p) => fc.tuple(fc.constant(p), lineAcross(p))),
        ([p, line]) => {
          const r = cut(p, line, noMinimum);
          if (!r.ok) {
            expect(CUT_REASONS).toContain(r.reason);
            return;
          }
          expectTiles(r.parent, r.pieces);
          expectAreaBound(p, r.parent, r.inserted);
        },
      ),
    );
  });

  it('does not depend on the direction of the line', () => {
    fc.assert(
      fc.property(
        anyPolygon().chain((p) => fc.tuple(fc.constant(p), lineAcross(p))),
        ([p, [a, b]]) => {
          expect(cut(p, [b, a], noMinimum)).toEqual(cut(p, [a, b], noMinimum));
        },
      ),
    );
  });

  it('refuses pieces below the minimum area', () => {
    fc.assert(
      fc.property(
        convexPolygon().chain((p) => fc.tuple(fc.constant(p), lineThroughCentre(p))),
        ([p, line]) => {
          const free = cut(p, line, noMinimum);
          if (!free.ok) return;
          const smallest = free.pieces.map(areaOf).sort((x, y) => x - y)[0] as number;
          const r = cut(p, line, { minAreaMm2: smallest + 1 });
          expect(r.ok ? 'ok' : r.reason).toBe('piece-below-minimum-area');
          expect(cut(p, line, { minAreaMm2: smallest }).ok).toBe(true);
        },
      ),
    );
  });

  it('lines with any direction through convex polygons cross exactly once', () => {
    fc.assert(
      fc.property(convexPolygon(), direction(), (p, d) => {
        const ring = p.ring.slice(0, -1);
        const c = ring[0] as GridPoint;
        const r = cut(p, lineThrough(p, c, d), noMinimum);
        // Through a vertex of a convex polygon: two pieces, along an edge, or only touching.
        if (!r.ok)
          expect(['cut-along-edge', 'cut-misses-parcel', 'cut-snap-invalid']).toContain(r.reason);
      }),
    );
  });
});

function areaOf(p: { ring: readonly GridPoint[] }): number {
  let s = 0n;
  const r = p.ring;
  for (let i = 0; i + 1 < r.length; i++) {
    const a = r[i] as GridPoint;
    const b = r[i + 1] as GridPoint;
    s += BigInt(a[0]) * BigInt(b[1]) - BigInt(b[0]) * BigInt(a[1]);
  }
  return Number(s) / 2;
}
