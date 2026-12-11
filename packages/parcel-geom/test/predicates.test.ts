import fc from 'fast-check';
import { describe, expect, it } from 'vite-plus/test';
import { cross, floorDiv, orient, qPoint, snapToGrid } from '../src/predicates.ts';
import type { GridPoint } from '../src/index.ts';

describe('exact predicates', () => {
  it('orientation is exact where a plain double cross product is not', () => {
    const a: GridPoint = [510000000, 510000000];
    const b: GridPoint = [799999901, 749999999];
    const c: GridPoint = [607490380, 590681721];
    const naive = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    expect(naive).toBe(0); // doubles lose the answer
    expect(cross(a, b, c)).toBe(1n);
    expect(orient(a, b, c)).toBe(1);
    expect(orient(a, c, b)).toBe(-1);
  });

  it('orient agrees with BigInt cross products over the whole extent', () => {
    const coord = fc.tuple(
      fc.integer({ min: 500_000_000, max: 810_000_000 }),
      fc.integer({ min: 500_000_000, max: 760_000_000 }),
    );
    const near = (p: GridPoint): fc.Arbitrary<GridPoint> =>
      fc
        .tuple(
          fc.integer({ min: -70_000_000, max: 70_000_000 }),
          fc.integer({ min: -70_000_000, max: 70_000_000 }),
        )
        .map(([dx, dy]) => [p[0] + dx, p[1] + dy]);
    fc.assert(
      fc.property(
        coord.chain((a) => fc.tuple(fc.constant(a as GridPoint), near(a), near(a))),
        ([a, b, c]) => {
          const v = cross(a, b, c);
          expect(orient(a, b, c)).toBe(v > 0n ? 1 : v < 0n ? -1 : 0);
        },
      ),
    );
  });

  it('snaps half up per axis, as Java Math.round', () => {
    expect(snapToGrid(qPoint(1n, 1n, 2n))).toEqual([1, 1]); // 0.5 -> 1
    expect(snapToGrid(qPoint(-1n, -1n, 2n))).toEqual([0, 0]); // -0.5 -> 0
    expect(snapToGrid(qPoint(-3n, 3n, 2n))).toEqual([-1, 2]); // -1.5 -> -1, 1.5 -> 2
    expect(snapToGrid(qPoint(4n, -4n, 10n))).toEqual([0, 0]); // 0.4, -0.4
    expect(snapToGrid(qPoint(6n, -6n, 10n))).toEqual([1, -1]); // 0.6, -0.6
    fc.assert(
      fc.property(
        fc.integer({ min: -1_000_000, max: 1_000_000 }),
        fc.integer({ min: 1, max: 1000 }),
        (n, d) => {
          const [x] = snapToGrid(qPoint(BigInt(n), 0n, BigInt(d)));
          // floor(n / d + 1/2) with small integers, and Math.round agrees (ties toward +infinity).
          expect(x).toBe(Math.floor((2 * n + d) / (2 * d)));
          expect(x).toBe(Math.round(n / d) + 0); // + 0 turns -0 into 0
        },
      ),
    );
  });

  it('floorDiv rounds toward minus infinity', () => {
    expect(floorDiv(7n, 2n)).toBe(3n);
    expect(floorDiv(-7n, 2n)).toBe(-4n);
    expect(floorDiv(7n, -2n)).toBe(-4n);
    expect(floorDiv(-8n, 2n)).toBe(-4n);
  });
});
