import fc from 'fast-check';
import { describe, expect, it } from 'vite-plus/test';
import proj4 from 'proj4';
import { EPSG_3812_PROJ4, fromGrid, GRID, toGrid, type GridPoint } from '../src/index.ts';
import { readJson, type RoundtripCase } from './helpers/fixtures.ts';

const grid = readJson('grid.json') as {
  proj4WithoutTypeCrs: string;
  wgs84: { crossEngine: { toleranceDeg: number } };
};
const TOL = grid.wgs84.crossEngine.toleranceDeg;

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

  it('the proj4 string without +type=crs gives identical doubles', () => {
    const a = proj4(EPSG_3812_PROJ4, 'EPSG:4326');
    const b = proj4(grid.proj4WithoutTypeCrs, 'EPSG:4326');
    expect(grid.proj4WithoutTypeCrs).toBe(EPSG_3812_PROJ4.replace(' +type=crs', ''));
    fc.assert(
      fc.property(extentPoint, (p) => {
        const m = [p[0] / 1000, p[1] / 1000];
        expect(b.forward(m)).toEqual(a.forward(m));
        const ll = fromGrid(p);
        expect(b.inverse([ll[0], ll[1]])).toEqual(a.inverse([ll[0], ll[1]]));
      }),
    );
  });

  it('cross-engine tolerance: any lon/lat within toleranceDeg of fromGrid(p) on each axis projects back to p', () => {
    // A second engine may round to the neighbouring 9th decimal (grid.json
    // wgs84.crossEngine). Every such value, and the extremes of the tolerance
    // box, must still land on the same grid point.
    expect(TOL).toBe(2e-9);
    fc.assert(
      fc.property(extentPoint, (p) => {
        const [lon, lat] = fromGrid(p);
        for (const dLon of [-TOL, -1e-9, 0, 1e-9, TOL])
          for (const dLat of [-TOL, -1e-9, 0, 1e-9, TOL])
            expect(toGrid([lon + dLon, lat + dLat])).toEqual(p);
      }),
    );
  });

  it('roundtrip.json/extent-min-corner: the latitude another engine (PROJ 9.8.1) gives also projects back', () => {
    const c = (readJson('roundtrip.json') as { cases: RoundtripCase[] }).cases.find(
      (x) => x.id === 'extent-min-corner',
    );
    if (c === undefined) throw new Error('case missing');
    const other: [number, number] = [2.306392329, 49.293475017];
    expect(Math.abs(other[1] - c.expected.lonLat[1])).toBeLessThanOrEqual(TOL);
    expect(toGrid(other)).toEqual(c.input.grid);
  });

  it('refuses non-finite input instead of throwing', () => {
    expect(toGrid([Number.NaN, 50])).toBeUndefined();
    expect(toGrid([4, Number.POSITIVE_INFINITY])).toBeUndefined();
  });
});
