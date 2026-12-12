import { createContext, useContext, useEffect, useState } from 'react';
import type { DraftStore, ParcelStore } from './ParcelStore.ts';

export type DemoStore = ParcelStore & DraftStore;

/** Lets tests pass their own store; the app leaves it empty. */
export const ParcelStoreContext = createContext<DemoStore | null>(null);

/**
 * The store, once the page runs in the browser. `null` during the server
 * render and the first client render: storage is client-only, and the
 * adapter is loaded on demand so the server bundle stays small.
 *
 * Uses localStorage by default; when `VITE_PARCEL_SERVICE_URL` is non-empty,
 * sets talk to `parcel-service` through `createRestStore` while drafts stay
 * in browser localStorage.
 */
export function useParcelStore(): DemoStore | null {
  const injected = useContext(ParcelStoreContext);
  const [loaded, setLoaded] = useState<DemoStore | null>(null);
  useEffect(() => {
    if (injected !== null) return;
    let live = true;
    const rawUrl: unknown = import.meta.env?.['VITE_PARCEL_SERVICE_URL'];
    const baseUrl = typeof rawUrl === 'string' ? rawUrl.trim() : '';
    if (baseUrl !== '') {
      void Promise.all([import('./browserStore.ts'), import('./restStore.ts')]).then(
        ([browser, rest]) => {
          if (!live) return;
          const storage = browser.browserStorage();
          const drafts = browser.createBrowserStore({ storage });
          const sets = rest.createRestStore({ baseUrl, storage });
          setLoaded({
            removal: sets.removal ?? 'forget',
            canRenameSet: sets.canRenameSet ?? false,
            list: () => sets.list(),
            load: (id) => sets.load(id),
            create: (input) => sets.create(input),
            save: (input) => sets.save(input),
            remove: (id) => sets.remove(id),
            reset: () => sets.reset(),
            loadDraft: (setId) => drafts.loadDraft(setId),
            saveDraft: (draft) => drafts.saveDraft(draft),
            clearDraft: (setId) => drafts.clearDraft(setId),
          });
        },
      );
    } else {
      void import('./browserStore.ts').then((m) => {
        if (live) setLoaded(m.browserStore());
      });
    }
    return () => {
      live = false;
    };
  }, [injected]);
  return injected ?? loaded;
}

/** Local date and time of an ISO timestamp, for display. */
export function formatTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
}
