import fc from 'fast-check';
import { describe, expect, it } from 'vite-plus/test';
import {
  area2,
  areaMm2,
  areaMm2String,
  formatHectares,
  formatSquareMetres,
  type GridPoint,
} from '../src/index.ts';
import { ORIGIN, starPolygon } from './helpers/arbitraries.ts';

describe('area', () => {
  it('equals the sum of a triangle fan from the star centre (independent BigInt cross products)', () => {
    fc.assert(
      fc.property(starPolygon(), (p) => {
        const ring = p.ring.slice(0, -1);
        const [ox, oy] = ORIGIN.map(BigInt) as [bigint, bigint];
        let fan = 0n;
        for (let i = 0; i < ring.length; i++) {
          const a = ring[i] as GridPoint;
          const b = ring[(i + 1) % ring.length] as GridPoint;
          fan +=
            (BigInt(a[0]) - ox) * (BigInt(b[1]) - oy) - (BigInt(a[1]) - oy) * (BigInt(b[0]) - ox);
        }
        expect(area2(p)).toBe(fan);
        expect(areaMm2(p)).toBe(Number(fan) / 2);
      }),
    );
  });

  it('formats exact areas', () => {
    expect(areaMm2String(5n)).toBe('2.5');
    expect(areaMm2String(20_000_000_000n)).toBe('10000000000');
    expect(formatSquareMetres(20_000_000_000n)).toBe('10000.00');
    expect(formatSquareMetres(5_000_040_000n)).toBe('2500.02');
    expect(formatSquareMetres(1_000_000n, 0)).toBe('1'); // 0.5 m² rounds half up
    expect(formatSquareMetres(999_999n, 0)).toBe('0');
    expect(formatHectares(20_000_000_000n)).toBe('1.0000');
    expect(formatHectares(12_345_678_900n, 2)).toBe('0.62');
  });
});
