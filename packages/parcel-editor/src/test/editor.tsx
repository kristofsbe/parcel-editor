import { expect, vi } from 'vite-plus/test';
import { ParcelEditor, type ParcelEditorProps } from '../ParcelEditor.tsx';
import { liveTerraDrawCount } from '../map/terraDraw.ts';
import { mount, type Mounted } from './render.tsx';

export const center = [4.35, 50.85] as const;
export const zoom = 16;

export type EditorHarness = Mounted & {
  canvas: HTMLCanvasElement;
  size: { width: number; height: number };
  /** Text of the polite live region (status). */
  status: () => string;
  /** Text of the alert live region (refusals). */
  alert: () => string;
};

/** Renders the editor in StrictMode and waits until the map and Terra Draw are ready. */
export async function renderEditor(props: ParcelEditorProps = {}): Promise<EditorHarness> {
  const mounted = mount(<ParcelEditor center={[...center]} zoom={zoom} {...props} />, {
    width: 960,
    height: 2400,
  });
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
  const text = (kind: string) => (): string =>
    (host.querySelector(`[data-pe-live="${kind}"]`)?.textContent ?? '').trim();
  return {
    ...mounted,
    canvas,
    size: { width: rect.width, height: rect.height },
    status: text('status'),
    alert: text('alert'),
  };
}
