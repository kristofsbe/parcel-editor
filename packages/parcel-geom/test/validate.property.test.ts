import fc from 'fast-check';
import { describe, expect, it } from 'vite-plus/test';
import {
  area2,
  comparePoints,
  ringArea2,
  samePoint,
  validate,
  type GridPoint,
} from '../src/index.ts';
import { anyPolygon, at0, localPoint } from './helpers/arbitraries.ts';

/** Independent lattice-point classifier for Pick's theorem: -1 outside, 0 boundary, 1 inside (even-odd). */
function classify(p: GridPoint, ring: readonly GridPoint[]): -1 | 0 | 1 {
  let inside = false;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i] as GridPoint;
    const b = ring[(i + 1) % ring.length] as GridPoint;
    const cr = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
    if (
      cr === 0 &&
      Math.min(a[0], b[0]) <= p[0] &&
      p[0] <= Math.max(a[0], b[0]) &&
      Math.min(a[1], b[1]) <= p[1] &&
      p[1] <= Math.max(a[1], b[1])
    )
      return 0;
    if (a[1] > p[1] !== b[1] > p[1]) {
      const x = a[0] + ((p[1] - a[1]) * (b[0] - a[0])) / (b[1] - a[1]);
      if (p[0] < x) inside = !inside;
    }
  }
  return inside ? 1 : -1;
}

function gcd(a: number, b: number): number {
  a = Math.abs(a);
  b = Math.abs(b);
  while (b) [a, b] = [b, a % b];
  return a;
}

describe('validate properties', () => {
  it('never throws; valid results are canonical and validate is idempotent', () => {
    // A tiny box forces repeated points, collinear runs, touches and crossings.
    const ring = fc.oneof(
      fc.array(localPoint(4), { maxLength: 9 }),
      fc.array(localPoint(100_000), { maxLength: 12 }),
    );
    fc.assert(
      fc.property(ring, (pts) => {
        const r = validate(pts);
        if (!r.ok) return;
        const out = r.polygon.ring;
        const open = out.slice(0, -1);
        expect(samePoint(out[0] as GridPoint, out[out.length - 1] as GridPoint)).toBe(true);
        expect(ringArea2(open) > 0n).toBe(true);
        for (const v of open) expect(comparePoints(out[0] as GridPoint, v)).toBeLessThanOrEqual(0);
        for (let i = 0; i < open.length; i++)
          expect(samePoint(open[i] as GridPoint, open[(i + 1) % open.length] as GridPoint)).toBe(
            false,
          );
        const again = validate(out);
        expect(again.ok && again.polygon.ring).toEqual(out);
      }),
    );
  });

  it('canonical ring and area do not depend on start vertex or orientation', () => {
    fc.assert(
      fc.property(
        anyPolygon(),
        fc.nat(),
        fc.boolean(),
        fc.boolean(),
        (p, shift, reverse, closeIt) => {
          const open = p.ring.slice(0, -1);
          const k = shift % open.length;
          let moved = [...open.slice(k), ...open.slice(0, k)];
          if (reverse) moved = moved.reverse();
          if (closeIt) moved.push(moved[0] as GridPoint);
          const r = validate(moved);
          expect(r.ok).toBe(true);
          if (r.ok) {
            expect(r.polygon.ring).toEqual(p.ring);
            expect(area2(r.polygon)).toBe(area2(p));
          }
        },
      ),
    );
  });

  it("valid lattice polygons satisfy Pick's theorem (area2 = 2I + B - 2)", () => {
    const small = fc.array(
      fc.tuple(fc.integer({ min: 0, max: 12 }), fc.integer({ min: 0, max: 12 })),
      { minLength: 3, maxLength: 8 },
    );
    fc.assert(
      fc.property(small, (local) => {
        const r = validate(local.map(([x, y]) => at0(x, y)));
        if (!r.ok) return;
        const ring = r.polygon.ring
          .slice(0, -1)
          .map(([x, y]) => [x - at0(0, 0)[0], y - at0(0, 0)[1]] as GridPoint);
        let interior = 0;
        for (let x = 0; x <= 12; x++)
          for (let y = 0; y <= 12; y++) if (classify([x, y], ring) === 1) interior++;
        let boundary = 0;
        for (let i = 0; i < ring.length; i++) {
          const a = ring[i] as GridPoint;
          const b = ring[(i + 1) % ring.length] as GridPoint;
          boundary += gcd(b[0] - a[0], b[1] - a[1]);
        }
        expect(area2(r.polygon)).toBe(BigInt(2 * interior + boundary - 2));
      }),
    );
  });

  it('translation changes neither validity nor area', () => {
    fc.assert(
      fc.property(
        anyPolygon(),
        fc.integer({ min: -1_000_000, max: 1_000_000 }),
        fc.integer({ min: -1_000_000, max: 1_000_000 }),
        (p, dx, dy) => {
          const r = validate(p.ring.map(([x, y]) => [x + dx, y + dy] as GridPoint));
          expect(r.ok && area2(r.polygon)).toBe(area2(p));
        },
      ),
    );
  });
});
