/**
 * REST adapter of the ParcelStore port against parcel-service contract v0.4.1.
 *
 * Maps a parcel set to a parcel-service dataset, converts WGS84 GeoJSON
 * features between the editor value format and the service API, tracks strong
 * ETag versions for `If-Match` optimistic concurrency, replays editor split
 * plans atomically via `POST /datasets/{id}/parcels/{parcelId}/split`, and
 * maps RFC 9457 `application/problem+json` errors to `StoreError`.
 *
 * The contract has no dataset list or delete endpoint, so created dataset ids
 * are indexed locally (in Web Storage when provided, otherwise in memory).
 */
import type {
  Parcel,
  ParcelEditorValue,
  ParcelEditorValueInput,
  ParcelFeature,
} from '@kristofsbe/parcel-editor';
import {
  covers,
  fromGeoJson,
  fromGrid,
  interiorsIntersect,
  samePoint,
  toGeoJson,
  vertices,
  type CutLine,
  type GeoJsonPolygon,
  type ValidPolygon,
} from '@kristofsbe/parcel-geom';
import { TEXT } from '../text.ts';
import { FORMAT_VERSION, KEY_PREFIX, type StorageLike } from './browserStore.ts';
import type {
  ParcelSetSummary,
  ParcelStore,
  SaveInput,
  SplitOperation,
  StoreError,
  StoreErrorCode,
  StoreResult,
} from './ParcelStore.ts';
import { checkValue, featureCount } from './value.ts';

export const REST_INDEX_KEY = `${KEY_PREFIX}v${FORMAT_VERSION}/rest-datasets`;
const REST_INDEX_FORMAT = 'parcel-editor-demo-rest-index';
const MAX_SPLIT_LINES = 32;
const MIN_CUT_POINTS = 2;
const MAX_CUT_POINTS = 64;
const STRONG_ETAG = /^"[1-9][0-9]*"$/;

export interface ServiceRules {
  readonly fixturesVersion: string;
  readonly grid: {
    readonly crs: 'EPSG:3812';
    readonly resolutionM: number;
  };
  readonly areaCrs: 'EPSG:3812';
  readonly minAreaM2: number;
  readonly maxVertices: number;
  readonly extent: {
    readonly minX: number;
    readonly minY: number;
    readonly maxX: number;
    readonly maxY: number;
  };
}

export interface RestStoreOptions {
  /** Base URL of parcel-service, for example `http://localhost:8080`. */
  readonly baseUrl: string;
  readonly fetch?: typeof globalThis.fetch;
  /** Optional Web Storage for persisting the local dataset id index across reloads. */
  readonly storage?: StorageLike | null;
  readonly now?: () => Date;
}

export interface RestParcelStore extends ParcelStore {
  getRules(): Promise<StoreResult<ServiceRules>>;
}

interface ServerDataset {
  readonly id: string;
  readonly name: string;
  readonly createdAt: string;
}

interface ServerParcelProperties {
  readonly datasetId: string;
  readonly name: string;
  readonly description: string | null;
  readonly declaredAreaM2: number | null;
  readonly areaM2: number;
  readonly version: number;
  readonly status: 'active' | 'retired';
  readonly parentId: string | null;
  readonly childIds: readonly string[];
  readonly createdAt: string;
  readonly updatedAt: string;
}

interface ServerParcel {
  readonly type: 'Feature';
  readonly id: string;
  readonly geometry: GeoJsonPolygon;
  readonly properties: ServerParcelProperties;
}

interface ServerParcelCollection {
  readonly type: 'FeatureCollection';
  readonly features: readonly ServerParcel[];
}

interface ServerSplitResult {
  readonly parent: ServerParcel;
  readonly pieces: readonly ServerParcel[];
  readonly updatedNeighbours: readonly ServerParcel[];
}

interface ProblemReason {
  readonly code?: unknown;
  readonly message?: unknown;
  readonly lineIndex?: unknown;
  readonly lineReason?: unknown;
}

interface ProblemDetails {
  readonly type?: unknown;
  readonly title?: unknown;
  readonly status?: unknown;
  readonly detail?: unknown;
  readonly currentVersion?: unknown;
  readonly reasons?: unknown;
  readonly conflicts?: unknown;
}

interface CachedParcel {
  readonly id: string;
  readonly etag: string;
  readonly version: number;
  readonly name: string;
  readonly description: string;
  readonly parentId: string | null;
  readonly declaredAreaMm2: number | null;
  readonly geometry: GeoJsonPolygon;
  readonly polygon: ValidPolygon | null;
  readonly updatedAt: string;
}

interface CachedDataset {
  readonly id: string;
  readonly name: string;
  readonly createdAt: string;
  readonly savedAt: string;
  readonly revision: number;
  readonly parcels: Map<string, CachedParcel>;
}

const ok = <T>(value: T): StoreResult<T> => ({ ok: true, value });
const fail = <T>(code: StoreErrorCode, message: string): StoreResult<T> => ({
  ok: false,
  error: { code, message },
});

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function asString(v: unknown): string | undefined {
  return typeof v === 'string' && v !== '' ? v : undefined;
}

