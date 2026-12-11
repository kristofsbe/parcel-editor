import type { Map as MapLibreMap } from 'maplibre-gl';
import {
  TerraDraw,
  TerraDrawLineStringMode,
  TerraDrawPolygonMode,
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

// Terra Draw reports finished features, not single clicks. These modes call a
// hook after each click so the editor can emit one command per placed point.
class PolygonClickMode extends TerraDrawPolygonMode {
  afterClick: ClickHook = () => undefined;
  override onClick(event: TerraDrawMouseEvent): void {
    super.onClick(event);
    this.afterClick(event);
  }
}

class CutClickMode extends TerraDrawLineStringMode {
  afterClick: ClickHook = () => undefined;
  override onClick(event: TerraDrawMouseEvent): void {
    super.onClick(event);
    this.afterClick(event);
  }
}

const liveDraws = new Set<TerraDraw>();

/** Number of Terra Draw instances started and not yet stopped (leak check). */
export function liveTerraDrawCount(): number {
  return liveDraws.size;
}

const toLngLat = (position: number[]): LngLat => [position[0] ?? NaN, position[1] ?? NaN];

/**
 * Starts Terra Draw on a loaded map with click-to-place modes:
 * polygon corners and the two end points of a cut line are placed with
 * single clicks. Returns a stop function that removes it again.
 */
export function startTerraDraw(
  map: MapLibreMap,
  callbacks: () => DrawCallbacks,
): { draw: TerraDraw; stop: () => void } {
  const polygon = new PolygonClickMode({ modeName: 'polygon' });
  const cut = new CutClickMode({ modeName: 'cut', finishOnNthCoordinate: 2 });
  const draw = new TerraDraw({
    adapter: new TerraDrawMapLibreGLAdapter({ map }),
    modes: [polygon, cut],
  });

  let finished: FinishedShape | undefined;
  draw.on('finish', (id) => {
    const geometry = draw.getSnapshotFeature(id)?.geometry;
    if (geometry?.type === 'Polygon') {
      finished = { kind: 'polygon', ring: (geometry.coordinates[0] ?? []).map(toLngLat) };
    } else if (geometry?.type === 'LineString') {
      finished = { kind: 'cut', line: geometry.coordinates.map(toLngLat) };
    }
  });

  const flush = (event: TerraDrawMouseEvent, kind: PlacedPoint['kind']): void => {
    if (event.button !== 'left') return;
    const shape = finished;
    finished = undefined;
    const { onPlace, onFinish } = callbacks();
    // A click that closes a polygon places no new corner; the second click
    // of a cut places its end point and then finishes the line.
    if (kind === 'cut-end' || shape === undefined) {
      onPlace?.({ kind, lngLat: [event.lng, event.lat] });
    }
    if (shape !== undefined) onFinish?.(shape);
  };
  polygon.afterClick = (event) => flush(event, 'corner');
  cut.afterClick = (event) => flush(event, 'cut-end');

  draw.start();
  liveDraws.add(draw);
  return {
    draw,
    stop: () => {
      liveDraws.delete(draw);
      draw.stop();
    },
  };
}

/**
 * Keeps Terra Draw's mode and callbacks in sync with React. Pass the returned
 * `attach` to useMapLibre: it starts Terra Draw when the map has loaded and
 * stops it before the map is removed.
 */
export function useTerraDraw(mode: DrawMode, callbacks: DrawCallbacks): MapAttach {
  const callbacksRef = useRef(callbacks);
  callbacksRef.current = callbacks;
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const drawRef = useRef<TerraDraw | null>(null);

  const attach = useCallback<MapAttach>((map) => {
    const { draw, stop } = startTerraDraw(map, () => callbacksRef.current);
    draw.setMode(modeRef.current);
    drawRef.current = draw;
    return () => {
      drawRef.current = null;
      stop();
    };
  }, []);

  useEffect(() => {
    drawRef.current?.setMode(mode);
  }, [mode]);

  return attach;
}
