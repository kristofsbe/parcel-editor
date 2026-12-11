import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vite-plus/test';
import { classify, isCancelledTile, plainPng } from './network.ts';

const OWN = 'http://127.0.0.1:4173';

describe('classify', () => {
  it('lets the own origin through, stubs the aerial tiles and the geocoder, blocks the rest', () => {
    const kind = (url: string) => classify(new URL(url), OWN);
    expect(kind(`${OWN}/edit/set-1`)).toBe('own');
    expect(kind('https://geo.api.vlaanderen.be/OMWRGBMRVL/wmts?TILEMATRIX=17')).toBe('tile');
    expect(kind('https://nominatim.openstreetmap.org/search?q=x&format=jsonv2')).toBe('geocoder');
    expect(kind('https://nominatim.openstreetmap.org/reverse?lat=1&lon=2')).toBe('blocked');
    expect(kind('http://geo.api.vlaanderen.be/x')).toBe('blocked');
    expect(kind('http://127.0.0.1:9999/')).toBe('blocked');
    expect(kind('https://tile.openstreetmap.org/1/1/1.png')).toBe('blocked');
  });
});

describe('isCancelledTile', () => {
  it('only excuses aborted aerial tile requests', () => {
    const tile = 'https://geo.api.vlaanderen.be/OMWRGBMRVL/wmts?TILEMATRIX=17';
    expect(isCancelledTile(tile, 'net::ERR_ABORTED', OWN)).toBe(true);
    expect(isCancelledTile(tile, 'net::ERR_FAILED', OWN)).toBe(false);
    expect(isCancelledTile(`${OWN}/assets/app.js`, 'net::ERR_ABORTED', OWN)).toBe(false);
    expect(
      isCancelledTile('https://nominatim.openstreetmap.org/search?q=x', 'net::ERR_ABORTED', OWN),
    ).toBe(false);
  });
});

describe('plainPng', () => {
  it('writes a valid PNG of the given size and colour', () => {
    const png = plainPng(4, [1, 2, 3]);
    expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(png.subarray(12, 16).toString('latin1')).toBe('IHDR');
    expect(png.readUInt32BE(16)).toBe(4);
    expect(png.readUInt32BE(20)).toBe(4);
    const idatLength = png.readUInt32BE(33);
    const pixels = inflateSync(png.subarray(41, 41 + idatLength));
    expect(pixels.length).toBe(4 * (1 + 4 * 3));
    expect([...pixels.subarray(0, 4)]).toEqual([0, 1, 2, 3]);
  });
});
