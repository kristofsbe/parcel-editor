import { createFileRoute } from '@tanstack/react-router';
import { ParcelSetsPage } from '../components/ParcelSetsPage.tsx';
import { TEXT } from '../text.ts';

export const Route = createFileRoute('/')({
  head: () => ({ meta: [{ title: `${TEXT.list.title} · ${TEXT.appName}` }] }),
  component: ParcelSetsPage,
});
