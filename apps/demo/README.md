# Parcel editor demo

This TanStack Start app hosts the [React editor](../../packages/parcel-editor/README.md). Find a field by address, draw or split it on the aerial photo, then review and save the changes. The public demo saves parcels in this browser. A local build can connect to parcel-service. The sample set has five fields traced roughly on farmland in Haspengouw; their names and crops are made up.

## Run

From the repository root:

```sh
vp install
vp run demo:dev       # dev server (workerd through the Cloudflare Vite plugin)
vp run demo:build     # Worker build into apps/demo/.cloudflare/output/v1/
vp run demo:preview   # serves the build locally in workerd
```

The workspace packages resolve to their TypeScript source, so no package build is needed first.

## Routes

- `/`: parcel sets saved in this browser, with parcel count, total area and last save. On first load it offers the sample set.
- `/edit/$id`: the editor for one set. Save checks the parcels first and refuses an invalid value with the reason. Unsaved changes are kept as a draft and offered again after a reload. Leaving the page with unsaved changes asks first.

## Map and search

- Map background: the Flemish orthophoto mosaic (medium scale, winter images, most recent) from Digitaal Vlaanderen, as Web Mercator WMTS tiles (`src/map.ts`), free to reuse with attribution and without a key. The editor's "Map background" choice switches it off. Outside Flanders the photo has no tiles.
- Address search (`src/geocode.ts`, `src/components/PlaceSearch.tsx`): a labelled field and a Search button, no autocomplete. One request to Nominatim (OpenStreetMap) per search, Belgium only, at most 5 places; the same query again reuses the answer. The places are buttons; the first takes focus, and choosing one moves the map there and focuses the map. Results carry the OpenStreetMap attribution.
- The browser requests the tiles and the search results straight from those hosts. The route passes both services to the edit page; the page tests leave them out or pass stubs, and the proof harness answers both hosts with stubs and blocks every other host, so tests and proof runs stay offline.

## Storage

The pages use the `ParcelStore` interface in `src/store/ParcelStore.ts`. The localStorage adapter (`src/store/browserStore.ts`) keeps all sets under one versioned key, so a save is one write. Data it cannot read is reported, not overwritten.

To use the [REST adapter](src/store/restStore.ts), start [parcel-service](https://github.com/kristofsbe/parcel-service) locally. From the editor repository root run `VITE_PARCEL_SERVICE_URL=http://localhost:8080 vp run demo:dev` and open `http://localhost:5173`. Use a new sample set for this mode.

A set maps to a server dataset. Each split request commits the parent, pieces and affected neighbours together. Saving a set can require several requests. If one fails, earlier changes may already be on the server. Reload before reconciling changes. The service has no dataset listing or deletion endpoint, so this browser keeps a local list of dataset IDs. Removing a set from that list leaves it on the server. Drafts stay local in both modes.

## Server rendering

The Worker renders the page frame only. Storage, geometry and the map load in the browser. Measured in the local workerd preview (Apple M4): about 1 ms per warm request for `/` and `/edit/$id` (600 requests, maximum 2 ms), 17 ms for the first request after start. The Workers Free plan allows 10 ms of CPU time per request.

## Deploy

Deploys are run by hand with the `cf` CLI from this directory, after `vp run demo:build`. The Worker name and domain are in `cloudflare.config.ts`.

## Tests

- `vp test --project unit:demo`: the storage adapter and the Nominatim client with a stubbed fetch (Node).
- `vp test --project browser:demo`: the pages in Chromium, with axe checks, the place search with a stubbed geocoder and the map background choice.
