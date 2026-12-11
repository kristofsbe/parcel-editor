import { StrictMode, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';

export type Mounted = { host: HTMLDivElement; root: Root; unmount: () => void };

/** Renders into a fixed-size host so map pixels are predictable. */
export function mount(ui: ReactNode, size = { width: 512, height: 512 }): Mounted {
  const host = document.createElement('div');
  host.style.width = `${size.width}px`;
  host.style.height = `${size.height}px`;
  host.style.position = 'relative';
  document.body.append(host);
  const root = createRoot(host);
  root.render(<StrictMode>{ui}</StrictMode>);
  return {
    host,
    root,
    unmount: () => {
      root.unmount();
      host.remove();
    },
  };
}

/**
 * Web Mercator with MapLibre's 512 px tiles, written out independently of
 * MapLibre: the screen position (x, y) in a w x h container centred on
 * `center` at `zoom` maps to this longitude and latitude.
 */
export function pixelToLngLat(
  [x, y]: readonly [number, number],
  center: readonly [number, number],
  zoom: number,
  size: { width: number; height: number },
): [number, number] {
  const world = 512 * 2 ** zoom;
  const [lng0, lat0] = center;
  const cx = ((lng0 + 180) / 360) * world;
  const phi = (lat0 * Math.PI) / 180;
  const cy = ((1 - Math.log(Math.tan(Math.PI / 4 + phi / 2)) / Math.PI) / 2) * world;
  const wx = cx + (x - size.width / 2);
  const wy = cy + (y - size.height / 2);
  const lng = (wx / world) * 360 - 180;
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * wy) / world))) * 180) / Math.PI;
  return [lng, lat];
}

/** Inverse of pixelToLngLat: the screen position of a longitude and latitude. */
export function lngLatToPixel(
  [lng, lat]: readonly [number, number],
  center: readonly [number, number],
  zoom: number,
  size: { width: number; height: number },
): [number, number] {
  const world = 512 * 2 ** zoom;
  const mercY = (la: number): number => {
    const phi = (la * Math.PI) / 180;
    return ((1 - Math.log(Math.tan(Math.PI / 4 + phi / 2)) / Math.PI) / 2) * world;
  };
  const x = ((lng - center[0]) / 360) * world + size.width / 2;
  const y = mercY(lat) - mercY(center[1]) + size.height / 2;
  return [x, y];
}
