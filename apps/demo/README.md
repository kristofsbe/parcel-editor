<!-- draft: needs Gemini pass -->

# Parcel editor demo

A TanStack Start app that uses `@kristofsbe/parcel-editor`: a list of parcel sets, the editor, a review of changes, and save. Parcels are saved in the browser (localStorage); there is no backend. The sample set is made up.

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

## Storage

The pages use the `ParcelStore` interface in `src/store/ParcelStore.ts`. The localStorage adapter (`src/store/browserStore.ts`) keeps all sets under one versioned key, so a save is one write. Data it cannot read is reported, not overwritten. `src/store/restStore.ts` holds notes for a later adapter for parcel-service.

## Server rendering

The Worker renders the page frame only. Storage, geometry and the map load in the browser. Measured in the local workerd preview (Apple M4): about 1 ms per warm request for `/` and `/edit/$id` (600 requests, maximum 2 ms), 17 ms for the first request after start. The Workers Free plan allows 10 ms of CPU time per request.

## Deploy

Deploys are run by hand with the `cf` CLI from this directory, after `vp run demo:build`. The Worker name and domain are in `cloudflare.config.ts`.

## Tests

- `vp test --project unit:demo`: the storage adapter (Node).
- `vp test --project browser:demo`: the pages in Chromium, with axe checks.
