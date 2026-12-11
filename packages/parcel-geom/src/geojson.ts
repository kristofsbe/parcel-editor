/**
 * Serialisation. GeoJSON (RFC 7946, WGS84 lon/lat) at the edge, via toGrid()
 * and fromGrid(); and a grid-JSON form that carries EPSG:3812 millimetres as is.
 * Both round-trip a ValidPolygon exactly.
 */
import { fromGrid, toGrid, type LonLat } from './crs.ts';
import { GRID, type GridPoint } from './grid.ts';
import { validate, VALIDATE_REASONS, type ValidPolygon } from './validate.ts';

export interface GeoJsonPolygon {
  readonly type: 'Polygon';
  readonly coordinates: readonly (readonly LonLat[])[];
}

export interface GridJson {
  readonly crs: 'EPSG:3812';
  readonly unit: 'mm';
  readonly ring: readonly GridPoint[];
}

export const PARSE_REASONS = [
  'geojson-invalid',
  'grid-json-invalid',
  'not-closed',
  'holes-not-supported',
  ...VALIDATE_REASONS,
] as const;
export type ParseReason = (typeof PARSE_REASONS)[number];

export type ParseResult =
  | { readonly ok: true; readonly polygon: ValidPolygon }
  | { readonly ok: false; readonly reason: ParseReason; readonly detail: string };

/** RFC 7946 Polygon: one closed counter-clockwise exterior ring, lon/lat rounded per GRID.wgs84Decimals. */
export function toGeoJson(polygon: ValidPolygon): GeoJsonPolygon {
  return { type: 'Polygon', coordinates: [polygon.ring.map((p) => fromGrid(p))] };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Parse a GeoJSON Polygon geometry, or a Feature holding one. */
export function fromGeoJson(input: unknown): ParseResult {
  const geometry = isRecord(input) && input['type'] === 'Feature' ? input['geometry'] : input;
  if (!isRecord(geometry) || geometry['type'] !== 'Polygon') {
    return {
      ok: false,
      reason: 'geojson-invalid',
      detail: 'expected a Polygon geometry or a Feature with one',
    };
  }
  const rings = geometry['coordinates'];
  if (!Array.isArray(rings) || rings.length === 0) {
    return {
      ok: false,
      reason: 'geojson-invalid',
      detail: 'coordinates must hold at least one ring',
    };
  }
  if (rings.length > 1)
    return { ok: false, reason: 'holes-not-supported', detail: 'parcels have no holes' };
  const ring: unknown = rings[0];
  if (!Array.isArray(ring) || ring.length < 4) {
    return {
      ok: false,
      reason: 'geojson-invalid',
      detail: 'a linear ring needs at least 4 positions',
    };
  }
  const points: GridPoint[] = [];
  for (let i = 0; i < ring.length; i++) {
    const pos: unknown = ring[i];
    if (
      !Array.isArray(pos) ||
      pos.length < 2 ||
      typeof pos[0] !== 'number' ||
      typeof pos[1] !== 'number'
    ) {
      return { ok: false, reason: 'geojson-invalid', detail: `position ${i} must be [lon, lat]` };
    }
    const p = toGrid([pos[0], pos[1]]);
    if (p === undefined)
      return {
        ok: false,
        reason: 'geojson-invalid',
        detail: `position ${i} is not a finite lon/lat`,
      };
    points.push(p);
  }
  const first = ring[0] as number[];
  const last = ring[ring.length - 1] as number[];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    return { ok: false, reason: 'not-closed', detail: 'first and last position differ' };
  }
  return validate(points);
}

export function toGridJson(polygon: ValidPolygon): GridJson {
  return { crs: GRID.crs, unit: GRID.unit, ring: polygon.ring };
}

export function fromGridJson(input: unknown): ParseResult {
  if (
    !isRecord(input) ||
    input['crs'] !== GRID.crs ||
    input['unit'] !== GRID.unit ||
    !Array.isArray(input['ring'])
  ) {
    return {
      ok: false,
      reason: 'grid-json-invalid',
      detail: 'expected { crs: "EPSG:3812", unit: "mm", ring: [[x, y], ...] }',
    };
  }
  return validate(input['ring'] as (readonly number[])[]);
}
