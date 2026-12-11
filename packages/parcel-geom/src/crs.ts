/**
 * WGS84 at the edge only. toGrid() projects lon/lat to EPSG:3812 and rounds to
 * whole millimetres (half up, as Math.round). fromGrid() inverts and rounds the
 * degrees to GRID.wgs84Decimals places (half up on the binary value, as
 * Number.prototype.toFixed). Round trip: toGrid(fromGrid(p)) equals p for every
 * grid point in the extent.
 */
import proj4, { type Converter } from 'proj4';
import { GRID, type GridPoint } from './grid.ts';

/** EPSG:3812, ETRS89 / Belgian Lambert 2008, as published in the EPSG registry. */
export const EPSG_3812_PROJ4 =
  '+proj=lcc +lat_0=50.797815 +lon_0=4.35921583333333 +lat_1=49.8333333333333 +lat_2=51.1666666666667 +x_0=649328 +y_0=665262 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs +type=crs';

/** [longitude, latitude] in decimal degrees (RFC 7946 order). */
export type LonLat = readonly [lon: number, lat: number];

let converter: Converter | undefined;

function projection(): Converter {
  converter ??= proj4('EPSG:4326', EPSG_3812_PROJ4);
  return converter;
}

/** Project WGS84 lon/lat to the grid. Undefined when the input or the result is not finite. */
export function toGrid(lonLat: LonLat): GridPoint | undefined {
  if (!Array.isArray(lonLat) || lonLat.length < 2) return undefined;
  const [lon, lat]: unknown[] = lonLat;
  if (typeof lon !== 'number' || typeof lat !== 'number') return undefined;
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return undefined;
  const [x, y] = projection().forward([lon, lat]);
  if (x === undefined || y === undefined || !Number.isFinite(x) || !Number.isFinite(y))
    return undefined;
  const p: GridPoint = [Math.round(x * 1000), Math.round(y * 1000)];
  return Number.isSafeInteger(p[0]) && Number.isSafeInteger(p[1]) ? p : undefined;
}

/** Round degrees to a fixed number of decimals. */
export function roundDegrees(v: number, decimals: number = GRID.wgs84Decimals): number {
  const d = Number.isInteger(decimals) ? Math.min(Math.max(decimals, 0), 20) : GRID.wgs84Decimals;
  return Number(v.toFixed(d));
}

/** Inverse projection of a grid point, rounded to GRID.wgs84Decimals decimals. [NaN, NaN] for a point that is not two finite numbers. */
export function fromGrid(p: GridPoint, decimals: number = GRID.wgs84Decimals): LonLat {
  if (
    !Array.isArray(p) ||
    p.length !== 2 ||
    !p.every((v) => typeof v === 'number' && Number.isFinite(v))
  )
    return [Number.NaN, Number.NaN];
  const [lon, lat] = projection().inverse([p[0] / 1000, p[1] / 1000]);
  return [roundDegrees(lon ?? Number.NaN, decimals), roundDegrees(lat ?? Number.NaN, decimals)];
}
