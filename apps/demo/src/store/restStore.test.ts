import type { ParcelEditorValueInput } from '@kristofsbe/parcel-editor';
import {
  fromGeoJson,
  fromGrid,
  splitPlanInSet,
  toGeoJson,
  toGrid,
  validate,
  type CutLine,
  type GeoJsonPolygon,
  type GridPoint,
  type ValidPolygon,
} from '@kristofsbe/parcel-geom';
import { describe, expect, it } from 'vite-plus/test';
import type { StorageLike } from './browserStore.ts';
import type { SplitOperation } from './ParcelStore.ts';
import { createRestStore, REST_INDEX_KEY, type ServiceRules } from './restStore.ts';
import { SAMPLE_ORIGIN_MM } from './sample.ts';

class MemoryStorage implements StorageLike {
  readonly items = new Map<string, string>();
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
    this.items.set(key, value);
  }
  removeItem(key: string): void {
    this.items.delete(key);
  }
}

/** Build a grid point in EPSG:3812 mm relative to the sample origin (metres). */
function m(x: number, y: number): GridPoint {
  return [SAMPLE_ORIGIN_MM[0] + Math.round(x * 1000), SAMPLE_ORIGIN_MM[1] + Math.round(y * 1000)];
}

/** Valid rectangle polygon relative to sample origin (metres). */
function rect(x1: number, y1: number, x2: number, y2: number): ValidPolygon {
  const r = validate([m(x1, y1), m(x2, y1), m(x2, y2), m(x1, y2)]);
  if (!r.ok) throw new Error(`invalid rect: ${r.reason}`);
  return r.polygon;
}

interface RecordedRequest {
  readonly method: string;
  readonly path: string;
  readonly headers: Record<string, string>;
  readonly body: unknown;
}

interface MockParcel {
  id: string;
  datasetId: string;
  name: string;
  description: string | null;
  declaredAreaM2: number | null;
  areaM2: number;
  version: number;
  status: 'active' | 'retired';
  parentId: string | null;
  childIds: string[];
  geometry: GeoJsonPolygon;
  polygon: ValidPolygon;
  createdAt: string;
  updatedAt: string;
}

interface MockDataset {
  id: string;
  name: string;
  createdAt: string;
  parcels: Map<string, MockParcel>;
}

const RULES_FIXTURE: ServiceRules = {
  fixturesVersion: '0.2.0',
  grid: { crs: 'EPSG:3812', resolutionM: 0.001 },
  areaCrs: 'EPSG:3812',
  minAreaM2: 1,
  maxVertices: 10_000,
  extent: { minX: 500_000, minY: 500_000, maxX: 800_000, maxY: 800_000 },
};

