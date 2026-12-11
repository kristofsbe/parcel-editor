import 'maplibre-gl/dist/maplibre-gl.css';
import { afterEach, describe, expect, test, vi } from 'vite-plus/test';
import { userEvent } from 'vite-plus/test/browser/context';
import { ParcelMap } from './ParcelMap.tsx';
import { liveMapCount } from './useMapLibre.ts';
import { liveTerraDrawCount, type FinishedShape, type PlacedPoint } from './terraDraw.ts';
import { mount, pixelToLngLat, type Mounted } from '../test/render.tsx';

const center = [4.35, 50.85] as const;
const zoom = 16;
const size = { width: 512, height: 512 };

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

async function renderEditor(mode: 'static' | 'polygon' | 'cut') {
  const placed: PlacedPoint[] = [];
  const finished: FinishedShape[] = [];
  mounted = mount(
    <ParcelMap
      mode={mode}
      center={[...center]}
      zoom={zoom}
      onPlace={(p) => placed.push(p)}
      onFinish={(s) => finished.push(s)}
    />,
    size,
  );
  const host = mounted.host;
  await vi.waitFor(
    () => {
      expect(host.querySelector('[data-ready="true"]')).not.toBeNull();
      expect(liveTerraDrawCount()).toBe(1);
    },
    { timeout: 10_000 },
  );
  const canvas = host.querySelector('canvas');
  if (canvas === null) throw new Error('no map canvas');
  return { host, canvas, placed, finished };
}

const near = (actual: readonly number[], expected: readonly number[]) => {
  expect(actual).toHaveLength(2);
  expect(actual[0]).toBeCloseTo(expected[0] ?? NaN, 7);
  expect(actual[1]).toBeCloseTo(expected[1] ?? NaN, 7);
};

describe('ParcelMap (MapLibre 6 + Terra Draw)', () => {
  test('StrictMode mount, unmount, mount leaves one live map and one Terra Draw', async () => {
    const errors = vi.spyOn(console, 'error');
    const first = await renderEditor('static');
    expect(liveMapCount()).toBe(1);
    expect(liveTerraDrawCount()).toBe(1);
    expect(first.host.querySelectorAll('canvas')).toHaveLength(1);

    mounted?.unmount();
    mounted = undefined;
    expect(liveMapCount()).toBe(0);
    expect(liveTerraDrawCount()).toBe(0);

    const second = await renderEditor('static');
    expect(liveMapCount()).toBe(1);
    expect(liveTerraDrawCount()).toBe(1);
    expect(second.host.querySelectorAll('canvas')).toHaveLength(1);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  test('polygon corners are placed with single clicks and reported as lon/lat', async () => {
    const { canvas, placed, finished } = await renderEditor('polygon');
    const corners: [number, number][] = [
      [100, 100],
      [400, 120],
      [380, 400],
      [120, 380],
    ];
    for (const [x, y] of corners) {
      await userEvent.click(canvas, { position: { x, y } });
    }
    expect(placed.map((p) => p.kind)).toEqual(['corner', 'corner', 'corner', 'corner']);
    placed.forEach((p, i) =>
      near(p.lngLat, pixelToLngLat(corners[i] ?? [0, 0], center, zoom, size)),
    );
    expect(finished).toHaveLength(0);

    // Clicking the first corner again closes the ring (no drag, no double click).
    await userEvent.click(canvas, { position: { x: 100, y: 100 } });
    expect(placed).toHaveLength(4);
    expect(finished).toHaveLength(1);
    const shape = finished[0];
    if (shape?.kind !== 'polygon') throw new Error('expected a polygon');
    expect(shape.ring).toHaveLength(5);
    near(shape.ring[4] ?? [], shape.ring[0] ?? []);
    // Terra Draw may rewind the ring (RFC 7946 winding), so compare as a set.
    for (const { lngLat } of placed) {
      const match = shape.ring.some(
        ([lng, lat]) => Math.abs(lng - lngLat[0]) < 1e-8 && Math.abs(lat - lngLat[1]) < 1e-8,
      );
      expect(match).toBe(true);
    }
  });

  test('a second click on the first corner is ignored and places nothing', async () => {
    const { canvas, placed } = await renderEditor('polygon');
    await userEvent.click(canvas, { position: { x: 100, y: 100 } });
    await userEvent.click(canvas, { position: { x: 100, y: 100 } });
    expect(placed).toHaveLength(1);
    await userEvent.click(canvas, { position: { x: 400, y: 120 } });
    expect(placed).toHaveLength(2);
    // The emitted point is the coordinate Terra Draw committed.
    near(placed[1]?.lngLat ?? [], pixelToLngLat([400, 120], center, zoom, size));
  });

  test('a cut line is single clicks finished by clicking the last point again', async () => {
    const { canvas, placed, finished } = await renderEditor('cut');
    const points: [number, number][] = [
      [60, 256],
      [256, 200],
      [450, 300],
    ];
    for (const [x, y] of points) {
      await userEvent.click(canvas, { position: { x, y } });
    }
    expect(placed.map((p) => p.kind)).toEqual(['cut-end', 'cut-end', 'cut-end']);
    placed.forEach((p, i) =>
      near(p.lngLat, pixelToLngLat(points[i] ?? [0, 0], center, zoom, size)),
    );
    expect(finished).toHaveLength(0);

    // Clicking the last point again finishes the polyline without adding a fourth point.
    const last = points[points.length - 1]!;
    await userEvent.click(canvas, { position: { x: last[0], y: last[1] } });
    expect(placed).toHaveLength(3);
    expect(finished).toHaveLength(1);
    const shape = finished[0];
    if (shape?.kind !== 'cut') throw new Error('expected a cut line');
    expect(shape.line).toHaveLength(3);
    shape.line.forEach((p, i) => near(p, placed[i]?.lngLat ?? []));
  });
});
