// Basemap prop and background choice, and the showArea handle. The tiles are
// a data: URL, so the test makes no network request.
import './styles.css';
import axe from 'axe-core';
import { createRef } from 'react';
import { afterEach, describe, expect, test, vi } from 'vite-plus/test';
import { page, userEvent } from 'vite-plus/test/browser/context';
import type { RasterBasemap } from './map/basemap.ts';
import { liveMapInstances } from './map/useMapLibre.ts';
import type { ParcelEditorHandle } from './ParcelEditor.tsx';
import { renderEditor, type EditorHarness } from './test/editor.tsx';

let ui: EditorHarness | undefined;
afterEach(() => {
  ui?.unmount();
  ui = undefined;
});

/** A 1x1 grey PNG. */
const TILE =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVQI12PompUNAANBAZDkPfkpAAAAAElFTkSuQmCC';

const aerial: RasterBasemap = {
  kind: 'raster',
  label: 'Aerial photo',
  tiles: [TILE],
  attribution: 'Test imagery',
  maxzoom: 18,
};

async function violations(context: HTMLElement): Promise<string[]> {
  const result = await axe.run(context, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
    resultTypes: ['violations'],
  });
  return result.violations.map(
    (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`,
  );
}

const visibility = (): unknown =>
  liveMapInstances()[0]?.getLayoutProperty('pe-basemap', 'visibility');

describe('basemap', () => {
  test('default: offline background only, no background choice', async () => {
    ui = await renderEditor();
    const map = liveMapInstances()[0];
    expect(map?.getSource('pe-basemap')).toBeUndefined();
    expect(map?.getStyle().layers.map((l) => l.type)).not.toContain('raster');
    expect(page.getByRole('group', { name: 'Map background' }).query()).toBeNull();
  });

  test('raster basemap: shown with attribution, switched off and on by keyboard, axe clean', async () => {
    ui = await renderEditor({ basemap: aerial });
    expect(visibility()).toBe('visible');
    const map = liveMapInstances()[0];
    const layers = map?.getStyle().layers.map((l) => l.id) ?? [];
    expect(layers.indexOf('pe-basemap')).toBeLessThan(layers.indexOf('pe-parcels-fill'));
    await expect.element(page.getByText('Test imagery')).toBeVisible();
    const photo = page.getByRole('radio', { name: 'Aerial photo' });
    const none = page.getByRole('radio', { name: 'None' });
    await expect.element(photo).toBeChecked();
    expect(await violations(ui.host)).toEqual([]);

    (photo.element() as HTMLInputElement).focus();
    await userEvent.keyboard('{ArrowRight}');
    await expect.element(none).toBeChecked();
    await vi.waitFor(() => expect(visibility()).toBe('none'));
    expect(page.getByText('Test imagery').query()).toBeNull();
    expect(await violations(ui.host)).toEqual([]);

    await userEvent.keyboard('{ArrowLeft}');
    await expect.element(photo).toBeChecked();
    await vi.waitFor(() => expect(visibility()).toBe('visible'));
    await expect.element(page.getByText('Test imagery')).toBeVisible();
  });
});

describe('showArea', () => {
  test('moves the map to the bounds and focuses the map', async () => {
    const ref = createRef<ParcelEditorHandle>();
    ui = await renderEditor({ ref });
    const map = liveMapInstances()[0];
    if (map === undefined || ref.current === null) throw new Error('not ready');
    ref.current.showArea({ bounds: [5.24, 50.778, 5.25, 50.785] });
    await vi.waitFor(() => {
      const c = map.getCenter();
      expect(c.lng).toBeCloseTo(5.245, 3);
      expect(c.lat).toBeCloseTo(50.7815, 3);
      expect(map.isMoving()).toBe(false);
    });
    expect(document.activeElement).toBe(map.getCanvas());

    ref.current.showArea({ center: [4.4, 50.9], zoom: 15 });
    await vi.waitFor(() => {
      expect(map.getCenter().lng).toBeCloseTo(4.4, 5);
      expect(map.getZoom()).toBeCloseTo(15, 5);
    });
  });
});
