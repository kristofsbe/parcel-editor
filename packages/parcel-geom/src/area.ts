/**
 * Planar area in EPSG:3812 on the millimetre grid. The shoelace sum over
 * integer vertices is exact; the doubled area is an integer.
 */
import { at, type GridPoint } from './grid.ts';
import type { ValidPolygon } from './validate.ts';

/** Signed doubled area of an open ring (positive when counter-clockwise). */
export function ringArea2(ring: readonly GridPoint[]): bigint {
  const n = ring.length;
  if (n < 3) return 0n;
  const o = ring[0] as GridPoint;
  const ox = BigInt(o[0]);
  const oy = BigInt(o[1]);
  let sum = 0n;
  for (let i = 1; i < n - 1; i++) {
    const a = at(ring, i);
    const b = at(ring, i + 1);
    sum += (BigInt(a[0]) - ox) * (BigInt(b[1]) - oy) - (BigInt(a[1]) - oy) * (BigInt(b[0]) - ox);
  }
  return sum;
}

/** Exact doubled area in mm² (always positive for a valid polygon). */
export function area2(polygon: ValidPolygon): bigint {
  return ringArea2(polygon.ring.slice(0, -1));
}

/** Area in mm² as a number (a multiple of 0.5; exact below 2^52 mm², about 4500 km²). */
export function areaMm2(polygon: ValidPolygon): number {
  return Number(area2(polygon)) / 2;
}

/** Exact area as a decimal string in mm², e.g. "12.5". */
export function areaMm2String(doubledArea: bigint): string {
  const neg = doubledArea < 0n;
  const v = neg ? -doubledArea : doubledArea;
  return `${neg ? '-' : ''}${v / 2n}${v % 2n === 1n ? '.5' : ''}`;
}

/** Round doubledArea / (2 * divisor) half up to `decimals` places, as a string. */
function roundedDecimal(doubledArea: bigint, divisor: bigint, decimals: number): string {
  const scale = 10n ** BigInt(decimals);
  const den = 2n * divisor;
  const num = doubledArea * scale;
  const neg = num < 0n;
  const a = neg ? -num : num;
  const r = (2n * a + den) / (2n * den);
  const s = r.toString().padStart(decimals + 1, '0');
  const body = decimals > 0 ? `${s.slice(0, -decimals)}.${s.slice(-decimals)}` : s;
  return neg && r !== 0n ? `-${body}` : body;
}

/** Display helper: square metres, rounded half up. */
export function formatSquareMetres(doubledArea: bigint, decimals = 2): string {
  return roundedDecimal(doubledArea, 1_000_000n, Math.max(0, Math.trunc(decimals)));
}

/** Display helper: hectares, rounded half up. */
export function formatHectares(doubledArea: bigint, decimals = 4): string {
  return roundedDecimal(doubledArea, 10_000_000_000n, Math.max(0, Math.trunc(decimals)));
}
