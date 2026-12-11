import { NavigationControl, type Map as MapLibreMap } from 'maplibre-gl';
import { useCallback, useEffect, useRef } from 'react';
import { addEditorLayers, setEditorData } from './layers.ts';
import type { MapData } from './mapData.ts';
import { useTerraDraw, type DrawCallbacks, type DrawMode, type LngLat } from './terraDraw.ts';
import { blankStyle, useMapLibre, type MapAttach, type MapLibreOptions } from './useMapLibre.ts';

export type ParcelMapProps = DrawCallbacks & {
  /** What a click on the map places: nothing, a polygon corner or a cut end point. */
  mode: DrawMode;
  /** Initial camera; read once at mount. */
  center?: [lng: number, lat: number];
  zoom?: number;
  /** Accessible name of the map canvas; read once at mount. */
  label?: string;
  /** Store data to draw (parcels, preview pieces, lines, drawing, corners). */
  data?: MapData;
  /** A click on the map while `mode` is 'static'. */
  onSelectAt?: (lngLat: LngLat) => void;
  /**
   * Drop Terra Draw's polygon after each committed corner, so every click
   * reports one corner and the store alone holds the drawing.
   */
  resetAfterPlace?: boolean;
  /** Receives the map once it is ready, and null when it is removed. */
  onMap?: (map: MapLibreMap | null) => void;
  className?: string;
};

const defaultCenter: [number, number] = [4.35, 50.85];

export function ParcelMap({
  mode,
  center = defaultCenter,
  zoom = 16,
  label = 'Map',
  data,
  onPlace,
  onFinish,
  onSelectAt,
  resetAfterPlace = false,
  onMap,
  className,
}: ParcelMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const options: MapLibreOptions = {
    style: blankStyle,
    center,
    zoom,
    attributionControl: false,
    fadeDuration: 0,
    locale: { 'Map.Title': label },
  };
  const callbacks: DrawCallbacks = {};
  if (onPlace) callbacks.onPlace = onPlace;
  if (onFinish) callbacks.onFinish = onFinish;
  const attachDraw = useTerraDraw(mode, callbacks, { resetAfterPlace });

  const modeRef = useRef(mode);
  modeRef.current = mode;
  const selectRef = useRef(onSelectAt);
  selectRef.current = onSelectAt;

  // Layers first, so Terra Draw's own layers stay on top; teardown in reverse.
  const attach = useCallback<MapAttach>(
    (map) => {
      addEditorLayers(map);
      map.addControl(new NavigationControl({ showCompass: false }), 'top-right');
      const onClick = (event: { lngLat: { lng: number; lat: number } }): void => {
        if (modeRef.current === 'static') selectRef.current?.([event.lngLat.lng, event.lngLat.lat]);
      };
      map.on('click', onClick);
      const detach = attachDraw(map);
      return () => {
        detach?.();
        map.off('click', onClick);
      };
    },
    [attachDraw],
  );
  const map = useMapLibre(containerRef, options, attach);

  useEffect(() => {
    if (map !== null && data !== undefined) setEditorData(map, data);
  }, [map, data]);

  const onMapRef = useRef(onMap);
  onMapRef.current = onMap;
  useEffect(() => {
    onMapRef.current?.(map);
    return () => onMapRef.current?.(null);
  }, [map]);

  return (
    <div
      ref={containerRef}
      className={className}
      data-mode={mode}
      data-ready={map !== null}
      style={{ width: '100%', height: '100%' }}
    />
  );
}
