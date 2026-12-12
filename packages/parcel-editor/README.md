# @kristofsbe/parcel-editor

A React component to draw, split and name land parcels on a MapLibre map. Every action works with single clicks or with the keyboard only. Shapes are kept on a 1 mm grid in Belgian Lambert 2008 (EPSG:3812), and the editor refuses invalid or overlapping parcels.

## Install

The package is not on npm. Each GitHub release has the tarball and a `SHA256SUMS` file. Check the hash, then install the file:

```sh
VERSION=0.3.1
BASE=https://github.com/kristofsbe/parcel-editor/releases/download/v$VERSION
curl -fLO "$BASE/kristofsbe-parcel-editor-$VERSION.tgz"
curl -fLO "$BASE/SHA256SUMS"
sha256sum --check --ignore-missing SHA256SUMS
pnpm add "./kristofsbe-parcel-editor-$VERSION.tgz" react react-dom
```

- Peer dependencies: `react` and `react-dom` 19.3 or later.
- Installed with it: `maplibre-gl` 6.22.0, `terra-draw` 1.40.0, `terra-draw-maplibre-gl-adapter` 1.5.0 and `proj4` 2.23.0.
- The geometry code (`parcel-geom`) is bundled in.

## Host requirements

The editor needs a [Vite](https://vite.dev) build for the browser. MapLibre runs a web worker, and the editor loads it with a `?worker&url` import that Vite turns into a worker file.

Exclude `maplibre-gl` from dependency pre-bundling. Without it, the Vite dev server fails to start with `UNLOADABLE_DEPENDENCY ... maplibre-gl-worker.mjs?worker&url`.

```ts
// vite.config.ts
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  optimizeDeps: { exclude: ['maplibre-gl'] },
});
```

Import the stylesheet once. It contains MapLibre's CSS; the host needs no Tailwind. The classes use the prefix `pe:` and do not reset the host's styles.

```ts
import '@kristofsbe/parcel-editor/styles.css';
```

The stylesheet import has its own type declaration, so it type-checks without bundler CSS types.

## Usage

```tsx
import '@kristofsbe/parcel-editor/styles.css';
import { ParcelEditor, type ParcelEditorValue } from '@kristofsbe/parcel-editor';
import { useState } from 'react';

const empty: ParcelEditorValue = { type: 'FeatureCollection', features: [] };

export function Parcels() {
  const [value, setValue] = useState<ParcelEditorValue>(empty);
  return <ParcelEditor value={value} onChange={setValue} center={[4.35, 50.85]} zoom={16} />;
}
```

## Server rendering

Importing the package on a server is safe: the worker is only loaded inside the map effect, which runs in the browser. A server render outputs the controls and an empty map container. The map appears once the component runs in the browser.

In an SSR framework, render the editor on the client only. This keeps the map, the canvas and the worker out of server rendering and hydration:

```tsx
import type { ParcelEditorProps } from '@kristofsbe/parcel-editor';
import { lazy, Suspense, useEffect, useState } from 'react';

const ParcelEditor = lazy(() =>
  import('@kristofsbe/parcel-editor').then((m) => ({ default: m.ParcelEditor })),
);

export function ClientParcelEditor(props: ParcelEditorProps) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return null;
  return (
    <Suspense fallback={null}>
      <ParcelEditor {...props} />
    </Suspense>
  );
}
```

The client bundle must still be built by Vite (see Host requirements).

## Value format

`value`, `defaultValue` and `onChange` use a GeoJSON FeatureCollection in WGS84 (RFC 7946), one Feature per parcel:

```json
{
  "type": "FeatureCollection",
  "features": [
    {
      "type": "Feature",
      "id": "p1",
      "geometry": {
        "type": "Polygon",
        "coordinates": [
          [
            [4.35, 50.85],
            [4.351, 50.85],
            [4.351, 50.851],
            [4.35, 50.85]
          ]
        ]
      },
      "properties": {
        "name": "North field",
        "description": "",
        "parentId": null,
        "declaredAreaMm2": null
      }
    }
  ]
}
```

- `id`: a non-empty string. A number is accepted and converted to its string form (`1` becomes `"1"`); `onChange` reports strings.
- `name`: must not be blank, as in the editor. Names are kept as given.
- `description`: a string.
- `parentId`: the id of the parcel it was split from, or `null`.
- `declaredAreaMm2`: the declared (legal) area as a positive whole number of mm², or `null`. Measured areas are not stored; the editor computes them from the shape.
- Polygons have one ring and no holes. Corners are snapped to the 1 mm grid, and parcels must not overlap or be smaller than 1 m².

Keep the coordinates as the editor reports them, with 9 decimals. The editor compares a new `value` with its own document; a value rounded to fewer decimals counts as a new document. Passing such a value back from `onChange` reloads the editor on every edit, which clears undo and announces a load.

Pass a stable value object, for example from `useState`. A new object with the same content on every render discards the user's edits.

A value that cannot be loaded (bad JSON shape, blank name, overlap and so on) is refused. The editor keeps its current parcels, shows the reason and announces it to screen readers.

## Props

On the main branch, the optional `onSplit(event: ParcelSplitEvent)` callback exposes the original polygon, cut lines and piece IDs so a host can replay the operation on a server. It runs before `onChange`. This callback was added after the packaged v0.3.1 release.

| Prop           | Type                                 | Default           | Notes                                                                      |
| -------------- | ------------------------------------ | ----------------- | -------------------------------------------------------------------------- |
| `value`        | `ParcelEditorValueInput`             |                   | Controlled value. Compared by identity.                                    |
| `defaultValue` | `ParcelEditorValueInput`             |                   | Uncontrolled initial value. Read once.                                     |
| `onChange`     | `(value: ParcelEditorValue) => void` |                   | Called after every change made in the editor.                              |
| `name`         | `string`                             |                   | Adds a hidden input with the value as GeoJSON text, for a `<form action>`. |
| `center`       | `[lng, lat]`                         | fit to parcels    | Initial map centre. Read once.                                             |
| `zoom`         | `number`                             | `16`              | Initial zoom. Read once.                                                   |
| `snapPixels`   | `number`                             | `10`              | Snap distance for map clicks, in screen pixels.                            |
| `basemap`      | `Basemap`                            | `'none'`          | Map background (see below). Read once.                                     |
| `label`        | `string`                             | `"Parcel editor"` | Accessible name of the editor region.                                      |
| `className`    | `string`                             |                   | Extra classes on the root element.                                         |
| `ref`          | `Ref<ParcelEditorHandle>`            |                   | Methods to move the map (see below).                                       |

The map is 24rem high by default and takes the width of its container. Set the CSS variable `--pe-map-height` on the editor or a parent to change the height, for example `max(22rem, calc(100dvh - 12rem))`.

### Map background

By default the map has a plain background and makes no network request. Pass a raster basemap to show tiles under the parcels, for example an aerial photo:

```tsx
import type { RasterBasemap } from '@kristofsbe/parcel-editor';

const aerial: RasterBasemap = {
  kind: 'raster',
  label: 'Aerial photo', // name in the "Map background" choice
  tiles: ['https://tiles.example/{z}/{x}/{y}.png'], // Web Mercator (EPSG:3857)
  attribution: 'Aerial photo © Example', // plain text, shown on the map
  maxzoom: 19, // optional: last zoom with tiles (default 19)
  bounds: [2.5, 49.5, 6.4, 51.5], // optional: [west, south, east, north], no requests outside
};

<ParcelEditor basemap={aerial} />;
```

With a basemap the editor shows a "Map background" radio group (the basemap or None) next to the tools. The attribution is shown while the basemap is visible; a hidden basemap requests no tiles. Your page's Content Security Policy must allow the tile host in `img-src` and `connect-src`.

### Moving the map

`ref` receives a `ParcelEditorHandle` with one method, `showArea(area)`. `area` is `{ bounds: [west, south, east, north] }` or `{ center: [lng, lat], zoom? }` in WGS84. The map moves there without animation and takes keyboard focus, so arrow keys pan at once. The editor has no place search of its own; the demo app shows one way to add it (`apps/demo/src/components/PlaceSearch.tsx`).

## Accessibility

All actions work with single clicks and with the keyboard; the shortcuts are listed in the editor. Results are announced in a polite live region and refusals in an alert region. The checks are automatic (axe-core) and simulated (a virtual screen reader); a manual pass with real screen readers is still to do.

## License

MIT