function jsonResponse(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response {
  if (status === 204) return new Response(null, { status, headers });
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

function problemResponse(status: number, problem: Record<string, unknown>): Response {
  return new Response(JSON.stringify({ status, ...problem }), {
    status,
    headers: { 'Content-Type': 'application/problem+json' },
  });
}

function toServerFeature(p: MockParcel) {
  return {
    type: 'Feature' as const,
    id: p.id,
    geometry: p.geometry,
    properties: {
      datasetId: p.datasetId,
      name: p.name,
      description: p.description,
      declaredAreaM2: p.declaredAreaM2,
      areaM2: p.areaM2,
      version: p.version,
      status: p.status,
      parentId: p.parentId,
      childIds: p.childIds,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
    },
  };
}

/**
 * In-memory fake of parcel-service contract v0.4.1 for unit tests.
 * Uses real parcel-geom splitPlanInSet for splits so canonical polygons match.
 */
function createFakeService(options?: { readonly reverseSplitPieces?: boolean }) {
  const datasets = new Map<string, MockDataset>();
  const requests: RecordedRequest[] = [];
  let seq = 0;
  let tick = Date.UTC(2026, 11, 11, 10, 0, 0);
  const nextTime = () => new Date((tick += 1000)).toISOString();
  const nextUuid = (prefix: string) =>
    `${prefix}-0000-4000-8000-${String(++seq).padStart(12, '0')}`;

  const fetchMock: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
    );
    const method = (init?.method ?? 'GET').toUpperCase();
    const hdrs: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => {
      hdrs[k.toLowerCase()] = v;
    });
    const rawBody = typeof init?.body === 'string' ? init.body : undefined;
    const body: unknown = rawBody !== undefined ? (JSON.parse(rawBody) as unknown) : undefined;
    requests.push({ method, path: `${url.pathname}${url.search}`, headers: hdrs, body });

    if (method === 'GET' && url.pathname === '/rules') {
      return jsonResponse(200, RULES_FIXTURE);
    }

    if (method === 'POST' && url.pathname === '/datasets') {
      const payload = body as { name?: string };
      const id = nextUuid('11111111');
      const createdAt = nextTime();
      const ds: MockDataset = {
        id,
        name: payload.name ?? '',
        createdAt,
        parcels: new Map(),
      };
      datasets.set(id, ds);
      return jsonResponse(
        201,
        { id: ds.id, name: ds.name, createdAt: ds.createdAt },
        { Location: `/datasets/${ds.id}` },
      );
    }

    const dsMatch = /^\/datasets\/([^/]+)$/.exec(url.pathname);
    if (dsMatch && method === 'GET') {
      const ds = datasets.get(decodeURIComponent(dsMatch[1]!));
      if (!ds) {
        return problemResponse(404, {
          type: 'urn:parcel-service:problem:not-found',
          title: 'Not Found',
          detail: 'Dataset not found.',
        });
      }
      return jsonResponse(200, { id: ds.id, name: ds.name, createdAt: ds.createdAt });
    }

    const listMatch = /^\/datasets\/([^/]+)\/parcels$/.exec(url.pathname);
    if (listMatch) {
      const ds = datasets.get(decodeURIComponent(listMatch[1]!));
      if (!ds) {
        return problemResponse(404, {
          type: 'urn:parcel-service:problem:not-found',
          title: 'Not Found',
          detail: 'Dataset not found.',
        });
      }
      if (method === 'GET') {
        const status = url.searchParams.get('status') ?? 'active';
        const features = [...ds.parcels.values()]
          .filter((p) => status === 'all' || p.status === 'active')
          .map(toServerFeature);
        return jsonResponse(
          200,
          { type: 'FeatureCollection', features },
          { 'Content-Type': 'application/geo+json' },
        );
      }
      if (method === 'POST') {
        const inputFeature = body as {
          geometry: GeoJsonPolygon;
          properties: { name: string; description: string | null; declaredAreaM2: number | null };
        };
        const parsed = fromGeoJson(inputFeature.geometry);
        if (!parsed.ok) {
          return problemResponse(422, {
            type: 'urn:parcel-service:problem:invalid-geometry',
            title: 'Invalid geometry',
            reasons: [{ code: parsed.reason, message: parsed.detail }],
          });
        }
        const id = nextUuid('22222222');
        const ts = nextTime();
        const parcel: MockParcel = {
          id,
          datasetId: ds.id,
          name: inputFeature.properties.name,
          description: inputFeature.properties.description,
          declaredAreaM2: inputFeature.properties.declaredAreaM2,
          areaM2: 1000,
          version: 1,
          status: 'active',
          parentId: null,
          childIds: [],
          geometry: toGeoJson(parsed.polygon),
          polygon: parsed.polygon,
          createdAt: ts,
          updatedAt: ts,
        };
        ds.parcels.set(id, parcel);
        return jsonResponse(201, toServerFeature(parcel), {
          'Content-Type': 'application/geo+json',
          ETag: `"${parcel.version}"`,
          Location: `/datasets/${ds.id}/parcels/${id}`,
        });
      }
    }

    const splitMatch = /^\/datasets\/([^/]+)\/parcels\/([^/]+)\/split$/.exec(url.pathname);
    if (splitMatch && method === 'POST') {
      const ds = datasets.get(decodeURIComponent(splitMatch[1]!));
      const parcel = ds?.parcels.get(decodeURIComponent(splitMatch[2]!));
      if (!ds || !parcel) {
        return problemResponse(404, {
          type: 'urn:parcel-service:problem:not-found',
          title: 'Not Found',
        });
      }
      const ifMatch = hdrs['if-match'];
      if (!ifMatch) {
        return problemResponse(428, {
          type: 'urn:parcel-service:problem:precondition-required',
          title: 'Precondition Required',
        });
      }
      if (ifMatch !== `"${parcel.version}"`) {
        return problemResponse(412, {
          type: 'urn:parcel-service:problem:stale',
          title: 'Precondition Failed',
          detail: 'Parcel has a newer version.',
          currentVersion: parcel.version,
        });
      }
      const splitBody = body as {
        lines: { type: 'LineString'; coordinates: [number, number][] }[];
      };
      const lines: CutLine[] = splitBody.lines.map((l) =>
        l.coordinates.map((pt) => {
          const gp = toGrid(pt);
          if (!gp) throw new Error('point out of grid');
          return gp;
        }),
      );
      const active = [...ds.parcels.values()].filter((p) => p.status === 'active');
      const res = splitPlanInSet(
        active.map((p) => ({ id: p.id, polygon: p.polygon })),
        parcel.id,
        lines,
        { minAreaMm2: 1_000_000 },
      );
      if (!res.ok) {
        return problemResponse(422, {
          type: 'urn:parcel-service:problem:invalid-split',
          title: 'Invalid split',
          reasons: [{ code: res.reason, message: res.detail }],
        });
      }
      const ts = nextTime();
      const orderedPolys = options?.reverseSplitPieces ? [...res.pieces].reverse() : res.pieces;
      const pieces: MockParcel[] = orderedPolys.map((poly, idx) => {
        const pieceId = nextUuid('33333333');
        const piece: MockParcel = {
          id: pieceId,
          datasetId: ds.id,
          name: `${parcel.name} ${idx + 1}`,
          description: null,
          declaredAreaM2: null,
          areaM2: 500,
          version: 1,
          status: 'active',
          parentId: parcel.id,
          childIds: [],
          geometry: toGeoJson(poly),
          polygon: poly,
          createdAt: ts,
          updatedAt: ts,
        };
        ds.parcels.set(pieceId, piece);
        return piece;
      });
      parcel.status = 'retired';
      parcel.version += 1;
      parcel.childIds = pieces.map((p) => p.id);
      parcel.updatedAt = ts;

      const updatedNeighbours: MockParcel[] = [];
      for (const changedId of res.changed) {
        const n = ds.parcels.get(changedId);
        const updatedPoly = res.neighbours.find((x) => x.id === changedId)?.polygon;
        if (n && updatedPoly) {
          n.polygon = updatedPoly;
          n.geometry = toGeoJson(updatedPoly);
          n.version += 1;
          n.updatedAt = ts;
          updatedNeighbours.push(n);
        }
      }

      return jsonResponse(201, {
        parent: toServerFeature(parcel),
        pieces: pieces.map(toServerFeature),
        updatedNeighbours: updatedNeighbours.map(toServerFeature),
      });
    }

    const parcelMatch = /^\/datasets\/([^/]+)\/parcels\/([^/]+)$/.exec(url.pathname);
    if (parcelMatch) {
      const ds = datasets.get(decodeURIComponent(parcelMatch[1]!));
      const parcel = ds?.parcels.get(decodeURIComponent(parcelMatch[2]!));
      if (!ds || !parcel) {
        return problemResponse(404, {
          type: 'urn:parcel-service:problem:not-found',
          title: 'Not Found',
        });
      }
      const ifMatch = hdrs['if-match'];
      if (method === 'PUT' || method === 'DELETE') {
        if (!ifMatch) {
          return problemResponse(428, {
            type: 'urn:parcel-service:problem:precondition-required',
            title: 'Precondition Required',
          });
        }
        if (ifMatch !== `"${parcel.version}"`) {
          return problemResponse(412, {
            type: 'urn:parcel-service:problem:stale',
            title: 'Precondition Failed',
            detail: 'Parcel was changed by another writer.',
            currentVersion: parcel.version,
          });
        }
      }
      if (method === 'PUT') {
        if (parcel.status === 'retired') {
          return problemResponse(409, {
            type: 'urn:parcel-service:problem:retired',
            title: 'Conflict',
            detail: 'Retired parcels cannot be edited.',
          });
        }
        const inputFeature = body as {
          geometry: GeoJsonPolygon;
          properties: { name: string; description: string | null; declaredAreaM2: number | null };
        };
        const parsed = fromGeoJson(inputFeature.geometry);
        if (!parsed.ok) {
          return problemResponse(422, {
            type: 'urn:parcel-service:problem:invalid-geometry',
            title: 'Invalid geometry',
            reasons: [{ code: parsed.reason, message: parsed.detail }],
          });
        }
        parcel.name = inputFeature.properties.name;
        parcel.description = inputFeature.properties.description;
        parcel.declaredAreaM2 = inputFeature.properties.declaredAreaM2;
        parcel.polygon = parsed.polygon;
        parcel.geometry = toGeoJson(parsed.polygon);
        parcel.version += 1;
        parcel.updatedAt = nextTime();
        return jsonResponse(200, toServerFeature(parcel), {
          'Content-Type': 'application/geo+json',
          ETag: `"${parcel.version}"`,
        });
      }
      if (method === 'DELETE') {
        if (parcel.parentId !== null) {
          return problemResponse(409, {
            type: 'urn:parcel-service:problem:has-parent',
            title: 'Conflict',
            detail: 'Pieces created by a split cannot be deleted.',
          });
        }
        if (parcel.childIds.length > 0) {
          return problemResponse(409, {
            type: 'urn:parcel-service:problem:has-children',
            title: 'Conflict',
            detail: 'Retired parents cannot be deleted.',
          });
        }
        ds.parcels.delete(parcel.id);
        return jsonResponse(204, null);
      }
    }

    return problemResponse(404, {
      type: 'urn:parcel-service:problem:not-found',
      title: 'Not Found',
    });
  };

  return { datasets, requests, fetchMock };
}

