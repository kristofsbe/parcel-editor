/**
 * Controlled-value adapter. The value is an RFC 7946 GeoJSON FeatureCollection
 * in WGS84 (lon/lat, 9 decimals, parcel-geom's toGeoJson). Inside the editor
 * everything stays on the EPSG:3812 millimetre grid; the conversion is exact
 * for grid points (toGrid(fromGrid(p)) == p), so fromValue(toValue(s)) gives
 * the same document.
 */
import { fromGeoJson, toGeoJson, type GeoJsonPolygon } from '@kristofsbe/parcel-geom';
import { checkDocument } from './document.ts';
import type { EditorDocument, Parcel, Refusal } from './types.ts';

export interface ParcelProperties {
  readonly name: string;
  readonly description: string;
  readonly parentId: string | null;
  /** Declared (legal) area in mm²; the measured area is never stored. */
  readonly declaredAreaMm2: number | null;
}

export interface ParcelFeature {
  readonly type: 'Feature';
  readonly id: string;
  readonly geometry: GeoJsonPolygon;
  readonly properties: ParcelProperties;
}

/** The shape of `value` / `onChange`: one feature per parcel, in the editor's order. */
export interface ParcelEditorValue {
  readonly type: 'FeatureCollection';
  readonly features: readonly ParcelFeature[];
}

/**
 * What `value` and `defaultValue` accept: the same, except that a feature id
 * may also be a number (RFC 7946). The editor reports it back as a string.
 */
export interface ParcelEditorValueInput {
  readonly type: 'FeatureCollection';
  readonly features: readonly (Omit<ParcelFeature, 'id'> & { readonly id: string | number })[];
}

export const EMPTY_VALUE: ParcelEditorValue = Object.freeze({
  type: 'FeatureCollection',
  features: Object.freeze([]),
});

export type FromValueResult = { readonly ok: true; readonly document: EditorDocument } | Refusal;

export function toValue(state: { readonly document: EditorDocument }): ParcelEditorValue {
  return {
    type: 'FeatureCollection',
    features: state.document.parcels.map((p) => ({
      type: 'Feature',
      id: p.id,
      geometry: toGeoJson(p.polygon),
      properties: {
        name: p.name,
        description: p.description,
        parentId: p.parentId ?? null,
        declaredAreaMm2: p.declaredAreaMm2 ?? null,
      },
    })),
  };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Parse and check a value (also untrusted JSON). Polygons are validated and
 * snapped to the grid. Numeric feature ids become strings. A blank name is
 * refused ('invalid-name'), as it is when typed in the editor; names are not
 * trimmed or otherwise changed.
 */
export function fromValue(value: unknown): FromValueResult {
  const fail = (reason: Refusal['reason'], detail: string): Refusal => ({
    ok: false,
    reason,
    detail,
  });
  if (
    !isRecord(value) ||
    value['type'] !== 'FeatureCollection' ||
    !Array.isArray(value['features'])
  ) {
    return fail('value-invalid', 'expected a GeoJSON FeatureCollection');
  }
  const parcels: Parcel[] = [];
  for (const [i, f] of (value['features'] as unknown[]).entries()) {
    if (!isRecord(f) || f['type'] !== 'Feature')
      return fail('value-invalid', `feature ${i} is not a Feature`);
    // RFC 7946 allows string or number ids; the editor keeps ids as strings.
    // A number becomes its JavaScript string form (1 -> "1"), so onChange
    // reports "1" and the host's value with 1 still matches the document.
    const rawId = f['id'];
    const id = typeof rawId === 'number' && Number.isFinite(rawId) ? String(rawId) : rawId;
    if (typeof id !== 'string' || id === '')
      return fail('value-invalid', `feature ${i}: id must be a non-empty string or a number`);
    const props = f['properties'];
    if (!isRecord(props)) return fail('value-invalid', `feature ${id}: properties missing`);
    const { name, description, parentId, declaredAreaMm2 } = props;
    if (typeof name !== 'string' || typeof description !== 'string') {
      return fail('value-invalid', `feature ${id}: name and description must be strings`);
    }
    if (parentId !== null && parentId !== undefined && typeof parentId !== 'string') {
      return fail('value-invalid', `feature ${id}: parentId must be a string or null`);
    }
    if (
      declaredAreaMm2 !== null &&
      declaredAreaMm2 !== undefined &&
      typeof declaredAreaMm2 !== 'number'
    ) {
      return fail(
        'invalid-declared-area',
        `feature ${id}: declaredAreaMm2 must be a number or null`,
      );
    }
    const geometry = fromGeoJson(f['geometry']);
    if (!geometry.ok) return fail(geometry.reason, `feature ${id}: ${geometry.detail}`);
    parcels.push({
      id,
      name,
      description,
      polygon: geometry.polygon,
      ...(typeof parentId === 'string' ? { parentId } : {}),
      ...(typeof declaredAreaMm2 === 'number' ? { declaredAreaMm2 } : {}),
    });
  }
  const doc: EditorDocument = { parcels };
  const bad = checkDocument(doc);
  return bad ?? { ok: true, document: doc };
}
