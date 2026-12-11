/**
 * Checks a stored or edited value with the editor's own rules (parcel-geom
 * through `fromValue`) and measures it. Used by the store before every write
 * and by the pages to explain why saving is blocked.
 */
import {
  formatArea,
  fromValue,
  REASON_TEXT,
  type EditorDocument,
  type ParcelEditorValueInput,
} from '@kristofsbe/parcel-editor';
import { area2 } from '@kristofsbe/parcel-geom';

export type ValueCheck =
  | {
      readonly ok: true;
      readonly document: EditorDocument;
      readonly parcelCount: number;
      /** Twice the planar area in mm², summed over all parcels. */
      readonly doubledAreaMm2: bigint;
    }
  | { readonly ok: false; readonly reason: string };

export function checkValue(value: unknown): ValueCheck {
  const parsed = fromValue(value);
  if (!parsed.ok) return { ok: false, reason: REASON_TEXT[parsed.reason] };
  const parcels = parsed.document.parcels;
  return {
    ok: true,
    document: parsed.document,
    parcelCount: parcels.length,
    doubledAreaMm2: parcels.reduce((sum, p) => sum + area2(p.polygon), 0n),
  };
}

/** Number of features, also for a value that does not pass `checkValue`. */
export function featureCount(value: ParcelEditorValueInput): number {
  return Array.isArray(value.features) ? value.features.length : 0;
}

export { formatArea };