function problemTag(type: string | undefined): string | undefined {
  if (type === undefined) return undefined;
  const idx = type.lastIndexOf(':');
  return idx >= 0 && idx < type.length - 1 ? type.slice(idx + 1) : type;
}

function formatReasons(reasons: readonly unknown[]): string | undefined {
  const parts: string[] = [];
  for (const raw of reasons) {
    if (!isRecord(raw)) continue;
    const r = raw as ProblemReason;
    const code = asString(r.code);
    const message = asString(r.message);
    const lineIndex = typeof r.lineIndex === 'number' ? r.lineIndex : undefined;
    const lineReason = asString(r.lineReason);
    const meta: string[] = [];
    if (lineIndex !== undefined) meta.push(`line ${lineIndex}`);
    if (lineReason !== undefined) meta.push(lineReason);
    const head =
      code !== undefined && meta.length > 0
        ? `${code} (${meta.join(', ')})`
        : (code ?? (meta.length > 0 ? meta.join(', ') : undefined));
    if (head !== undefined && message !== undefined) parts.push(`${head}: ${message}`);
    else if (head !== undefined) parts.push(head);
    else if (message !== undefined) parts.push(message);
  }
  return parts.length > 0 ? parts.join('; ') : undefined;
}

function mapProblemError(status: number, body: unknown): StoreError {
  const problem = isRecord(body) ? (body as ProblemDetails) : null;
  const type = asString(problem?.type);
  const title = asString(problem?.title);
  const detail = asString(problem?.detail);
  const tag = problemTag(type);

  if (status >= 500) {
    const info = detail ?? title;
    return {
      code: 'unavailable',
      message:
        info !== undefined
          ? `Parcel service error (${status}): ${info}`
          : `Parcel service error (${status}).`,
    };
  }

  if (status === 404) {
    return {
      code: 'not-found',
      message: detail ?? title ?? 'Dataset or parcel not found.',
    };
  }

  if (status === 412) {
    const currentVersion =
      typeof problem?.currentVersion === 'number' ? problem.currentVersion : undefined;
    const base = detail ?? title ?? 'Parcel was modified elsewhere.';
    return {
      code: 'conflict',
      message: currentVersion !== undefined ? `${base} (current version ${currentVersion}).` : base,
    };
  }

  if (status === 409) {
    const base = detail ?? title ?? 'Parcel conflict.';
    return {
      code: 'conflict',
      message: tag !== undefined && !base.includes(tag) ? `${tag}: ${base}` : base,
    };
  }

  if (status === 428) {
    return {
      code: 'conflict',
      message: detail ?? title ?? 'Precondition required: missing If-Match header.',
    };
  }

  if (status === 422) {
    const conflicts = Array.isArray(problem?.conflicts) ? problem.conflicts : undefined;
    if (conflicts !== undefined && conflicts.length > 0) {
      const count = conflicts.length;
      const summary = `Overlaps ${count} existing ${count === 1 ? 'parcel' : 'parcels'}`;
      return {
        code: 'invalid-value',
        message: detail !== undefined ? `${summary}: ${detail}` : `${summary}.`,
      };
    }
    const reasons = Array.isArray(problem?.reasons) ? formatReasons(problem.reasons) : undefined;
    if (reasons !== undefined) {
      return { code: 'invalid-value', message: reasons };
    }
    return {
      code: 'invalid-value',
      message: detail ?? title ?? 'Rejected by parcel-service validation (422).',
    };
  }

  if (status === 400) {
    return {
      code: 'invalid-value',
      message: detail ?? title ?? 'Bad request (400).',
    };
  }

  const info = detail ?? title;
  return {
    code: 'unavailable',
    message:
      info !== undefined
        ? `Unexpected parcel-service response (${status}): ${info}`
        : `Unexpected parcel-service response (${status}).`,
  };
}

function etagOf(response: Response | null, parcel: ServerParcel): string {
  const header = response?.headers.get('ETag')?.trim();
  if (header !== undefined && STRONG_ETAG.test(header)) return header;
  return `"${parcel.properties.version}"`;
}

function declaredAreaMm2FromM2(m2: number | null | undefined): number | null {
  return typeof m2 === 'number' && Number.isFinite(m2) ? Math.round(m2 * 1_000_000) : null;
}

function toCachedParcel(parcel: ServerParcel, response: Response | null): CachedParcel {
  const parsed = fromGeoJson(parcel.geometry);
  return {
    id: parcel.id,
    etag: etagOf(response, parcel),
    version: parcel.properties.version,
    name: parcel.properties.name,
    description: parcel.properties.description ?? '',
    parentId: parcel.properties.parentId ?? null,
    declaredAreaMm2: declaredAreaMm2FromM2(parcel.properties.declaredAreaM2),
    geometry: parcel.geometry,
    polygon: parsed.ok ? parsed.polygon : null,
    updatedAt: parcel.properties.updatedAt,
  };
}

