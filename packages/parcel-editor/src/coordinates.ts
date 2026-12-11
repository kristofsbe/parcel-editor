/**
 * Exact conversions between typed text and grid integers. Coordinates are
 * typed in EPSG:3812 metres with at most 3 decimals (1 mm); declared areas in
 * m² with at most 6 decimals (1 mm²). No floating-point multiplication.
 */

function digits(text: string, maxDecimals: number): bigint | undefined {
  const match = /^([+-]?)(\d+)(?:[.,](\d*))?$/.exec(text.trim());
  if (match === null) return undefined;
  const [, sign = '', whole = '0', fraction = ''] = match;
  if (fraction.length > maxDecimals) return undefined;
  const scaled = BigInt(whole + fraction.padEnd(maxDecimals, '0'));
  return sign === '-' ? -scaled : scaled;
}

function toSafe(n: bigint | undefined): number | undefined {
  if (n === undefined) return undefined;
  const v = Number(n);
  return Number.isSafeInteger(v) ? v : undefined;
}

/** "649123.456" → 649123456 (mm). Undefined if not a number with at most 3 decimals. */
export function parseMetres(text: string): number | undefined {
  return toSafe(digits(text, 3));
}

function fixed(value: number, decimals: number): string {
  const scale = 10n ** BigInt(decimals);
  const n = BigInt(value);
  const abs = n < 0n ? -n : n;
  const whole = abs / scale;
  const fraction = (abs % scale).toString().padStart(decimals, '0');
  return `${n < 0n ? '-' : ''}${whole}.${fraction}`;
}

/** 649123456 (mm) → "649123.456". */
export function formatMetres(mm: number): string {
  return fixed(mm, 3);
}

/**
 * Declared area text in m² → mm². Empty text → null (no declared area);
 * undefined if it is not a number with at most 6 decimals.
 */
export function parseSquareMetres(text: string): number | null | undefined {
  if (text.trim() === '') return null;
  return toSafe(digits(text, 6));
}

/** 2500000000 (mm²) → "2500" (m², trailing zeros dropped). */
export function formatSquareMetresInput(mm2: number): string {
  return fixed(mm2, 6).replace(/\.?0+$/, '');
}

/** Read-only WGS84 text: latitude, longitude with 7 decimals (about 1 cm). */
export function formatLatLon([lon, lat]: readonly [number, number]): string {
  return `${lat.toFixed(7)}, ${lon.toFixed(7)}`;
}
