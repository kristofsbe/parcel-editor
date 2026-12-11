import { ClientOnly, createFileRoute, Link } from '@tanstack/react-router';
import { lazy, Suspense } from 'react';
import { TEXT } from '../text.ts';

// Everything below the heading runs in the browser only: storage, geometry
// and the map. The server renders the page frame and a loading line.
const SetWorkspace = lazy(() => import('../components/SetWorkspace.tsx'));

export const Route = createFileRoute('/edit/$id')({
  head: () => ({ meta: [{ title: `${TEXT.edit.titleFallback} · ${TEXT.appName}` }] }),
  component: EditPage,
});

function EditPage() {
  const { id } = Route.useParams();
  const fallback = <PageFrame />;
  return (
    <ClientOnly fallback={fallback}>
      <Suspense fallback={fallback}>
        <SetWorkspace id={id} />
      </Suspense>
    </ClientOnly>
  );
}

function PageFrame() {
  return (
    <div className="flex flex-col gap-4">
      <p className="m-0">
        <Link to="/">{TEXT.edit.back}</Link>
      </p>
      <h1 className="text-2xl font-semibold">{TEXT.edit.titleFallback}</h1>
      <p className="m-0">{TEXT.edit.loading}</p>
      <noscript>
        <p>{TEXT.edit.mapNeedsJs}</p>
      </noscript>
    </div>
  );
}
