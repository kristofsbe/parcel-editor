/**
 * Polyline cut lines: the check order of grid.json checkOrder.cut and the
 * distinctions between the crossing reasons. Shapes and expected values are
 * worked out by hand (square 0..100 m and an L with its notch at x > 40 m,
 * y > 40 m; coordinates in metres below, millimetres on the grid).
 */
import { describe, expect, it } from 'vite-plus/test';
import {
  area2,
  cut,
  cutInSet,
  GRID,
  splitPlan,
  validate,
  type CutLine,
  type GridPoint,
  type ValidPolygon,
} from '../src/index.ts';

const X0 = 650_000_000;
const Y0 = 670_000_000;
const P = (x: number, y: number): GridPoint => [X0 + x * 1000, Y0 + y * 1000];

function poly(ring: readonly GridPoint[]): ValidPolygon {
  const r = validate(ring);
  if (!r.ok) throw new Error(r.reason);
  return r.polygon;
}

const square = poly([P(0, 0), P(100, 0), P(100, 100), P(0, 100)]);
const ell = poly([P(0, 0), P(100, 0), P(100, 40), P(40, 40), P(40, 100), P(0, 100)]);
const reason = (r: { ok: boolean; reason?: string }): string => (r.ok ? 'ok' : (r.reason ?? ''));

describe('cut line shape and point count', () => {
  it('a list with a malformed point is non-integer-coordinate, even when too long', () => {
    const long: unknown[] = Array.from({ length: 70 }, (_, i) => P(i, -10));
    long[3] = [1.5, 2];
    expect(reason(cut(square, long as CutLine))).toBe('non-integer-coordinate');
    expect(reason(cut(square, 'line' as unknown as CutLine))).toBe('non-integer-coordinate');
  });

  it('0, 1 or more than 64 points is cut-point-count, checked before the extent', () => {
    expect(reason(cut(square, []))).toBe('cut-point-count');
    expect(reason(cut(square, [P(50, -10)]))).toBe('cut-point-count');
    const far: GridPoint = [0, 0];
    const tooMany = [far, ...Array.from({ length: 64 }, (_, i) => P(i, -10))];
    expect(tooMany.length).toBe(GRID.cutLineMaxPoints + 1);
    expect(reason(cut(square, tooMany))).toBe('cut-point-count');
  });

  it('a bend point outside the extent is out-of-extent', () => {
    expect(reason(cut(square, [P(50, -10), [0, 0], P(50, 110)]))).toBe('out-of-extent');
  });

  it('all points equal is cut-degenerate-line; repeated points are dropped first', () => {
    expect(reason(cut(square, [P(50, -10), P(50, -10), P(50, -10)]))).toBe('cut-degenerate-line');
    expect(reason(cut(square, [P(50, -10), P(50, 110), P(50, 110)]))).toBe('ok');
  });
});

describe('cut-self-intersects', () => {
  it('comes before the end and crossing checks', () => {
    // Bow tie with its last point inside: self-intersection is reported.
    expect(reason(cut(square, [P(-10, 20), P(110, 80), P(110, 20), P(50, 60), P(50, 40)]))).toBe(
      'cut-self-intersects',
    );
  });

  it('a point on an earlier segment, a closed line and a fold-back are refused', () => {
    expect(reason(cut(square, [P(0, -10), P(60, 50), P(60, 110), P(30, 20)]))).toBe(
      'cut-self-intersects',
    );
    expect(reason(cut(square, [P(50, -10), P(110, 50), P(50, -10)]))).toBe('cut-self-intersects');
    expect(reason(cut(square, [P(50, -10), P(50, 60), P(50, 30)]))).toBe('cut-self-intersects');
  });

  it('a straight-through bend point is not a fold-back', () => {
    const r = cut(square, [P(50, -10), P(50, 30), P(50, 110)]);
    expect(reason(r)).toBe('ok');
    if (r.ok) expect(r.pieces.map(area2)).toEqual([10_000_000_000n, 10_000_000_000n]);
  });
});

