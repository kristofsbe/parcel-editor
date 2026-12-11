import {
  createRootRoute,
  HeadContent,
  Link,
  Outlet,
  Scripts,
  type ErrorComponentProps,
} from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { Button } from '../components/ui.tsx';
import appCss from '../styles.css?url';
import { TEXT } from '../text.ts';

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { title: TEXT.appName },
    ],
    links: [{ rel: 'stylesheet', href: appCss }],
  }),
  shellComponent: RootDocument,
  component: Outlet,
  notFoundComponent: NotFound,
  errorComponent: RouteError,
});

function RootDocument({ children }: { readonly children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        <a
          href="#main"
          className="absolute left-2 -top-12 z-50 rounded bg-white px-3 py-2 focus:top-2"
        >
          {TEXT.skipLink}
        </a>
        <header className="border-b border-slate-300 bg-white">
          <div className="mx-auto max-w-7xl px-4 py-3">
            <Link to="/" className="text-lg font-semibold text-slate-900 no-underline">
              {TEXT.appName}
            </Link>
          </div>
        </header>
        <main id="main" tabIndex={-1} className="mx-auto max-w-7xl px-4 py-4 focus:outline-none">
          {children}
        </main>
        <footer className="mx-auto max-w-7xl px-4 pb-8 text-sm text-slate-700">
          <p className="m-0">{TEXT.footer}</p>
        </footer>
        <Scripts />
      </body>
    </html>
  );
}

function NotFound() {
  return (
    <section aria-labelledby="not-found-title" className="flex flex-col gap-3">
      <h1 id="not-found-title" className="text-2xl font-semibold">
        {TEXT.notFound.title}
      </h1>
      <p className="m-0">{TEXT.notFound.body}</p>
      <p className="m-0">
        <Link to="/">{TEXT.notFound.home}</Link>
      </p>
    </section>
  );
}

function RouteError({ error, reset }: ErrorComponentProps) {
  return (
    <section aria-labelledby="error-title" className="flex flex-col gap-3">
      <h1 id="error-title" className="text-2xl font-semibold">
        {TEXT.error.title}
      </h1>
      <p role="alert" className="m-0">
        {error instanceof Error ? error.message : String(error)}
      </p>
      <div>
        <Button onClick={reset}>{TEXT.error.retry}</Button>
      </div>
    </section>
  );
}
