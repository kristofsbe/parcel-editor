// The demo pages in Chromium under a test router: list, sample set, corrupt
// storage, save, reload recovery, blocked save, and axe checks.
import '@kristofsbe/parcel-editor/styles.css';
import './styles.css';
import type { ParcelEditorValueInput, RasterBasemap } from '@kristofsbe/parcel-editor';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';
import axe from 'axe-core';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vite-plus/test';
import { page, userEvent } from 'vite-plus/test/browser/context';
import { ParcelSetsPage } from './components/ParcelSetsPage.tsx';
import SetWorkspace, { type MapServices } from './components/SetWorkspace.tsx';
import type { Geocoder, Place } from './geocode.ts';
import { browserStore, SETS_KEY } from './store/browserStore.ts';
import { SAMPLE_NAME, sampleValue } from './store/sample.ts';
import { ParcelStoreContext, type DemoStore } from './store/useParcelStore.ts';

let unmount: (() => void) | undefined;

beforeEach(() => localStorage.clear());
afterEach(() => {
  unmount?.();
  unmount = undefined;
  localStorage.clear();
});

function renderAt(path: string, services: MapServices = {}, store?: DemoStore): void {
  const root = createRootRoute({ component: () => <Outlet /> });
  const list = createRoute({ getParentRoute: () => root, path: '/', component: ParcelSetsPage });
  const edit = createRoute({
    getParentRoute: () => root,
    path: '/edit/$id',
    component: function Edit() {
      const { id } = edit.useParams();
      return <SetWorkspace id={id} {...services} />;
    },
  });
  const router = createRouter({
    routeTree: root.addChildren([list, edit]),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  const host = document.createElement('main');
  document.body.append(host);
  const reactRoot = createRoot(host);
  const tree = <RouterProvider router={router} />;
  reactRoot.render(
    <StrictMode>
      {store === undefined ? (
        tree
      ) : (
        <ParcelStoreContext.Provider value={store}>{tree}</ParcelStoreContext.Provider>
      )}
    </StrictMode>,
  );
  unmount = () => {
    reactRoot.unmount();
    host.remove();
  };
}

async function violations(): Promise<string[]> {
  const result = await axe.run(document.body, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
    resultTypes: ['violations'],
  });
  return result.violations.map(
    (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`,
  );
}

async function seedSample(): Promise<string> {
  const created = await browserStore().create({ name: SAMPLE_NAME, value: sampleValue() });
  if (!created.ok) throw new Error(created.error.message);
  return created.value.id;
}

/** A self-intersecting ring (bow tie) near the sample area. */
const BOW_TIE: ParcelEditorValueInput = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      id: 'bad',
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [4.36, 50.88],
            [4.362, 50.882],
            [4.362, 50.88],
            [4.36, 50.882],
            [4.36, 50.88],
          ],
        ],
      },
      properties: { name: 'Bow tie', description: '', parentId: null, declaredAreaMm2: null },
    },
  ],
};

describe('parcel set list', () => {
  test('offers the sample set on first load and lists it with count and area', async () => {
    renderAt('/');
    await expect
      .element(page.getByRole('heading', { name: 'No parcel sets are saved in this browser yet.' }))
      .toBeVisible();
    expect(await violations()).toEqual([]);

    await userEvent.click(page.getByRole('button', { name: 'Add the sample set' }));
    await expect.element(page.getByRole('status')).toHaveTextContent('Sample set added.');
    const row = page.getByRole('row', { name: /Sample farm/ });
    await expect.element(row.getByRole('cell', { name: '5', exact: true })).toBeVisible();
    await expect.element(row.getByRole('cell', { name: '16.71 ha', exact: true })).toBeVisible();
    await expect.element(page.getByRole('link', { name: 'Sample farm' })).toBeVisible();
    expect(await violations()).toEqual([]);
  });

  test('removing a server set explains that the dataset stays on the server', async () => {
    await seedSample();
    renderAt('/', {}, { ...browserStore(), removal: 'forget' });
    await userEvent.click(page.getByRole('button', { name: 'Remove Sample farm' }));
    await expect.element(page.getByText(/The set will stay on the server/)).toBeVisible();
    await userEvent.click(page.getByRole('button', { name: 'Remove from list' }));
    await expect
      .element(page.getByRole('status'))
      .toHaveTextContent('Removed “Sample farm” from this list. The set remains on the server.');
  });

  test('reports corrupt storage and recovers after deleting it', async () => {
    localStorage.setItem(SETS_KEY, '{"format": broken');
    renderAt('/');
    await expect
      .element(page.getByText('The saved data in this browser cannot be read.'))
      .toBeVisible();
    expect(await violations()).toEqual([]);
    await userEvent.click(page.getByRole('button', { name: 'Delete saved data' }));
    await userEvent.click(page.getByRole('button', { name: 'Delete all' }));
    await expect.element(page.getByRole('button', { name: 'Add the sample set' })).toBeVisible();
    expect(localStorage.getItem(SETS_KEY)).toBeNull();
  });
});

describe('edit page', () => {
  test('saves, keeps a draft of unsaved edits and restores it after a reload', async () => {
    const id = await seedSample();
    renderAt(`/edit/${id}`);
    const parcelName = page.getByRole('textbox', { name: 'Name of West meadow' });
    await expect.element(parcelName).toBeVisible();
    await expect.element(page.getByText('All changes saved.')).toBeVisible();

    // Rename the set and save.
    await userEvent.fill(page.getByRole('textbox', { name: 'Set name' }), 'Farm 2026');
    await expect.element(page.getByText('Unsaved changes.')).toBeVisible();
    await userEvent.click(page.getByRole('button', { name: 'Save', exact: true }));
    await expect.element(page.getByRole('status').first()).toHaveTextContent('Saved 5 parcels.');
    const saved = await browserStore().load(id);
    expect(saved.ok && saved.value).toMatchObject({ name: 'Farm 2026', revision: 2 });

    // Rename a parcel in the editor; the review lists it and a draft is kept.
    await userEvent.fill(parcelName, 'West grass');
    await userEvent.keyboard('{Enter}');
    await expect.element(page.getByRole('heading', { name: 'Changed (1)' })).toBeVisible();
    await expect
      .poll(() => browserStore().loadDraft(id))
      .toMatchObject({ ok: true, value: { setId: id } });
    expect(await violations()).toEqual([]);

    // "Reload": unmount and render the page again.
    unmount?.();
    renderAt(`/edit/${id}`);
    await expect
      .element(page.getByRole('heading', { name: /^Unsaved changes from .* were found/ }))
      .toBeVisible();
    await expect.element(page.getByRole('textbox', { name: 'Name of West meadow' })).toBeVisible();
    expect(await violations()).toEqual([]);
    await userEvent.click(page.getByRole('button', { name: 'Restore changes' }));
    await expect.element(page.getByRole('textbox', { name: 'Name of West grass' })).toBeVisible();
    await expect.element(page.getByRole('heading', { name: 'Farm 2026', level: 1 })).toHaveFocus();
    await userEvent.click(page.getByRole('button', { name: 'Save', exact: true }));
    await expect.element(page.getByRole('status').first()).toHaveTextContent('Saved 5 parcels.');
    await expect.poll(() => browserStore().loadDraft(id)).toEqual({ ok: true, value: null });
  });

  test('blocks saving stored parcels that are not valid, with the reason', async () => {
    const created = await browserStore().create({ name: 'Ok', value: sampleValue() });
    if (!created.ok) throw new Error('seed failed');
    // Stored data written by something else: a self-intersecting shape.
    const raw = JSON.parse(localStorage.getItem(SETS_KEY) ?? '') as {
      sets: { value: ParcelEditorValueInput }[];
    };
    const first = raw.sets[0];
    if (first === undefined) throw new Error('seed failed');
    first.value = BOW_TIE;
    localStorage.setItem(SETS_KEY, JSON.stringify(raw));

    renderAt(`/edit/${created.value.id}`);
    await expect
      .element(page.getByText(/^The saved parcels of this set are not valid: /))
      .toBeVisible();
    const save = page.getByRole('button', { name: 'Save', exact: true });
    await expect.element(save).toHaveAttribute('aria-disabled', 'true');
    await expect
      .element(save)
      .toHaveAccessibleDescription(/^Saving is blocked: The parcels are not valid: /);
    // aria-disabled keeps the button focusable and clickable; it explains instead.
    await userEvent.click(save, { force: true });
    await expect.element(page.getByText(/^Saving is blocked: /).first()).toBeVisible();
    const stored = await browserStore().load(created.value.id);
    expect(stored.ok && stored.value.revision).toBe(1);
  });

  test('finds a place with the stubbed search and shows it on the map', async () => {
    const id = await seedSample();
    const places: Place[] = [
      { id: '1', label: 'Place one, Limburg', bounds: [5.3, 50.8, 5.31, 50.81] },
      { id: '2', label: 'Place two, Limburg', bounds: [5.4, 50.9, 5.41, 50.91] },
    ];
    const geocode = vi.fn<Geocoder>(async (query) =>
      query === 'down'
        ? { ok: false, error: 'network' }
        : { ok: true, places: query === 'nowhere' ? [] : places },
    );
    renderAt(`/edit/${id}`, { geocode });
    const field = page.getByRole('searchbox', { name: 'Address or place in Belgium' });
    const search = page.getByRole('button', { name: 'Search', exact: true });
    await expect.element(field).toBeVisible();
    await expect.element(page.getByRole('textbox', { name: 'Name of West meadow' })).toBeVisible();

    // Empty query: no request, the reason is shown.
    await userEvent.click(search);
    await expect.element(page.getByText('Type an address or place name first.')).toBeVisible();
    expect(geocode).not.toHaveBeenCalled();

    // Keyboard only: type, Enter submits; one request; focus on the first result.
    await userEvent.click(field);
    await userEvent.keyboard('Kerkstraat{Enter}');
    const first = page.getByRole('button', { name: 'Place one, Limburg' });
    await expect.element(first).toHaveFocus();
    expect(geocode).toHaveBeenCalledTimes(1);
    expect(geocode).toHaveBeenCalledWith('Kerkstraat');
    await expect
      .element(page.getByRole('search').getByRole('status'))
      .toHaveTextContent('2 places found. Choose one to show it on the map.');
    await expect.element(page.getByText('OpenStreetMap contributors')).toBeVisible();
    expect(await violations()).toEqual([]);

    // The same query again reuses the answer.
    await userEvent.click(search);
    await expect.element(first).toHaveFocus();
    expect(geocode).toHaveBeenCalledTimes(1);

    // Choosing a result moves the map there and focuses it.
    await userEvent.keyboard('{Tab}{Enter}');
    await expect
      .element(page.getByRole('search').getByRole('status'))
      .toHaveTextContent('Map moved to Place two, Limburg.');
    await vi.waitFor(() => {
      const canvas = document.activeElement;
      expect(canvas?.tagName).toBe('CANVAS');
    });

    // No places, then a failed request: announced, focus stays in the field.
    await userEvent.fill(field, 'nowhere');
    await userEvent.keyboard('{Enter}');
    await expect
      .element(page.getByRole('search').getByRole('status'))
      .toHaveTextContent('No places found for “nowhere”.');
    await expect.element(field).toHaveFocus();
    await userEvent.fill(field, 'down');
    await userEvent.keyboard('{Enter}');
    await expect
      .element(page.getByText('The place search did not answer. Try again later.'))
      .toBeVisible();
    expect(geocode).toHaveBeenCalledTimes(3);
    expect(await violations()).toEqual([]);
  });

  test('passes the basemap to the editor, with its background choice', async () => {
    const id = await seedSample();
    const basemap: RasterBasemap = {
      kind: 'raster',
      label: 'Aerial photo',
      tiles: [
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVQI12PompUNAANBAZDkPfkpAAAAAElFTkSuQmCC',
      ],
      attribution: 'Aerial photo © Test',
    };
    renderAt(`/edit/${id}`, { basemap });
    await expect.element(page.getByRole('radio', { name: 'Aerial photo' })).toBeChecked();
    await expect.element(page.getByText('Aerial photo © Test')).toBeVisible();
    await userEvent.click(page.getByRole('radio', { name: 'None' }));
    expect(page.getByText('Aerial photo © Test').query()).toBeNull();
    expect(await violations()).toEqual([]);
  });

  test('says so when the set does not exist', async () => {
    renderAt('/edit/nope');
    await expect
      .element(page.getByText('There is no parcel set with this id in this browser.'))
      .toBeVisible();
    await expect.element(page.getByRole('link', { name: 'All parcel sets' })).toBeVisible();
  });

  test('a pending save cannot be submitted twice or overwritten by new edits', async () => {
    const id = await seedSample();
    const base = browserStore();
    const pending = Promise.withResolvers<void>();
    const save = vi.fn<DemoStore['save']>(async (input) => {
      await pending.promise;
      return base.save(input);
    });
    renderAt(`/edit/${id}`, {}, { ...base, save });
    const name = page.getByRole('textbox', { name: 'Set name' });
    await userEvent.fill(name, 'Farm 2026');
    await userEvent.click(page.getByRole('button', { name: 'Save', exact: true }));
    await expect.element(name).toHaveAttribute('readonly');
    await userEvent.click(page.getByRole('button', { name: 'Saving…' }), { force: true });
    expect(save).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[inert] .demo-editor')).not.toBeNull();
    pending.resolve();
    await expect.element(page.getByText('All changes saved.')).toBeVisible();
    await expect.element(name).not.toHaveAttribute('readonly');
    expect(document.querySelector('[inert] .demo-editor')).toBeNull();
  });

  test('makes the set name read-only with a note when the store cannot rename sets (REST mode)', async () => {
    const id = await seedSample();
    const base = browserStore();
    const restLike: DemoStore = {
      ...base,
      canRenameSet: false,
    };
    renderAt(`/edit/${id}`, {}, restLike);
    const input = page.getByRole('textbox', { name: 'Set name' });
    await expect.element(input).toHaveValue(SAMPLE_NAME);
    await expect.element(input).toHaveAttribute('readonly');
    await expect
      .element(page.getByText('Dataset names cannot be changed on the server.'))
      .toBeVisible();
    await expect.element(page.getByText('All changes saved.')).toBeVisible();
    expect(await violations()).toEqual([]);
  });
});
