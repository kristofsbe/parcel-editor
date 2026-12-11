import { expect, test, vi } from 'vite-plus/test';
import { mount } from '../test/render.tsx';
import { ParcelMap } from './ParcelMap.tsx';
import { liveTerraDrawCount } from './terraDraw.ts';
import { liveMapCount } from './useMapLibre.ts';
import { configureMapLibreWorker, isMapLibreWorkerConfigured } from './worker.ts';

// Its own file, so the worker URL has not loaded yet when the test starts:
// the maps below are mounted while it is still loading.
test('mounts while the worker URL loads: StrictMode makes one map, an early unmount makes none', async () => {
  const errors = vi.spyOn(console, 'error');
  expect(isMapLibreWorkerConfigured()).toBe(false);
  const kept = mount(<ParcelMap mode="static" center={[4.35, 50.85]} zoom={16} />);
  const dropped = mount(<ParcelMap mode="static" center={[4.35, 50.85]} zoom={16} />);
  await new Promise((r) => setTimeout(r, 0));
  expect(isMapLibreWorkerConfigured()).toBe(false);
  dropped.unmount();
  expect(liveMapCount()).toBe(0);

  await configureMapLibreWorker();
  await vi.waitFor(() => expect(kept.host.querySelector('[data-ready="true"]')).not.toBeNull(), {
    timeout: 10_000,
  });
  expect(liveMapCount()).toBe(1);
  expect(liveTerraDrawCount()).toBe(1);
  expect(kept.host.querySelectorAll('canvas')).toHaveLength(1);
  expect(dropped.host.querySelector('canvas')).toBeNull();

  kept.unmount();
  expect(liveMapCount()).toBe(0);
  expect(liveTerraDrawCount()).toBe(0);
  expect(errors).not.toHaveBeenCalled();
  errors.mockRestore();
});
