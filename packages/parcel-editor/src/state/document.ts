/** Checks for a whole document, used when one comes from outside (load, value). */
import { area2, overlaps, validate } from '@kristofsbe/parcel-geom';
import { MIN_AREA_MM2, samePolygon } from './geometry.ts';
import type { EditorDocument, Refusal } from './types.ts';

export const EMPTY_DOCUMENT: EditorDocument = Object.freeze({ parcels: Object.freeze([]) });

/** Undefined when the document holds unique ids, non-blank names, valid polygons, no overlaps and no parcel below the minimum area. */
export function checkDocument(doc: EditorDocument): Refusal | undefined {
  const fail = (reason: Refusal['reason'], detail: string): Refusal => ({
    ok: false,
    reason,
    detail,
  });
  if (typeof doc !== 'object' || doc === null || !Array.isArray(doc.parcels)) {
    return fail('value-invalid', 'doc.parcels must be an array');
  }
  const ids = new Set<string>();
  const min2 = 2n * BigInt(MIN_AREA_MM2);
  for (const [i, p] of doc.parcels.entries()) {
    if (typeof p.id !== 'string' || p.id === '')
      return fail('value-invalid', `parcel ${i}: id must be a non-empty string`);
    if (ids.has(p.id)) return fail('duplicate-parcel-id', `id ${p.id} occurs twice`);
    ids.add(p.id);
    if (typeof p.name !== 'string' || typeof p.description !== 'string') {
      return fail('value-invalid', `parcel ${p.id}: name and description must be strings`);
    }
    if (p.name.trim() === '') return fail('invalid-name', `parcel ${p.id}: the name is empty`);
    if (p.parentId !== undefined && typeof p.parentId !== 'string') {
      return fail('value-invalid', `parcel ${p.id}: parentId must be a string`);
    }
    if (
      p.declaredAreaMm2 !== undefined &&
      !(Number.isSafeInteger(p.declaredAreaMm2) && p.declaredAreaMm2 > 0)
    ) {
      return fail(
        'invalid-declared-area',
        `parcel ${p.id}: declared area must be a positive whole number of mm²`,
      );
    }
    const ring: unknown = (p.polygon as { ring?: unknown } | undefined)?.ring;
    if (!Array.isArray(ring)) return fail('value-invalid', `parcel ${p.id}: polygon has no ring`);
    const v = validate(ring as (readonly number[])[]);
    if (!v.ok) return fail(v.reason, `parcel ${p.id}: ${v.detail}`);
    if (!samePolygon(v.polygon, p.polygon)) {
      return fail('value-invalid', `parcel ${p.id}: polygon is not in canonical form`);
    }
    if (area2(p.polygon) < min2)
      return fail('below-minimum-area', `parcel ${p.id} is below the minimum area`);
  }
  const clash = overlaps(doc.parcels.map((p) => p.polygon))[0];
  if (clash !== undefined) {
    const [i, j] = clash;
    return fail('set-overlap', `parcels ${doc.parcels[i]?.id} and ${doc.parcels[j]?.id} overlap`);
  }
  return undefined;
}

/** Same parcels in the same order with the same data and rings. */
export function documentsEqual(a: EditorDocument, b: EditorDocument): boolean {
  if (a === b) return true;
  if (a.parcels.length !== b.parcels.length) return false;
  return a.parcels.every((p, i) => {
    const q = b.parcels[i];
    return (
      q !== undefined &&
      p.id === q.id &&
      p.name === q.name &&
      p.description === q.description &&
      p.parentId === q.parentId &&
      p.declaredAreaMm2 === q.declaredAreaMm2 &&
      samePolygon(p.polygon, q.polygon)
    );
  });
}