function twoFieldValue(): ParcelEditorValueInput {
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: 'local-west',
        geometry: toGeoJson(rect(0, 0, 50, 40)),
        properties: {
          name: 'West',
          description: 'Wheat',
          parentId: null,
          declaredAreaMm2: 2_000_000_000,
        },
      },
      {
        type: 'Feature',
        id: 'local-east',
        geometry: toGeoJson(rect(50, 0, 100, 40)),
        properties: {
          name: 'East',
          description: '',
          parentId: null,
          declaredAreaMm2: null,
        },
      },
    ],
  };
}

describe('REST ParcelStore adapter', () => {
  it('fetches service rules via GET /rules', async () => {
    const fake = createFakeService();
    const store = createRestStore({ baseUrl: 'http://localhost:8080/', fetch: fake.fetchMock });
    const res = await store.getRules();
    expect(res).toEqual({ ok: true, value: RULES_FIXTURE });
    expect(fake.requests).toHaveLength(1);
    expect(fake.requests[0]).toMatchObject({ method: 'GET', path: '/rules' });
  });

  it('creates, loads, lists (skipping 404s), removes and resets datasets', async () => {
    const fake = createFakeService();
    const storage = new MemoryStorage();
    storage.setItem('unrelated-key', 'keep');
    const store = createRestStore({
      baseUrl: 'http://localhost:8080',
      fetch: fake.fetchMock,
      storage,
    });

    // Validation runs before any HTTP request.
    const blank = await store.create({ name: '   ', value: twoFieldValue() });
    expect(!blank.ok && blank.error.code).toBe('invalid-name');
    expect(fake.requests).toHaveLength(0);

    const created = await store.create({ name: 'Farm Alpha', value: twoFieldValue() });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.value.name).toBe('Farm Alpha');
    expect(created.value.revision).toBe(1);
    expect(created.value.value.features).toHaveLength(2);

    // Check POST /datasets and POST /datasets/{id}/parcels payloads.
    const postParcels = fake.requests.filter(
      (r) => r.method === 'POST' && r.path.endsWith('/parcels'),
    );
    expect(postParcels).toHaveLength(2);
    expect(postParcels[0]?.body).toMatchObject({
      type: 'Feature',
      properties: {
        name: 'West',
        description: 'Wheat',
        declaredAreaM2: 2000,
      },
    });
    expect(postParcels[1]?.body).toMatchObject({
      type: 'Feature',
      properties: {
        name: 'East',
        description: null,
        declaredAreaM2: null,
      },
    });

    // A second store instance backed by the same storage sees the indexed dataset.
    const reloaded = createRestStore({
      baseUrl: 'http://localhost:8080',
      fetch: fake.fetchMock,
      storage,
    });
    // Add a stale 404 dataset id directly into storage index to confirm list() skips it cleanly.
    const rawIdx = JSON.parse(storage.getItem(REST_INDEX_KEY) ?? '{}') as {
      format: string;
      version: number;
      ids: string[];
    };
    storage.setItem(
      REST_INDEX_KEY,
      JSON.stringify({ ...rawIdx, ids: ['missing-dataset-id', ...rawIdx.ids] }),
    );

    const list = await reloaded.list();
    expect(list.ok).toBe(true);
    if (!list.ok) return;
    expect(list.value).toHaveLength(1);
    expect(list.value[0]).toMatchObject({
      id: created.value.id,
      name: 'Farm Alpha',
      parcelCount: 2,
      doubledAreaMm2: 8_000_000_000n,
    });
    // Stale 404 id was pruned from storage index.
    expect(storage.getItem(REST_INDEX_KEY)).not.toContain('missing-dataset-id');

    const loaded = await reloaded.load(created.value.id);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.value.value.features[0]?.properties).toEqual({
      name: 'West',
      description: 'Wheat',
      parentId: null,
      declaredAreaMm2: 2_000_000_000,
    });
    expect(loaded.value.value.features[1]?.properties).toEqual({
      name: 'East',
      description: '',
      parentId: null,
      declaredAreaMm2: null,
    });

    // remove() only clears local index & cache (contract has no DELETE /datasets/{id}).
    const reqCountBeforeRemove = fake.requests.length;
    expect((await reloaded.remove(created.value.id)).ok).toBe(true);
    expect(fake.requests).toHaveLength(reqCountBeforeRemove);
    const missingRemove = await reloaded.remove(created.value.id);
    expect(!missingRemove.ok && missingRemove.error.code).toBe('not-found');
    expect(await reloaded.list()).toEqual({ ok: true, value: [] });

    // reset() clears only the REST index key.
    await reloaded.create({ name: 'Farm Beta', value: twoFieldValue() });
    expect((await reloaded.reset()).ok).toBe(true);
    expect(storage.getItem(REST_INDEX_KEY)).toBeNull();
    expect(storage.getItem('unrelated-key')).toBe('keep');
    expect(await reloaded.list()).toEqual({ ok: true, value: [] });
  });

  it('saves created, updated and deleted parcels with exact If-Match headers', async () => {
    const fake = createFakeService();
    const store = createRestStore({ baseUrl: 'http://localhost:8080', fetch: fake.fetchMock });
    const created = await store.create({ name: 'Farm', value: twoFieldValue() });
    if (!created.ok) throw new Error('create failed');
    const [west, east] = created.value.value.features;
    if (!west || !east) throw new Error('expected two features');

    // Rename West, delete East, add North.
    const nextValue: ParcelEditorValueInput = {
      type: 'FeatureCollection',
      features: [
        {
          ...west,
          properties: {
            ...west.properties,
            name: 'West renamed',
            description: 'Barley',
            declaredAreaMm2: 2_100_000_000,
          },
        },
        {
          type: 'Feature',
          id: 'local-north',
          geometry: toGeoJson(rect(0, 40, 50, 80)),
          properties: {
            name: 'North',
            description: '',
            parentId: null,
            declaredAreaMm2: null,
          },
        },
      ],
    };

    fake.requests.length = 0;
    const saved = await store.save({
      id: created.value.id,
      name: 'Farm',
      value: nextValue,
      baseRevision: 1,
    });
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect(saved.value.revision).toBe(2);
    expect(saved.value.value.features.map((f) => f.properties.name)).toEqual([
      'West renamed',
      'North',
    ]);

    // Order: DELETE -> PUT -> POST, with exact strong ETag If-Match headers.
    expect(fake.requests.map((r) => r.method)).toEqual(['DELETE', 'PUT', 'POST']);
    expect(fake.requests[0]).toMatchObject({
      method: 'DELETE',
      path: `/datasets/${created.value.id}/parcels/${east.id}`,
      headers: { 'if-match': '"1"' },
    });
    expect(fake.requests[1]).toMatchObject({
      method: 'PUT',
      path: `/datasets/${created.value.id}/parcels/${west.id}`,
      headers: { 'if-match': '"1"' },
      body: {
        properties: { name: 'West renamed', description: 'Barley', declaredAreaM2: 2100 },
      },
    });
    expect(fake.requests[2]).toMatchObject({
      method: 'POST',
      path: `/datasets/${created.value.id}/parcels`,
      body: { properties: { name: 'North', description: null, declaredAreaM2: null } },
    });

    // Local stale baseRevision is rejected immediately without HTTP calls.
    fake.requests.length = 0;
    const stale = await store.save({
      id: created.value.id,
      name: 'Farm',
      value: saved.value.value,
      baseRevision: 1,
    });
    expect(!stale.ok && stale.error.code).toBe('conflict');
    expect(fake.requests).toHaveLength(0);

    // Next save sends updated If-Match: "2" for West.
    const renamedAgain: ParcelEditorValueInput = {
      type: 'FeatureCollection',
      features: saved.value.value.features.map((f) =>
        f.id === west.id ? { ...f, properties: { ...f.properties, name: 'West v3' } } : f,
      ),
    };
    const saved2 = await store.save({
      id: created.value.id,
      name: 'Farm',
      value: renamedAgain,
      baseRevision: 2,
    });
    expect(saved2.ok).toBe(true);
    expect(fake.requests).toHaveLength(1);
    expect(fake.requests[0]).toMatchObject({
      method: 'PUT',
      headers: { 'if-match': '"2"' },
    });
  });

  it('replays an atomic bent polyline split plan, updates neighbour ETags, and renames pieces by server UUID', async () => {
    // Reverse server piece order to verify polygon-based piece matching (not positional!).
    const fake = createFakeService({ reverseSplitPieces: true });
    const store = createRestStore({ baseUrl: 'http://localhost:8080', fetch: fake.fetchMock });
    const created = await store.create({ name: 'Split Farm', value: twoFieldValue() });
    if (!created.ok) throw new Error('create failed');
    const [west, east] = created.value.value.features;
    if (!west || !east) throw new Error('expected two features');

    // Compute the exact split locally the same way <ParcelEditor> does:
    // Two crossing bent polylines through West, one crossing the shared edge with East (x=50).
    const line1: CutLine = [m(25, -5), m(30, 20), m(25, 45)];
    const line2: CutLine = [m(-5, 20), m(20, 25), m(55, 20)];
    const westPoly = fromGeoJson(west.geometry);
    const eastPoly = fromGeoJson(east.geometry);
    if (!westPoly.ok || !eastPoly.ok) throw new Error('invalid fixture');

    const localSplit = splitPlanInSet(
      [
        { id: String(west.id), polygon: westPoly.polygon },
        { id: String(east.id), polygon: eastPoly.polygon },
      ],
      String(west.id),
      [line1, line2],
      { minAreaMm2: 1_000_000 },
    );
    expect(localSplit.ok).toBe(true);
    if (!localSplit.ok) return;
    expect(localSplit.pieces).toHaveLength(4);
    expect(localSplit.changed).toEqual([String(east.id)]);

    const localPieceIds = localSplit.pieces.map((_, i) => `p${i + 1}`);
    const updatedEastPoly = localSplit.neighbours.find((n) => n.id === String(east.id))!.polygon;

    // Rename local piece p1 to "South-west corner" and also rename neighbour East to "East meadow"
    // in the same save to prove neighbour's updated ETag ("2") is used!
    const valueAfterSplit: ParcelEditorValueInput = {
      type: 'FeatureCollection',
      features: [
        ...localSplit.pieces.map((poly, i) => ({
          type: 'Feature' as const,
          id: localPieceIds[i]!,
          geometry: toGeoJson(poly),
          properties: {
            name: i === 0 ? 'South-west corner' : `West ${localSplit.pieces.length - i}`,
            description: i === 0 ? 'Clover' : '',
            parentId: String(west.id),
            declaredAreaMm2: null,
          },
        })),
        {
          type: 'Feature',
          id: String(east.id),
          geometry: toGeoJson(updatedEastPoly),
          properties: {
            name: 'East meadow',
            description: '',
            parentId: null,
            declaredAreaMm2: null,
          },
        },
      ],
    };

    const op: SplitOperation = {
      kind: 'split',
      parentId: String(west.id),
      pieceIds: localPieceIds,
      lines: [line1, line2],
    };

    fake.requests.length = 0;
    const saved = await store.save({
      id: created.value.id,
      name: 'Split Farm',
      value: valueAfterSplit,
      baseRevision: 1,
      operations: [op],
    });
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;

    // 1. First request is the atomic split plan with both bent LineStrings and If-Match: "1".
    const splitReq = fake.requests[0];
    expect(splitReq).toMatchObject({
      method: 'POST',
      path: `/datasets/${created.value.id}/parcels/${west.id}/split`,
      headers: { 'if-match': '"1"' },
      body: {
        lines: [
          { type: 'LineString', coordinates: line1.map((pt) => fromGrid(pt)) },
          { type: 'LineString', coordinates: line2.map((pt) => fromGrid(pt)) },
        ],
      },
    });

    // 2. Follow-up PUTs target the server-assigned UUID for piece p1 (not "p1") with If-Match: "1",
    //    and target neighbour East with its refreshed post-split ETag If-Match: "2"!
    const putReqs = fake.requests.filter((r) => r.method === 'PUT');
    const renamedPiecePut = putReqs.find(
      (r) =>
        (r.body as { properties?: { name?: string } }).properties?.name === 'South-west corner',
    );
    expect(renamedPiecePut).toBeDefined();
    expect(renamedPiecePut?.path).toMatch(
      new RegExp(`^/datasets/${created.value.id}/parcels/33333333-`),
    );
    expect(renamedPiecePut?.headers['if-match']).toBe('"1"');
    expect(renamedPiecePut?.body).toMatchObject({
      properties: { name: 'South-west corner', description: 'Clover', declaredAreaM2: null },
    });

    // Verify the renamed piece UUID actually owns localSplit.pieces[0]'s exact polygon!
    const renamedPieceUuid = renamedPiecePut!.path.split('/').pop()!;
    const ds = fake.datasets.get(created.value.id)!;
    const serverPiece = ds.parcels.get(renamedPieceUuid)!;
    expect(toGeoJson(serverPiece.polygon)).toEqual(toGeoJson(localSplit.pieces[0]!));

    const neighbourPut = putReqs.find(
      (r) => r.path === `/datasets/${created.value.id}/parcels/${east.id}`,
    );
    expect(neighbourPut).toBeDefined();
    expect(neighbourPut?.headers['if-match']).toBe('"2"');
    expect(neighbourPut?.body).toMatchObject({ properties: { name: 'East meadow' } });

    // No POSTs or DELETEs were emitted.
    expect(fake.requests.filter((r) => r.method === 'DELETE')).toHaveLength(0);
    expect(
      fake.requests.filter((r) => r.method === 'POST' && r.path.endsWith('/parcels')),
    ).toHaveLength(0);

    // Returned value has server UUIDs for all pieces.
    expect(saved.value.value.features).toHaveLength(5);
    expect(saved.value.value.features[0]?.id).toBe(renamedPieceUuid);
    expect(saved.value.value.features[0]?.properties.name).toBe('South-west corner');
  });

  it('maps 412 stale with currentVersion and 409 has-parent on deleting a split piece', async () => {
    const fake = createFakeService();
    const store = createRestStore({ baseUrl: 'http://localhost:8080', fetch: fake.fetchMock });
    const created = await store.create({ name: 'Concurrency', value: twoFieldValue() });
    if (!created.ok) throw new Error('create failed');
    const [west, east] = created.value.value.features;
    if (!west || !east) throw new Error('expected two features');

    // Simulate another client modifying West on the server (bumps version to 4).
    const ds = fake.datasets.get(created.value.id)!;
    ds.parcels.get(String(west.id))!.version = 4;

    const staleSave = await store.save({
      id: created.value.id,
      name: 'Concurrency',
      value: {
        type: 'FeatureCollection',
        features: [{ ...west, properties: { ...west.properties, name: 'West edit' } }, east],
      },
      baseRevision: 1,
    });
    expect(staleSave.ok).toBe(false);
    if (staleSave.ok) return;
    expect(staleSave.error.code).toBe('conflict');
    expect(staleSave.error.message).toContain('current version 4');

    // Reload to get fresh version 4, split West, then attempt to delete one of its pieces -> 409 has-parent.
    const reloaded = await store.load(created.value.id);
    if (!reloaded.ok) throw new Error('reload failed');
    const [freshWest, freshEast] = reloaded.value.value.features;
    const westPoly = fromGeoJson(freshWest!.geometry);
    const eastPoly = fromGeoJson(freshEast!.geometry);
    if (!westPoly.ok || !eastPoly.ok) throw new Error('invalid fixture');

    const cutLine: CutLine = [m(25, -5), m(25, 45)];
    const split = splitPlanInSet(
      [
        { id: String(freshWest!.id), polygon: westPoly.polygon },
        { id: String(freshEast!.id), polygon: eastPoly.polygon },
      ],
      String(freshWest!.id),
      [cutLine],
      { minAreaMm2: 1_000_000 },
    );
    if (!split.ok) throw new Error('split failed');

    const splitSaved = await store.save({
      id: created.value.id,
      name: 'Concurrency',
      value: {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            id: 'p1',
            geometry: toGeoJson(split.pieces[0]!),
            properties: {
              name: 'West 1',
              description: '',
              parentId: String(freshWest!.id),
              declaredAreaMm2: null,
            },
          },
          {
            type: 'Feature',
            id: 'p2',
            geometry: toGeoJson(split.pieces[1]!),
            properties: {
              name: 'West 2',
              description: '',
              parentId: String(freshWest!.id),
              declaredAreaMm2: null,
            },
          },
          freshEast!,
        ],
      },
      baseRevision: reloaded.value.revision,
      operations: [
        {
          kind: 'split',
          parentId: String(freshWest!.id),
          pieceIds: ['p1', 'p2'],
          lines: [cutLine],
        },
      ],
    });
    expect(splitSaved.ok).toBe(true);
    if (!splitSaved.ok) return;

    // Attempt to delete piece 0 (which has parentId set) -> server returns 409 has-parent.
    const delPiece = await store.save({
      id: created.value.id,
      name: 'Concurrency',
      value: {
        type: 'FeatureCollection',
        features: splitSaved.value.value.features.slice(1),
      },
      baseRevision: splitSaved.value.revision,
    });
    expect(delPiece.ok).toBe(false);
    if (delPiece.ok) return;
    expect(delPiece.error.code).toBe('conflict');
    expect(delPiece.error.message).toContain('has-parent');
  });

  it('refreshes cache and explains partial failure when a follow-up request fails after a split', async () => {
    const fake = createFakeService();
    let failNextPut = false;
    const wrappedFetch: typeof globalThis.fetch = async (input, init) => {
      if (failNextPut && (init?.method ?? 'GET').toUpperCase() === 'PUT') {
        failNextPut = false;
        return problemResponse(500, {
          type: 'about:blank',
          title: 'Internal Server Error',
          detail: 'Database timeout.',
        });
      }
      return fake.fetchMock(input, init);
    };

    const store = createRestStore({ baseUrl: 'http://localhost:8080', fetch: wrappedFetch });
    const created = await store.create({ name: 'Partial', value: twoFieldValue() });
    if (!created.ok) throw new Error('create failed');
    const [west, east] = created.value.value.features;
    const westPoly = fromGeoJson(west!.geometry);
    const eastPoly = fromGeoJson(east!.geometry);
    if (!westPoly.ok || !eastPoly.ok) throw new Error('invalid');

    const cutLine: CutLine = [m(25, -5), m(25, 45)];
    const split = splitPlanInSet(
      [
        { id: String(west!.id), polygon: westPoly.polygon },
        { id: String(east!.id), polygon: eastPoly.polygon },
      ],
      String(west!.id),
      [cutLine],
      { minAreaMm2: 1_000_000 },
    );
    if (!split.ok) throw new Error('split failed');

    failNextPut = true;
    const res = await store.save({
      id: created.value.id,
      name: 'Partial',
      value: {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            id: 'p1',
            geometry: toGeoJson(split.pieces[0]!),
            properties: {
              name: 'Custom piece name',
              description: '',
              parentId: String(west!.id),
              declaredAreaMm2: null,
            },
          },
          {
            type: 'Feature',
            id: 'p2',
            geometry: toGeoJson(split.pieces[1]!),
            properties: {
              name: 'West 2',
              description: '',
              parentId: String(west!.id),
              declaredAreaMm2: null,
            },
          },
          east!,
        ],
      },
      baseRevision: 1,
      operations: [
        {
          kind: 'split',
          parentId: String(west!.id),
          pieceIds: ['p1', 'p2'],
          lines: [cutLine],
        },
      ],
    });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.code).toBe('unavailable');
    expect(res.error.message).toContain('Database timeout.');
    expect(res.error.message).toContain('Earlier changes were already saved');
    expect(res.error.message).toContain('split West');
  });

  it('maps RFC 9457 problems: 422 geometry/overlap/split (incl. unknown codes), 404, 400, 428, 500 and network errors', async () => {
    const cases: {
      readonly label: string;
      readonly handler: typeof globalThis.fetch;
      readonly expectedCode: string;
      readonly expectedText: readonly string[];
    }[] = [
      {
        label: '422 invalid-geometry',
        handler: async () =>
          problemResponse(422, {
            type: 'urn:parcel-service:problem:invalid-geometry',
            title: 'Invalid geometry',
            reasons: [{ code: 'below-minimum-area', message: 'Area is under 1 m².' }],
          }),
        expectedCode: 'invalid-value',
        expectedText: ['below-minimum-area', 'Area is under 1 m²'],
      },
      {
        label: '422 overlap',
        handler: async () =>
          problemResponse(422, {
            type: 'urn:parcel-service:problem:overlap',
            title: 'Overlap',
            detail: 'Interiors intersect.',
            conflicts: [
              {
                parcelId: '22222222-0000-4000-8000-000000000001',
                overlap: toGeoJson(rect(0, 0, 10, 10)),
                overlapAreaM2: 100,
              },
              {
                parcelId: '22222222-0000-4000-8000-000000000002',
                overlap: toGeoJson(rect(10, 0, 20, 10)),
                overlapAreaM2: 100,
              },
            ],
          }),
        expectedCode: 'invalid-value',
        expectedText: ['Overlaps 2 existing parcels', 'Interiors intersect.'],
      },
      {
        label: '422 invalid-split cut-self-intersects',
        handler: async () =>
          problemResponse(422, {
            type: 'urn:parcel-service:problem:invalid-split',
            title: 'Invalid split',
            reasons: [
              {
                code: 'plan-line-invalid',
                message: 'Cut line crosses itself.',
                lineIndex: 1,
                lineReason: 'cut-self-intersects',
              },
            ],
          }),
        expectedCode: 'invalid-value',
        expectedText: ['plan-line-invalid', 'line 1', 'cut-self-intersects'],
      },
      {
        label: '422 invalid-split cut-reenters-parcel',
        handler: async () =>
          problemResponse(422, {
            type: 'urn:parcel-service:problem:invalid-split',
            title: 'Invalid split',
            reasons: [
              {
                code: 'plan-line-invalid',
                message: 'Cut line leaves and re-enters the parcel.',
                lineIndex: 0,
                lineReason: 'cut-reenters-parcel',
              },
            ],
          }),
        expectedCode: 'invalid-value',
        expectedText: ['plan-line-invalid', 'line 0', 'cut-reenters-parcel'],
      },
      {
        label: '422 invalid-split cut-point-count',
        handler: async () =>
          problemResponse(422, {
            type: 'urn:parcel-service:problem:invalid-split',
            title: 'Invalid split',
            reasons: [
              {
                code: 'plan-line-invalid',
                message: 'Cut line has more than 64 points.',
                lineIndex: 0,
                lineReason: 'cut-point-count',
              },
            ],
          }),
        expectedCode: 'invalid-value',
        expectedText: ['plan-line-invalid', 'line 0', 'cut-point-count'],
      },
      {
        label: '422 invalid-split unknown future code',
        handler: async () =>
          problemResponse(422, {
            type: 'urn:parcel-service:problem:invalid-split',
            title: 'Invalid split',
            reasons: [
              {
                code: 'future-split-rule',
                message: 'New server rule violated.',
                lineIndex: 2,
                lineReason: 'future-line-reason',
              },
            ],
          }),
        expectedCode: 'invalid-value',
        expectedText: ['future-split-rule', 'line 2', 'future-line-reason'],
      },
      {
        label: '404 not-found',
        handler: async () =>
          problemResponse(404, {
            type: 'urn:parcel-service:problem:not-found',
            title: 'Not Found',
            detail: 'Dataset does not exist.',
          }),
        expectedCode: 'not-found',
        expectedText: ['Dataset does not exist.'],
      },
      {
        label: '400 bad-request',
        handler: async () =>
          problemResponse(400, {
            type: 'urn:parcel-service:problem:bad-request',
            title: 'Bad Request',
            detail: 'Malformed If-Match header.',
          }),
        expectedCode: 'invalid-value',
        expectedText: ['Malformed If-Match header.'],
      },
      {
        label: '428 precondition-required',
        handler: async () =>
          problemResponse(428, {
            type: 'urn:parcel-service:problem:precondition-required',
            title: 'Precondition Required',
            detail: 'If-Match header is required.',
          }),
        expectedCode: 'conflict',
        expectedText: ['If-Match header is required.'],
      },
      {
        label: '500 server error',
        handler: async () =>
          problemResponse(500, {
            type: 'about:blank',
            title: 'Internal Server Error',
            detail: 'Unexpected failure.',
          }),
        expectedCode: 'unavailable',
        expectedText: ['500', 'Unexpected failure.'],
      },
      {
        label: 'network error',
        handler: async () => {
          throw new TypeError('Failed to fetch');
        },
        expectedCode: 'unavailable',
        expectedText: ['Could not reach parcel-service', 'Failed to fetch'],
      },
    ];

    for (const tc of cases) {
      const store = createRestStore({ baseUrl: 'http://localhost:8080', fetch: tc.handler });
      const res = await store.load('11111111-0000-4000-8000-000000000001');
      expect(res.ok, tc.label).toBe(false);
      if (res.ok) continue;
      expect(res.error.code, tc.label).toBe(tc.expectedCode);
      for (const snippet of tc.expectedText) {
        expect(res.error.message, tc.label).toContain(snippet);
      }
    }
  });

  it('widening a saved parcel then cutting through the added strip applies PUT before POST /split', async () => {
    const fake = createFakeService();
    const store = createRestStore({ baseUrl: 'http://localhost:8080', fetch: fake.fetchMock });

    const originalPoly = rect(0, 0, 100, 100);
    const created = await store.create({
      name: 'Widen Farm',
      value: {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            id: 'local-a',
            geometry: toGeoJson(originalPoly),
            properties: { name: 'West', description: '', parentId: null, declaredAreaMm2: null },
          },
        ],
      },
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const west = created.value.value.features[0]!;

    // Widen West from x=0..100 to x=0..180, then cut at x=140 (inside the added strip 100..180).
    const widenedPoly = rect(0, 0, 180, 100);
    const cutLine: CutLine = [m(140, -10), m(140, 110)];
    const localSplit = splitPlanInSet(
      [{ id: String(west.id), polygon: widenedPoly }],
      String(west.id),
      [cutLine],
      { minAreaMm2: 1_000_000 },
    );
    expect(localSplit.ok).toBe(true);
    if (!localSplit.ok) return;

    const pieceIds = ['p1', 'p2'];
    const op: SplitOperation = {
      kind: 'split',
      parentId: String(west.id),
      parentPolygon: widenedPoly,
      pieceIds,
      lines: [cutLine],
    };

    fake.requests.length = 0;
    const saved = await store.save({
      id: created.value.id,
      name: 'Widen Farm',
      value: {
        type: 'FeatureCollection',
        features: localSplit.pieces.map((poly, i) => ({
          type: 'Feature' as const,
          id: pieceIds[i]!,
          geometry: toGeoJson(poly),
          properties: {
            name: `West.${i + 1}`,
            description: '',
            parentId: String(west.id),
            declaredAreaMm2: null,
          },
        })),
      },
      baseRevision: 1,
      operations: [op],
    });
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;

    // PUT widens the parcel first (If-Match: "1" -> version 2), then POST /split uses If-Match: "2".
    expect(fake.requests[0]).toMatchObject({
      method: 'PUT',
      path: `/datasets/${created.value.id}/parcels/${west.id}`,
      headers: { 'if-match': '"1"' },
    });
    expect(fake.requests[1]).toMatchObject({
      method: 'POST',
      path: `/datasets/${created.value.id}/parcels/${west.id}/split`,
      headers: { 'if-match': '"2"' },
    });
    expect(saved.value.value.features).toHaveLength(2);
  });

  it('widening a parcel into a shrinking neighbour then cutting through the added strip orders PUTs before split', async () => {
    const fake = createFakeService();
    const store = createRestStore({ baseUrl: 'http://localhost:8080', fetch: fake.fetchMock });

    const created = await store.create({
      name: 'Shared Edge Farm',
      value: {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            id: 'a',
            geometry: toGeoJson(rect(0, 0, 100, 100)),
            properties: { name: 'West', description: '', parentId: null, declaredAreaMm2: null },
          },
          {
            type: 'Feature',
            id: 'b',
            geometry: toGeoJson(rect(100, 0, 200, 100)),
            properties: { name: 'East', description: '', parentId: null, declaredAreaMm2: null },
          },
        ],
      },
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const [west, east] = created.value.value.features;
    if (!west || !east) throw new Error('missing features');

    // Move shared edge east from x=100 to x=150 (West widens to 0..150, East shrinks to 150..200),
    // then cut West at x=125 (in the strip that used to belong to East).
    const widenedWest = rect(0, 0, 150, 100);
    const shrunkEast = rect(150, 0, 200, 100);
    const cutLine: CutLine = [m(125, -10), m(125, 110)];
    const localSplit = splitPlanInSet(
      [
        { id: String(west.id), polygon: widenedWest },
        { id: String(east.id), polygon: shrunkEast },
      ],
      String(west.id),
      [cutLine],
      { minAreaMm2: 1_000_000 },
    );
    expect(localSplit.ok).toBe(true);
    if (!localSplit.ok) return;

    const pieceIds = ['p1', 'p2'];
    fake.requests.length = 0;
    const saved = await store.save({
      id: created.value.id,
      name: 'Shared Edge Farm',
      value: {
        type: 'FeatureCollection',
        features: [
          ...localSplit.pieces.map((poly, i) => ({
            type: 'Feature' as const,
            id: pieceIds[i]!,
            geometry: toGeoJson(poly),
            properties: {
              name: `West.${i + 1}`,
              description: '',
              parentId: String(west.id),
              declaredAreaMm2: null,
            },
          })),
          {
            type: 'Feature' as const,
            id: String(east.id),
            geometry: toGeoJson(shrunkEast),
            properties: { name: 'East', description: '', parentId: null, declaredAreaMm2: null },
          },
        ],
      },
      baseRevision: 1,
      operations: [
        {
          kind: 'split',
          parentId: String(west.id),
          parentPolygon: widenedWest,
          pieceIds,
          lines: [cutLine],
        },
      ],
    });
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;

    // Order must be: shrink East (PUT) -> widen West (PUT) -> split West (POST).
    expect(fake.requests.slice(0, 3).map((r) => `${r.method} ${r.path}`)).toEqual([
      `PUT /datasets/${created.value.id}/parcels/${east.id}`,
      `PUT /datasets/${created.value.id}/parcels/${west.id}`,
      `POST /datasets/${created.value.id}/parcels/${west.id}/split`,
    ]);
    expect(saved.value.value.features).toHaveLength(3);
  });

  it('canRenameSet is false and save refuses dataset renames without pretending to save', async () => {
    const fake = createFakeService();
    const store = createRestStore({ baseUrl: 'http://localhost:8080', fetch: fake.fetchMock });
    expect(store.canRenameSet).toBe(false);

    const created = await store.create({
      name: 'Original Name',
      value: {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            id: 'a',
            geometry: toGeoJson(rect(0, 0, 100, 100)),
            properties: { name: 'Field', description: '', parentId: null, declaredAreaMm2: null },
          },
        ],
      },
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    fake.requests.length = 0;
    const renamed = await store.save({
      id: created.value.id,
      name: 'Pretend Renamed',
      value: created.value.value,
      baseRevision: 1,
    });
    expect(renamed.ok).toBe(false);
    if (renamed.ok) return;
    expect(renamed.error.code).toBe('invalid-name');
    expect(renamed.error.message).toContain('cannot be changed on the server');
    expect(fake.requests).toHaveLength(0);

    // Reload still shows the original server dataset name.
    const reloaded = await store.load(created.value.id);
    expect(reloaded.ok).toBe(true);
    if (reloaded.ok) expect(reloaded.value.name).toBe('Original Name');
  });
});
