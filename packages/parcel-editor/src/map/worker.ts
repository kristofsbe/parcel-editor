import { setWorkerUrl } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';

let configured = false;

/**
 * MapLibre 6 is ESM-only and loads its worker from a URL. Under Vite the
 * default URL (next to the pre-bundled module) does not exist, so point it at
 * the worker file that Vite emits. Safe to call more than once.
 */
export function configureMapLibreWorker(): void {
  if (configured) return;
  setWorkerUrl(workerUrl);
  configured = true;
}
