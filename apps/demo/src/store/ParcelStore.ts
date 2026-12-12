/**
 * Storage port of the demo. The pages talk only to this interface; adapters
 * decide where the parcels live:
 *
 * - `browserStore.ts`: localStorage, used by the live demo (no backend).
 * - `restStore.ts`: parcel-service's REST API (contract v0.4.1).
 *
 * The browser saves a whole set in one write. REST saves can span requests,
 * with each split plan committed atomically on the server.
 * Saves are checked against the revision the page loaded
 * (optimistic concurrency, like `If-Match` on the REST side). Every operation
 * returns a result object; adapters never throw for bad or missing data.
 */
import type { ParcelEditorValueInput } from '@kristofsbe/parcel-editor';
import type { CutLine, ValidPolygon } from '@kristofsbe/parcel-geom';

export interface ParcelSet {
  readonly id: string;
  readonly name: string;
  /** GeoJSON FeatureCollection in WGS84, the editor's value format (ADR-005). */
  readonly value: ParcelEditorValueInput;
  /** Increases by one on every save. */
  readonly revision: number;
  /** ISO 8601 time of the last save. */
  readonly savedAt: string;
}

/** What the list page shows; computed by the adapter. */
export interface ParcelSetSummary {
  readonly id: string;
  readonly name: string;
  readonly parcelCount: number;
  /** Twice the planar area in mm² (EPSG:3812), or null when the stored value is not valid. */
  readonly doubledAreaMm2: bigint | null;
  readonly savedAt: string;
  readonly revision: number;
}

export type StoreErrorCode =
  /** Stored data is not JSON or does not have the expected shape. */
  | 'corrupt'
  /** Stored data has another format version. */
  | 'version-mismatch'
  | 'not-found'
  /** The set was saved elsewhere after `baseRevision`. */
  | 'conflict'
  /** The value is refused by the editor's rules (parcel-geom). */
  | 'invalid-value'
  | 'invalid-name'
  /** Storage is missing or blocked. */
  | 'unavailable'
  /** Storage quota exceeded. */
  | 'full';

export interface StoreError {
  readonly code: StoreErrorCode;
  /** Plain-language message for the page. */
  readonly message: string;
}

export type StoreResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: StoreError };

export interface SplitOperation {
  readonly kind: 'split';
  readonly parentId: string;
  /** Parent shape right before the split, so edits made before splitting are applied first. */
  readonly parentPolygon?: ValidPolygon;
  readonly pieceIds: readonly string[];
  readonly lines: readonly CutLine[];
}

export interface SaveInput {
  readonly id: string;
  readonly name: string;
  readonly value: ParcelEditorValueInput;
  /** The revision the page loaded; a different stored revision is a conflict. */
  readonly baseRevision: number;
  /** Atomic split operations performed in the editor since the last save or load. */
  readonly operations?: readonly SplitOperation[];
}

export interface ParcelStore {
  /** A remote dataset can only be removed from this browser's list. */
  readonly removal?: 'delete' | 'forget';
  /** Whether `save()` persists changes to the set name. Default: true. */
  readonly canRenameSet?: boolean;
  list(): Promise<StoreResult<readonly ParcelSetSummary[]>>;
  load(id: string): Promise<StoreResult<ParcelSet>>;
  create(input: {
    readonly name: string;
    readonly value: ParcelEditorValueInput;
  }): Promise<StoreResult<ParcelSet>>;
  /** Saves the edited set, split pieces included. */
  save(input: SaveInput): Promise<StoreResult<ParcelSet>>;
  remove(id: string): Promise<StoreResult<null>>;
  /** Clears local data for this store (recovery from corrupt data). */
  reset(): Promise<StoreResult<null>>;
}

/** Unsaved editor state, kept locally for reload recovery. */
export interface Draft {
  readonly setId: string;
  readonly baseRevision: number;
  readonly name: string;
  readonly value: ParcelEditorValueInput;
  /** ISO 8601 time the draft was written. */
  readonly writtenAt: string;
}

/** Drafts always stay in the browser, whatever adapter holds the sets. */
export interface DraftStore {
  /** `null` when there is no draft; an unreadable draft is an error, not a crash. */
  loadDraft(setId: string): StoreResult<Draft | null>;
  saveDraft(draft: Draft): StoreResult<null>;
  clearDraft(setId: string): void;
}
