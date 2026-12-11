import fc from 'fast-check';
import { describe, expect, it } from 'vite-plus/test';
import {
  area2,
  covers,
  interiorsIntersect,
  overlaps,
  validate,
  type GridPoint,
  type ValidPolygon,
} from '../src/index.ts';
import { at0, convexPolygon } from './helpers/arbitraries.ts';

function poly(...pts: [number, number][]): ValidPolygon {
  const r = validate(pts.map(([x, y]) => at0(x, y)));
  if (!r.ok) throw new Error(r.reason);
  return r.polygon;
}
const square = (x: number, y: number, s: number): ValidPolygon =>
  poly([x, y], [x + s, y], [x + s, y + s], [x, y + s]);

describe('overlaps', () => {
  const a = square(0, 0, 100);
  it.each([
    ['equal', square(0, 0, 100), true],
    ['contained, no boundary contact', square(10, 10, 50), true],
    ['contained, sharing two edges', square(0, 0, 50), true],
    ['partial overlap', square(50, 50, 100), true],
    ['shares an edge', square(100, 0, 100), false],
    ['shares part of an edge', square(100, 50, 100), false],
    ['touches at a corner', square(100, 100, 100), false],
    ['apart', square(300, 0, 100), false],
    ['crosses without vertices inside', poly([-10, 40], [110, 40], [110, 60], [-10, 60]), true],
    ['vertex touches edge from outside', poly([50, 100], [100, 150], [0, 150]), false],
    [
      'notch: L around a square without touching inside',
      poly([100, 0], [200, 0], [200, 200], [0, 200], [0, 100], [100, 100]),
      false,
    ],
  ] as const)('%s', (_name, b, expected) => {
    expect(interiorsIntersect(a, b)).toBe(expected);
    expect(interiorsIntersect(b, a)).toBe(expected);
    expect(overlaps([a, b]).length).toBe(expected ? 1 : 0);
  });

  it('covers: a piece inside, a piece sticking out', () => {
    expect(covers(a, square(0, 0, 50))).toBe(true);
    expect(covers(a, a)).toBe(true);
    expect(covers(a, square(60, 60, 50))).toBe(false);
  });

  it('a convex polygon overlaps a copy shifted by less than its inradius, and not one moved past its width', () => {
    fc.assert(
      fc.property(
        convexPolygon(50_000, 8),
        fc.integer({ min: -3, max: 3 }),
        fc.integer({ min: -3, max: 3 }),
        (p, dx, dy) => {
          const ring = p.ring.slice(0, -1);
          const xs = ring.map((v) => v[0]);
          const width = Math.max(...xs) - Math.min(...xs);
          // A convex polygon contains a disc of radius at least area / perimeter; a shift shorter than that must overlap.
          let perimeter = 0;
          for (let i = 0; i < ring.length; i++) {
            const a = ring[i] as GridPoint;
            const b = ring[(i + 1) % ring.length] as GridPoint;
            perimeter += Math.hypot(b[0] - a[0], b[1] - a[1]);
          }
          fc.pre(Number(area2(p)) / 2 / perimeter > 5);
          const moved = validate(ring.map(([x, y]) => [x + dx, y + dy] as GridPoint));
          if (!moved.ok) return;
          expect(interiorsIntersect(p, moved.polygon)).toBe(true); // moved by at most 4.3 mm
          const far = validate(ring.map(([x, y]) => [x + width, y] as GridPoint));
          if (far.ok) expect(interiorsIntersect(p, far.polygon)).toBe(false);
        },
      ),
    );
  });
});
