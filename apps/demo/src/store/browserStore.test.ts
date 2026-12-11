import type { ParcelEditorValueInput } from '@kristofsbe/parcel-editor';
import { describe, expect, it } from 'vite-plus/test';
import { createBrowserStore, draftKey, SETS_KEY, type StorageLike } from './browserStore.ts';
import { reviewChanges } from './review.ts';
import { SAMPLE_NAME, sampleValue } from './sample.ts';
import { checkValue } from './value.ts';

class MemoryStorage implements StorageLike {
  readonly items = new Map<string, string>();
  quotaBytes = Number.POSITIVE_INFINITY;
  get length(): number {
    return this.items.size;
  }
  key(index: number): string | null {
    return [...this.items.keys()][index] ?? null;
  }
  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    if (value.length > this.quotaBytes) {
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    }
    this.items.set(key, value);
  }
  removeItem(key: string): void {
    this.items.delete(key);
  }
}

class BlockedStorage implements StorageLike {
  get length(): number {
    throw new DOMException('blocked', 'SecurityError');
  }
  key(): string | null {
    throw new DOMException('blocked', 'SecurityError');
  }
  getItem(): string | null {
    throw new DOMException('blocked', 'SecurityError');
  }
  setItem(): void {
    throw new DOMException('blocked', 'SecurityError');
  }
  removeItem(): void {
    throw new DOMException('blocked', 'SecurityError');
  }
}

const EMPTY: ParcelEditorValueInput = { type: 'FeatureCollection', features: [] };

/** A self-intersecting ring (bow tie) near the sample area, in WGS84. */
const BOW_TIE: ParcelEditorValueInput = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      id: 'bad',
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [4.36, 50.88],
            [4.362, 50.882],
            [4.362, 50.88],
            [4.36, 50.882],
            [4.36, 50.88],
          ],
        ],
      },
      properties: { name: 'Bow tie', description: '', parentId: null, declaredAreaMm2: null },
    },
  ],
};

function setup() {
  const storage = new MemoryStorage();
  let n = 0;
  let t = Date.UTC(2026, 11, 11, 9, 0, 0);
  const store = createBrowserStore({
    storage,
    newId: () => `set-${++n}`,
    now: () => new Date((t += 60_000)),
  });
  return { storage, store };
}

describe('sample set', () => {
  it('is valid and has five fields with 7.04 ha in total', () => {
    const check = checkValue(sampleValue());
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    expect(check.parcelCount).toBe(5);
    // 70,400 m² exactly: the corners are whole metres.
    expect(check.doubledAreaMm2).toBe(2n * 70_400n * 1_000_000n);
  });
});

