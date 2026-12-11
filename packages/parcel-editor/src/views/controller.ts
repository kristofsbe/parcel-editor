/**
 * What every view gets: the state, one way to run a domain command, the
 * message for the live region, inline refusals and focus restoration.
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { Command, EditorState, Outcome } from '../state/index.ts';
import type { ParcelEditorStore } from '../useParcelEditorStore.ts';

export type MessageKind = 'status' | 'alert';

export interface RunOptions {
  /** Where the command came from; that place shows a refusal inline. */
  readonly source?: string;
  /** Id of the element to focus once the outcome is known, or null to leave focus alone. */
  readonly focus?: (outcome: Outcome, state: EditorState) => string | null;
}

export interface EditorController {
  readonly state: EditorState;
  readonly run: (command: Command, options?: RunOptions) => void;
  /** A message that is not the result of a command (input checks, map hints). */
  readonly say: (text: string, kind: MessageKind) => void;
  /** The refusal text when the last command came from `source` and was refused. */
  readonly refusalFor: (source: string) => string | null;
  /** A stable DOM id inside this editor. */
  readonly id: (...parts: (string | number)[]) => string;
  readonly message: { readonly text: string; readonly kind: MessageKind; readonly seq: number };
}

interface Pending {
  readonly expected: number;
  readonly options: RunOptions;
  readonly hadFocus: boolean;
}

interface Local {
  readonly text: string;
  readonly kind: MessageKind;
  readonly afterId: number;
  readonly seq: number;
}

export function useEditorController(
  store: ParcelEditorStore,
  prefix: string,
  rootRef: RefObject<HTMLElement | null>,
  fallbackFocusId: string,
): EditorController {
  const { state, dispatch, announcement, announcementId, outcome } = store;
  const idRef = useRef(announcementId);
  idRef.current = announcementId;
  const pending = useRef<Pending | null>(null);
  const lastSource = useRef<{ id: number; source: string } | null>(null);
  const [local, setLocal] = useState<Local | null>(null);
  const seq = useRef(0);

  const run = useCallback(
    (command: Command, options: RunOptions = {}) => {
      const expected = idRef.current + 1;
      const root = rootRef.current;
      pending.current = {
        expected,
        options,
        hadFocus: root !== null && root.contains(document.activeElement),
      };
      lastSource.current =
        options.source === undefined ? null : { id: expected, source: options.source };
      dispatch(command);
    },
    [dispatch, rootRef],
  );

  const say = useCallback((text: string, kind: MessageKind) => {
    seq.current += 1;
    setLocal({ text, kind, afterId: idRef.current, seq: seq.current });
  }, []);

  // Restore focus once the outcome of the command is rendered.
  useEffect(() => {
    const p = pending.current;
    if (p === null || outcome === null || p.expected !== announcementId) return;
    pending.current = null;
    const target = p.options.focus?.(outcome, state) ?? null;
    const element = target === null ? null : document.getElementById(target);
    if (element !== null) {
      element.focus();
      return;
    }
    // The focused element went away (for example its parcel was undone): keep focus in the editor.
    const root = rootRef.current;
    if (p.hadFocus && root !== null && !root.contains(document.activeElement)) {
      document.getElementById(fallbackFocusId)?.focus();
    }
  }, [announcementId, outcome, state, rootRef, fallbackFocusId]);

  const refusalFor = (source: string): string | null =>
    outcome !== null &&
    !outcome.ok &&
    lastSource.current?.source === source &&
    lastSource.current.id === announcementId
      ? announcement
      : null;

  const message =
    local !== null && local.afterId === announcementId
      ? { text: local.text, kind: local.kind, seq: local.seq }
      : {
          text: announcement,
          kind: outcome !== null && !outcome.ok ? ('alert' as const) : ('status' as const),
          seq: announcementId,
        };

  return {
    state,
    run,
    say,
    refusalFor,
    id: (...parts) => [prefix, ...parts].join('-'),
    message,
  };
}
