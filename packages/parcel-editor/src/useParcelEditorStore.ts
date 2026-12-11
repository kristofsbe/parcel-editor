/**
 * React binding for the editor state: useReducer over the pure reducer, the
 * last announcement for the live region, and value/onChange like an input.
 * Controlled: pass `value` and `onChange`; a new `value` that differs from
 * the current document replaces it (history is cleared). Uncontrolled: pass
 * `defaultValue` (read once) and optionally `onChange`.
 */
import type { CutLine, ValidPolygon } from '@kristofsbe/parcel-geom';
import { useEffect, useReducer, useRef, useState } from 'react';
import {
  announce,
  createEditorState,
  documentsEqual,
  fromValue,
  reduce,
  toValue,
  type Command,
  type EditorState,
  type Outcome,
  type ParcelEditorValue,
  type ParcelEditorValueInput,
  type Refusal,
  type SplitSource,
} from './state/index.ts';

export interface ParcelSplitEvent {
  readonly via: SplitSource;
  readonly parentId: string;
  readonly parentPolygon: ValidPolygon;
  readonly pieceIds: readonly string[];
  readonly lines: readonly CutLine[];
}

export interface ParcelEditorStoreOptions {
  readonly value?: ParcelEditorValueInput;
  readonly defaultValue?: ParcelEditorValueInput;
  readonly onChange?: (value: ParcelEditorValue) => void;
  readonly onSplit?: (event: ParcelSplitEvent) => void;
}

export interface ParcelEditorStore {
  readonly state: EditorState;
  readonly dispatch: (command: Command) => void;
  /** Text for the live region after the last command ('' before the first). */
  readonly announcement: string;
  /** Increases with every command, so the same text can be announced twice. */
  readonly announcementId: number;
  readonly outcome: Outcome | null;
  /** Set when the controlled or default value could not be loaded. */
  readonly valueError: Refusal | null;
}

interface Store {
  readonly state: EditorState;
  readonly outcome: Outcome | null;
  readonly announcement: string;
  readonly announcementId: number;
  /** True when the document last changed through a 'load' (from `value`), so onChange stays quiet. */
  readonly loaded: boolean;
}

function storeReducer(store: Store, command: Command): Store {
  const { state, outcome } = reduce(store.state, command);
  return {
    state,
    outcome,
    announcement: announce(command, outcome, state),
    announcementId: store.announcementId + 1,
    loaded:
      command.type === 'load' && outcome.ok
        ? true
        : state.document === store.state.document && store.loaded,
  };
}

function initStore(value: ParcelEditorValueInput | undefined): {
  store: Store;
  error: Refusal | null;
} {
  const parsed = value === undefined ? undefined : fromValue(value);
  const state = createEditorState(parsed?.ok ? parsed.document : undefined);
  return {
    store: { state, outcome: null, announcement: '', announcementId: 0, loaded: true },
    error: parsed !== undefined && !parsed.ok ? parsed : null,
  };
}

export function useParcelEditorStore(options: ParcelEditorStoreOptions = {}): ParcelEditorStore {
  const { value, defaultValue, onChange, onSplit } = options;
  const [initial] = useState(() => initStore(value ?? defaultValue));
  const [store, dispatch] = useReducer(storeReducer, initial.store);
  const [seenValue, setSeenValue] = useState(value);
  const [valueError, setValueError] = useState<Refusal | null>(initial.error);

  // A new controlled value: load it unless it already matches the document
  // (the host passing back what onChange reported). Adjusted during render.
  if (value !== seenValue) {
    setSeenValue(value);
    if (value !== undefined) {
      const parsed = fromValue(value);
      setValueError(parsed.ok ? null : parsed);
      if (parsed.ok && !documentsEqual(parsed.document, store.state.document)) {
        dispatch({ type: 'load', document: parsed.document });
      }
    }
  }

  const onChangeRef = useRef(onChange);
  const onSplitRef = useRef(onSplit);
  useEffect(() => {
    onChangeRef.current = onChange;
    onSplitRef.current = onSplit;
  });
  const notified = useRef(store.state.document);
  useEffect(() => {
    if (store.state.document === notified.current) return;
    notified.current = store.state.document;
    if (!store.loaded) {
      if (store.outcome?.ok === true && store.outcome.effect.kind === 'split') {
        const { via, parentId, parentPolygon, pieceIds, lines } = store.outcome.effect;
        onSplitRef.current?.({ via, parentId, parentPolygon, pieceIds, lines });
      }
      onChangeRef.current?.(toValue(store.state));
    }
  }, [store]);

  return {
    state: store.state,
    dispatch,
    announcement: store.announcement,
    announcementId: store.announcementId,
    outcome: store.outcome,
    valueError,
  };
}
