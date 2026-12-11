import { fromGrid, type GridPoint } from '@kristofsbe/parcel-geom';
import type { GeoJSONSource } from 'maplibre-gl';
import type { ReactNode } from 'react';
import { expect, vi } from 'vite-plus/test';
import { userEvent } from 'vite-plus/test/browser/context';
import { ParcelEditor, type ParcelEditorProps } from '../ParcelEditor.tsx';
import { liveTerraDrawCount } from '../map/terraDraw.ts';
import { liveMapInstances } from '../map/useMapLibre.ts';
import { toValue, type ParcelEditorValue } from '../state/index.ts';
import type { m, parcel } from '../state/test/fixtures.ts';
import { lngLatToPixel, mount, type Mounted } from './render.tsx';

export type SourceData = {
  features: {
    geometry: { type: string; coordinates: unknown };
    properties: Record<string, unknown>;
  }[];
};

export const center = [4.35, 50.85] as const;
export const zoom = 16;

export type EditorHarness = Mounted & {
  canvas: HTMLCanvasElement;
  size: { width: number; height: number };
  /** Text of the polite live region (status). */
  status: () => string;
  /** Text of the alert live region (refusals). */
  alert: () => string;
  /** Screen position on the canvas of a grid point. */
  pixel: (p: GridPoint) => { x: number; y: number };
  /** Data currently in one of the editor's map sources. */
  source: (name: string) => Promise<SourceData>;
};

export type HarnessOptions = { center?: readonly [number, number]; zoom?: number };

/** Renders in StrictMode and waits until the map and Terra Draw are ready. */
export async function renderUi(
  ui: ReactNode,
  options: HarnessOptions = {},
): Promise<EditorHarness> {
  const c = options.center ?? center;
  const z = options.zoom ?? zoom;
  const mounted = mount(ui, { width: 960, height: 2400 });
  const { host } = mounted;
  await vi.waitFor(
    () => {
      expect(host.querySelector('[data-ready="true"]')).not.toBeNull();
      expect(liveTerraDrawCount()).toBe(1);
    },
    { timeout: 10_000 },
  );
  const canvas = host.querySelector('canvas');
  if (canvas === null) throw new Error('no map canvas');
  const rect = canvas.getBoundingClientRect();
  const size = { width: rect.width, height: rect.height };
  const text = (kind: string) => (): string =>
    (host.querySelector(`[data-pe-live="${kind}"]`)?.textContent ?? '').trim();
  return {
    ...mounted,
    canvas,
    size,
    status: text('status'),
    alert: text('alert'),
    pixel: (p) => {
      const [lng, lat] = fromGrid(p);
      const [x, y] = lngLatToPixel([lng, lat], c, z, size);
      return { x, y };
    },
    source: async (name) => {
      const map = liveMapInstances()[0];
      const src = map?.getSource<GeoJSONSource>(`pe-${name}`);
      if (src === undefined) throw new Error(`no source pe-${name}`);
      return (await src.getData()) as SourceData;
    },
  };
}

export async function renderEditor(
  props: ParcelEditorProps = {},
  options: HarnessOptions = {},
): Promise<EditorHarness> {
  return renderUi(
    <ParcelEditor
      center={[...(options.center ?? center)]}
      zoom={options.zoom ?? zoom}
      {...props}
    />,
    options,
  );
}

/** A value with the given parcels (grid fixtures). */
export function valueOf(...parcels: ReturnType<typeof parcel>[]): ParcelEditorValue {
  return toValue({ document: { parcels } });
}

/** Map centre on a grid point, as [lng, lat]. */
export function centreOn(p: ReturnType<typeof m>): [number, number] {
  const [lng, lat] = fromGrid(p);
  return [lng, lat];
}

/** Press Tab until `predicate` holds for the focused element (at most `limit` times). */
export async function tabUntil(
  predicate: (el: Element | null) => boolean,
  limit = 60,
): Promise<number> {
  for (let i = 0; i < limit; i++) {
    if (predicate(document.activeElement)) return i;
    await userEvent.tab();
  }
  if (predicate(document.activeElement)) return limit;
  throw new Error(
    `focus did not reach the target; at ${document.activeElement?.outerHTML.slice(0, 120)}`,
  );
}

/** Replace the text of the focused field with the keyboard only. */
export async function retype(text: string): Promise<void> {
  const el = document.activeElement;
  const length = el instanceof HTMLInputElement ? el.value.length : 0;
  await userEvent.keyboard('{End}');
  if (length > 0) await userEvent.keyboard('{Backspace}'.repeat(length));
  await userEvent.keyboard(text);
}