function toEditorFeature(parcel: CachedParcel): ParcelFeature {
  return {
    type: 'Feature',
    id: parcel.id,
    geometry: parcel.geometry,
    properties: {
      name: parcel.name,
      description: parcel.description,
      parentId: parcel.parentId,
      declaredAreaMm2: parcel.declaredAreaMm2,
    },
  };
}

function toEditorValue(
  parcels: ReadonlyMap<string, CachedParcel>,
  order?: readonly string[],
): ParcelEditorValue {
  const features: ParcelFeature[] = [];
  const seen = new Set<string>();
  if (order !== undefined) {
    for (const id of order) {
      const p = parcels.get(id);
      if (p !== undefined && !seen.has(id)) {
        seen.add(id);
        features.push(toEditorFeature(p));
      }
    }
  }
  for (const [id, p] of parcels) {
    if (!seen.has(id)) features.push(toEditorFeature(p));
  }
  return { type: 'FeatureCollection', features };
}

function toParcelInput(parcel: Parcel): {
  readonly type: 'Feature';
  readonly geometry: GeoJsonPolygon;
  readonly properties: {
    readonly name: string;
    readonly description: string | null;
    readonly declaredAreaM2: number | null;
  };
} {
  return {
    type: 'Feature',
    geometry: toGeoJson(parcel.polygon),
    properties: {
      name: parcel.name,
      description: parcel.description || null,
      declaredAreaM2: parcel.declaredAreaMm2 == null ? null : parcel.declaredAreaMm2 / 1_000_000,
    },
  };
}

function samePolygon(a: ValidPolygon | null, b: ValidPolygon): boolean {
  if (a === null) return false;
  const va = vertices(a);
  const vb = vertices(b);
  if (va.length !== vb.length) return false;
  for (let i = 0; i < va.length; i++) {
    if (!samePoint(va[i]!, vb[i]!)) return false;
  }
  return true;
}

function sameShape(a: ValidPolygon | null, b: ValidPolygon): boolean {
  return a !== null && covers(a, b) && covers(b, a);
}

function parcelChanged(target: Parcel, existing: CachedParcel): boolean {
  return (
    target.name !== existing.name ||
    target.description !== existing.description ||
    (target.declaredAreaMm2 ?? null) !== existing.declaredAreaMm2 ||
    !samePolygon(existing.polygon, target.polygon)
  );
}

function latestSavedAt(parcels: ReadonlyMap<string, CachedParcel>, fallback: string): string {
  let latest = fallback;
  for (const p of parcels.values()) {
    if (p.updatedAt > latest) latest = p.updatedAt;
  }
  return latest;
}

function versionsMatch(
  a: ReadonlyMap<string, CachedParcel>,
  b: ReadonlyMap<string, CachedParcel>,
): boolean {
  if (a.size !== b.size) return false;
  for (const [id, pa] of a) {
    const pb = b.get(id);
    if (pb === undefined || pb.version !== pa.version) return false;
  }
  return true;
}

function validateSplitLines(lines: readonly CutLine[]): string | null {
  if (lines.length === 0 || lines.length > MAX_SPLIT_LINES) {
    return `Split plan must have 1 to ${MAX_SPLIT_LINES} cut lines.`;
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.length < MIN_CUT_POINTS || line.length > MAX_CUT_POINTS) {
      return `Cut line ${i} must have ${MIN_CUT_POINTS} to ${MAX_CUT_POINTS} points.`;
    }
  }
  return null;
}

/** Match returned server split pieces to local editor piece ids. */
function matchSplitPieces(
  op: SplitOperation,
  serverPieces: readonly CachedParcel[],
  targetParcels: readonly Parcel[],
  allOps: readonly SplitOperation[],
): Map<string, string> {
  const mapping = new Map<string, string>();
  const targetById = new Map(targetParcels.map((p) => [p.id, p]));
  const unmatchedLocal = [...op.pieceIds];
  const unmatchedServer = [...serverPieces];

  const assign = (localId: string, serverPiece: CachedParcel): void => {
    mapping.set(localId, serverPiece.id);
    const li = unmatchedLocal.indexOf(localId);
    if (li >= 0) unmatchedLocal.splice(li, 1);
    const si = unmatchedServer.indexOf(serverPiece);
    if (si >= 0) unmatchedServer.splice(si, 1);
  };

  // Pass 1: exact canonical grid ring match against target parcels.
  for (const localId of unmatchedLocal.slice()) {
    const local = targetById.get(localId);
    if (local === undefined) continue;
    const hit = unmatchedServer.find((sp) => samePolygon(sp.polygon, local.polygon));
    if (hit !== undefined) assign(localId, hit);
  }

  // Pass 2: geometric equality allowing extra collinear vertices.
  for (const localId of unmatchedLocal.slice()) {
    const local = targetById.get(localId);
    if (local === undefined) continue;
    const hit = unmatchedServer.find((sp) => sameShape(sp.polygon, local.polygon));
    if (hit !== undefined) assign(localId, hit);
  }

  // Pass 3: match by covering a descendant parcel (for chained splits in one save).
  const descendantsOf = (ancestorId: string): Parcel[] => {
    const ids = new Set<string>([ancestorId]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const other of allOps) {
        if (ids.has(other.parentId)) {
          for (const pid of other.pieceIds) {
            if (!ids.has(pid)) {
              ids.add(pid);
              grew = true;
            }
          }
        }
      }
    }
    return targetParcels.filter(
      (p) => ids.has(p.id) || (p.parentId !== undefined && ids.has(p.parentId)),
    );
  };

  for (const localId of unmatchedLocal.slice()) {
    const descs = descendantsOf(localId);
    if (descs.length === 0) continue;
    const hit = unmatchedServer.find(
      (sp) => sp.polygon !== null && descs.every((d) => covers(sp.polygon!, d.polygon)),
    );
    if (hit !== undefined) assign(localId, hit);
  }

  // Pass 4: interior overlap (e.g., piece had a corner moved after splitting).
  for (const localId of unmatchedLocal.slice()) {
    const local = targetById.get(localId);
    if (local === undefined) continue;
    const hit = unmatchedServer.find(
      (sp) => sp.polygon !== null && interiorsIntersect(sp.polygon, local.polygon),
    );
    if (hit !== undefined) assign(localId, hit);
  }

  // Pass 5: remaining unmatched items in order.
  while (unmatchedLocal.length > 0 && unmatchedServer.length > 0) {
    assign(unmatchedLocal[0]!, unmatchedServer[0]!);
  }

  return mapping;
}

