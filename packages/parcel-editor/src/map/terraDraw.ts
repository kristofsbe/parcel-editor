import type { Map as MapLibreMap } from 'maplibre-gl';
import {
  TerraDraw,
  TerraDrawLineStringMode,
  TerraDrawPolygonMode,
  type GeoJSONStoreFeatures,
  type TerraDrawMouseEvent,
} from 'terra-draw';
import { TerraDrawMapLibreGLAdapter } from 'terra-draw-maplibre-gl-adapter';
import { useCallback, useEffect, useRef } from 'react';
import type { MapAttach } from './useMapLibre.ts';

/** [longitude, latitude] in WGS84 degrees. */
export type LngLat = readonly [lng: number, lat: number];

export type DrawMode = 'static' | 'polygon' | 'cut';

export type PlacedPoint = { kind: 'corner' | 'cut-end'; lngLat: LngLat };

export type FinishedShape = { kind: 'polygon'; ring: LngLat[] } | { kind: 'cut'; line: LngLat[] };

export type DrawCallbacks = {
  onPlace?: (point: PlacedPoint) => void;
  onFinish?: (shape: FinishedShape) => void;
};

type ClickHook = (event: TerraDrawMouseEvent) => void;

// Terra Draw reports finished features, not single clicks. These modes call
// hooks around each click so the editor can emit one command per point that
// Terra Draw actually commits (a click it ignores, such as a second click on
// the first corner, emits nothing).
class PolygonClickMode extends TerraDrawPolygonMode {
  beforeClick: ClickHook = () => undefined;
  afterClick: ClickHook = () => undefined;
  override onClick(event: TerraDrawMouseEvent): void {
    this.beforeClick(event);
    super.onClick(event);
    this.afterClick(event);
  }
}

class CutClickMode extends TerraDrawLineStringMode {
  beforeClick: ClickHook = () => undefined;
  afterClick: ClickHook = () => undefined;
  override onClick(event: TerraDrawMouseEvent): void {
    this.beforeClick(event);
    super.onClick(event);
    this.afterClick(event);
  }
}

type FeatureId = NonNullable<GeoJSONStoreFeatures['id']>;

const liveDraws = new Set<TerraDraw>();

/** Number of Terra Draw instances started and not yet stopped (leak check). */
export function liveTerraDrawCount(): number {
  return liveDraws.size;
}

const toLngLat = (position: number[]): LngLat => [position[0] ?? NaN, position[1] ?? NaN];

/**
 * Coordinates Terra Draw has committed for the shape being drawn in `mode`,
 * in click order. The moving point under the cursor is not included.
 */
function committedPoints(draw: TerraDraw, mode: string): LngLat[] {
  const feature = draw
    .getSnapshot()
    .find((f) => f.properties['mode'] === mode && f.properties['currentlyDrawing'] === true);
  const geometry = feature?.geometry;
  if (geometry?.type === 'Polygon') {
    const count = feature?.properties['committedCoordinateCount'];
    const ring = geometry.coordinates[0] ?? [];
    return ring.slice(0, typeof count === 'number' ? count : 0).map(toLngLat);
  }
  if (geometry?.type === 'LineString') {
    // The last position follows the cursor until the next click.
    return geometry.coordinates.slice(0, -1).map(toLngLat);
  }
  return [];
}

/**
 * Starts Terra Draw on a loaded map with click-to-place modes:
 * polygon corners and cut-line points are placed with single clicks.
 * Returns a stop function that removes it again.
 */
