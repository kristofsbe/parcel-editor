// The demo pages in Chromium under a test router: list, sample set, corrupt
// storage, save, reload recovery, blocked save, and axe checks.
import '@kristofsbe/parcel-editor/styles.css';
import './styles.css';
import type { ParcelEditorValueInput } from '@kristofsbe/parcel-editor';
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
import { afterEach, beforeEach, describe, expect, test } from 'vite-plus/test';
import { page, userEvent } from 'vite-plus/test/browser/context';
import { ParcelSetsPage } from './components/ParcelSetsPage.tsx';
import SetWorkspace from './components/SetWorkspace.tsx';
import { browserStore, SETS_KEY } from './store/browserStore.ts';
import { SAMPLE_NAME, sampleValue } from './store/sample.ts';

let unmount: (() => void) | undefined;

beforeEach(() => localStorage.clear());
afterEach(() => {
  unmount?.();
  unmount = undefined;
  localStorage.clear();
});

function renderAt(path: string): void {
  const root = createRootRoute({ component: () => <Outlet /> });
  const list = createRoute({ getParentRoute: () => root, path: '/', component: ParcelSetsPage });
  const edit = createRoute({
    getParentRoute: () => root,
    path: '/edit/$id',
    component: function Edit() {
      const { id } = edit.useParams();
      return <SetWorkspace id={id} />;
    },
  });
  const router = createRouter({
    routeTree: root.addChildren([list, edit]),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  const host = document.createElement('main');
  document.body.append(host);
  const reactRoot = createRoot(host);
  reactRoot.render(
    <StrictMode>
      <RouterProvider router={router} />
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
    await expect.element(row.getByRole('cell', { name: '7.04 ha', exact: true })).toBeVisible();
    await expect.element(page.getByRole('link', { name: 'Sample farm' })).toBeVisible();
    expect(await violations()).toEqual([]);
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

  test('says so when the set does not exist', async () => {
    renderAt('/edit/nope');
    await expect
      .element(page.getByText('There is no parcel set with this id in this browser.'))
      .toBeVisible();
    await expect.element(page.getByRole('link', { name: 'All parcel sets' })).toBeVisible();
  });
});
