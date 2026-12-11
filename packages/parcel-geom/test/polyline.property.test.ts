/** Polyline cut lines: cut() and splitPlan() over random simple and non-simple polylines. */
import fc from 'fast-check';
import { describe, expect, it } from 'vite-plus/test';
import {
  area2,
  cut,
  CUT_REASONS,
  overlaps,
  PLAN_REASONS,
  splitPlan,
  type CutLine,
  type GridPoint,
  type ValidPolygon,
} from '../src/index.ts';
import {
  anyPolygon,
  convexPolygon,
  polylineAcross,
  polylineThrough,
  selfCrossingPolyline,
  starPolygon,
} from './helpers/arbitraries.ts';
import { FC_RUNS } from './helpers/fc.ts';
import { expectAreaBound, expectInsertedUsed, expectTiles } from './helpers/invariants.ts';
import { expectOracleTiling } from './helpers/oracle.ts';

const noMinimum = { minAreaMm2: 0 };
const ORACLE_EVERY = 25;

// Independent simplicity check (plain BigInt), written apart from src/.
function cr(o: GridPoint, a: GridPoint, b: GridPoint): bigint {
  return (
    (BigInt(a[0]) - BigInt(o[0])) * (BigInt(b[1]) - BigInt(o[1])) -
    (BigInt(a[1]) - BigInt(o[1])) * (BigInt(b[0]) - BigInt(o[0]))
  );
}
const sgn = (v: bigint): number => (v > 0n ? 1 : v < 0n ? -1 : 0);
function within(a: GridPoint, b: GridPoint, c: GridPoint): boolean {
  return (
    Math.min(a[0], b[0]) <= c[0] &&
    c[0] <= Math.max(a[0], b[0]) &&
    Math.min(a[1], b[1]) <= c[1] &&
    c[1] <= Math.max(a[1], b[1])
  );
}
function meet(a: GridPoint, b: GridPoint, c: GridPoint, d: GridPoint): boolean {
  const d1 = sgn(cr(a, b, c));
  const d2 = sgn(cr(a, b, d));
  const d3 = sgn(cr(c, d, a));
  const d4 = sgn(cr(c, d, b));
  if (d1 * d2 < 0 && d3 * d4 < 0) return true;
  return (
    (d1 === 0 && within(a, b, c)) ||
    (d2 === 0 && within(a, b, d)) ||
    (d3 === 0 && within(c, d, a)) ||
    (d4 === 0 && within(c, d, b))
  );
}
function isSimple(line: CutLine): boolean {
  const pts = line.filter(
    (p, i) => i === 0 || p[0] !== line[i - 1]?.[0] || p[1] !== line[i - 1]?.[1],
  );
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i] as GridPoint;
    const b = pts[i + 1] as GridPoint;
    for (let j = i + 1; j + 1 < pts.length; j++) {
      const c = pts[j] as GridPoint;
      const d = pts[j + 1] as GridPoint;
      if (j === i + 1) {
        // Adjacent: only the shared point b; d may not lie on the ray from b back towards a.
        const along =
          BigInt(a[0] - b[0]) * BigInt(d[0] - b[0]) + BigInt(a[1] - b[1]) * BigInt(d[1] - b[1]);
        if (cr(a, b, d) === 0n && along > 0n) return false;
      } else if (meet(a, b, c, d)) {
        return false;
      }
    }
  }
  return true;
}

/** A result with the detail text of a refusal dropped (it names segment indices). */
const outcome = (r: { ok: boolean; reason?: string }): unknown => (r.ok ? r : r.reason);

const reversed = (l: CutLine): CutLine => [...l].reverse();

function expectTwoPieces(p: ValidPolygon, r: ReturnType<typeof cut>, check: number): void {
  if (!r.ok) return;
  expect(r.pieces.length).toBe(2);
  expectTiles(r.parent, r.pieces);
  expectInsertedUsed(r.parent, r.pieces, r.inserted);
  expectAreaBound(p, r.parent, r.inserted);
  expect(area2(r.pieces[0]) + area2(r.pieces[1])).toBe(area2(r.parent));
  if (check % ORACLE_EVERY === 0) expectOracleTiling(r.parent, r.pieces);
}