export function startTerraDraw(
  map: MapLibreMap,
  callbacks: () => DrawCallbacks,
): { draw: TerraDraw; reset: () => void; stop: () => void } {
  const polygon = new PolygonClickMode({ modeName: 'polygon' });
  const cut = new CutClickMode({ modeName: 'cut' });
  const draw = new TerraDraw({
    adapter: new TerraDrawMapLibreGLAdapter({ map }),
    modes: [polygon, cut],
  });

  let finished: { id: FeatureId; shape: FinishedShape } | undefined;
  draw.on('finish', (id) => {
    const geometry = draw.getSnapshotFeature(id)?.geometry;
    if (geometry?.type === 'Polygon') {
      finished = {
        id,
        shape: { kind: 'polygon', ring: (geometry.coordinates[0] ?? []).map(toLngLat) },
      };
    } else if (geometry?.type === 'LineString') {
      finished = { id, shape: { kind: 'cut', line: geometry.coordinates.map(toLngLat) } };
    }
  });

  let before: LngLat[] = [];
  const remember = (event: TerraDrawMouseEvent, mode: string): void => {
    finished = undefined;
    before = event.button === 'left' ? committedPoints(draw, mode) : [];
  };

  const flush = (event: TerraDrawMouseEvent, mode: string, kind: PlacedPoint['kind']): void => {
    if (event.button !== 'left') return;
    const done = finished;
    finished = undefined;
    // The finished feature leaves Terra Draw: the editor's store renders parcels and lines.
    if (done !== undefined) draw.removeFeatures([done.id]);
    // Emit only what Terra Draw committed in this click, with its coordinate.
    // A click that closes a polygon commits no new corner; the second click
    // of a cut commits its end point and finishes the line.
    const after =
      done === undefined
        ? committedPoints(draw, mode)
        : done.shape.kind === 'cut'
          ? done.shape.line
          : before;
    const { onPlace, onFinish } = callbacks();
    if (after.length > before.length) {
      const lngLat = after[after.length - 1];
      if (lngLat !== undefined) onPlace?.({ kind, lngLat });
    }
    before = [];
    if (done !== undefined) onFinish?.(done.shape);
  };
  polygon.beforeClick = (event) => remember(event, 'polygon');
  polygon.afterClick = (event) => flush(event, 'polygon', 'corner');
  cut.beforeClick = (event) => remember(event, 'cut');
  cut.afterClick = (event) => flush(event, 'cut', 'cut-end');

  draw.start();
  liveDraws.add(draw);
  return {
    draw,
    reset: () => {
      // Drop the shape in progress (the store changed it another way).
      const mode = draw.getMode();
      if (mode === 'static') return;
      draw.setMode('static');
      draw.setMode(mode);
    },
    stop: () => {
      liveDraws.delete(draw);
      draw.stop();
    },
  };
}

export type TerraDrawOptions = {
  /**
   * Drop the shape in progress after each committed corner or cut point.
   * Every click then reports one point, and the store alone holds (and draws)
   * the drawing and cut line.
   */
  resetAfterPlace?: boolean;
};

/**
 * Keeps Terra Draw's mode and callbacks in sync with React. Pass the returned
 * `attach` to useMapLibre: it starts Terra Draw when the map has loaded and
 * stops it before the map is removed.
 */
export function useTerraDraw(
  mode: DrawMode,
  callbacks: DrawCallbacks,
  options: TerraDrawOptions = {},
): MapAttach {
  const callbacksRef = useRef(callbacks);
  callbacksRef.current = callbacks;
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const drawRef = useRef<TerraDraw | null>(null);

  const attach = useCallback<MapAttach>((map) => {
    let stopped = false;
    const started = startTerraDraw(map, () => {
      const { onPlace, onFinish } = callbacksRef.current;
      const wrapped: DrawCallbacks = {
        onPlace: (point) => {
          onPlace?.(point);
          // Reset after Terra Draw has finished handling this click.
          if (
            (point.kind === 'corner' || point.kind === 'cut-end') &&
            optionsRef.current.resetAfterPlace === true
          ) {
            queueMicrotask(() => {
              if (!stopped) started.reset();
            });
          }
        },
      };
      if (onFinish) wrapped.onFinish = onFinish;
      return wrapped;
    });
    started.draw.setMode(modeRef.current);
    drawRef.current = started.draw;
    return () => {
      stopped = true;
      drawRef.current = null;
      started.stop();
    };
  }, []);

  useEffect(() => {
    drawRef.current?.setMode(mode);
  }, [mode]);

  return attach;
}
