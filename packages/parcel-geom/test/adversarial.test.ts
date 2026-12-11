/**
 * Adversarial cases found while trying to break the package: exact ties,
 * coordinates at the extent edges, concurrent and nearly parallel lines,
 * partly shared edges and minimum-area boundaries. Expected values are worked
 * out by hand in the comments, not taken from the implementation.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vite-plus/test';
import {
  area2,
  cut,
  cutInSet,
  divideByArea,
  fromGrid,
  GRID,
  overlaps,
  sharedEdgeMismatches,
  splitPlan,
  toGrid,
  validate,
  CUT_REASONS,
  PLAN_REASONS,
  type DivideTarget,
  type GridLine,
  type GridPoint,
  type ValidPolygon,
} from '../src/index.ts';
import { anyPolygon, lineAcross } from './helpers/arbitraries.ts';
import { FC_RUNS } from './helpers/fc.ts';
import { expectAreaBound, expectInsertedUsed, expectTiles } from './helpers/invariants.ts';

const X0 = 650_000_000;
const Y0 = 670_000_000;
const { minX, minY, maxX, maxY } = GRID.extent;

function poly(ring: readonly GridPoint[]): ValidPolygon {
  const r = validate(ring);
  if (!r.ok) throw new Error(`fixture ring invalid: ${r.reason}`);
  return r.polygon;
}

function rect(x: number, y: number, w: number, h: number): ValidPolygon {
  return poly([
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
  ]);
}

const pts = (r: { readonly inserted: readonly { readonly point: GridPoint }[] }): GridPoint[] =>
  r.inserted.map((v) => v.point);

describe('snapping near a tie', () => {
  it('an exact value just below .5 rounds down, where a double would round up', () => {
    // The line runs from (X0 - A, Y0) to (X0 + B, Y0 + 1) with A + B = N = 100000001,
    // A = 50000000. It meets x = X0 at y = Y0 + A / N = Y0 + 1/2 - 1/(2N). In doubles
    // Y0 + A / N is exactly Y0 + 0.5 (the ulp at 6.7e8 is 1.2e-7), which Math.round
    // takes up to Y0 + 1. Exactly, floor(y + 1/2) = Y0. At x = X0 - 100000 the line
    // is at Y0 + 49900000 / N, about Y0 + 0.499, which also snaps to Y0.
    const p = rect(X0 - 100_000, Y0 - 50_000, 100_000, 100_000);
    const r = cut(p, [
      [X0 - 50_000_000, Y0],
      [X0 + 50_000_001, Y0 + 1],
    ]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(pts(r)).toEqual([
      [X0 - 100_000, Y0],
      [X0, Y0],
    ]);
    // Both pieces are 100000 x 50000 rectangles: doubled area 1e10 each.
    expect(r.pieces.map((q) => area2(q))).toEqual([10_000_000_000n, 10_000_000_000n]);
  });

  it('two lines crossing at a point just below a .5 tie share one snapped vertex', () => {
    // Line 1 is y = Y0 (horizontal). Line 2 goes from (X0 - 1, Y0 - N) to (X0, Y0 + N + 1)
    // ... crossing y = Y0 at x = X0 - 1 + N / (2N + 1) = X0 - 1/2 - 1/(2(2N + 1)), which
    // snaps down to X0 - 1.
    const N = 40_000_000;
    const p = rect(X0 - 100_000, Y0 - 100_000, 200_000, 200_000);
    const r = splitPlan(p, [
      [
        [X0 - 200_000, Y0],
        [X0 + 200_000, Y0],
      ],
      [
        [X0 - 1, Y0 - N],
        [X0, Y0 + N + 1],
      ],
    ]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.pieces.length).toBe(4);
    const crossing = r.inserted.filter((v) => v.kind === 'crossing').map((v) => v.point);
    expect(crossing).toEqual([[X0 - 1, Y0]]);
    expectTiles(r.parent, r.pieces);
  });
});

describe('coordinates at the extent edges', () => {
  it('a parcel in each extent corner cuts like the same parcel near the centre, shifted', () => {
    const shape: GridPoint[] = [
      [0, 0],
      [100_000, 0],
      [130_000, 100_000],
      [0, 100_000],
    ];
    const line: GridLine = [
      [-10, 33_333],
      [150_000, 66_667],
    ];
    const run = (dx: number, dy: number): string => {
      const p = poly(shape.map(([x, y]) => [x + dx, y + dy] as GridPoint));
      const r = cut(p, [
        [line[0][0] + dx, line[0][1] + dy],
        [line[1][0] + dx, line[1][1] + dy],
      ]);
      if (!r.ok) return r.reason;
      return JSON.stringify(r.pieces.map((q) => q.ring.map(([x, y]) => [x - dx, y - dy])));
    };
    const centre = run(X0, Y0);
    expect(centre.startsWith('[')).toBe(true);
    expect(run(minX + 10, minY)).toBe(centre);
    expect(run(maxX - 150_000, minY)).toBe(centre);
    expect(run(minX + 10, maxY - 100_000)).toBe(centre);
    expect(run(maxX - 150_000, maxY - 100_000)).toBe(centre);
  });

  it('extending a cut line along itself to the extent edge does not change the cut', () => {
    // A long line makes coordinate differences exceed 2^26, so orientation takes the
    // BigInt path; the chord and every snapped point must stay the same.
    fc.assert(
      fc.property(
        anyPolygon().chain((p) => fc.tuple(fc.constant(p), lineAcross(p))),
        ([p, line]) => {
          const [a, b] = line;
          const g = gcdNum(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
          const d: GridPoint = [(b[0] - a[0]) / g, (b[1] - a[1]) / g];
          const back = maxSteps(a, [-d[0], -d[1]]);
          const ahead = maxSteps(b, d);
          const long: GridLine = [
            [a[0] - back * d[0], a[1] - back * d[1]],
            [b[0] + ahead * d[0], b[1] + ahead * d[1]],
          ];
          const r1 = cut(p, line, { minAreaMm2: 0 });
          const r2 = cut(p, long, { minAreaMm2: 0 });
          expect(r2.ok ? r2.pieces.map((q) => q.ring) : r2.reason).toEqual(
            r1.ok ? r1.pieces.map((q) => q.ring) : r1.reason,
          );
        },
      ),
      { numRuns: Math.max(100, Math.floor(FC_RUNS / 2)) },
    );
  });

  it('a cut across the whole extent splits a parcel spanning it', () => {
    // A 310 km x 260 km rectangle (the whole extent) cut by its diagonal: no new vertices.
    const p = rect(minX, minY, maxX - minX, maxY - minY);
    const r = cut(p, [
      [minX, minY],
      [maxX, maxY],
    ]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.inserted).toEqual([]);
    // Each triangle is half of 310e6 x 260e6: doubled area 310e6 * 260e6.
    expect(r.pieces.map((q) => area2(q))).toEqual([
      80_600_000_000_000_000n,
      80_600_000_000_000_000n,
    ]);
  });
});

function gcdNum(a: number, b: number): number {
  return b === 0 ? a : gcdNum(b, a % b);
}

/** Largest t >= 0 such that p + t * d stays inside the extent. */
function maxSteps(p: GridPoint, d: GridPoint): number {
  let t = Infinity;
  if (d[0] > 0) t = Math.min(t, Math.floor((maxX - p[0]) / d[0]));
  if (d[0] < 0) t = Math.min(t, Math.floor((p[0] - minX) / -d[0]));
  if (d[1] > 0) t = Math.min(t, Math.floor((maxY - p[1]) / d[1]));
  if (d[1] < 0) t = Math.min(t, Math.floor((p[1] - minY) / -d[1]));
  return Math.max(0, t);
}