describe('polyline cut properties', () => {
  it('simple polylines with bends inside a convex parcel give exactly two pieces that tile it', () => {
    let ok = 0;
    let simple = 0;
    fc.assert(
      fc.property(
        convexPolygon().chain((p) => fc.tuple(fc.constant(p), polylineThrough(p))),
        ([p, line]) => {
          const r = cut(p, line, noMinimum);
          if (!isSimple(line)) {
            expect(r.ok ? 'ok' : r.reason).toBe('cut-self-intersects');
            return;
          }
          simple++;
          if (!r.ok) {
            // Snapping may refuse a sliver; nothing else is allowed for a simple line here.
            expect(r.reason).toBe('cut-snap-invalid');
            return;
          }
          expectTwoPieces(p, r, ok);
          ok++;
        },
      ),
    );
    expect(ok).toBeGreaterThan(simple * 0.98);
    expect(simple).toBeGreaterThan(FC_RUNS * 0.3);
  });

  it('random polylines over convex and concave parcels: a known reason, or two valid pieces with the exact parent area', () => {
    let ok = 0;
    fc.assert(
      fc.property(
        anyPolygon().chain((p) => fc.tuple(fc.constant(p), polylineAcross(p))),
        ([p, line]) => {
          const r = cut(p, line, noMinimum);
          if (!r.ok) {
            expect(CUT_REASONS).toContain(r.reason);
            if (!isSimple(line)) expect(r.reason).toBe('cut-self-intersects');
            return;
          }
          expect(isSimple(line)).toBe(true);
          expectTwoPieces(p, r, ok);
          ok++;
        },
      ),
    );
    expect(ok).toBeGreaterThan(FC_RUNS * 0.15);
  });

  it('concave parcels: bent lines through the inside are cut or refused with a crossing reason', () => {
    let ok = 0;
    fc.assert(
      fc.property(
        starPolygon().chain((p) => fc.tuple(fc.constant(p), polylineThrough(p, 4))),
        ([p, line]) => {
          const r = cut(p, line, noMinimum);
          if (!r.ok) {
            expect([
              'cut-self-intersects',
              'cut-along-edge',
              'cut-more-than-two-pieces',
              'cut-reenters-parcel',
              'cut-snap-invalid',
            ]).toContain(r.reason);
            return;
          }
          expectTwoPieces(p, r, ok);
          ok++;
        },
      ),
    );
    expect(ok).toBeGreaterThan(FC_RUNS * 0.1);
  });

  it('a self-crossing, self-touching or folding line is always refused with cut-self-intersects', () => {
    fc.assert(
      fc.property(
        anyPolygon().chain((p) => fc.tuple(fc.constant(p), selfCrossingPolyline(p))),
        ([p, line]) => {
          expect(isSimple(line)).toBe(false);
          const r = cut(p, line, noMinimum);
          expect(r.ok ? 'ok' : r.reason).toBe('cut-self-intersects');
          const plan = splitPlan(p, [line], noMinimum);
          expect(plan).toMatchObject({ ok: false, lineReason: 'cut-self-intersects' });
        },
      ),
    );
  });

  it('does not depend on the direction of the line', () => {
    fc.assert(
      fc.property(
        anyPolygon().chain((p) => fc.tuple(fc.constant(p), polylineAcross(p))),
        ([p, line]) => {
          expect(outcome(cut(p, reversed(line), noMinimum))).toEqual(
            outcome(cut(p, line, noMinimum)),
          );
        },
      ),
    );
  });

  it('ends sticking out are trimmed: more points outside the bounding box change nothing', () => {
    fc.assert(
      fc.property(
        convexPolygon().chain((p) =>
          fc.tuple(fc.constant(p), polylineThrough(p, 3), fc.integer({ min: 1, max: 50_000 })),
        ),
        ([p, line, shift]) => {
          const first = line[0] as GridPoint;
          const last = line[line.length - 1] as GridPoint;
          // A new end further out, on the same outer side of the bounding box as the old
          // end: the added segment stays outside the box, so outside the parcel.
          const xs = p.ring.map((v) => v[0]);
          const ys = p.ring.map((v) => v[1]);
          const [minX, maxX, minY, maxY] = [
            Math.min(...xs),
            Math.max(...xs),
            Math.min(...ys),
            Math.max(...ys),
          ];
          const out = (q: GridPoint): GridPoint =>
            q[0] < minX
              ? [q[0] - shift, q[1]]
              : q[0] > maxX
                ? [q[0] + shift, q[1]]
                : q[1] < minY
                  ? [q[0], q[1] - shift]
                  : [q[0], q[1] + shift];
          expect(first[0] < minX || first[0] > maxX || first[1] < minY || first[1] > maxY).toBe(
            true,
          );
          const longer = [out(first), ...line, out(last)];
          const a = cut(p, line, noMinimum);
          const b = cut(p, longer, noMinimum);
          // The added segments may cross the line's own outside parts.
          if (!b.ok && b.reason === 'cut-self-intersects') return;
          expect(outcome(b)).toEqual(outcome(a));
        },
      ),
    );
  });

  it('a line of more than 64 points is refused with cut-point-count; 64 is allowed', () => {
    fc.assert(
      fc.property(
        convexPolygon().chain((p) => fc.tuple(fc.constant(p), polylineThrough(p, 1))),
        fc.integer({ min: 65, max: 200 }),
        ([p, line], n) => {
          const [a, b, c] = line as [GridPoint, GridPoint, GridPoint];
          // Repeat the bend point: repeats are dropped, but the count is taken first.
          const pad = (k: number): CutLine => [a, ...Array.from({ length: k - 2 }, () => b), c];
          const big = cut(p, pad(n), noMinimum);
          expect(big.ok ? 'ok' : big.reason).toBe('cut-point-count');
          expect(outcome(cut(p, pad(64), noMinimum))).toEqual(outcome(cut(p, line, noMinimum)));
        },
      ),
    );
  });
});

