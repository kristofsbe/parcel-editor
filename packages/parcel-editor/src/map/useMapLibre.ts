import { Map as MapLibreMap, type MapOptions, type StyleSpecification } from 'maplibre-gl';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { configureMapLibreWorker, isMapLibreWorkerConfigured } from './worker.ts';

/** Offline style: one background layer, no sources, no network requests. */
export const blankStyle: StyleSpecification = {
  version: 8,
  sources: {},
  layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#f2efe6' } }],
};

export type MapLibreOptions = Omit<MapOptions, 'container'>;

/**
 * Attaches map-scoped resources (Terra Draw, layers) once the style has
 * loaded. The returned teardown runs before the map is removed.
 */
export type MapAttach = (map: MapLibreMap) => (() => void) | undefined;

const liveMaps = new Set<MapLibreMap>();

/** Number of maps created by useMapLibre and not yet removed (leak check). */
export function liveMapCount(): number {
  return liveMaps.size;
}

/** Maps created by useMapLibre and not yet removed (for tests and debugging). */
export function liveMapInstances(): readonly MapLibreMap[] {
  return [...liveMaps];
}

/**
 * Creates one MapLibre map in the container and removes it on unmount.
 * Returns the map once its style has loaded and `attach` has run, otherwise null.
 * Options are read once, at mount; change the map through the returned instance.
 * React cleans up effects in hook order, so a separate effect could outlive the
 * map; `attach` keeps teardown ordered: attached resources first, then the map.
 */
export function useMapLibre(
  containerRef: RefObject<HTMLElement | null>,
  options: MapLibreOptions,
  attach?: MapAttach,
): MapLibreMap | null {
  const [map, setMap] = useState<MapLibreMap | null>(null);
  const initialOptions = useRef(options);
  const attachRef = useRef(attach);
  attachRef.current = attach;

  useEffect(() => {
    const container = containerRef.current;
    if (container === null) return undefined;
    let cancelled = false;
    let instance: MapLibreMap | undefined;
    let detach: (() => void) | undefined;
    const onLoad = (): void => {
      if (instance === undefined) return;
      detach = attachRef.current?.(instance);
      setMap(instance);
    };
    const create = (): void => {
      if (cancelled) return;
      instance = new MapLibreMap({ ...initialOptions.current, container });
      liveMaps.add(instance);
      instance.on('load', onLoad);
    };
    // The worker URL loads once, lazily (see worker.ts); after that the map
    // is created in the effect itself. An unmount before it loads creates nothing.
    if (isMapLibreWorkerConfigured()) create();
    else
      configureMapLibreWorker().then(create, (error: unknown) => {
        if (!cancelled) console.error(error);
      });
    return () => {
      cancelled = true;
      if (instance === undefined) return;
      instance.off('load', onLoad);
      detach?.();
      liveMaps.delete(instance);
      instance.remove();
      setMap(null);
    };
  }, [containerRef]);

  return map;
}
