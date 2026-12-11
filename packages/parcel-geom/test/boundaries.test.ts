// Boundary cases found by mutation testing (nightly StrykerJS run): each test
// kills a critical mutant listed in mutation/thresholds.json that survived the
// rest of the suite.
import { describe, expect, it } from 'vite-plus/test';
import { cut, cutInSet, snap, validate, type GridPoint, type ValidPolygon } from '../src/index.ts';
import { properlyCross, segmentsIntersect } from '../src/predicates.ts';
import { area2 } from '../src/area.ts';

const X0 = 650_000_000;
const Y0 = 670_000_000;
/** A grid point (x, y) metres from the origin. */
const M = (x: number, y: number): GridPoint => [X0 + x * 1000, Y0 + y * 1000];

function polygon(ring: GridPoint[]): ValidPolygon {
  const r = validate(ring);
  if (!r.ok) throw new Error(`fixture polygon is invalid: ${r.detail}`);
  return r.polygon;
}

describe('segmentsIntersect: an end point on the other segment', () => {
  // Each case is caught by exactly one of the four touching checks.
  const cases: Array<[string, GridPoint, GridPoint, GridPoint, GridPoint]> = [
    ['c on a-b', M(0, 0), M(10, 0), M(5, 0), M(5, 5)],
    ['d on a-b', M(0, 0), M(10, 0), M(5, 5), M(5, 0)],
    ['a on c-d', M(5, 0), M(5, 5), M(0, 0), M(10, 0)],
    ['b on c-d', M(5, 5), M(5, 0), M(0, 0), M(10, 0)],
  ];
  for (const [name, a, b, c, d] of cases) {
    it(`touching (${name}) intersects but does not cross properly`, () => {
      expect(segmentsIntersect(a, b, c, d)).toBe(true);
      expect(properlyCross(a, b, c, d)).toBe(false);
    });
  }

  it('collinear segments with a gap do not intersect', () => {
    expect(segmentsIntersect(M(0, 0), M(10, 0), M(11, 0), M(20, 0))).toBe(false);
  });
});

describe('validate: a vertex touching an edge at the edge of its bounding box', () => {
  // A vertex V = (10, 10) lies inside the vertical edge x = 10 and both of V's
  // edges lie on one side of it, so the edges' bounding boxes only touch.
  const base: Array<[number, number]> = [
    [10, 0],
    [30, 0],
    [30, 8],
    [10, 10],
    [30, 12],
    [30, 20],
    [10, 20],
  ];
  const variants: Array<[string, (p: [number, number]) => [number, number]]> = [
    ['from the right', ([x, y]) => [x, y]],
    ['from the left', ([x, y]) => [-x, y]],
    ['from above', ([x, y]) => [y, x]],
    ['from below', ([x, y]) => [y, -x]],
  ];
  for (const [name, map] of variants) {
    it(`refuses the self-touch ${name}, for every start vertex and direction`, () => {
      const ring = base.map(map);
      for (const order of [ring, [...ring].reverse()]) {
        for (let s = 0; s < order.length; s++) {
          const rotated = [...order.slice(s), ...order.slice(0, s)].map(([x, y]) => M(x, y));
          const r = validate(rotated);
          expect(r.ok, `start ${s}`).toBe(false);
          if (!r.ok) expect(r.reason).toBe('self-intersection');
        }
      }
    });
  }
});

describe('cut: a line along the extension of an edge from a reflex corner', () => {
  // L-shape with its reflex corner at (10, 10). The line y = 10 runs along the
  // edge (20, 10)-(10, 10) only up to the corner, then through the interior.
  const L = polygon([M(0, 0), M(20, 0), M(20, 10), M(10, 10), M(10, 20), M(0, 20)]);
  for (const [name, line] of [
    ['starting at the corner', [M(10, 10), M(-5, 10)]],
    ['ending at the corner', [M(-5, 10), M(10, 10)]],
  ] as const) {
    it(`is a valid cut (${name}), not a cut along the edge`, () => {
      const r = cut(L, line);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.pieces.map((p) => area2(p))).toEqual([400_000_000n, 200_000_000n]);
    });
  }
});

describe('cutInSet: minimum area', () => {
  const square = polygon([M(0, 0), M(10, 0), M(10, 10), M(0, 10)]);
  const line: readonly [GridPoint, GridPoint] = [M(1, -1), M(1, 11)];

  it('accepts a piece exactly at the minimum area and refuses one millimetre² more', () => {
    // The smaller piece is 1 m × 10 m = 10,000,000 mm².
    const set = [{ id: 'a', polygon: square }];
    expect(cutInSet(set, 'a', line, { minAreaMm2: 10_000_000 }).ok).toBe(true);
    const r = cutInSet(set, 'a', line, { minAreaMm2: 10_000_001 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('piece-below-minimum-area');
  });

  it('refuses a set with a repeated parcel id', () => {
    const other = polygon([M(20, 0), M(30, 0), M(30, 10), M(20, 10)]);
    const r = cutInSet(
      [
        { id: 'a', polygon: square },
        { id: 'a', polygon: other },
      ],
      'a',
      line,
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('duplicate-parcel-id');
  });
});

describe('snap: the tolerance is inclusive', () => {
  const square = polygon([M(0, 0), M(10, 0), M(10, 10), M(0, 10)]);

  it('snaps to a vertex exactly at the tolerance distance', () => {
    const p: GridPoint = [X0 - 3, Y0 - 4]; // 5 mm from the corner (0, 0)
    expect(snap(p, [square], 5)).toEqual({ kind: 'vertex', point: M(0, 0), polygon: 0, vertex: 0 });
    expect(snap(p, [square], 4).kind).toBe('none');
  });

  it('snaps to an edge exactly at the tolerance distance', () => {
    const p: GridPoint = [X0 + 5000, Y0 - 5]; // 5 mm below the bottom edge
    const r = snap(p, [square], 5);
    expect(r.kind).toBe('edge');
    expect(r.point).toEqual(M(5, 0));
    expect(snap(p, [square], 4).kind).toBe('none');
  });
});