describe('polyline split plan properties', () => {
  it('2-4 polylines: pieces disjoint, valid, inside the parent, exact area sum; refusals have reasons', () => {
    let ok = 0;
    fc.assert(
      fc.property(
        anyPolygon().chain((p) =>
          fc.tuple(
            fc.constant(p),
            fc.array(fc.oneof(polylineThrough(p, 4), polylineAcross(p)), {
              minLength: 2,
              maxLength: 4,
            }),
          ),
        ),
        ([p, lines]) => {
          const r = splitPlan(p, lines, noMinimum);
          if (!r.ok) {
            expect(PLAN_REASONS).toContain(r.reason);
            if (r.reason === 'plan-line-invalid') {
              const single = cut(p, lines[r.lineIndex] as CutLine, noMinimum);
              expect(single.ok ? 'ok' : single.reason).toBe(r.lineReason);
            }
            return;
          }
          expect(r.pieces.length).toBeGreaterThanOrEqual(lines.length + 1);
          expect(overlaps(r.pieces)).toEqual([]);
          expectTiles(r.parent, r.pieces);
          expectInsertedUsed(r.parent, r.pieces, r.inserted);
          if (ok % ORACLE_EVERY === 0) expectOracleTiling(r.parent, r.pieces);
          ok++;
        },
      ),
    );
    expect(ok).toBeGreaterThan(FC_RUNS * 0.05);
  });

  it('convex parcels: plans of valid polylines through the inside succeed unless snapping refuses', () => {
    let ok = 0;
    let tried = 0;
    fc.assert(
      fc.property(
        convexPolygon().chain((p) =>
          fc.tuple(fc.constant(p), fc.array(polylineThrough(p, 3), { minLength: 2, maxLength: 4 })),
        ),
        ([p, lines]) => {
          if (!lines.every((l) => cut(p, l, noMinimum).ok)) return;
          tried++;
          const r = splitPlan(p, lines, noMinimum);
          if (!r.ok) {
            expect(['cut-snap-invalid', 'plan-duplicate-line']).toContain(r.reason);
            return;
          }
          expectTiles(r.parent, r.pieces);
          if (ok % ORACLE_EVERY === 0) expectOracleTiling(r.parent, r.pieces);
          ok++;
        },
      ),
    );
    expect(tried).toBeGreaterThan(FC_RUNS * 0.1);
    expect(ok).toBeGreaterThan(tried * 0.9);
  });

  it('the order of the lines does not change the pieces', () => {
    fc.assert(
      fc.property(
        convexPolygon().chain((p) =>
          fc.tuple(fc.constant(p), fc.array(polylineThrough(p, 3), { minLength: 2, maxLength: 3 })),
        ),
        ([p, lines]) => {
          const a = splitPlan(p, lines, noMinimum);
          const b = splitPlan(p, [...lines].reverse().map(reversed), noMinimum);
          if (a.ok && b.ok) expect(b.pieces).toEqual(a.pieces);
          else expect(a.ok).toBe(b.ok);
        },
      ),
    );
  });
});
