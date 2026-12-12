/**
 * The edit page in the browser: loads a parcel set, runs the editor, keeps a
 * draft for reload recovery, guards unsaved changes and saves through the
 * ParcelStore port. Loaded on demand, never rendered on the server.
 */
import type {
  Basemap,
  ParcelEditorHandle,
  ParcelEditorValue,
  ParcelEditorValueInput,
  ParcelSplitEvent,
} from '@kristofsbe/parcel-editor';
import { fromGrid } from '@kristofsbe/parcel-geom';
import { Link, useBlocker } from '@tanstack/react-router';
import { lazy, Suspense, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { Geocoder, Place } from '../geocode.ts';
import type { Draft, ParcelSet, SplitOperation, StoreError } from '../store/ParcelStore.ts';
import { SAMPLE_ORIGIN_MM } from '../store/sample.ts';
import { formatTime, useParcelStore, type DemoStore } from '../store/useParcelStore.ts';
import { checkValue } from '../store/value.ts';
import { TEXT } from '../text.ts';
import { LeaveDialog } from './LeaveDialog.tsx';
import { PlaceSearch } from './PlaceSearch.tsx';
import { Review } from './Review.tsx';
import { StorageProblem } from './StorageProblem.tsx';
import { Alert, Button, Status } from './ui.tsx';

const ParcelEditor = lazy(() => import('./EditorChunk.tsx'));

/** Map centre for an empty set: the middle of the sample farm. */
const EMPTY_SET_CENTER = fromGrid([SAMPLE_ORIGIN_MM[0] + 320_000, SAMPLE_ORIGIN_MM[1] + 310_000]);

/** What the live app passes in; tests leave both out, so they stay offline. */
export interface MapServices {
  /** Map background for the editor. Default: the offline background. */
  readonly basemap?: Basemap;
  /** Address search. Without it the search is not shown. */
  readonly geocode?: Geocoder;
}

type LoadState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'error'; readonly error: StoreError }
  | { readonly kind: 'ready'; readonly set: ParcelSet };

