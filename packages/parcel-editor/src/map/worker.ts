import { setWorkerUrl } from 'maplibre-gl';

let configured = false;
let pending: Promise<void> | undefined;

/** True once the worker URL is set, so a map can be created right away. */
export function isMapLibreWorkerConfigured(): boolean {
  return configured;
}

/**
 * MapLibre 6 is ESM-only and loads its worker from a URL. Under Vite the
 * default URL (next to the pre-bundled module) does not exist, so point it at
 * the worker file that Vite emits.
 *
 * The worker URL is imported lazily: a static `?worker&url` import would run
 * the worker module when the package is imported on a server (Node has no
 * `self`). Called from the map effect, which only runs in a browser. Safe to
 * call more than once; a failed load is retried on the next call.
 */
export function configureMapLibreWorker(): Promise<void> {
  pending ??= import('maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url').then(
    (module) => {
      setWorkerUrl(module.default);
      configured = true;
    },
    (error: unknown) => {
      pending = undefined;
      throw error;
    },
  );
  return pending;
}
