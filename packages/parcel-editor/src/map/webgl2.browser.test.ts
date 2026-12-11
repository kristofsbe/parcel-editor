import 'maplibre-gl/dist/maplibre-gl.css';
import { Map as MapLibreMap, type StyleSpecification } from 'maplibre-gl';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { configureMapLibreWorker } from './worker.ts';

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function rendererName(gl: WebGL2RenderingContext): string {
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const renderer: unknown = gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
  return String(renderer);
}

// Background and one GeoJSON fill: the fill goes through the worker, so a red
// centre pixel proves the worker URL, tiling and drawing all work.
const style: StyleSpecification = {
  version: 8,
  sources: {
    square: {
      type: 'geojson',
      data: {
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [4.349, 50.849],
              [4.351, 50.849],
              [4.351, 50.851],
              [4.349, 50.851],
              [4.349, 50.849],
            ],
          ],
        },
      },
    },
  },
  layers: [
    { id: 'background', type: 'background', paint: { 'background-color': '#0000ff' } },
    { id: 'square', type: 'fill', source: 'square', paint: { 'fill-color': '#ff0000' } },
  ],
};

describe('WebGL2 in the test browser', () => {
  test('a WebGL2 context can be created', async ({ annotate }) => {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    expect(gl).not.toBeNull();
    if (gl === null) return;
    await annotate(`WebGL2 renderer: ${rendererName(gl)}`);
    await annotate(`User agent: ${navigator.userAgent}`);
  });

  test('MapLibre renders a map and the pixels read back', async ({ annotate }) => {
    await configureMapLibreWorker();
    const container = document.createElement('div');
    container.style.width = '256px';
    container.style.height = '256px';
    document.body.append(container);
    const map = new MapLibreMap({
      container,
      style,
      center: [4.35, 50.85],
      zoom: 15,
      attributionControl: false,
      fadeDuration: 0,
      canvasContextAttributes: { preserveDrawingBuffer: true },
    });
    cleanups.push(() => {
      map.remove();
      container.remove();
    });

    await new Promise<void>((resolve, reject) => {
      map.once('idle', () => resolve());
      map.once('error', (event) => reject(event.error));
    });
    expect(map.loaded()).toBe(true);

    const gl = map.painter.context.gl;
    expect(gl).toBeInstanceOf(WebGL2RenderingContext);
    await annotate(`MapLibre renderer: ${rendererName(gl)}`);

    const read = (x: number, y: number): number[] => {
      const pixel = new Uint8Array(4);
      // WebGL rows start at the bottom.
      gl.readPixels(x, gl.drawingBufferHeight - 1 - y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      return [...pixel];
    };
    const w = gl.drawingBufferWidth;
    const h = gl.drawingBufferHeight;
    expect(read(Math.floor(w / 2), Math.floor(h / 2))).toEqual([255, 0, 0, 255]);
    expect(read(2, 2)).toEqual([0, 0, 255, 255]);
  });
});