/** Order PUT updates so non-overlapping shapes write first (avoids transient 422 overlap). */
function orderUpdates(
  updates: readonly { readonly parcel: Parcel; readonly server: CachedParcel }[],
  serverParcels: ReadonlyMap<string, CachedParcel>,
): { readonly parcel: Parcel; readonly server: CachedParcel }[] {
  const remaining = [...updates];
  const simulated = new Map<string, ValidPolygon>();
  for (const [id, p] of serverParcels) {
    if (p.polygon !== null) simulated.set(id, p.polygon);
  }
  const ordered: { readonly parcel: Parcel; readonly server: CachedParcel }[] = [];
  while (remaining.length > 0) {
    const idx = remaining.findIndex((item) => {
      for (const [otherId, otherPoly] of simulated) {
        if (otherId !== item.server.id && interiorsIntersect(item.parcel.polygon, otherPoly)) {
          return false;
        }
      }
      return true;
    });
    const pick = idx >= 0 ? idx : 0;
    const chosen = remaining.splice(pick, 1)[0]!;
    ordered.push(chosen);
    simulated.set(chosen.server.id, chosen.parcel.polygon);
  }
  return ordered;
}

function isServiceRules(v: unknown): v is ServiceRules {
  if (!isRecord(v)) return false;
  const grid = v['grid'];
  const extent = v['extent'];
  return (
    typeof v['fixturesVersion'] === 'string' &&
    v['areaCrs'] === 'EPSG:3812' &&
    typeof v['minAreaM2'] === 'number' &&
    typeof v['maxVertices'] === 'number' &&
    isRecord(grid) &&
    grid['crs'] === 'EPSG:3812' &&
    typeof grid['resolutionM'] === 'number' &&
    isRecord(extent) &&
    typeof extent['minX'] === 'number' &&
    typeof extent['minY'] === 'number' &&
    typeof extent['maxX'] === 'number' &&
    typeof extent['maxY'] === 'number'
  );
}

function isServerDataset(v: unknown): v is ServerDataset {
  return (
    isRecord(v) &&
    typeof v['id'] === 'string' &&
    v['id'] !== '' &&
    typeof v['name'] === 'string' &&
    typeof v['createdAt'] === 'string'
  );
}

function isServerParcel(v: unknown): v is ServerParcel {
  if (!isRecord(v) || v['type'] !== 'Feature' || typeof v['id'] !== 'string' || v['id'] === '') {
    return false;
  }
  const props = v['properties'];
  return (
    isRecord(props) &&
    typeof props['name'] === 'string' &&
    typeof props['version'] === 'number' &&
    Number.isSafeInteger(props['version']) &&
    props['version'] >= 1 &&
    isRecord(v['geometry']) &&
    v['geometry']['type'] === 'Polygon'
  );
}

function isServerParcelCollection(v: unknown): v is ServerParcelCollection {
  return (
    isRecord(v) &&
    v['type'] === 'FeatureCollection' &&
    Array.isArray(v['features']) &&
    v['features'].every(isServerParcel)
  );
}

function isServerSplitResult(v: unknown): v is ServerSplitResult {
  return (
    isRecord(v) &&
    isServerParcel(v['parent']) &&
    Array.isArray(v['pieces']) &&
    v['pieces'].every(isServerParcel) &&
    Array.isArray(v['updatedNeighbours']) &&
    v['updatedNeighbours'].every(isServerParcel)
  );
}

