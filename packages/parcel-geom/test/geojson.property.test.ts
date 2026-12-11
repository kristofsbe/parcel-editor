import fc from 'fast-check';
import { describe, expect, it } from 'vite-plus/test';
import { fromGeoJson, fromGridJson, ringArea2, toGeoJson, toGridJson } from '../src/index.ts';
import { anyPolygon } from './helpers/arbitraries.ts';

describe('serialisation', () => {
  it('GeoJSON round trip through text is exact', () => {
    fc.assert(
      fc.property(anyPolygon(), fc.boolean(), (p, asFeature) => {
        const geometry = toGeoJson(p);
        const text = JSON.stringify(
          asFeature ? { type: 'Feature', properties: null, geometry } : geometry,
        );
        const back = fromGeoJson(JSON.parse(text));
        expect(back.ok && back.polygon.ring).toEqual(p.ring);
      }),
    );
  });

  it('GeoJSON output follows RFC 7946: closed, counter-clockwise exterior ring', () => {
    fc.assert(
      fc.property(anyPolygon(), (p) => {
        const ring = toGeoJson(p).coordinates[0] ?? [];
        expect(ring[0]).toEqual(ring[ring.length - 1]);
        // Shoelace in degrees (scaled to integers of 1e-9 degree, exact).
        const scaled = ring
          .slice(0, -1)
          .map(([lon, lat]) => [Math.round(lon * 1e9), Math.round(lat * 1e9)] as const);
        expect(ringArea2(scaled) > 0n).toBe(true);
      }),
    );
  });

  it('grid JSON round trip through text is exact', () => {
    fc.assert(
      fc.property(anyPolygon(), (p) => {
        const back = fromGridJson(JSON.parse(JSON.stringify(toGridJson(p))));
        expect(back.ok && back.polygon.ring).toEqual(p.ring);
      }),
    );
  });

  it('refuses holes, open rings and malformed input with reasons', () => {
    const sq = [
      [4.35, 50.8],
      [4.36, 50.8],
      [4.36, 50.81],
      [4.35, 50.81],
      [4.35, 50.8],
    ];
    expect(fromGeoJson({ type: 'Polygon', coordinates: [sq, sq] })).toMatchObject({
      ok: false,
      reason: 'holes-not-supported',
    });
    expect(
      fromGeoJson({ type: 'Polygon', coordinates: [[...sq.slice(0, -1), [4.351, 50.8]]] }),
    ).toMatchObject({ ok: false, reason: 'not-closed' });
    expect(fromGeoJson({ type: 'Point', coordinates: [4, 50] })).toMatchObject({
      ok: false,
      reason: 'geojson-invalid',
    });
    expect(fromGeoJson({ type: 'Polygon', coordinates: [[['a', 'b'], ...sq]] })).toMatchObject({
      ok: false,
      reason: 'geojson-invalid',
    });
    expect(fromGeoJson({ type: 'Polygon', coordinates: [sq] }).ok).toBe(true);
    expect(fromGridJson({ crs: 'EPSG:4326', unit: 'mm', ring: [] })).toMatchObject({
      ok: false,
      reason: 'grid-json-invalid',
    });
  });
});