export default function SetWorkspace({
  id,
  basemap,
  geocode,
}: { readonly id: string } & MapServices) {
  const store = useParcelStore();
  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const [resetDone, setResetDone] = useState(false);

  useEffect(() => {
    if (store === null) return;
    let live = true;
    void store.load(id).then((result) => {
      if (live) {
        setState(
          result.ok ? { kind: 'ready', set: result.value } : { kind: 'error', error: result.error },
        );
      }
    });
    return () => {
      live = false;
    };
  }, [store, id]);

  if (state.kind === 'ready' && store !== null) {
    return (
      <SetEditor
        key={state.set.id}
        store={store}
        initial={state.set}
        {...(basemap === undefined ? {} : { basemap })}
        {...(geocode === undefined ? {} : { geocode })}
      />
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <BackLink />
      <h1 className="text-2xl font-semibold">{TEXT.edit.titleFallback}</h1>
      {state.kind === 'loading' && <p className="m-0">{TEXT.edit.loading}</p>}
      {state.kind === 'error' &&
        (state.error.code === 'corrupt' || state.error.code === 'version-mismatch') &&
        !resetDone && (
          <StorageProblem
            message={state.error.message}
            onReset={() => {
              void store?.reset().then((r) => setResetDone(r.ok));
            }}
          />
        )}
      {state.kind === 'error' &&
        state.error.code !== 'corrupt' &&
        state.error.code !== 'version-mismatch' && <Alert>{state.error.message}</Alert>}
      <Status>{resetDone ? TEXT.storage.resetDone : ''}</Status>
    </div>
  );
}

function BackLink() {
  return (
    <p className="m-0">
      <Link to="/">{TEXT.edit.back}</Link>
    </p>
  );
}

function sameContent(a: ParcelEditorValueInput, b: ParcelEditorValueInput): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Filter recorded split operations to those still reflected in `value`.
 * Handles undo, redo, re-splits and chained splits cleanly because editor
 * piece ids are never reused.
 */
function activeSplitOperations(
  recorded: readonly SplitOperation[],
  value: ParcelEditorValueInput,
): SplitOperation[] {
  if (recorded.length === 0) return [];
  const present = new Set(value.features.map((f) => String(f.id)));
  const needed = new Set(present);
  const active: SplitOperation[] = [];
  for (let i = recorded.length - 1; i >= 0; i--) {
    const op = recorded[i] as SplitOperation;
    if (!present.has(op.parentId) && op.pieceIds.some((id) => needed.has(id))) {
      active.push(op);
      needed.add(op.parentId);
    }
  }
  active.reverse();
  return active;
}

function SetEditor({
  store,
  initial,
  basemap,
  geocode,
}: { readonly store: DemoStore; readonly initial: ParcelSet } & MapServices) {
  const ids = useId();
  const editorRef = useRef<ParcelEditorHandle>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const splitOpsRef = useRef<SplitOperation[]>([]);
  const [saved, setSaved] = useState(initial);
  // `value` keeps its identity until the editor reports a change, as the
  // editor's controlled-value contract asks (ADR-006).
  const [value, setValue] = useState<ParcelEditorValueInput>(initial.value);
  const [name, setName] = useState(initial.name);
  const [status, setStatus] = useState('');
  const [problem, setProblem] = useState('');
  const [saving, setSaving] = useState(false);
  const [draftOffer, setDraftOffer] = useState<Draft | null>(null);

  const canRenameSet = store.canRenameSet ?? true;
  const dirty = value !== saved.value || (canRenameSet && name !== saved.name);
  const check = useMemo(() => checkValue(value), [value]);
  const savedCheck = useMemo(() => checkValue(saved.value), [saved.value]);
  const nameMissing = canRenameSet && name.trim() === '';
  const blockedReason = !check.ok
    ? TEXT.edit.saveBlocked(TEXT.storage.invalidValue(check.reason))
    : nameMissing
      ? TEXT.edit.saveBlocked(TEXT.edit.nameMissing)
      : null;

  // Reload recovery: offer a draft left by an earlier visit.
  useEffect(() => {
    const draft = store.loadDraft(initial.id);
    if (!draft.ok) {
      store.clearDraft(initial.id);
      setProblem(draft.error.message);
      return;
    }
    if (draft.value === null) return;
    if (sameContent(draft.value.value, initial.value) && draft.value.name === initial.name) {
      store.clearDraft(initial.id);
      return;
    }
    setDraftOffer(draft.value);
  }, [store, initial]);

  // Autosave a draft while there are unsaved changes. Skipped while a draft
  // from an earlier visit is on offer, so it is not overwritten unseen.
  useEffect(() => {
    if (draftOffer !== null) return;
    if (!dirty) {
      store.clearDraft(saved.id);
      return;
    }
    const written = store.saveDraft({
      setId: saved.id,
      baseRevision: saved.revision,
      name: canRenameSet ? name : saved.name,
      value,
      writtenAt: new Date().toISOString(),
    });
    if (!written.ok) setProblem(written.error.message);
  }, [store, saved, name, canRenameSet, value, dirty, draftOffer]);

  const dirtyRef = useRef(dirty);
  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);
  const blocker = useBlocker({
    shouldBlockFn: () => dirtyRef.current,
    enableBeforeUnload: () => dirtyRef.current,
    withResolver: true,
  });

  const onChange = useCallback((next: ParcelEditorValue) => {
    // Editing first answers a pending draft offer: the new edits replace it.
    setDraftOffer(null);
    setValue(next);
  }, []);

  const onSplit = useCallback((event: ParcelSplitEvent) => {
    splitOpsRef.current = [
      ...splitOpsRef.current,
      {
        kind: 'split',
        parentId: event.parentId,
        parentPolygon: event.parentPolygon,
        pieceIds: event.pieceIds,
        lines: event.lines,
      },
    ];
  }, []);

  const answerDraft = (restore: boolean) => {
    if (draftOffer === null) return;
    if (restore) {
      splitOpsRef.current = [];
      setValue(draftOffer.value);
      if (canRenameSet) setName(draftOffer.name);
      setStatus(TEXT.edit.draftRestored);
    } else {
      store.clearDraft(saved.id);
      setStatus(TEXT.edit.draftDiscarded);
    }
    setDraftOffer(null);
    headingRef.current?.focus();
  };

  const save = async () => {
    if (saving) return;
    if (blockedReason !== null) {
      setStatus('');
      setProblem(blockedReason);
      return;
    }
    if (!dirty) {
      setProblem('');
      setStatus(TEXT.edit.nothingToSave);
      return;
    }
    setSaving(true);
    const operations = activeSplitOperations(splitOpsRef.current, value);
    const result = await store.save({
      id: saved.id,
      name: canRenameSet ? name : saved.name,
      value,
      baseRevision: saved.revision,
      ...(operations.length > 0 ? { operations } : {}),
    });
    setSaving(false);
    if (!result.ok) {
      setStatus('');
      setProblem(result.error.message);
      return;
    }
    splitOpsRef.current = [];
    // Keep the value object the editor already holds when content matches, so
    // it does not reload; update it when the store assigns new server ids.
    const nextValue = sameContent(result.value.value, value) ? value : result.value.value;
    setValue(nextValue);
    setSaved({ ...result.value, value: nextValue });
    store.clearDraft(saved.id);
    setProblem('');
    setStatus(TEXT.edit.saved(check.ok ? check.parcelCount : 0));
  };

  // The editor reads `center` once; without it the map fits the parcels.
  const [center] = useState<[number, number] | undefined>(() =>
    initial.value.features.length > 0 ? undefined : [EMPTY_SET_CENTER[0], EMPTY_SET_CENTER[1]],
  );

  const showPlace = useCallback((place: Place) => {
    editorRef.current?.showArea({ bounds: place.bounds });
  }, []);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div className="flex flex-col gap-1">
          <BackLink />
          <h1 ref={headingRef} tabIndex={-1} className="text-2xl font-semibold focus:outline-none">
            {saved.name}
          </h1>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-1">
            <label htmlFor={`${ids}-name`} className="text-sm font-medium">
              {TEXT.edit.nameLabel}
            </label>
            <input
              id={`${ids}-name`}
              value={canRenameSet ? name : saved.name}
              readOnly={saving || !canRenameSet}
              onChange={canRenameSet ? (e) => setName(e.target.value) : undefined}
              aria-invalid={nameMissing ? true : undefined}
              aria-describedby={canRenameSet ? undefined : `${ids}-name-hint`}
              className={
                canRenameSet
                  ? 'w-72 max-w-full rounded border border-slate-500 bg-white px-2 py-1.5 text-sm'
                  : 'w-72 max-w-full rounded border border-slate-400 bg-slate-100 px-2 py-1.5 text-sm text-slate-700'
              }
            />
            {!canRenameSet && (
              <p id={`${ids}-name-hint`} className="m-0 text-xs text-slate-700">
                {TEXT.edit.nameReadOnly}
              </p>
            )}
          </div>
          <Button
            variant="primary"
            onClick={() => void save()}
            aria-disabled={blockedReason !== null || saving ? true : undefined}
            aria-describedby={`${ids}-save-state`}
          >
            {saving ? TEXT.edit.saving : TEXT.edit.save}
          </Button>
          <p id={`${ids}-save-state`} className="m-0 self-center text-sm text-slate-700">
            {blockedReason ?? (dirty ? TEXT.edit.unsaved : TEXT.edit.upToDate)}
          </p>
        </div>
      </div>

      <div>
        <Status>{status}</Status>
        <Alert>{problem}</Alert>
      </div>

      {!savedCheck.ok && <Alert>{TEXT.edit.storedInvalid(savedCheck.reason)}</Alert>}

      {draftOffer !== null && (
        <section
          aria-labelledby={`${ids}-draft`}
          className="flex flex-col gap-2 rounded border border-amber-700 bg-amber-50 p-3"
        >
          <h2 id={`${ids}-draft`} className="text-base font-semibold">
            {TEXT.edit.draftFound(formatTime(draftOffer.writtenAt))}
          </h2>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" onClick={() => answerDraft(true)}>
              {TEXT.edit.draftRestore}
            </Button>
            <Button onClick={() => answerDraft(false)}>{TEXT.edit.draftDiscard}</Button>
          </div>
        </section>
      )}

      {geocode !== undefined && <PlaceSearch geocode={geocode} onChoose={showPlace} />}

      {/* The server may assign new parcel ids. Keep the submitted snapshot stable until it replies. */}
      <div inert={saving} aria-busy={saving}>
        <Suspense fallback={<p className="m-0">{TEXT.edit.loadingMap}</p>}>
          <ParcelEditor
            ref={editorRef}
            value={value}
            onChange={onChange}
            onSplit={onSplit}
            label={TEXT.edit.editorLabel}
            className="demo-editor"
            {...(center === undefined ? {} : { center })}
            {...(basemap === undefined ? {} : { basemap })}
          />
        </Suspense>
      </div>

      <p className="m-0 text-sm text-slate-700">
        {store.removal === 'forget' ? TEXT.list.remote : TEXT.list.local}
      </p>
      <Review current={check} saved={savedCheck} dirty={dirty} />

      {blocker.status === 'blocked' && (
        <LeaveDialog onStay={blocker.reset} onLeave={blocker.proceed} />
      )}
    </div>
  );
}
