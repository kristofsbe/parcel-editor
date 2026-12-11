import fc from 'fast-check';
import { describe, expect, it } from 'vite-plus/test';
import { fromGrid, GRID, toGrid, type GridPoint } from '../src/index.ts';

const { minX, minY, maxX, maxY } = GRID.extent;
const extentPoint: fc.Arbitrary<GridPoint> = fc.tuple(
  fc.integer({ min: minX, max: maxX }),
  fc.integer({ min: minY, max: maxY }),
);

describe('WGS84 round trip', () => {
  it('toGrid(fromGrid(p)) == p for every grid point in the extent (9 decimals)', () => {
    fc.assert(
      fc.property(extentPoint, (p) => {
        const ll = fromGrid(p);
        expect(Number.isFinite(ll[0]) && Number.isFinite(ll[1])).toBe(true);
        expect(toGrid(ll)).toEqual(p);
      }),
    );
  });

  it('WGS84 -> grid -> WGS84 -> grid lands on the same grid point', () => {
    const lonLat = fc.tuple(
      fc.double({ min: 2.6, max: 6.3, noNaN: true }),
      fc.double({ min: 49.6, max: 51.4, noNaN: true }),
    );
    fc.assert(
      fc.property(lonLat, (ll) => {
        const p = toGrid(ll);
        if (p === undefined) throw new Error('not projected');
        expect(toGrid(fromGrid(p))).toEqual(p);
      }),
    );
  });

  it('fromGrid gives at most 9 decimals', () => {
    fc.assert(
      fc.property(extentPoint, (p) => {
        for (const v of fromGrid(p)) expect(Number(v.toFixed(9))).toBe(v);
      }),
    );
  });

  it('8 decimals are not enough: some grid points do not survive the round trip', () => {
    const samples = fc.sample(extentPoint, { numRuns: 2000, seed: 7 });
    const broken = samples.filter((p) => {
      const back = toGrid(fromGrid(p, 8));
      return back === undefined || back[0] !== p[0] || back[1] !== p[1];
    });
    expect(broken.length).toBeGreaterThan(0);
  });

  it('refuses non-finite input instead of throwing', () => {
    expect(toGrid([Number.NaN, 50])).toBeUndefined();
    expect(toGrid([4, Number.POSITIVE_INFINITY])).toBeUndefined();
  });
});
