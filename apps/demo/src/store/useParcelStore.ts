import { createContext, useContext, useEffect, useState } from 'react';
import type { DraftStore, ParcelStore } from './ParcelStore.ts';

export type DemoStore = ParcelStore & DraftStore;

/** Lets tests pass their own store; the app leaves it empty. */
export const ParcelStoreContext = createContext<DemoStore | null>(null);

/**
 * The store, once the page runs in the browser. `null` during the server
 * render and the first client render: storage is client-only, and the
 * adapter is loaded on demand so the server bundle stays small.
 */
export function useParcelStore(): DemoStore | null {
  const injected = useContext(ParcelStoreContext);
  const [loaded, setLoaded] = useState<DemoStore | null>(null);
  useEffect(() => {
    if (injected !== null) return;
    let live = true;
    void import('./browserStore.ts').then((m) => {
      if (live) setLoaded(m.browserStore());
    });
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