describe('crossing reasons', () => {
  it('cut-endpoint-inside for the last point, after the shape checks', () => {
    expect(cut(square, [P(50, -10), P(50, 50), P(70, 60)])).toMatchObject({
      ok: false,
      reason: 'cut-endpoint-inside',
      detail: 'last endpoint is inside the parcel',
    });
  });

  it('cut-along-edge for any segment, before the stretch count', () => {
    // Second segment runs along the bottom edge from (60, 0) to (80, 0).
    expect(reason(cut(square, [P(60, 110), P(60, 0), P(80, 0), P(80, -10)]))).toBe(
      'cut-along-edge',
    );
  });

  it('cut-misses-parcel when every stretch is outside, also with bends touching a corner', () => {
    expect(reason(cut(square, [P(-10, 50), P(0, 100), P(50, 110)]))).toBe('cut-misses-parcel');
  });

  it('cut-more-than-two-pieces when one segment touches a reflex vertex from inside', () => {
    // Segment from (60, 20) to (20, 60) passes through the reflex corner (40, 40).
    expect(reason(cut(ell, [P(60, -10), P(60, 20), P(20, 60), P(-10, 60)]))).toBe(
      'cut-more-than-two-pieces',
    );
  });

  it('cut-reenters-parcel when a bend point touches the reflex vertex from inside', () => {
    expect(reason(cut(ell, [P(60, -10), P(60, 20), P(40, 40), P(20, 60), P(-10, 60)]))).toBe(
      'cut-reenters-parcel',
    );
  });

  it('a bend outside that touches a corner from outside does not count', () => {
    // From below-left, touch the corner (100, 0) from outside, then cross the square.
    const r = cut(square, [P(90, -10), P(100, 0), P(110, 10), P(110, 50), P(-10, 50)]);
    expect(reason(r)).toBe('ok');
    if (r.ok) expect(r.inserted.map((v) => v.point)).toEqual([P(0, 50), P(100, 50)]);
  });
});

describe('pieces of a bent cut', () => {
  it('bend points are vertices of both pieces and are not listed as inserted', () => {
    const r = cut(square, [P(50, -10), P(50, 50), P(100, 150)]);
    if (!r.ok) throw new Error(r.reason);
    for (const piece of r.pieces) expect(piece.ring).toContainEqual(P(50, 50));
    expect(r.inserted.map((v) => v.point)).toEqual([P(50, 0), P(75, 100)]);
    expect(r.parent.ring.length - 1).toBe(6);
  });

  it('a cut that enters and leaves through the same edge cuts off a bump', () => {
    const r = cut(square, [P(20, -10), P(20, 30), P(60, 30), P(60, -10)]);
    if (!r.ok) throw new Error(r.reason);
    expect(r.pieces.map(area2).sort((a, b) => (a < b ? -1 : 1))).toEqual([
      2_400_000_000n,
      17_600_000_000n,
    ]);
  });

  it('cutInSet with a bend: the neighbour gets only the boundary point, never a bend', () => {
    const b = poly([P(100, 0), P(200, 0), P(200, 100), P(100, 100)]);
    const r = cutInSet(
      [
        { id: 'a', polygon: square },
        { id: 'b', polygon: b },
      ],
      'a',
      [P(50, -10), P(50, 50), P(150, 70)],
    );
    if (!r.ok) throw new Error(r.reason);
    expect(r.changed).toEqual(['b']);
    expect(r.neighbours[0]?.polygon.ring).toContainEqual(P(100, 60));
    expect(r.neighbours[0]?.polygon.ring.length).toBe(6);
  });
});

describe('split plans of polylines', () => {
  it('a bend point of one line on another line is a node, not an inserted vertex', () => {
    // Line 2 bends at (50, 50), which lies on line 1 (x = 50); it meets x = 0 at y = 25 and 75.
    const r = splitPlan(square, [
      [P(50, -10), P(50, 110)],
      [P(-10, 20), P(50, 50), P(-10, 80)],
    ]);
    if (!r.ok) throw new Error(r.reason);
    expect(r.pieces.length).toBe(4);
    expect(r.inserted.map((v) => v.point)).toEqual([P(0, 25), P(0, 75), P(50, 0), P(50, 100)]);
  });

  it('two lines with the same inside part, one with a straight-through point, are duplicates', () => {
    expect(
      splitPlan(square, [
        [P(50, -10), P(50, 110)],
        [P(50, 120), P(50, 70), P(50, -20)],
      ]),
    ).toMatchObject({ ok: false, reason: 'plan-duplicate-line', lineIndex: 1 });
  });
});
