/**
 * Optional raster basemap under the editor's layers. The editor itself makes
 * no network request: without a basemap the map is the offline background.
 */
import type { Map as MapLibreMap } from 'maplibre-gl';

/** Raster tiles in Web Mercator (EPSG:3857), for example an aerial photo. */
export interface RasterBasemap {
  readonly kind: 'raster';
  /** Name of the basemap in the map background choice, e.g. "Aerial photo". */
  readonly label: string;
  /** Tile URL templates with `{z}`, `{x}` and `{y}`. */
  readonly tiles: readonly string[];
  /** Shown on the map while the basemap is visible. Plain text. */
  readonly attribution: string;
  /** Tile size in pixels. Default 256. */
  readonly tileSize?: number;
  /** Lowest zoom with tiles. Default 0. */
  readonly minzoom?: number;
  /** Highest zoom with tiles; the map scales the last level up beyond it. Default 19. */
  readonly maxzoom?: number;
  /** `[west, south, east, north]` in WGS84; no tile outside it is requested. */
  readonly bounds?: readonly [west: number, south: number, east: number, north: number];
}

/** `'none'`: the offline background only. */
export type Basemap = 'none' | RasterBasemap;

export const BASEMAP_LAYER = 'pe-basemap';

/** Adds the basemap source and layer. Call before the editor layers, so it stays below them. */
export function addBasemap(map: MapLibreMap, basemap: RasterBasemap, visible: boolean): void {
  map.addSource(BASEMAP_LAYER, {
    type: 'raster',
    tiles: [...basemap.tiles],
    tileSize: basemap.tileSize ?? 256,
    minzoom: basemap.minzoom ?? 0,
    maxzoom: basemap.maxzoom ?? 19,
    ...(basemap.bounds === undefined ? {} : { bounds: [...basemap.bounds] }),
  });
  map.addLayer({
    id: BASEMAP_LAYER,
    type: 'raster',
    source: BASEMAP_LAYER,
    layout: { visibility: visible ? 'visible' : 'none' },
  });
}

/** Shows or hides the basemap; a hidden basemap requests no tiles. */
export function setBasemapVisible(map: MapLibreMap, visible: boolean): void {
  if (map.getLayer(BASEMAP_LAYER) === undefined) return;
  map.setLayoutProperty(BASEMAP_LAYER, 'visibility', visible ? 'visible' : 'none');
}
