import fc from 'fast-check';
import { describe, expect, it } from 'vite-plus/test';
import { snap, validate, type GridPoint, type ValidPolygon } from '../src/index.ts';
import { at0, convexPolygon, localPoint } from './helpers/arbitraries.ts';

function d2(a: GridPoint, b: GridPoint): bigint {
  const dx = BigInt(a[0] - b[0]);
  const dy = BigInt(a[1] - b[1]);
  return dx * dx + dy * dy;
}

/** Squared distance from p to segment u-v as an exact fraction [num, den], or undefined when the foot is not inside the segment. */
function edgeD2(p: GridPoint, u: GridPoint, v: GridPoint): [bigint, bigint] | undefined {
  const ex = BigInt(v[0] - u[0]);
  const ey = BigInt(v[1] - u[1]);
  const t = BigInt(p[0] - u[0]) * ex + BigInt(p[1] - u[1]) * ey;
  const len2 = ex * ex + ey * ey;
  if (t <= 0n || t >= len2) return undefined;
  const c = ex * BigInt(p[1] - u[1]) - ey * BigInt(p[0] - u[0]);
  return [c * c, len2];
}

const scene = fc.tuple(
  fc.array(convexPolygon(20_000, 6), { minLength: 1, maxLength: 3 }),
  localPoint(25_000),
  fc.integer({ min: 0, max: 5_000 }),
);

describe('snap', () => {
  it('prefers the nearest vertex within tolerance, then the nearest edge, else returns the point', () => {
    fc.assert(
      fc.property(scene, ([set, p, tol]) => {
        const r = snap(p, set, tol);
        const tol2 = BigInt(tol) * BigInt(tol);
        const verts = set.flatMap((poly) => poly.ring.slice(0, -1));
        const nearestVertex = verts.reduce<bigint | undefined>(
          (m, v) => (m === undefined || d2(p, v) < m ? d2(p, v) : m),
          undefined,
        );
        if (r.kind === 'vertex') {
          expect(d2(p, r.point) <= tol2).toBe(true);
          expect(d2(p, r.point)).toBe(nearestVertex);
          return;
        }
        expect(nearestVertex === undefined || nearestVertex > tol2).toBe(true);
        const edgeHits = set.flatMap((poly: ValidPolygon) => {
          const ring = poly.ring;
          const out: [bigint, bigint][] = [];
          for (let i = 0; i + 1 < ring.length; i++) {
            const e = edgeD2(p, ring[i] as GridPoint, ring[i + 1] as GridPoint);
            if (e !== undefined && e[0] <= tol2 * e[1]) out.push(e);
          }
          return out;
        });
        if (r.kind === 'edge') {
          expect(edgeHits.length).toBeGreaterThan(0);
          // The snapped foot is within half a grid diagonal of the exact foot, so within tol + 1 mm of p.
          expect(d2(p, r.point) <= (BigInt(tol) + 1n) * (BigInt(tol) + 1n)).toBe(true);
        } else {
          expect(edgeHits).toEqual([]);
          expect(r.point).toEqual(p);
        }
      }),
    );
  });

  it('is deterministic and breaks ties by polygon order', () => {
    const square = (x: number): ValidPolygon => {
      const r = validate([at0(x, 0), at0(x + 10_000, 0), at0(x + 10_000, 10_000), at0(x, 10_000)]);
      if (!r.ok) throw new Error(r.reason);
      return r.polygon;
    };
    const a = square(0);
    const b = square(10_000);
    // (10000, 0) is a vertex of both squares.
    expect(snap(at0(10_000, 3), [a, b], 5)).toEqual({
      kind: 'vertex',
      point: at0(10_000, 0),
      polygon: 0,
      vertex: 1,
    });
    expect(snap(at0(10_000, 3), [b, a], 5)).toEqual({
      kind: 'vertex',
      point: at0(10_000, 0),
      polygon: 0,
      vertex: 0,
    });
    // On the shared edge, away from vertices: the edge of the first polygon wins.
    expect(snap(at0(10_002, 5_000), [a, b], 5)).toEqual({
      kind: 'edge',
      point: at0(10_000, 5_000),
      polygon: 0,
      edge: 1,
    });
  });

  it('never throws on odd tolerances', () => {
    for (const tol of [Number.NaN, -1, Number.POSITIVE_INFINITY, 0.5]) {
      expect(() => snap(at0(0, 0), [], tol)).not.toThrow();
    }
  });
});
