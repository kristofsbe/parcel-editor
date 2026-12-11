import { useRef } from 'react';
import { blankStyle, useMapLibre, type MapLibreOptions } from './map/useMapLibre.ts';
import { useTerraDraw, type DrawCallbacks, type DrawMode } from './map/terraDraw.ts';

export type ParcelEditorProps = DrawCallbacks & {
  /** What a click on the map places: nothing, a polygon corner or a cut end point. */
  mode: DrawMode;
  /** Initial camera; read once at mount. */
  center?: [lng: number, lat: number];
  zoom?: number;
};

const defaultCenter: [number, number] = [4.35, 50.85];

export function ParcelEditor({
  mode,
  center = defaultCenter,
  zoom = 16,
  onPlace,
  onFinish,
}: ParcelEditorProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const options: MapLibreOptions = {
    style: blankStyle,
    center,
    zoom,
    attributionControl: false,
    fadeDuration: 0,
  };
  const callbacks: DrawCallbacks = {};
  if (onPlace) callbacks.onPlace = onPlace;
  if (onFinish) callbacks.onFinish = onFinish;
  const attachDraw = useTerraDraw(mode, callbacks);
  const map = useMapLibre(containerRef, options, attachDraw);

  // draft: needs Gemini pass
  return (
    <div
      ref={containerRef}
      className="parcel-editor-map"
      role="application"
      aria-label="Parcel map"
      data-mode={mode}
      data-ready={map !== null}
      style={{ width: '100%', height: '100%' }}
    />
  );
}
