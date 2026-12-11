/**
 * What the map shows, computed from the editor state: parcels, the selected
 * parcel's corners, the drawing in progress, split-plan or divide lines and
 * the preview pieces. Grid points become WGS84 only here, through fromGrid.
 */
import { fromGrid, vertices, type GridPoint, type ValidPolygon } from '@kristofsbe/parcel-geom';
import type { EditorState } from '../state/index.ts';

type Position = [lng: number, lat: number];

export type MapFeature = {
  type: 'Feature';
  id?: number;
  properties: Record<string, string | number | boolean>;
  geometry:
    | { type: 'Polygon'; coordinates: Position[][] }
    | { type: 'LineString'; coordinates: Position[] }
    | { type: 'Point'; coordinates: Position };
};

export type MapCollection = { type: 'FeatureCollection'; features: MapFeature[] };

/** One GeoJSON source per layer group; see map/layers.ts. */
export type MapData = {
  readonly parcels: MapCollection;
  readonly preview: MapCollection;
  readonly lines: MapCollection;
  readonly draft: MapCollection;
  readonly corners: MapCollection;
};

const pos = (p: GridPoint): Position => {
  const [lng, lat] = fromGrid(p);
  return [lng, lat];
};

const collection = (features: MapFeature[]): MapCollection => ({
  type: 'FeatureCollection',
  features,
});

const polygonFeature = (
  polygon: ValidPolygon,
  properties: MapFeature['properties'],
): MapFeature => ({
  type: 'Feature',
  properties,
  geometry: { type: 'Polygon', coordinates: [polygon.ring.map(pos)] },
});

const lineFeature = (
  points: readonly GridPoint[],
  properties: MapFeature['properties'],
): MapFeature => ({
  type: 'Feature',
  properties,
  geometry: { type: 'LineString', coordinates: points.map(pos) },
});

const pointFeature = (p: GridPoint, properties: MapFeature['properties']): MapFeature => ({
  type: 'Feature',
  properties,
  geometry: { type: 'Point', coordinates: pos(p) },
});

function cutDraftFeatures(points: readonly GridPoint[]): MapFeature[] {
  const features: MapFeature[] = points.map((p, i) =>
    pointFeature(p, {
      index: i,
      kind: 'cut',
      last: points.length >= 2 && i === points.length - 1,
    }),
  );
  if (points.length >= 2) {
    features.unshift(lineFeature(points, { kind: 'cut' }));
  }
  return features;
}

export function mapData(state: EditorState): MapData {
  const { document, selection, draft } = state;
  const planTarget =
    draft.kind === 'cutting' || draft.kind === 'split-plan' || draft.kind === 'divide-preview'
      ? draft.targetId
      : null;
  const parcels = document.parcels.map((p) =>
    polygonFeature(p.polygon, {
      id: p.id,
      name: p.name,
      selected: p.id === selection,
      target: p.id === planTarget,
    }),
  );

  const selected = document.parcels.find((p) => p.id === selection);
  const corners =
    selected === undefined
      ? []
      : vertices(selected.polygon).map((v, i) => pointFeature(v, { index: i, kind: 'corner' }));

  let preview: MapFeature[] = [];
  let lines: MapFeature[] = [];
  let draftFeatures: MapFeature[] = [];
  if (draft.kind === 'cutting') {
    draftFeatures = cutDraftFeatures(draft.points);
    if (draft.preview?.ok) {
      preview = draft.preview.pieces.map((p, i) => polygonFeature(p, { index: i, shade: i % 4 }));
    }
  } else if (draft.kind === 'split-plan') {
    lines = draft.lines.map((l, i) => lineFeature(l, { index: i }));
    if (draft.pendingLine.length > 0) {
      draftFeatures = cutDraftFeatures(draft.pendingLine);
    }
    const activePreview =
      draft.pendingLine.length >= 2 && draft.pendingPreview?.ok
        ? draft.pendingPreview
        : draft.preview.ok
          ? draft.preview
          : null;
    if (activePreview !== null) {
      preview = activePreview.pieces.map((p, i) => polygonFeature(p, { index: i, shade: i % 4 }));
    }
  } else if (draft.kind === 'divide-preview') {
    lines = draft.lines.map((l, i) => lineFeature(l, { index: i }));
    preview = draft.pieces.map((p, i) => polygonFeature(p, { index: i, shade: i % 4 }));
  } else if (draft.kind === 'drawing') {
    draftFeatures = draft.points.map((p, i) => pointFeature(p, { index: i, first: i === 0 }));
    if (draft.points.length >= 2) {
      draftFeatures.unshift(lineFeature(draft.points, { kind: 'outline' }));
    }
  }

  return {
    parcels: collection(parcels),
    preview: collection(preview),
    lines: collection(lines),
    draft: collection(draftFeatures),
    corners: collection(corners),
  };
}

/** Bounding box [[west, south], [east, north]] of all parcels, or null when there are none. */
export function parcelBounds(state: EditorState): [Position, Position] | null {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const p of state.document.parcels) {
    for (const v of vertices(p.polygon)) {
      const [lng, lat] = pos(v);
      west = Math.min(west, lng);
      east = Math.max(east, lng);
      south = Math.min(south, lat);
      north = Math.max(north, lat);
    }
  }
  return Number.isFinite(west)
    ? [
        [west, south],
        [east, north],
      ]
    : null;
}
