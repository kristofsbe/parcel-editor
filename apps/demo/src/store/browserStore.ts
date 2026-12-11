/**
 * localStorage adapter of the ParcelStore port.
 *
 * All sets live under one versioned key, so every save (a split plan
 * included) is a single `setItem`: it either happens completely or not at
 * all. Drafts for reload recovery use one key per set. Stored data is
 * untrusted: anything unreadable is reported as an error, never thrown.
 */
import type { ParcelEditorValueInput } from '@kristofsbe/parcel-editor';
import { TEXT } from '../text.ts';
import type {
  DraftStore,
  ParcelSet,
  ParcelSetSummary,
  ParcelStore,
  SaveInput,
  StoreError,
  StoreErrorCode,
  StoreResult,
} from './ParcelStore.ts';
import { checkValue, featureCount } from './value.ts';

export const FORMAT_VERSION = 1;
export const KEY_PREFIX = 'parcel-editor-demo/';
export const SETS_KEY = `${KEY_PREFIX}v${FORMAT_VERSION}/sets`;
export const draftKey = (setId: string): string =>
  `${KEY_PREFIX}v${FORMAT_VERSION}/draft/${encodeURIComponent(setId)}`;

const SETS_FORMAT = 'parcel-editor-demo-sets';
const DRAFT_FORMAT = 'parcel-editor-demo-draft';

/** The part of the Web Storage API the adapter uses. */
export interface StorageLike {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface BrowserStoreOptions {
  /** `null` when the browser offers no storage (blocked or missing). */
  readonly storage: StorageLike | null;
  readonly now?: () => Date;
  readonly newId?: () => string;
}

interface SetsDocument {
  readonly format: typeof SETS_FORMAT;
  readonly version: typeof FORMAT_VERSION;
  readonly sets: readonly ParcelSet[];
}

const ok = <T>(value: T): StoreResult<T> => ({ ok: true, value });
const fail = <T>(code: StoreErrorCode, message: string): StoreResult<T> => ({
  ok: false,
  error: { code, message },
});

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isValueShape(v: unknown): v is ParcelEditorValueInput {
  return isRecord(v) && v['type'] === 'FeatureCollection' && Array.isArray(v['features']);
}

function isParcelSet(v: unknown): v is ParcelSet {
  return (
    isRecord(v) &&
    typeof v['id'] === 'string' &&
    v['id'] !== '' &&
    typeof v['name'] === 'string' &&
    Number.isSafeInteger(v['revision']) &&
    (v['revision'] as number) >= 1 &&
    typeof v['savedAt'] === 'string' &&
    isValueShape(v['value'])
  );
}

function parseJson(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false };
  }
}

function describeVersion(v: unknown): string {
  return typeof v === 'number' || typeof v === 'string' ? String(v) : 'unknown';
}

function defaultId(): string {
  return `set-${globalThis.crypto.randomUUID().slice(0, 8)}`;
}

