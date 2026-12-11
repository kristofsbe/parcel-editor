/**
 * Map background of the live demo: the Flemish orthophoto mosaic (winter
 * images, medium scale, most recent) from Digitaal Vlaanderen, as Web
 * Mercator WMTS tiles. Free to reuse with attribution; no key.
 */
import type { RasterBasemap } from '@kristofsbe/parcel-editor';
import { TEXT } from './text.ts';

export const AERIAL_TILES =
  'https://geo.api.vlaanderen.be/OMWRGBMRVL/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=omwrgbmrvl&STYLE=&FORMAT=image/png&TILEMATRIXSET=GoogleMapsVL&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}';

export const AERIAL: RasterBasemap = {
  kind: 'raster',
  label: TEXT.map.aerial,
  tiles: [AERIAL_TILES],
  attribution: TEXT.map.aerialAttribution,
  maxzoom: 19,
  // The layer's WGS84 bounding box from the service's capabilities.
  bounds: [2.53, 50.685, 5.92, 51.52],
};