describe('browser store', () => {
  it('round-trips a set through storage, value unchanged', async () => {
    const { storage, store } = setup();
    const value = sampleValue();
    const created = await store.create({ name: SAMPLE_NAME, value });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.value).toMatchObject({ id: 'set-1', name: SAMPLE_NAME, revision: 1 });

    // A second store on the same storage reads the same data (a page reload).
    const reloaded = createBrowserStore({ storage });
    const loaded = await reloaded.load('set-1');
    expect(loaded.ok && loaded.value.value).toEqual(value);
    const list = await reloaded.list();
    expect(list.ok && list.value).toEqual([
      {
        id: 'set-1',
        name: SAMPLE_NAME,
        parcelCount: 5,
        doubledAreaMm2: 2n * 70_400n * 1_000_000n,
        savedAt: created.value.savedAt,
        revision: 1,
      },
    ]);
  });

  it('saves the whole set in one write and bumps the revision', async () => {
    const { storage, store } = setup();
    const created = await store.create({ name: SAMPLE_NAME, value: sampleValue() });
    if (!created.ok) throw new Error('create failed');
    const writes: string[] = [];
    const setItem = storage.setItem.bind(storage);
    storage.setItem = (key, value) => {
      writes.push(key);
      setItem(key, value);
    };
    const fewer = { ...sampleValue(), features: sampleValue().features.slice(0, 2) };
    const saved = await store.save({ id: 'set-1', name: 'Renamed', value: fewer, baseRevision: 1 });
    expect(saved.ok && saved.value).toMatchObject({ name: 'Renamed', revision: 2 });
    expect(writes).toEqual([SETS_KEY]);
    const list = await store.list();
    expect(list.ok && list.value[0]?.parcelCount).toBe(2);
  });

  it('refuses a save from a stale revision (another tab saved first)', async () => {
    const { store } = setup();
    await store.create({ name: 'A', value: EMPTY });
    await store.save({ id: 'set-1', name: 'B', value: EMPTY, baseRevision: 1 });
    const stale = await store.save({ id: 'set-1', name: 'C', value: EMPTY, baseRevision: 1 });
    expect(!stale.ok && stale.error.code).toBe('conflict');
    const loaded = await store.load('set-1');
    expect(loaded.ok && loaded.value.name).toBe('B');
  });

  it('refuses invalid values and blank names, and writes nothing', async () => {
    const { storage, store } = setup();
    const bad = await store.create({ name: 'Bad', value: BOW_TIE });
    expect(!bad.ok && bad.error).toEqual({
      code: 'invalid-value',
      message: expect.stringContaining('The parcels are not valid:'),
    });
    const blank = await store.create({ name: '  ', value: EMPTY });
    expect(!blank.ok && blank.error.code).toBe('invalid-name');
    expect(storage.items.size).toBe(0);
  });

  it('lists a stored invalid value without an area instead of failing', async () => {
    const { storage, store } = setup();
    storage.setItem(
      SETS_KEY,
      JSON.stringify({
        format: 'parcel-editor-demo-sets',
        version: 1,
        sets: [
          { id: 'x', name: 'Bad', revision: 1, savedAt: '2026-12-11T09:00:00Z', value: BOW_TIE },
        ],
      }),
    );
    const list = await store.list();
    expect(list.ok && list.value[0]).toMatchObject({
      id: 'x',
      parcelCount: 1,
      doubledAreaMm2: null,
    });
    const loaded = await store.load('x');
    expect(loaded.ok).toBe(true);
    const save = await store.save({ id: 'x', name: 'Bad', value: BOW_TIE, baseRevision: 1 });
    expect(!save.ok && save.error.code).toBe('invalid-value');
  });

  it.each([
    ['not JSON', '{"format": "parcel-editor-demo-sets", '],
    ['JSON of another shape', '[1, 2, 3]'],
    [
      'a set without a value',
      '{"format":"parcel-editor-demo-sets","version":1,"sets":[{"id":"a","name":"A","revision":1,"savedAt":"x"}]}',
    ],
    [
      'duplicate ids',
      JSON.stringify({
        format: 'parcel-editor-demo-sets',
        version: 1,
        sets: [
          { id: 'a', name: 'A', revision: 1, savedAt: 'x', value: EMPTY },
          { id: 'a', name: 'B', revision: 1, savedAt: 'x', value: EMPTY },
        ],
      }),
    ],
  ])('reports corrupt data (%s) and does not overwrite it', async (_, text) => {
    const { storage, store } = setup();
    storage.setItem(SETS_KEY, text);
    const list = await store.list();
    expect(!list.ok && list.error).toEqual({
      code: 'corrupt',
      message: 'The saved data in this browser cannot be read.',
    });
    const created = await store.create({ name: 'New', value: EMPTY });
    expect(!created.ok && created.error.code).toBe('corrupt');
    expect(storage.getItem(SETS_KEY)).toBe(text);
  });

  it('reports a version mismatch and leaves the data alone', async () => {
    const { storage, store } = setup();
    const text = JSON.stringify({ format: 'parcel-editor-demo-sets', version: 2, sets: [] });
    storage.setItem(SETS_KEY, text);
    const list = await store.list();
    expect(!list.ok && list.error).toEqual({
      code: 'version-mismatch',
      message: 'The saved data was written by another version of this demo (format 2).',
    });
    const load = await store.load('a');
    expect(!load.ok && load.error.code).toBe('version-mismatch');
    expect(storage.getItem(SETS_KEY)).toBe(text);
  });

  it('reset deletes only the demo keys', async () => {
    const { storage, store } = setup();
    storage.setItem(SETS_KEY, 'garbage');
    storage.setItem(draftKey('a'), 'garbage');
    storage.setItem('other-app', 'keep');
    expect((await store.reset()).ok).toBe(true);
    expect([...storage.items.keys()]).toEqual(['other-app']);
    const list = await store.list();
    expect(list.ok && list.value).toEqual([]);
  });

  it('reports missing sets, full storage and blocked storage as errors', async () => {
    const { storage, store } = setup();
    const missing = await store.load('nope');
    expect(!missing.ok && missing.error.code).toBe('not-found');
    storage.quotaBytes = 10;
    const full = await store.create({ name: 'Big', value: sampleValue() });
    expect(!full.ok && full.error.code).toBe('full');

    const blocked = createBrowserStore({ storage: new BlockedStorage() });
    const list = await blocked.list();
    expect(!list.ok && list.error.code).toBe('unavailable');
    expect((await blocked.reset()).ok).toBe(false);
    expect(blocked.loadDraft('a').ok).toBe(false);
    blocked.clearDraft('a');

    const none = createBrowserStore({ storage: null });
    expect(!(await none.list()).ok).toBe(true);
  });

  it('removes a set and its draft', async () => {
    const { store } = setup();
    await store.create({ name: 'A', value: EMPTY });
    store.saveDraft({ setId: 'set-1', baseRevision: 1, name: 'A2', value: EMPTY, writtenAt: 'x' });
    expect((await store.remove('set-1')).ok).toBe(true);
    expect(store.loadDraft('set-1')).toEqual({ ok: true, value: null });
    expect(!(await store.remove('set-1')).ok).toBe(true);
  });
});

