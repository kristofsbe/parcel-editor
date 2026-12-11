/**
 * MapLibre sources and layers for the store's data. Terra Draw only takes
 * clicks; everything the editor knows is drawn from these sources.
 */
import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
import type { MapCollection, MapData } from './mapData.ts';

const SOURCES = [
  'parcels',
  'preview',
  'lines',
  'draft',
  'corners',
] as const satisfies readonly (keyof MapData)[];

const sourceId = (name: keyof MapData): string => `pe-${name}`;

const empty: MapCollection = { type: 'FeatureCollection', features: [] };

// Colours have at least 3:1 contrast against the background (#f2efe6), WCAG 1.4.11.
const OUTLINE = '#1d4f8a';
const SELECTED = '#9a3412';
const LINE = '#b91c1c';
const SHADES = ['#1d4ed8', '#047857', '#7e22ce', '#b45309'] as const;

/** Adds the editor's sources and layers. Call once, after the style has loaded. */
export function addEditorLayers(map: MapLibreMap): void {
  for (const name of SOURCES) {
    map.addSource(sourceId(name), { type: 'geojson', data: empty });
  }
  map.addLayer({
    id: 'pe-parcels-fill',
    type: 'fill',
    source: sourceId('parcels'),
    paint: {
      'fill-color': ['case', ['get', 'selected'], SELECTED, OUTLINE],
      'fill-opacity': ['case', ['get', 'selected'], 0.22, 0.14],
    },
  });
  // A white casing keeps the outline visible on an aerial photo.
  map.addLayer({
    id: 'pe-parcels-casing',
    type: 'line',
    source: sourceId('parcels'),
    paint: { 'line-color': '#ffffff', 'line-width': 4, 'line-opacity': 0.85 },
  });
  map.addLayer({
    id: 'pe-parcels-outline',
    type: 'line',
    source: sourceId('parcels'),
    paint: { 'line-color': OUTLINE, 'line-width': 2 },
  });
  map.addLayer({
    id: 'pe-preview-fill',
    type: 'fill',
    source: sourceId('preview'),
    paint: {
      'fill-color': [
        'match',
        ['get', 'shade'],
        0,
        SHADES[0],
        1,
        SHADES[1],
        2,
        SHADES[2],
        SHADES[3],
      ],
      'fill-opacity': 0.35,
    },
  });
  map.addLayer({
    id: 'pe-preview-outline',
    type: 'line',
    source: sourceId('preview'),
    paint: { 'line-color': '#111827', 'line-width': 1.5 },
  });
  map.addLayer({
    id: 'pe-parcels-selected',
    type: 'line',
    source: sourceId('parcels'),
    filter: ['any', ['get', 'selected'], ['get', 'target']],
    paint: { 'line-color': SELECTED, 'line-width': 4 },
  });
  map.addLayer({
    id: 'pe-lines',
    type: 'line',
    source: sourceId('lines'),
    paint: { 'line-color': LINE, 'line-width': 3, 'line-dasharray': [2, 1] },
  });
  map.addLayer({
    id: 'pe-draft-outline',
    type: 'line',
    source: sourceId('draft'),
    filter: ['==', ['geometry-type'], 'LineString'],
    paint: {
      'line-color': ['case', ['==', ['get', 'kind'], 'cut'], LINE, SELECTED],
      'line-width': ['case', ['==', ['get', 'kind'], 'cut'], 3, 2],
      'line-dasharray': [1, 1],
    },
  });
  map.addLayer({
    id: 'pe-draft-points',
    type: 'circle',
    source: sourceId('draft'),
    filter: ['==', ['geometry-type'], 'Point'],
    paint: {
      'circle-radius': ['case', ['any', ['get', 'first'], ['get', 'last']], 7, 5],
      'circle-color': '#ffffff',
      'circle-stroke-color': ['case', ['==', ['get', 'kind'], 'cut'], LINE, SELECTED],
      'circle-stroke-width': 2,
    },
  });
  map.addLayer({
    id: 'pe-corners',
    type: 'circle',
    source: sourceId('corners'),
    paint: {
      'circle-radius': 4,
      'circle-color': '#ffffff',
      'circle-stroke-color': SELECTED,
      'circle-stroke-width': 2,
    },
  });
}

/** Replaces the data of every editor source. */
export function setEditorData(map: MapLibreMap, data: MapData): void {
  for (const name of SOURCES) {
    void map.getSource<GeoJSONSource>(sourceId(name))?.setData(data[name]);
  }
}