export function createBrowserStore(options: BrowserStoreOptions): ParcelStore & DraftStore {
  const { storage } = options;
  const now = options.now ?? (() => new Date());
  const newId = options.newId ?? defaultId;

  function read(key: string): StoreResult<string | null> {
    if (storage === null) return fail('unavailable', TEXT.storage.unavailable);
    try {
      return ok(storage.getItem(key));
    } catch {
      return fail('unavailable', TEXT.storage.unavailable);
    }
  }

  function write(key: string, text: string): StoreResult<null> {
    if (storage === null) return fail('unavailable', TEXT.storage.unavailable);
    try {
      storage.setItem(key, text);
      return ok(null);
    } catch (error) {
      const quota = error instanceof Error && /quota/i.test(`${error.name} ${error.message}`);
      return quota
        ? fail('full', TEXT.storage.full)
        : fail('unavailable', TEXT.storage.unavailable);
    }
  }

  function readSets(): StoreResult<readonly ParcelSet[]> {
    const raw = read(SETS_KEY);
    if (!raw.ok) return raw;
    if (raw.value === null) return ok([]);
    const parsed = parseJson(raw.value);
    if (!parsed.ok || !isRecord(parsed.value) || parsed.value['format'] !== SETS_FORMAT) {
      return fail('corrupt', TEXT.storage.corrupt);
    }
    const doc = parsed.value;
    if (doc['version'] !== FORMAT_VERSION) {
      return fail(
        'version-mismatch',
        TEXT.storage.versionMismatch(describeVersion(doc['version'])),
      );
    }
    const sets = doc['sets'];
    if (!Array.isArray(sets) || !sets.every(isParcelSet)) {
      return fail('corrupt', TEXT.storage.corrupt);
    }
    const ids = new Set(sets.map((s) => s.id));
    if (ids.size !== sets.length) return fail('corrupt', TEXT.storage.corrupt);
    return ok(sets);
  }

  function writeSets(sets: readonly ParcelSet[]): StoreResult<null> {
    const doc: SetsDocument = { format: SETS_FORMAT, version: FORMAT_VERSION, sets };
    return write(SETS_KEY, JSON.stringify(doc));
  }

  function checkInput(name: string, value: ParcelEditorValueInput): StoreError | null {
    if (name.trim() === '') return { code: 'invalid-name', message: TEXT.edit.nameMissing };
    const check = checkValue(value);
    if (!check.ok) {
      return { code: 'invalid-value', message: TEXT.storage.invalidValue(check.reason) };
    }
    return null;
  }

  function summary(set: ParcelSet): ParcelSetSummary {
    const check = checkValue(set.value);
    return {
      id: set.id,
      name: set.name,
      parcelCount: check.ok ? check.parcelCount : featureCount(set.value),
      doubledAreaMm2: check.ok ? check.doubledAreaMm2 : null,
      savedAt: set.savedAt,
      revision: set.revision,
    };
  }

  const store: ParcelStore & DraftStore = {
    async list() {
      const sets = readSets();
      return sets.ok ? ok(sets.value.map(summary)) : sets;
    },

    async load(id) {
      const sets = readSets();
      if (!sets.ok) return sets;
      const set = sets.value.find((s) => s.id === id);
      return set === undefined ? fail('not-found', TEXT.storage.notFound) : ok(set);
    },

    async create({ name, value }) {
      const bad = checkInput(name, value);
      if (bad !== null) return { ok: false, error: bad };
      const sets = readSets();
      if (!sets.ok) return sets;
      let id = newId();
      while (sets.value.some((s) => s.id === id)) id = newId();
      const set: ParcelSet = { id, name, value, revision: 1, savedAt: now().toISOString() };
      const written = writeSets([...sets.value, set]);
      return written.ok ? ok(set) : written;
    },

    async save({ id, name, value, baseRevision }: SaveInput) {
      const bad = checkInput(name, value);
      if (bad !== null) return { ok: false, error: bad };
      const sets = readSets();
      if (!sets.ok) return sets;
      const current = sets.value.find((s) => s.id === id);
      if (current === undefined) return fail('not-found', TEXT.storage.notFound);
      if (current.revision !== baseRevision) return fail('conflict', TEXT.storage.conflict);
      const set: ParcelSet = {
        id,
        name,
        value,
        revision: current.revision + 1,
        savedAt: now().toISOString(),
      };
      const written = writeSets(sets.value.map((s) => (s.id === id ? set : s)));
      return written.ok ? ok(set) : written;
    },

    async remove(id) {
      const sets = readSets();
      if (!sets.ok) return sets;
      if (!sets.value.some((s) => s.id === id)) return fail('not-found', TEXT.storage.notFound);
      const written = writeSets(sets.value.filter((s) => s.id !== id));
      if (written.ok) store.clearDraft(id);
      return written;
    },

    async reset() {
      if (storage === null) return fail('unavailable', TEXT.storage.unavailable);
      try {
        const keys: string[] = [];
        for (let i = 0; i < storage.length; i++) {
          const key = storage.key(i);
          if (key?.startsWith(KEY_PREFIX) === true) keys.push(key);
        }
        for (const key of keys) storage.removeItem(key);
        return ok(null);
      } catch {
        return fail('unavailable', TEXT.storage.unavailable);
      }
    },

    loadDraft(setId) {
      const raw = read(draftKey(setId));
      if (!raw.ok) return raw;
      if (raw.value === null) return ok(null);
      const parsed = parseJson(raw.value);
      if (!parsed.ok || !isRecord(parsed.value)) return fail('corrupt', TEXT.edit.draftUnreadable);
      const doc = parsed.value;
      if (doc['format'] !== DRAFT_FORMAT || doc['version'] !== FORMAT_VERSION) {
        return fail(
          doc['format'] === DRAFT_FORMAT ? 'version-mismatch' : 'corrupt',
          TEXT.edit.draftUnreadable,
        );
      }
      const draft = doc['draft'];
      if (
        !isRecord(draft) ||
        draft['setId'] !== setId ||
        !Number.isSafeInteger(draft['baseRevision']) ||
        typeof draft['name'] !== 'string' ||
        typeof draft['writtenAt'] !== 'string' ||
        !isValueShape(draft['value'])
      ) {
        return fail('corrupt', TEXT.edit.draftUnreadable);
      }
      return ok({
        setId,
        baseRevision: draft['baseRevision'] as number,
        name: draft['name'],
        writtenAt: draft['writtenAt'],
        value: draft['value'],
      });
    },

    saveDraft(draft) {
      return write(
        draftKey(draft.setId),
        JSON.stringify({ format: DRAFT_FORMAT, version: FORMAT_VERSION, draft }),
      );
    },

    clearDraft(setId) {
      try {
        storage?.removeItem(draftKey(setId));
      } catch {
        // Storage blocked: there is no draft to clear.
      }
    },
  };
  return store;
}

/** The browser's `window.localStorage`, or `null` when missing or blocked. */
export function browserStorage(): StorageLike | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** The adapter on `window.localStorage`; call in the browser only. */
export function browserStore(): ParcelStore & DraftStore {
  return createBrowserStore({ storage: browserStorage() });
}