describe('drafts', () => {
  it('round-trip, and clear', () => {
    const { store } = setup();
    const draft = {
      setId: 'set-1',
      baseRevision: 3,
      name: 'Draft name',
      value: sampleValue(),
      writtenAt: '2026-12-11T10:00:00.000Z',
    };
    expect(store.saveDraft(draft).ok).toBe(true);
    expect(store.loadDraft('set-1')).toEqual({ ok: true, value: draft });
    expect(store.loadDraft('set-2')).toEqual({ ok: true, value: null });
    store.clearDraft('set-1');
    expect(store.loadDraft('set-1')).toEqual({ ok: true, value: null });
  });

  it.each([
    ['not JSON', '{'],
    [
      'another format version',
      JSON.stringify({ format: 'parcel-editor-demo-draft', version: 9, draft: {} }),
    ],
    [
      'a draft for another set',
      JSON.stringify({
        format: 'parcel-editor-demo-draft',
        version: 1,
        draft: {
          setId: 'other',
          baseRevision: 1,
          name: 'x',
          writtenAt: 'x',
          value: EMPTY,
        },
      }),
    ],
  ])('report an unreadable draft (%s) as an error', (_, text) => {
    const { storage, store } = setup();
    storage.setItem(draftKey('set-1'), text);
    const result = store.loadDraft('set-1');
    expect(!result.ok && result.error.message).toBe(
      'Unsaved changes for this set could not be read and were ignored.',
    );
  });
});

describe('review', () => {
  it('lists added, removed and changed parcels by id', () => {
    const before = checkValue(sampleValue());
    const features = sampleValue().features;
    const renamed = features.map((f) =>
      f.id === 'sample-west' ? { ...f, properties: { ...f.properties, name: 'West grass' } } : f,
    );
    const after = checkValue({ type: 'FeatureCollection', features: renamed.slice(1) });
    if (!before.ok || !after.ok) throw new Error('sample invalid');
    const changes = reviewChanges(after.document.parcels, before.document.parcels);
    expect(changes.added).toEqual([]);
    expect(changes.removed.map((p) => p.id)).toEqual(['sample-north']);
    expect(changes.changed.map((p) => p.name)).toEqual(['West grass']);
  });
});
