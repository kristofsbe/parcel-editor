/**
 * REST adapter of the ParcelStore port: not built yet. It will talk to
 * parcel-service, contract v0.3.1 (`openapi.yaml` on the parcel-service
 * release `contract-v0.3.1`). Notes for that step:
 *
 * - Parcel set = dataset. `create` -> `POST /datasets`, then one
 *   `POST /datasets/{id}/parcels` per parcel. `load` -> `GET /datasets/{id}`
 *   plus `GET /datasets/{id}/parcels` (active parcels only).
 * - The contract has no endpoint that lists or deletes datasets. `list` and
 *   `remove` need the dataset ids kept in the browser, or a contract change.
 * - Geometry stays WGS84 GeoJSON (the default `crs`); the server snaps to the
 *   same 1 mm grid and returns 9 decimals, so a value read and saved back
 *   moves no corner.
 * - Concurrency: every parcel has an `ETag`; changes send `If-Match`. A 412
 *   maps to the `conflict` error, a 422 (`invalid-geometry`, with the shared
 *   reason codes) to `invalid-value`.
 * - Splits: the server applies a split plan with
 *   `POST /datasets/{id}/parcels/{parcelId}/split` (the cut lines, one atomic
 *   step, neighbours updated). The editor value holds the pieces, not the
 *   lines, so `save` needs the applied split plans as well. Planned shape:
 *   an optional `operations` list on `SaveInput`, filled by the edit page from
 *   the editor's split outcomes; the browser adapter ignores it.
 * - Other changes: new parcels -> `POST`, changed -> `PUT` with `If-Match`,
 *   removed -> `DELETE`. These are separate requests, so a save of several
 *   such changes is not atomic on the server; the adapter must report which
 *   ones were applied.
 */
import type { ParcelStore } from './ParcelStore.ts';

export interface RestStoreOptions {
  /** Base URL of parcel-service, for example the local development server. */
  readonly baseUrl: string;
}

export function createRestStore(options: RestStoreOptions): ParcelStore {
  throw new Error(`REST adapter not built yet (base URL ${options.baseUrl})`);
}
