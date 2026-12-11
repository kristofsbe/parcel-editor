import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { useCallback, useEffect, useId, useState, type FormEvent } from 'react';
import { StorageProblem } from '../components/StorageProblem.tsx';
import { Alert, Button, Status } from '../components/ui.tsx';
import type { ParcelSetSummary, StoreError } from '../store/ParcelStore.ts';
import { formatTime, useParcelStore } from '../store/useParcelStore.ts';
import { TEXT } from '../text.ts';

export const Route = createFileRoute('/')({
  head: () => ({ meta: [{ title: `${TEXT.list.title} · ${TEXT.appName}` }] }),
  component: ParcelSetsPage,
});

type ListState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'error'; readonly error: StoreError }
  | { readonly kind: 'ready'; readonly sets: readonly ParcelSetSummary[] };

function ParcelSetsPage() {
  const store = useParcelStore();
  const navigate = useNavigate();
  const [state, setState] = useState<ListState>({ kind: 'loading' });
  const [status, setStatus] = useState('');
  const [problem, setProblem] = useState('');

  const refresh = useCallback(async () => {
    if (store === null) return;
    const result = await store.list();
    setState(
      result.ok ? { kind: 'ready', sets: result.value } : { kind: 'error', error: result.error },
    );
  }, [store]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const addSample = async () => {
    if (store === null) return;
    const { sampleValue, SAMPLE_NAME } = await import('../store/sample.ts');
    const result = await store.create({ name: SAMPLE_NAME, value: sampleValue() });
    if (!result.ok) {
      setProblem(result.error.message);
      return;
    }
    setProblem('');
    setStatus(TEXT.list.sampleAdded);
    await refresh();
  };

  const create = async (name: string): Promise<string | null> => {
    if (store === null) return null;
    const result = await store.create({ name, value: { type: 'FeatureCollection', features: [] } });
    if (!result.ok) return result.error.message;
    await navigate({ to: '/edit/$id', params: { id: result.value.id } });
    return null;
  };

  const remove = async (set: ParcelSetSummary) => {
    if (store === null) return;
    const result = await store.remove(set.id);
    if (!result.ok) {
      setProblem(result.error.message);
      return;
    }
    setProblem('');
    setStatus(TEXT.list.deleted(set.name));
    await refresh();
  };

  const reset = async () => {
    if (store === null) return;
    const result = await store.reset();
    if (!result.ok) {
      setProblem(result.error.message);
      return;
    }
    setStatus(TEXT.storage.resetDone);
    await refresh();
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">{TEXT.list.title}</h1>
        <p className="m-0 max-w-prose">{TEXT.list.intro}</p>
      </div>
      <Status>{status}</Status>
      <Alert>{problem}</Alert>
      {state.kind === 'loading' && <p className="m-0">{TEXT.loading}</p>}
      {state.kind === 'error' &&
        (state.error.code === 'corrupt' || state.error.code === 'version-mismatch' ? (
          <StorageProblem message={state.error.message} onReset={() => void reset()} />
        ) : (
          <Alert>{state.error.message}</Alert>
        ))}
      {state.kind === 'ready' &&
        (state.sets.length === 0 ? (
          <section aria-labelledby="empty-title" className="flex flex-col gap-3">
            <h2 id="empty-title" className="text-lg font-semibold">
              {TEXT.list.empty}
            </h2>
            <p className="m-0">{TEXT.list.sampleOffer}</p>
            <div>
              <Button variant="primary" onClick={() => void addSample()}>
                {TEXT.list.addSample}
              </Button>
            </div>
          </section>
        ) : (
          <SetTable sets={state.sets} onDelete={(set) => void remove(set)} />
        ))}
      {state.kind === 'ready' && <CreateForm onCreate={create} />}
    </div>
  );
}

function SetTable({
  sets,
  onDelete,
}: {
  readonly sets: readonly ParcelSetSummary[];
  readonly onDelete: (set: ParcelSetSummary) => void;
}) {
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [formatArea, setFormatArea] = useState<((a: bigint) => string) | null>(null);
  useEffect(() => {
    void import('../store/value.ts').then((m) => setFormatArea(() => m.formatArea));
  }, []);
  const th = 'border-b border-slate-400 px-3 py-2 text-left font-semibold';
  const td = 'border-b border-slate-200 px-3 py-2 align-top';
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse bg-white text-sm">
        <caption className="pb-2 text-left text-lg font-semibold">{TEXT.list.tableCaption}</caption>
        <thead>
          <tr>
            <th scope="col" className={th}>
              {TEXT.list.colName}
            </th>
            <th scope="col" className={`${th} text-right`}>
              {TEXT.list.colParcels}
            </th>
            <th scope="col" className={`${th} text-right`}>
              {TEXT.list.colArea}
            </th>
            <th scope="col" className={th}>
              {TEXT.list.colSaved}
            </th>
            <th scope="col" className={th}>
              {TEXT.list.colActions}
            </th>
          </tr>
        </thead>
        <tbody>
          {sets.map((set) => (
            <tr key={set.id}>
              <th scope="row" className={`${td} text-left font-medium`}>
                <Link to="/edit/$id" params={{ id: set.id }}>
                  {set.name}
                </Link>
              </th>
              <td className={`${td} text-right tabular-nums`}>{set.parcelCount}</td>
              <td className={`${td} text-right tabular-nums`}>
                {set.doubledAreaMm2 === null
                  ? TEXT.list.invalidArea
                  : (formatArea?.(set.doubledAreaMm2) ?? '')}
              </td>
              <td className={td}>{formatTime(set.savedAt)}</td>
              <td className={td}>
                {confirmId === set.id ? (
                  <div
                    role="group"
                    aria-label={TEXT.list.deleteConfirm(set.name)}
                    className="flex flex-wrap items-center gap-2"
                  >
                    <span>{TEXT.list.deleteConfirm(set.name)}</span>
                    <Button variant="danger" onClick={() => onDelete(set)}>
                      {TEXT.list.deleteYes}
                    </Button>
                    <Button onClick={() => setConfirmId(null)}>{TEXT.list.deleteNo}</Button>
                  </div>
                ) : (
                  <Button
                    aria-label={`${TEXT.list.deleteButton} ${set.name}`}
                    onClick={() => setConfirmId(set.id)}
                  >
                    {TEXT.list.deleteButton}
                  </Button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CreateForm({ onCreate }: { readonly onCreate: (name: string) => Promise<string | null> }) {
  const id = useId();
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (name.trim() === '') {
      setError(TEXT.list.createNameMissing);
      return;
    }
    setError((await onCreate(name.trim())) ?? '');
  };
  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-2">
      <h2 id={`${id}-title`} className="text-lg font-semibold">
        {TEXT.list.createHeading}
      </h2>
      <form onSubmit={(e) => void submit(e)} noValidate className="flex flex-wrap items-end gap-2">
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-name`} className="text-sm font-medium">
            {TEXT.list.createLabel}
          </label>
          <input
            id={`${id}-name`}
            value={name}
            onChange={(e) => setName(e.target.value)}
            aria-invalid={error === '' ? undefined : true}
            aria-describedby={error === '' ? undefined : `${id}-error`}
            className="rounded border border-slate-500 bg-white px-2 py-1.5 text-sm"
          />
        </div>
        <Button type="submit" variant="primary">
          {TEXT.list.createButton}
        </Button>
      </form>
      <p id={`${id}-error`} role="alert" className="m-0 min-h-5 text-sm text-red-800">
        {error}
      </p>
    </section>
  );
}