export function createRestStore(options: RestStoreOptions): RestParcelStore {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const fetchFn = options.fetch ?? globalThis.fetch.bind(globalThis);
  const storage = options.storage ?? null;
  const now = options.now ?? (() => new Date());

  const memoryIndex = new Set<string>();
  const cache = new Map<string, CachedDataset>();

  function readIndex(): string[] {
    if (storage === null) return [...memoryIndex];
    try {
      const raw = storage.getItem(REST_INDEX_KEY);
      if (raw === null) return [];
      const parsed: unknown = JSON.parse(raw);
      if (
        !isRecord(parsed) ||
        parsed['format'] !== REST_INDEX_FORMAT ||
        parsed['version'] !== FORMAT_VERSION ||
        !Array.isArray(parsed['ids'])
      ) {
        return [];
      }
      const ids: string[] = [];
      const seen = new Set<string>();
      for (const item of parsed['ids']) {
        if (typeof item === 'string' && item !== '' && !seen.has(item)) {
          seen.add(item);
          ids.push(item);
        }
      }
      return ids;
    } catch {
      return [...memoryIndex];
    }
  }

  function writeIndex(ids: readonly string[]): void {
    memoryIndex.clear();
    for (const id of ids) memoryIndex.add(id);
    if (storage === null) return;
    try {
      storage.setItem(
        REST_INDEX_KEY,
        JSON.stringify({ format: REST_INDEX_FORMAT, version: FORMAT_VERSION, ids }),
      );
    } catch {
      // Storage unavailable or full: in-memory index still works for this session.
    }
  }

  function addToIndex(id: string): void {
    const ids = readIndex();
    if (!ids.includes(id)) writeIndex([...ids, id]);
  }

  function removeFromIndex(id: string): boolean {
    const ids = readIndex();
    if (!ids.includes(id)) return false;
    writeIndex(ids.filter((x) => x !== id));
    return true;
  }

  async function requestJson(
    path: string,
    init?: RequestInit,
  ): Promise<StoreResult<{ readonly response: Response; readonly body: unknown }>> {
    let response: Response;
    try {
      response = await fetchFn(`${baseUrl}${path}`, init);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      return fail('unavailable', `Could not reach parcel-service: ${detail}`);
    }

    let body: unknown = null;
    if (response.status !== 204) {
      const text = await response.text().catch(() => '');
      if (text !== '') {
        try {
          body = JSON.parse(text) as unknown;
        } catch {
          body = null;
        }
      }
    }

    if (!response.ok) {
      return { ok: false, error: mapProblemError(response.status, body) };
    }
    return ok({ response, body });
  }

  async function fetchDatasetSnapshot(id: string): Promise<StoreResult<CachedDataset>> {
    const encodedId = encodeURIComponent(id);
    const [datasetRes, parcelsRes] = await Promise.all([
      requestJson(`/datasets/${encodedId}`, { headers: { Accept: 'application/json' } }),
      requestJson(`/datasets/${encodedId}/parcels?status=active`, {
        headers: { Accept: 'application/geo+json, application/json' },
      }),
    ]);
    if (!datasetRes.ok) return datasetRes;
    if (!parcelsRes.ok) return parcelsRes;

    if (!isServerDataset(datasetRes.value.body)) {
      return fail('unavailable', 'Unexpected dataset payload from parcel-service.');
    }
    if (!isServerParcelCollection(parcelsRes.value.body)) {
      return fail('unavailable', 'Unexpected parcel collection payload from parcel-service.');
    }

    const dataset = datasetRes.value.body;
    const parcels = new Map<string, CachedParcel>();
    for (const feature of parcelsRes.value.body.features) {
      parcels.set(feature.id, toCachedParcel(feature, null));
    }

    const previous = cache.get(id);
    const revision =
      previous === undefined
        ? 1
        : versionsMatch(previous.parcels, parcels)
          ? previous.revision
          : previous.revision + 1;
    const savedAt = latestSavedAt(parcels, dataset.createdAt);

    const snapshot: CachedDataset = {
      id: dataset.id,
      name: dataset.name,
      createdAt: dataset.createdAt,
      savedAt,
      revision,
      parcels,
    };
    cache.set(id, snapshot);
    return ok(snapshot);
  }

  function withPartialFailureContext(error: StoreError, applied: readonly string[]): StoreError {
    if (applied.length === 0) return error;
    return {
      code: error.code,
      message: `${error.message} Earlier changes were already saved (${applied.join(', ')}); reload to see the current server state.`,
    };
  }

  function checkInput(
    name: string,
    value: ParcelEditorValueInput,
  ):
    | { readonly ok: true; readonly parcels: readonly Parcel[] }
    | { readonly ok: false; readonly error: StoreError } {
    if (name.trim() === '') {
      return { ok: false, error: { code: 'invalid-name', message: TEXT.edit.nameMissing } };
    }
    const check = checkValue(value);
    if (!check.ok) {
      return {
        ok: false,
        error: { code: 'invalid-value', message: TEXT.storage.invalidValue(check.reason) },
      };
    }
    return { ok: true, parcels: check.document.parcels };
  }

  const store: RestParcelStore = {
    removal: 'forget',
    canRenameSet: false,

    async getRules() {
      const res = await requestJson('/rules', { headers: { Accept: 'application/json' } });
      if (!res.ok) return res;
      if (!isServiceRules(res.value.body)) {
        return fail('unavailable', 'Unexpected rules payload from parcel-service.');
      }
      return ok(res.value.body);
    },

    async list() {
      const ids = readIndex();
      const summaries: ParcelSetSummary[] = [];
      const staleIds: string[] = [];

      for (const id of ids) {
        const snapshot = await fetchDatasetSnapshot(id);
        if (!snapshot.ok) {
          if (snapshot.error.code === 'not-found') {
            staleIds.push(id);
            cache.delete(id);
            continue;
          }
          return snapshot;
        }
        const value = toEditorValue(snapshot.value.parcels);
        const check = checkValue(value);
        summaries.push({
          id: snapshot.value.id,
          name: snapshot.value.name,
          parcelCount: check.ok ? check.parcelCount : featureCount(value),
          doubledAreaMm2: check.ok ? check.doubledAreaMm2 : null,
          savedAt: snapshot.value.savedAt,
          revision: snapshot.value.revision,
        });
      }

      if (staleIds.length > 0) {
        const drop = new Set(staleIds);
        writeIndex(ids.filter((id) => !drop.has(id)));
      }
      return ok(summaries);
    },

    async load(id) {
      const snapshot = await fetchDatasetSnapshot(id);
      if (!snapshot.ok) return snapshot;
      return ok({
        id: snapshot.value.id,
        name: snapshot.value.name,
        value: toEditorValue(snapshot.value.parcels),
        revision: snapshot.value.revision,
        savedAt: snapshot.value.savedAt,
      });
    },

    async create({ name, value }) {
      const checked = checkInput(name, value);
      if (!checked.ok) return checked;

      const createdRes = await requestJson('/datasets', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ name }),
      });
      if (!createdRes.ok) return createdRes;
      if (!isServerDataset(createdRes.value.body)) {
        return fail('unavailable', 'Unexpected dataset payload from parcel-service.');
      }

      const dataset = createdRes.value.body;
      addToIndex(dataset.id);
      const encodedId = encodeURIComponent(dataset.id);
      const parcels = new Map<string, CachedParcel>();
      const order: string[] = [];
      const applied: string[] = [`created dataset ${dataset.name}`];

      for (const parcel of checked.parcels) {
        const parcelRes = await requestJson(`/datasets/${encodedId}/parcels`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/geo+json',
            Accept: 'application/geo+json, application/json',
          },
          body: JSON.stringify(toParcelInput(parcel)),
        });
        if (!parcelRes.ok) {
          await fetchDatasetSnapshot(dataset.id);
          return { ok: false, error: withPartialFailureContext(parcelRes.error, applied) };
        }
        if (!isServerParcel(parcelRes.value.body)) {
          await fetchDatasetSnapshot(dataset.id);
          return fail('unavailable', 'Unexpected parcel payload from parcel-service.');
        }
        const cachedParcel = toCachedParcel(parcelRes.value.body, parcelRes.value.response);
        parcels.set(cachedParcel.id, cachedParcel);
        order.push(cachedParcel.id);
        applied.push(`created ${cachedParcel.name}`);
      }

      const savedAt = latestSavedAt(parcels, dataset.createdAt);
      const snapshot: CachedDataset = {
        id: dataset.id,
        name: dataset.name,
        createdAt: dataset.createdAt,
        savedAt,
        revision: 1,
        parcels,
      };
      cache.set(dataset.id, snapshot);

      return ok({
        id: dataset.id,
        name: dataset.name,
        value: toEditorValue(parcels, order),
        revision: 1,
        savedAt,
      });
    },

    async save(input: SaveInput) {
      const checked = checkInput(input.name, input.value);
      if (!checked.ok) return checked;

      let cached = cache.get(input.id);
      if (cached === undefined) {
        const loaded = await fetchDatasetSnapshot(input.id);
        if (!loaded.ok) return loaded;
        cached = loaded.value;
      }

      if (cached.revision !== input.baseRevision) {
        return fail('conflict', TEXT.storage.conflict);
      }
      if (input.name.trim() !== cached.name) {
        return fail('invalid-name', TEXT.edit.nameReadOnly);
      }

      const targetParcels = checked.parcels;
      const operations = input.operations ?? [];
      const encodedDatasetId = encodeURIComponent(input.id);
      const serverParcels = new Map<string, CachedParcel>(cached.parcels);
      const localToServerId = new Map<string, string>();
      const applied: string[] = [];

      const deleteParcel = async (victim: CachedParcel): Promise<StoreResult<null>> => {
        const delRes = await requestJson(
          `/datasets/${encodedDatasetId}/parcels/${encodeURIComponent(victim.id)}`,
          {
            method: 'DELETE',
            headers: { 'If-Match': victim.etag },
          },
        );
        if (!delRes.ok) {
          if (applied.length > 0) await fetchDatasetSnapshot(input.id);
          return { ok: false, error: withPartialFailureContext(delRes.error, applied) };
        }
        serverParcels.delete(victim.id);
        applied.push(`deleted ${victim.name}`);
        return ok(null);
      };

      const putParcel = async (
        server: CachedParcel,
        parcel: Parcel,
      ): Promise<StoreResult<CachedParcel>> => {
        const putRes = await requestJson(
          `/datasets/${encodedDatasetId}/parcels/${encodeURIComponent(server.id)}`,
          {
            method: 'PUT',
            headers: {
              'Content-Type': 'application/geo+json',
              Accept: 'application/geo+json, application/json',
              'If-Match': server.etag,
            },
            body: JSON.stringify(toParcelInput(parcel)),
          },
        );
        if (!putRes.ok) {
          if (applied.length > 0) await fetchDatasetSnapshot(input.id);
          return { ok: false, error: withPartialFailureContext(putRes.error, applied) };
        }
        if (!isServerParcel(putRes.value.body)) {
          if (applied.length > 0) await fetchDatasetSnapshot(input.id);
          return fail('unavailable', 'Unexpected parcel payload from parcel-service.');
        }
        const updated = toCachedParcel(putRes.value.body, putRes.value.response);
        serverParcels.set(updated.id, updated);
        applied.push(`updated ${updated.name}`);
        return ok(updated);
      };

      const withPreSplitPolygon = (existing: CachedParcel, polygon: ValidPolygon): Parcel => ({
        id: existing.id,
        name: existing.name,
        description: existing.description,
        polygon,
        ...(existing.parentId === null ? {} : { parentId: existing.parentId }),
        ...(existing.declaredAreaMm2 === null ? {} : { declaredAreaMm2: existing.declaredAreaMm2 }),
      });

      // 0. Before replaying splits, delete removed non-split parcels and apply
      // pre-split geometry edits (shrinking neighbours and widened split parents)
      // so splits run against the edited parent shape instead of failing with
      // cut-misses-parcel or transient overlaps.
      const splitOps = operations.filter((op) => op.kind === 'split');
      if (splitOps.length > 0) {
        const splitParentIds = new Set(splitOps.map((op) => op.parentId));
        const targetById = new Map(targetParcels.map((p) => [p.id, p]));

        const preDelete: CachedParcel[] = [];
        for (const existing of serverParcels.values()) {
          if (!splitParentIds.has(existing.id) && !targetById.has(existing.id)) {
            preDelete.push(existing);
          }
        }
        for (const existing of preDelete) {
          const del = await deleteParcel(existing);
          if (!del.ok) return del;
        }

        const preSplitParents = new Map<string, ValidPolygon>();
        for (const op of splitOps) {
          if (
            op.parentPolygon !== undefined &&
            serverParcels.has(op.parentId) &&
            !preSplitParents.has(op.parentId)
          ) {
            preSplitParents.set(op.parentId, op.parentPolygon);
          }
        }

        const preSplitUpdates: { readonly parcel: Parcel; readonly server: CachedParcel }[] = [];
        for (const [parentId, polygon] of preSplitParents) {
          const parent = serverParcels.get(parentId);
          if (parent !== undefined && !samePolygon(parent.polygon, polygon)) {
            preSplitUpdates.push({ parcel: withPreSplitPolygon(parent, polygon), server: parent });
          }
        }

        const blockingPolygons: ValidPolygon[] = [];
        for (const parentId of splitParentIds) {
          const current = serverParcels.get(parentId)?.polygon;
          if (current !== null && current !== undefined) blockingPolygons.push(current);
          const widened = preSplitParents.get(parentId);
          if (widened !== undefined) blockingPolygons.push(widened);
        }

        for (const parcel of targetParcels) {
          if (splitParentIds.has(parcel.id)) continue;
          const existing = serverParcels.get(parcel.id);
          if (existing === undefined) continue;
          if (sameShape(existing.polygon, parcel.polygon)) continue;
          if (blockingPolygons.some((poly) => interiorsIntersect(poly, parcel.polygon))) continue;
          preSplitUpdates.push({ parcel, server: existing });
        }

        for (const item of orderUpdates(preSplitUpdates, serverParcels)) {
          const current = serverParcels.get(item.server.id);
          if (current === undefined) continue;
          const put = await putParcel(current, item.parcel);
          if (!put.ok) return put;
        }
      }

      // 1. Replay atomic split operations against the server.
      for (const op of splitOps) {
        const serverParentId = localToServerId.get(op.parentId) ?? op.parentId;
        let parent = serverParcels.get(serverParentId);
        if (parent === undefined) {
          // Parent was created locally in this session and split before saving;
          // its pieces will be created directly via POST below.
          continue;
        }
        const badLines = validateSplitLines(op.lines);
        if (badLines !== null) {
          if (applied.length > 0) await fetchDatasetSnapshot(input.id);
          return {
            ok: false,
            error: withPartialFailureContext({ code: 'invalid-value', message: badLines }, applied),
          };
        }

        // Chained split whose parent piece was edited after an earlier split in this save.
        if (op.parentPolygon !== undefined && !samePolygon(parent.polygon, op.parentPolygon)) {
          const put = await putParcel(parent, withPreSplitPolygon(parent, op.parentPolygon));
          if (!put.ok) return put;
          parent = put.value;
        }

        const splitRes = await requestJson(
          `/datasets/${encodedDatasetId}/parcels/${encodeURIComponent(serverParentId)}/split`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Accept: 'application/json',
              'If-Match': parent.etag,
            },
            body: JSON.stringify({
              lines: op.lines.map((line) => ({
                type: 'LineString',
                coordinates: line.map((pt) => fromGrid(pt)),
              })),
            }),
          },
        );
        if (!splitRes.ok) {
          if (applied.length > 0) await fetchDatasetSnapshot(input.id);
          return { ok: false, error: withPartialFailureContext(splitRes.error, applied) };
        }
        if (!isServerSplitResult(splitRes.value.body)) {
          if (applied.length > 0) await fetchDatasetSnapshot(input.id);
          return fail('unavailable', 'Unexpected split payload from parcel-service.');
        }

        const splitBody = splitRes.value.body;
        applied.push(`split ${parent.name}`);
        serverParcels.delete(serverParentId);

        for (const neighbour of splitBody.updatedNeighbours) {
          const cachedNeighbour = toCachedParcel(neighbour, null);
          serverParcels.set(cachedNeighbour.id, cachedNeighbour);
        }

        const cachedPieces: CachedParcel[] = [];
        for (const piece of splitBody.pieces) {
          const cachedPiece = toCachedParcel(piece, null);
          serverParcels.set(cachedPiece.id, cachedPiece);
          cachedPieces.push(cachedPiece);
        }

        const pieceMap = matchSplitPieces(op, cachedPieces, targetParcels, operations);
        for (const [localId, serverId] of pieceMap) {
          localToServerId.set(localId, serverId);
        }
      }

      // 2. Diff remaining changes against the updated server snapshot.
      const matchedServerIds = new Set<string>();
      const toCreate: Parcel[] = [];
      const toUpdate: { readonly parcel: Parcel; readonly server: CachedParcel }[] = [];

      for (const parcel of targetParcels) {
        const mappedId = localToServerId.get(parcel.id);
        const serverId = mappedId ?? (serverParcels.has(parcel.id) ? parcel.id : undefined);
        if (serverId === undefined) {
          toCreate.push(parcel);
          continue;
        }
        const existing = serverParcels.get(serverId);
        if (existing === undefined) {
          toCreate.push(parcel);
          continue;
        }
        matchedServerIds.add(serverId);
        if (parcelChanged(parcel, existing)) {
          toUpdate.push({ parcel, server: existing });
        }
      }

      const toDelete: CachedParcel[] = [];
      for (const existing of serverParcels.values()) {
        if (!matchedServerIds.has(existing.id)) toDelete.push(existing);
      }

      // 3. Apply remaining DELETEs first so freed space does not cause transient overlap conflicts.
      for (const victim of toDelete) {
        const del = await deleteParcel(victim);
        if (!del.ok) return del;
      }

      // 4. Apply remaining PUTs in non-overlapping order.
      for (const item of orderUpdates(toUpdate, serverParcels)) {
        const current = serverParcels.get(item.server.id);
        if (current === undefined) continue;
        const put = await putParcel(current, item.parcel);
        if (!put.ok) return put;
      }

      // 5. Apply POSTs for newly added parcels.
      for (const parcel of toCreate) {
        const postRes = await requestJson(`/datasets/${encodedDatasetId}/parcels`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/geo+json',
            Accept: 'application/geo+json, application/json',
          },
          body: JSON.stringify(toParcelInput(parcel)),
        });
        if (!postRes.ok) {
          if (applied.length > 0) await fetchDatasetSnapshot(input.id);
          return { ok: false, error: withPartialFailureContext(postRes.error, applied) };
        }
        if (!isServerParcel(postRes.value.body)) {
          if (applied.length > 0) await fetchDatasetSnapshot(input.id);
          return fail('unavailable', 'Unexpected parcel payload from parcel-service.');
        }
        const created = toCachedParcel(postRes.value.body, postRes.value.response);
        serverParcels.set(created.id, created);
        localToServerId.set(parcel.id, created.id);
        applied.push(`created ${created.name}`);
      }

      const nextRevision = cached.revision + 1;
      const savedAt = latestSavedAt(serverParcels, now().toISOString());
      const order = targetParcels.map((p) => localToServerId.get(p.id) ?? p.id);
      const nextSnapshot: CachedDataset = {
        ...cached,
        savedAt,
        revision: nextRevision,
        parcels: serverParcels,
      };
      cache.set(input.id, nextSnapshot);

      return ok({
        id: input.id,
        name: cached.name,
        value: toEditorValue(serverParcels, order),
        revision: nextRevision,
        savedAt,
      });
    },

    async remove(id) {
      const removedFromIndex = removeFromIndex(id);
      const removedFromCache = cache.delete(id);
      if (!removedFromIndex && !removedFromCache) {
        return fail('not-found', 'Dataset is not in the local index.');
      }
      return ok(null);
    },

    async reset() {
      memoryIndex.clear();
      cache.clear();
      if (storage !== null) {
        try {
          storage.removeItem(REST_INDEX_KEY);
        } catch {
          // Storage unavailable: in-memory index and cache are already cleared.
        }
      }
      return ok(null);
    },
  };

  return store;
}