describe('several lines', () => {
  it('three lines through one off-grid point make six pieces with one shared crossing', () => {
    // The lines (0, 1)-(1, -1), (1, 0)-(-1, 1) and (0, 0)-(1, 1), each scaled out
    // along itself, all pass through (1/3, 1/3) relative to (X0, Y0). The three
    // pairwise crossings are the same exact point, snapped once to (X0, Y0).
    const p = rect(X0 - 100_000, Y0 - 100_000, 200_000, 200_000);
    const k = 300_000;
    const r = splitPlan(p, [
      [
        [X0 - k, Y0 + 1 + 2 * k],
        [X0 + 1 + k, Y0 - 1 - 2 * k],
      ],
      [
        [X0 + 1 + 2 * k, Y0 - k],
        [X0 - 1 - 2 * k, Y0 + 1 + k],
      ],
      [
        [X0 - k, Y0 - k],
        [X0 + k, Y0 + k],
      ],
    ]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.pieces.length).toBe(6);
    expect(r.inserted.filter((v) => v.kind === 'crossing').map((v) => v.point)).toEqual([[X0, Y0]]);
    expectTiles(r.parent, r.pieces);
  });

  it('parallel lines 1 mm apart give a 1 mm strip, refused below the minimum area', () => {
    const p = rect(X0, Y0, 100_000, 100_000);
    const lines: GridLine[] = [
      [
        [X0 - 10, Y0 + 50_000],
        [X0 + 100_010, Y0 + 50_000],
      ],
      [
        [X0 - 10, Y0 + 50_001],
        [X0 + 100_010, Y0 + 50_001],
      ],
    ];
    // The strip is 100000 x 1 mm = 0.1 m², below the 1 m² default.
    const refused = splitPlan(p, lines);
    expect(refused.ok ? 'ok' : refused.reason).toBe('piece-below-minimum-area');
    const r = splitPlan(p, lines, { minAreaMm2: 0 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.pieces.map((q) => area2(q)).sort((a, b) => (a < b ? -1 : 1))).toEqual([
      200_000n,
      9_999_800_000n,
      10_000_000_000n,
    ]);
  });

  it('nearly parallel slanted lines 1 mm apart are applied or refused, never invalid', () => {
    const p = rect(X0, Y0, 100_000, 100_000);
    for (let s = 0; s < 40; s++) {
      const lines: GridLine[] = [
        [
          [X0 - 7, Y0 + 30_000 + s],
          [X0 + 100_003, Y0 + 70_001 + s],
        ],
        [
          [X0 - 7, Y0 + 30_001 + s],
          [X0 + 100_003, Y0 + 70_001 + 2 * s],
        ],
      ];
      const r = splitPlan(p, lines, { minAreaMm2: 0 });
      if (!r.ok) {
        expect(['cut-snap-invalid', 'plan-duplicate-line']).toContain(r.reason);
        continue;
      }
      expectTiles(r.parent, r.pieces);
      expectInsertedUsed(r.parent, r.pieces, r.inserted);
    }
  });

  it('random line sets: every result is either a tiling or a listed refusal', () => {
    let ok = 0;
    const runs = Math.max(100, Math.floor(FC_RUNS / 2));
    fc.assert(
      fc.property(
        anyPolygon().chain((p) =>
          fc.tuple(fc.constant(p), fc.array(lineAcross(p), { minLength: 2, maxLength: 5 })),
        ),
        ([p, lines]) => {
          const r = splitPlan(p, lines, { minAreaMm2: 0 });
          if (!r.ok) {
            expect(PLAN_REASONS).toContain(r.reason);
            return;
          }
          expectTiles(r.parent, r.pieces);
          expectInsertedUsed(r.parent, r.pieces, r.inserted);
          expectAreaBound(p, r.parent, r.inserted);
          ok++;
        },
      ),
      { numRuns: runs },
    );
    // Enough plans succeed that a regression refusing them all would fail here.
    expect(ok).toBeGreaterThan(runs * 0.3);
  });
});

describe('single cuts', () => {
  const square = rect(X0, Y0, 100_000, 100_000);

  it('a cut that grazes a vertex from outside misses the parcel', () => {
    const graze = cut(square, [
      [X0 - 50_000, Y0 + 50_000],
      [X0 + 50_000, Y0 + 150_000],
    ]);
    // Line y = x + Y0 - X0 + 100000 touches only the corner (X0, Y0 + 100000).
    expect(graze.ok ? 'ok' : graze.reason).toBe('cut-misses-parcel');
  });

  it('a cut with both endpoints on the boundary, through no vertex, works', () => {
    const r = cut(square, [
      [X0, Y0 + 25_000],
      [X0 + 100_000, Y0 + 75_000],
    ]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(pts(r)).toEqual([
      [X0, Y0 + 25_000],
      [X0 + 100_000, Y0 + 75_000],
    ]);
    // Two trapezoids of equal area: doubled area 1e10 each.
    expect(r.pieces.map((q) => area2(q))).toEqual([10_000_000_000n, 10_000_000_000n]);
  });

  it('a cut that ends exactly on the boundary without crossing it misses the parcel', () => {
    const r = cut(square, [
      [X0 - 10_000, Y0 + 50_000],
      [X0, Y0 + 50_000],
    ]);
    expect(r.ok ? 'ok' : r.reason).toBe('cut-misses-parcel');
  });

  it('the minimum area is inclusive: a piece of exactly 1 m² is kept, 0.5 mm² less is refused', () => {
    // 1000 x 1000 mm piece split off a 1000 x 3000 mm rectangle.
    const p = rect(X0, Y0, 1_000, 3_000);
    const at = cut(p, [
      [X0 - 1, Y0 + 1_000],
      [X0 + 1_001, Y0 + 1_000],
    ]);
    expect(at.ok).toBe(true);
    // Piece below the line: a triangle-free trapezoid of 1000 x 999.5 mm average
    // height (999 at x = 0, 1000 at x = 1000), area 999500 mm² < 1 m².
    const below = cut(p, [
      [X0, Y0 + 999],
      [X0 + 1_000, Y0 + 1_000],
    ]);
    expect(below.ok ? 'ok' : below.reason).toBe('piece-below-minimum-area');
    // With the minimum lowered to the exact piece area it is kept.
    const lowered = cut(
      p,
      [
        [X0, Y0 + 999],
        [X0 + 1_000, Y0 + 1_000],
      ],
      { minAreaMm2: 999_500 },
    );
    expect(lowered.ok).toBe(true);
  });

  it('cut results are a tiling or a listed reason for random lines (never a throw)', () => {
    fc.assert(
      fc.property(
        anyPolygon().chain((p) => fc.tuple(fc.constant(p), lineAcross(p))),
        ([p, line]) => {
          const r = cut(p, line, { minAreaMm2: 0 });
          if (!r.ok) {
            expect(CUT_REASONS).toContain(r.reason);
            return;
          }
          expectTiles(r.parent, r.pieces);
        },
      ),
      { numRuns: Math.max(100, Math.floor(FC_RUNS / 2)) },
    );
  });
});

describe('validate', () => {
  // A timing check: under mutation testing the code is instrumented and many
  // times slower, so the nightly Stryker run skips it.
  it.skipIf(process.env['STRYKER_MUTATOR_WORKER'] !== undefined)(
    'a long staircase ring is validated in reasonable time',
    () => {
      const ring: GridPoint[] = [];
      const steps = 5_000;
      for (let i = 0; i < steps; i++) {
        ring.push([X0 + i * 10, Y0 + i * 10]);
        ring.push([X0 + i * 10 + 10, Y0 + i * 10]);
      }
      ring.push([X0 + steps * 10, Y0 + steps * 10]);
      ring.push([X0, Y0 + steps * 10]);
      const t = performance.now();
      const r = validate(ring);
      expect(r.ok).toBe(true);
      expect(performance.now() - t).toBeLessThan(10_000);
    },
  );

  it('a spike that only appears after consecutive duplicates are removed is refused', () => {
    const r = validate([
      [X0, Y0],
      [X0 + 100, Y0],
      [X0 + 100, Y0],
      [X0 + 200, Y0],
      [X0 + 200, Y0],
      [X0 + 100, Y0],
      [X0 + 100, Y0 + 100],
    ]);
    // (X0 + 100, Y0) is visited twice non-consecutively: duplicate-vertex comes first.
    expect(r.ok ? 'ok' : r.reason).toBe('duplicate-vertex');
    const s = validate([
      [X0, Y0],
      [X0 + 200, Y0],
      [X0 + 200, Y0],
      [X0 + 100, Y0],
      [X0 + 100, Y0 + 100],
    ]);
    // Edges (X0, Y0)-(X0 + 200, Y0) and (X0 + 200, Y0)-(X0 + 100, Y0) fold back: a spike.
    expect(s.ok ? 'ok' : s.reason).toBe('self-intersection');
  });

  it('never throws on malformed input', () => {
    const bad: unknown[] = [
      null,
      undefined,
      42,
      'ring',
      [null],
      [[1]],
      [[X0, Y0, 0]],
      [[X0, Number.NaN]],
      [[X0, Infinity]],
      [[X0, 2 ** 53]],
      [[X0, Y0 + 0.5]],
      [['650000000', '670000000']],
      { length: 3 },
    ];
    for (const b of bad) {
      expect(() => validate(b as never)).not.toThrow();
      expect(validate(b as never).ok).toBe(false);
    }
  });
});

describe('neighbours', () => {
  // a: west part of a field with a slanted east edge (100000, 0)-(130000, 100000);
  // c shares only the upper part of that edge, from (118000, 60000) to (130000, 100000).
  // There is no b: nothing shares the lower part where the cut meets the edge.
  const P = (x: number, y: number): GridPoint => [X0 + x, Y0 + y];
  const a = poly([P(0, 0), P(100_000, 0), P(130_000, 100_000), P(0, 100_000)]);
  const c = poly([
    P(118_000, 60_000),
    P(200_000, 60_000),
    P(200_000, 100_000),
    P(130_000, 100_000),
  ]);

  it('a cut outside the shared part of a partly shared edge keeps the shared part identical', () => {
    // The line y = 50001 meets the east edge at x = 100000 + 0.3 * 50001 = 115000.3,
    // which snaps to (115000, 50001). The end of c's shared part, (118000, 60000), is
    // inserted into a first (grid.json sharedEdgeRule.partlySharedEdges), so a's upper
    // piece keeps the edge (118000, 60000)-(130000, 100000) that c has. Same pieces as
    // neighbour-cut.json/partly-shared-slanted-edge, where b is present.
    const r = cutInSet(
      [
        { id: 'a', polygon: a },
        { id: 'c', polygon: c },
      ],
      'a',
      [P(-10_000, 50_001), P(150_000, 50_001)],
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(pts(r)).toEqual([P(0, 50_001), P(115_000, 50_001)]);
    expect(r.pieces.map((q) => area2(q).toString())).toEqual(['10750215000', '12249767000']);
    const all = [...r.pieces, ...r.neighbours.map((n) => n.polygon)];
    expect(overlaps(all)).toEqual([]);
    expect(sharedEdgeMismatches(all)).toEqual([]);
    expect(r.neighbours[0]?.polygon.ring.length).toBe(5);
  });

  it('cuts at every height below the shared part keep the shared part identical', () => {
    for (let y = 10_000; y < 10_030; y++) {
      const r = cutInSet(
        [
          { id: 'a', polygon: a },
          { id: 'c', polygon: c },
        ],
        'a',
        [P(-10, y), P(150_000, y + 1)],
      );
      expect(r.ok ? 'ok' : `${r.reason}: ${r.detail}`).toBe('ok');
      if (!r.ok) continue;
      const all = [...r.pieces, ...r.neighbours.map((n) => n.polygon)];
      expect(overlaps(all)).toEqual([]);
      expect(sharedEdgeMismatches(all)).toEqual([]);
    }
  });
});

describe('neighbour touching the cut edge at one corner', () => {
  const P = (x: number, y: number): GridPoint => [X0 + x, Y0 + y];
  const a = poly([P(0, 0), P(100_000, 0), P(130_000, 100_000), P(0, 100_000)]);
  // d touches a's slanted edge only at its corner (115000, 50000), which lies exactly on it.
  const d = poly([P(115_000, 50_000), P(160_000, 40_000), P(170_000, 60_000)]);

  it('cuts next to the corner are applied without overlap or refused, never overlapping', () => {
    // The snapped vertex can bend a's edge over d's corner; that is refused
    // (cut-snap-invalid), as grid.json sharedEdgeRule.validation states.
    for (let y = 49_990; y < 50_010; y++) {
      const r = cutInSet(
        [
          { id: 'a', polygon: a },
          { id: 'd', polygon: d },
        ],
        'a',
        [P(-10, y), P(150_000, y)],
      );
      if (!r.ok) {
        expect(r.reason).toBe('cut-snap-invalid');
        continue;
      }
      expect(overlaps([...r.pieces, ...r.neighbours.map((n) => n.polygon)])).toEqual([]);
    }
  });
});

describe('divide by area', () => {
  it('a parcel in an extent corner divides like the same parcel near the centre', () => {
    // Before the fix the cut lines ran past the extent and every probe was refused.
    // At other angles the grid points on a cut line can be tens of metres apart, so a
    // parcel touching the extent edge may still have no workable line; not covered here.
    const shape: GridPoint[] = [
      [0, 0],
      [100_000, 0],
      [90_000, 50_000],
      [0, 60_000],
    ];
    const run = (dx: number, dy: number, t: DivideTarget, angleDeg?: number): string => {
      const p = poly(shape.map(([x, y]) => [x + dx, y + dy] as GridPoint));
      const r = divideByArea(p, t, angleDeg === undefined ? {} : { angleDeg });
      if (!r.ok) return `${r.reason}: ${r.detail}`;
      return JSON.stringify(r.pieces.map((q) => q.ring.map(([x, y]) => [x - dx, y - dy])));
    };
    const corners: Array<[number, number]> = [
      [minX, minY],
      [maxX - 100_000, minY],
      [minX, maxY - 60_000],
      [maxX - 100_000, maxY - 60_000],
    ];
    const targets: Array<[DivideTarget, number | undefined]> = [
      [{ mode: 'split-off', targetMm2: 1_000_000_000 }, undefined],
      [{ mode: 'equal-parts', parts: 3 }, undefined],
      [{ mode: 'split-off', targetMm2: 2_000_000_000 }, 90],
      [{ mode: 'equal-parts', parts: 2 }, 0],
    ];
    for (const [t, angle] of targets) {
      const centre = run(X0, Y0, t, angle);
      expect(centre.startsWith('[')).toBe(true);
      for (const [dx, dy] of corners) expect(run(dx, dy, t, angle)).toBe(centre);
    }
  });

  it('many equal parts of a long strip each hit the target within tolerance', () => {
    // 1000 m x 20 m strip into 100 parts of 200 m² each.
    const p = rect(X0, Y0, 1_000_000, 20_000);
    const r = divideByArea(p, { mode: 'equal-parts', parts: 100 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.pieces.length).toBe(100);
    for (const piece of r.pieces) {
      const off = Math.abs(Number(area2(piece)) / 2 - 200_000_000);
      expect(off).toBeLessThanOrEqual(r.toleranceMm2);
    }
  });

  it('targets at the edges of the valid range', () => {
    const p = rect(X0, Y0, 100_000, 50_000);
    const total = 5_000_000_000;
    const bad = (t: number): string => {
      const r = divideByArea(p, { mode: 'split-off', targetMm2: t });
      return r.ok ? 'ok' : r.reason;
    };
    expect(bad(0)).toBe('divide-invalid-target');
    expect(bad(total)).toBe('divide-invalid-target');
    expect(bad(-1)).toBe('divide-invalid-target');
    expect(bad(Number.NaN)).toBe('divide-invalid-target');
    // 0.5 m² split off: inside the tolerance of a cut of 0 mm, but the piece is below 1 m².
    expect(bad(500_000)).toBe('piece-below-minimum-area');
    expect(bad(total - 500_000)).toBe('piece-below-minimum-area');
    expect(bad(1_000_000)).toBe('ok');
    expect(bad(total - 1_000_000)).toBe('ok');
    const one = divideByArea(p, { mode: 'equal-parts', parts: 1 });
    expect(one.ok ? 'ok' : one.reason).toBe('divide-invalid-target');
  });
});

describe('WGS84 at the extent corners', () => {
  it('grid -> WGS84 -> grid is the identity at every corner and edge midpoint', () => {
    const xs = [minX, (minX + maxX) / 2, maxX];
    const ys = [minY, (minY + maxY) / 2, maxY];
    for (const x of xs) {
      for (const y of ys) {
        for (const [dx, dy] of [
          [0, 0],
          [1, 1],
          [-1, -1],
        ] as const) {
          const p: GridPoint = [
            Math.min(maxX, Math.max(minX, x + dx)),
            Math.min(maxY, Math.max(minY, y + dy)),
          ];
          expect(toGrid(fromGrid(p))).toEqual(p);
        }
      }
    }
  });
});
