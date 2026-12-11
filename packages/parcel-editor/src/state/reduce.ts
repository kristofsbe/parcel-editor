/**
 * reduce(state, command) -> { state, outcome }. Pure and total: a refused
 * command returns the same state object and a reason; nothing throws.
 * Every geometry change goes through parcel-geom and then settle() (conform,
 * no overlaps, minimum area) before it reaches the document.
 */
import {
  covers,
  cutInSet,
  divideByArea,
  GRID,
  inExtent,
  isGridPoint,
  samePoint,
  snap,
  splitPlanInSet,
  validate,
  vertices,
  type CutLine,
  type DivideTarget,
  type GridLine,
  type GridPoint,
  type SetParcel,
  type SplitPlanInSetResult,
  type ValidPolygon,
} from '@kristofsbe/parcel-geom';
import { checkDocument, EMPTY_DOCUMENT } from './document.ts';
import { MIN_AREA_MM2, settle, vertexIndex } from './geometry.ts';
import { newParcelName, pieceName } from './text.ts';
import type {
  Command,
  Draft,
  Effect,
  EditorDocument,
  EditorState,
  Parcel,
  ParcelRef,
  PlanPreview,
  ReduceResult,
  Refusal,
  SplitSource,
} from './types.ts';

/** Undo depth. Older steps are dropped. */
export const HISTORY_LIMIT = 200;

const NO_DRAFT: Draft = Object.freeze({ kind: 'none' });
const OPTIONS = Object.freeze({ minAreaMm2: MIN_AREA_MM2 });

export function createEditorState(doc: EditorDocument = EMPTY_DOCUMENT): EditorState {
  return {
    document: doc,
    selection: null,
    draft: NO_DRAFT,
    history: { past: [], future: [] },
    idSeq: 1,
  };
}

export function reduce(state: EditorState, command: Command): ReduceResult {
  try {
    return step(state, command);
  } catch (error) {
    return refused(state, {
      ok: false,
      reason: 'internal-error',
      detail: error instanceof Error ? error.message : String(error),
    });
  }
}

// ---------------------------------------------------------------------------

function refusal(reason: Refusal['reason'], detail: string, lineIndex?: number): Refusal {
  return lineIndex === undefined
    ? { ok: false, reason, detail }
    : { ok: false, reason, detail, lineIndex };
}

function refused(state: EditorState, outcome: Refusal): ReduceResult {
  return { state, outcome };
}

function done(state: EditorState, effect: Effect): ReduceResult {
  return { state, outcome: { ok: true, effect } };
}

type Found = { readonly ok: true; readonly parcel: Parcel; readonly index: number };

function findTarget(state: EditorState, ref: ParcelRef): Found | Refusal {
  const id = ref.parcelId ?? state.selection;
  if (id === null) return refusal('no-selection', 'no parcel id given and none selected');
  const index = state.document.parcels.findIndex((p) => p.id === id);
  const parcel = state.document.parcels[index];
  if (parcel === undefined) return refusal('unknown-parcel', `no parcel with id ${id}`);
  return { ok: true, parcel, index };
}

function checkPoint(p: unknown): Refusal | undefined {
  if (!Array.isArray(p) || !isGridPoint(p as readonly number[])) {
    return refusal('non-integer-coordinate', 'a point must be two whole numbers of millimetres');
  }
  if (!inExtent(p as unknown as GridPoint))
    return refusal('out-of-extent', `point (${p[0]}, ${p[1]}) is outside the grid`);
  return undefined;
}

function checkLine(line: unknown): Refusal | undefined {
  if (!Array.isArray(line)) {
    return refusal('non-integer-coordinate', 'a cut line must be a list of grid points');
  }
  for (let i = 0; i < line.length; i++) {
    const p: unknown = line[i];
    if (!Array.isArray(p) || !isGridPoint(p as readonly number[])) {
      return refusal('non-integer-coordinate', 'a point must be two whole numbers of millimetres');
    }
  }
  if (line.length < 2 || line.length > GRID.cutLineMaxPoints) {
    return refusal('cut-point-count', `a cut line needs 2 to ${GRID.cutLineMaxPoints} points`);
  }
  for (let i = 0; i < line.length; i++) {
    const p = line[i] as GridPoint;
    if (!inExtent(p))
      return refusal('out-of-extent', `point (${p[0]}, ${p[1]}) is outside the grid`);
  }
  return undefined;
}

/** A draft that holds user input blocks starting another one. */
function blocksNewDraft(draft: Draft): boolean {
  return (
    (draft.kind === 'drawing' && draft.points.length > 0) ||
    (draft.kind === 'cutting' && draft.points.length > 0) ||
    (draft.kind === 'split-plan' && (draft.lines.length > 0 || draft.pendingLine.length > 0))
  );
}

function mintIds(state: EditorState, count: number): { ids: string[]; idSeq: number } {
  const used = new Set(state.document.parcels.map((p) => p.id));
  const ids: string[] = [];
  let seq = state.idSeq;
  while (ids.length < count) {
    const id = `p${seq++}`;
    if (!used.has(id)) ids.push(id);
  }
  return { ids, idSeq: seq };
}

function cutPreview(
  parcels: readonly Parcel[],
  targetId: string,
  points: readonly GridPoint[],
): PlanPreview | null {
  if (points.length < 2) return null;
  const r = cutInSet(parcels, targetId, points, OPTIONS);
  return r.ok ? { ok: true, pieces: r.pieces } : { ok: false, reason: r.reason, detail: r.detail };
}

function planPreview(
  parcels: readonly Parcel[],
  targetId: string,
  lines: readonly CutLine[],
): PlanPreview {
  if (lines.length === 0) return { ok: false, reason: 'plan-empty', detail: 'no lines' };
  const r = splitPlanInSet(parcels, targetId, lines, OPTIONS);
  if (r.ok) return { ok: true, pieces: r.pieces };
  const ref = planRefusal(r);
  return { ok: false, reason: ref.reason, detail: ref.detail };
}

function pendingPlanPreview(
  parcels: readonly Parcel[],
  targetId: string,
  lines: readonly CutLine[],
  pendingLine: readonly GridPoint[],
): PlanPreview | null {
  if (pendingLine.length < 2) return null;
  const r = splitPlanInSet(parcels, targetId, [...lines, pendingLine], OPTIONS);
  if (r.ok) return { ok: true, pieces: r.pieces };
  const ref = planRefusal(r);
  return { ok: false, reason: ref.reason, detail: ref.detail };
}

/** Keep selection and drafts consistent with a new document. */
function reconcile(before: EditorDocument, state: EditorState): EditorState {
  const doc = state.document;
  const has = (id: string): boolean => doc.parcels.some((p) => p.id === id);
  let { selection, draft } = state;
  if (selection !== null && !has(selection)) selection = null;
  if (doc !== before) {
    if (draft.kind === 'divide-preview') draft = NO_DRAFT;
    else if (draft.kind === 'cutting') {
      const targetId = draft.targetId;
      const now = doc.parcels.find((p) => p.id === targetId);
      const then = before.parcels.find((p) => p.id === targetId);
      draft =
        now === undefined || then === undefined || now.polygon !== then.polygon
          ? NO_DRAFT
          : { ...draft, preview: cutPreview(doc.parcels, targetId, draft.points) };
    } else if (draft.kind === 'split-plan') {
      const targetId = draft.targetId;
      const now = doc.parcels.find((p) => p.id === targetId);
      const then = before.parcels.find((p) => p.id === targetId);
      draft =
        now === undefined || then === undefined || now.polygon !== then.polygon
          ? NO_DRAFT
          : {
              ...draft,
              preview: planPreview(doc.parcels, targetId, draft.lines),
              pendingPreview: pendingPlanPreview(
                doc.parcels,
                targetId,
                draft.lines,
                draft.pendingLine,
              ),
            };
    }
  }
  return selection === state.selection && draft === state.draft
    ? state
    : { ...state, selection, draft };
}

/** Store a new document as one undo step. */
function commit(
  state: EditorState,
  parcels: readonly Parcel[],
  effect: Effect,
  patch: Partial<Pick<EditorState, 'draft' | 'selection' | 'idSeq'>> = {},
): ReduceResult {
  const before = state.document;
  const next: EditorState = {
    ...state,
    ...patch,
    document: { parcels },
    history: { past: [...state.history.past, before].slice(-HISTORY_LIMIT), future: [] },
  };
  return done(reconcile(before, next), effect);
}

function withPolygon(parcel: Parcel, polygon: ValidPolygon): Parcel {
  return { ...parcel, polygon };
}

/** Replace the ring of each parcel that `edit` returns a ring for; validate each. */
function editRings(
  parcels: readonly Parcel[],
  edit: (ring: readonly GridPoint[]) => readonly GridPoint[] | undefined,
): { ok: true; parcels: Parcel[]; changed: Set<string> } | Refusal {
  const out: Parcel[] = [];
  const changed = new Set<string>();
  for (const p of parcels) {
    const ring = edit(vertices(p.polygon));
    if (ring === undefined) {
      out.push(p);
      continue;
    }
    const v = validate(ring);
    if (!v.ok) return refusal(v.reason, `${p.name}: ${v.detail}`);
    out.push(withPolygon(p, v.polygon));
    changed.add(p.id);
  }
  return { ok: true, parcels: out, changed };
}

function others(changed: ReadonlySet<string>, own: string): string[] {
  return [...changed].filter((id) => id !== own).sort();
}

// ---------------------------------------------------------------------------
// Commands

function step(state: EditorState, command: Command): ReduceResult {
  switch (command.type) {
    case 'placeCorner':
      return placeCorner(state, command.point, command.snapMm ?? 0);
    case 'removeLastCorner': {
      const d = state.draft;
      if (d.kind !== 'drawing')
        return refused(state, refusal('not-drawing', 'no parcel is being drawn'));
      if (d.points.length === 0) return refused(state, refusal('no-change', 'no corners placed'));
      const points = d.points.slice(0, -1);
      return done(
        { ...state, draft: { kind: 'drawing', points } },
        { kind: 'last-corner-removed', count: points.length },
      );
    }
    case 'closeDraft':
      return closeDraft(state, command.name);
    case 'cancelDraft': {
      const d = state.draft;
      if (d.kind === 'none') return refused(state, refusal('no-draft', 'nothing to cancel'));
      return done({ ...state, draft: NO_DRAFT }, { kind: 'draft-cancelled', draft: d.kind });
    }
    case 'moveCorner':
      return moveCorner(state, command, command.index, command.to);
    case 'setCornerCoordinate':
      return moveCorner(state, command, command.index, command.point);
    case 'insertCorner':
      return insertCorner(state, command, command.edge, command.point);
    case 'removeCorner':
      return removeCorner(state, command, command.index);
    case 'rename': {
      const t = findTarget(state, command);
      if (!t.ok) return refused(state, t);
      const name = typeof command.name === 'string' ? command.name.trim() : '';
      if (name === '') return refused(state, refusal('invalid-name', 'the name is empty'));
      if (name === t.parcel.name) return refused(state, refusal('no-change', 'same name'));
      return commit(state, state.document.parcels.with(t.index, { ...t.parcel, name }), {
        kind: 'renamed',
        parcelId: t.parcel.id,
      });
    }
    case 'setDescription': {
      const t = findTarget(state, command);
      if (!t.ok) return refused(state, t);
      if (typeof command.description !== 'string') {
        return refused(state, refusal('value-invalid', 'the description must be text'));
      }
      if (command.description === t.parcel.description) {
        return refused(state, refusal('no-change', 'same description'));
      }
      return commit(
        state,
        state.document.parcels.with(t.index, { ...t.parcel, description: command.description }),
        { kind: 'description-set', parcelId: t.parcel.id },
      );
    }
    case 'setDeclaredArea':
      return setDeclaredArea(state, command, command.areaMm2);
    case 'deleteParcel': {
      const t = findTarget(state, command);
      if (!t.ok) return refused(state, t);
      return commit(state, state.document.parcels.toSpliced(t.index, 1), {
        kind: 'parcel-deleted',
        parcelId: t.parcel.id,
        name: t.parcel.name,
      });
    }
    case 'cut': {
      const t = findTarget(state, command);
      if (!t.ok) return refused(state, t);
      const bad = checkLine(command.line);
      if (bad) return refused(state, bad);
      const r = cutInSet(state.document.parcels, t.parcel.id, command.line, OPTIONS);
      if (!r.ok) return refused(state, refusal(r.reason, r.detail));
      return applySplit(state, t, r.pieces, r.neighbours, r.changed, 'cut', [command.line], {});
    }
    case 'placeCutPoint':
      return placeCutPoint(state, command, command.point, command.snapMm ?? 0);
    case 'setCutPointCoordinate':
      return setCutPointCoordinate(state, command.index, command.point);
    case 'insertCutPoint':
      return insertCutPoint(state, command.index, command.point);
    case 'removeCutPoint':
      return removeCutPoint(state, command.index);
    case 'removeLastCutPoint':
      return removeLastCutPoint(state);
    case 'finishCutLine':
      return finishCutLine(state);
    case 'cancelCutLine':
      return cancelCutLine(state);
    case 'startSplitPlan': {
      const t = findTarget(state, command);
      if (!t.ok) return refused(state, t);
      if (blocksNewDraft(state.draft))
        return refused(state, refusal('draft-open', `a ${state.draft.kind} is open`));
      const draft: Draft = {
        kind: 'split-plan',
        targetId: t.parcel.id,
        lines: [],
        preview: { ok: false, reason: 'plan-empty', detail: 'no lines' },
        pendingLine: [],
        pendingPreview: null,
      };
      return done(
        { ...state, draft, selection: t.parcel.id },
        { kind: 'plan-started', parcelId: t.parcel.id },
      );
    }
    case 'addPlanLine':
      return addPlanLine(state, command.line);
    case 'removePlanLine': {
      const d = state.draft;
      if (d.kind !== 'split-plan')
        return refused(state, refusal('no-split-plan', 'no split plan is open'));
      const i = command.index;
      if (!Number.isInteger(i) || i < 0 || i >= d.lines.length) {
        return refused(state, refusal('invalid-line-index', `no line ${i}`));
      }
      const lines = d.lines.toSpliced(i, 1);
      const draft: Draft = {
        ...d,
        lines,
        preview: planPreview(state.document.parcels, d.targetId, lines),
        pendingPreview: pendingPlanPreview(
          state.document.parcels,
          d.targetId,
          lines,
          d.pendingLine,
        ),
      };
      return done({ ...state, draft }, { kind: 'plan-changed', lines: lines.length });
    }
    case 'setPlanLinePoint':
      return setPlanLinePoint(state, command.lineIndex, command.index, command.point);
    case 'insertPlanLinePoint':
      return insertPlanLinePoint(state, command.lineIndex, command.index, command.point);
    case 'removePlanLinePoint':
      return removePlanLinePoint(state, command.lineIndex, command.index);
    case 'applySplitPlan': {
      const d = state.draft;
      if (d.kind !== 'split-plan')
        return refused(state, refusal('no-split-plan', 'no split plan is open'));
      const t = findTarget(state, { parcelId: d.targetId });
      if (!t.ok) return refused(state, t);
      const r = splitPlanInSet(state.document.parcels, d.targetId, d.lines, OPTIONS);
      if (!r.ok) return refused(state, planRefusal(r));
      return applySplit(state, t, r.pieces, r.neighbours, r.changed, 'plan', d.lines, {
        draft: NO_DRAFT,
      });
    }
    case 'previewDivide': {
      const t = findTarget(state, command);
      if (!t.ok) return refused(state, t);
      if (blocksNewDraft(state.draft))
        return refused(state, refusal('draft-open', `a ${state.draft.kind} is open`));
      const r = computeDivide(state, t.parcel, command.target, command.angleDeg);
      if (!r.ok) return refused(state, r);
      const draft: Draft = {
        kind: 'divide-preview',
        targetId: t.parcel.id,
        target: command.target,
        angleDeg: command.angleDeg ?? null,
        lines: r.lines,
        pieces: r.pieces,
        toleranceMm2: r.toleranceMm2,
      };
      return done(
        { ...state, draft, selection: t.parcel.id },
        { kind: 'divide-previewed', parcelId: t.parcel.id },
      );
    }
    case 'divideByArea': {
      const t = findTarget(state, command);
      if (!t.ok) return refused(state, t);
      const r = computeDivide(state, t.parcel, command.target, command.angleDeg);
      if (!r.ok) return refused(state, r);
      return applySplit(state, t, r.pieces, r.neighbours, r.changed, 'divide', r.lines, {});
    }
    case 'select': {
      const id = command.parcelId;
      if (id !== null && !state.document.parcels.some((p) => p.id === id)) {
        return refused(state, refusal('unknown-parcel', `no parcel with id ${String(id)}`));
      }
      const next = id === state.selection ? state : { ...state, selection: id };
      return done(next, { kind: 'selected', parcelId: id });
    }
    case 'undo': {
      const { past, future } = state.history;
      const previous = past[past.length - 1];
      if (previous === undefined)
        return refused(state, refusal('nothing-to-undo', 'no earlier step'));
      const next: EditorState = {
        ...state,
        document: previous,
        history: { past: past.slice(0, -1), future: [...future, state.document] },
      };
      return done(reconcile(state.document, next), { kind: 'undone' });
    }
    case 'redo': {
      const { past, future } = state.history;
      const following = future[future.length - 1];
      if (following === undefined)
        return refused(state, refusal('nothing-to-redo', 'no undone step'));
      const next: EditorState = {
        ...state,
        document: following,
        history: { past: [...past, state.document], future: future.slice(0, -1) },
      };
      return done(reconcile(state.document, next), { kind: 'redone' });
    }
    case 'load': {
      const bad = checkDocument(command.document);
      if (bad) return refused(state, bad);
      const next: EditorState = {
        ...state,
        document: command.document,
        draft: NO_DRAFT,
        history: { past: [], future: [] },
      };
      return done(reconcile(state.document, next), {
        kind: 'loaded',
        count: command.document.parcels.length,
      });
    }
    default: {
      const never: never = command;
      return refused(state, refusal('unknown-command', `unknown command ${JSON.stringify(never)}`));
    }
  }
}

function placeCorner(state: EditorState, point: GridPoint, snapMm: number): ReduceResult {
  const d = state.draft;
  if (d.kind !== 'drawing' && blocksNewDraft(d))
    return refused(state, refusal('draft-open', `a ${d.kind} is open`));
  const bad = checkPoint(point);
  if (bad) return refused(state, bad);
  const s = snap(
    point,
    state.document.parcels.map((p) => p.polygon),
    snapMm,
  );
  const points = d.kind === 'drawing' ? d.points : [];
  if (points.some((q) => samePoint(q, s.point))) {
    return refused(
      state,
      refusal('duplicate-vertex', `corner (${s.point[0]}, ${s.point[1]}) is already placed`),
    );
  }
  const next = [...points, s.point];
  return done(
    { ...state, draft: { kind: 'drawing', points: next } },
    { kind: 'corner-placed', count: next.length, point: s.point, snapped: s.kind },
  );
}

function closeDraft(state: EditorState, name: string | undefined): ReduceResult {
  const d = state.draft;
  if (d.kind !== 'drawing')
    return refused(state, refusal('not-drawing', 'no parcel is being drawn'));
  const given = typeof name === 'string' ? name.trim() : undefined;
  if (given === '') return refused(state, refusal('invalid-name', 'the name is empty'));
  const v = validate(d.points);
  if (!v.ok) return refused(state, refusal(v.reason, v.detail));
  const { ids, idSeq } = mintIds(state, 1);
  const id = ids[0] as string;
  const parcel: Parcel = {
    id,
    name: given ?? newParcelName(idSeq - 1),
    description: '',
    polygon: v.polygon,
  };
  const s = settle([...state.document.parcels, parcel], new Set([id]));
  if (!s.ok) return refused(state, s);
  return commit(
    state,
    s.parcels,
    { kind: 'parcel-created', parcelId: id },
    { draft: NO_DRAFT, selection: id, idSeq },
  );
}

function moveCorner(
  state: EditorState,
  ref: ParcelRef,
  index: number,
  to: GridPoint,
): ReduceResult {
  const t = findTarget(state, ref);
  if (!t.ok) return refused(state, t);
  const ring = vertices(t.parcel.polygon);
  if (!Number.isInteger(index) || index < 0 || index >= ring.length) {
    return refused(
      state,
      refusal('invalid-corner-index', `${t.parcel.name} has no corner ${index}`),
    );
  }
  const bad = checkPoint(to);
  if (bad) return refused(state, bad);
  const from = ring[index] as GridPoint;
  if (samePoint(from, to))
    return refused(state, refusal('no-change', 'the corner is already there'));
  const point: GridPoint = [to[0], to[1]];
  // A corner shared with neighbours moves in every parcel that has it.
  const e = editRings(state.document.parcels, (r) => {
    const k = r.findIndex((q) => samePoint(q, from));
    return k < 0 ? undefined : r.with(k, point);
  });
  if (!e.ok) return refused(state, e);
  const s = settle(e.parcels, e.changed);
  if (!s.ok) return refused(state, s);
  const moved = s.parcels[t.index] as Parcel;
  return commit(state, s.parcels, {
    kind: 'corner-moved',
    parcelId: moved.id,
    index: vertexIndex(moved.polygon, point),
    changed: others(s.changed, moved.id),
  });
}

function insertCorner(
  state: EditorState,
  ref: ParcelRef,
  edge: number,
  given: GridPoint | undefined,
): ReduceResult {
  const t = findTarget(state, ref);
  if (!t.ok) return refused(state, t);
  const ring = vertices(t.parcel.polygon);
  if (!Number.isInteger(edge) || edge < 0 || edge >= ring.length) {
    return refused(state, refusal('invalid-edge-index', `${t.parcel.name} has no edge ${edge}`));
  }
  const a = ring[edge] as GridPoint;
  const b = ring[(edge + 1) % ring.length] as GridPoint;
  const point: GridPoint = given ?? [Math.floor((a[0] + b[0]) / 2), Math.floor((a[1] + b[1]) / 2)];
  const bad = checkPoint(point);
  if (bad) return refused(state, bad);
  if (ring.some((q) => samePoint(q, point))) {
    return refused(
      state,
      refusal('duplicate-vertex', `(${point[0]}, ${point[1]}) is already a corner`),
    );
  }
  const p: GridPoint = [point[0], point[1]];
  // The same corner goes into every parcel that has this edge, so shared edges stay identical.
  const e = editRings(state.document.parcels, (r) => {
    for (let k = 0; k < r.length; k++) {
      const u = r[k] as GridPoint;
      const v = r[(k + 1) % r.length] as GridPoint;
      if ((samePoint(u, a) && samePoint(v, b)) || (samePoint(u, b) && samePoint(v, a))) {
        return r.toSpliced(k + 1, 0, p);
      }
    }
    return undefined;
  });
  if (!e.ok) return refused(state, e);
  const s = settle(e.parcels, e.changed);
  if (!s.ok) return refused(state, s);
  const target = s.parcels[t.index] as Parcel;
  return commit(state, s.parcels, {
    kind: 'corner-inserted',
    parcelId: target.id,
    index: vertexIndex(target.polygon, p),
    changed: others(s.changed, target.id),
  });
}

function removeCorner(state: EditorState, ref: ParcelRef, index: number): ReduceResult {
  const t = findTarget(state, ref);
  if (!t.ok) return refused(state, t);
  const ring = vertices(t.parcel.polygon);
  if (!Number.isInteger(index) || index < 0 || index >= ring.length) {
    return refused(
      state,
      refusal('invalid-corner-index', `${t.parcel.name} has no corner ${index}`),
    );
  }
  const point = ring[index] as GridPoint;
  // A shared corner is removed from every parcel that has it.
  const e = editRings(state.document.parcels, (r) => {
    const k = r.findIndex((q) => samePoint(q, point));
    return k < 0 ? undefined : r.toSpliced(k, 1);
  });
  if (!e.ok) return refused(state, e);
  const s = settle(e.parcels, e.changed);
  if (!s.ok) return refused(state, s);
  return commit(state, s.parcels, {
    kind: 'corner-removed',
    parcelId: t.parcel.id,
    changed: others(s.changed, t.parcel.id),
  });
}

function setDeclaredArea(state: EditorState, ref: ParcelRef, areaMm2: number | null): ReduceResult {
  const t = findTarget(state, ref);
  if (!t.ok) return refused(state, t);
  const { declaredAreaMm2: current, ...rest } = t.parcel;
  if (areaMm2 === null) {
    if (current === undefined)
      return refused(state, refusal('no-change', 'no declared area to remove'));
    return commit(state, state.document.parcels.with(t.index, rest), {
      kind: 'declared-area-set',
      parcelId: t.parcel.id,
    });
  }
  if (!Number.isSafeInteger(areaMm2) || areaMm2 <= 0) {
    return refused(
      state,
      refusal('invalid-declared-area', 'the declared area must be a positive whole number of mm²'),
    );
  }
  if (areaMm2 === current) return refused(state, refusal('no-change', 'same declared area'));
  return commit(
    state,
    state.document.parcels.with(t.index, { ...rest, declaredAreaMm2: areaMm2 }),
    {
      kind: 'declared-area-set',
      parcelId: t.parcel.id,
    },
  );
}

function updateCutPoints(
  state: EditorState,
  d: Extract<Draft, { kind: 'cutting' | 'split-plan' }>,
  next: readonly GridPoint[],
): { state: EditorState; preview: PlanPreview | null } {
  if (d.kind === 'cutting') {
    if (next.length === 0) return { state: { ...state, draft: NO_DRAFT }, preview: null };
    const preview = cutPreview(state.document.parcels, d.targetId, next);
    return { state: { ...state, draft: { ...d, points: next, preview } }, preview };
  }
  const pendingPreview = pendingPlanPreview(state.document.parcels, d.targetId, d.lines, next);
  return {
    state: { ...state, draft: { ...d, pendingLine: next, pendingPreview } },
    preview: pendingPreview,
  };
}

function placeCutPoint(
  state: EditorState,
  ref: ParcelRef,
  point: GridPoint,
  snapMm: number,
): ReduceResult {
  const d = state.draft;
  if (d.kind === 'split-plan') {
    if (d.pendingLine.length >= GRID.cutLineMaxPoints) {
      return refused(
        state,
        refusal('cut-point-count', `a cut line needs 2 to ${GRID.cutLineMaxPoints} points`),
      );
    }
    const bad = checkPoint(point);
    if (bad) return refused(state, bad);
    const s = snap(
      point,
      state.document.parcels.map((p) => p.polygon),
      snapMm,
    );
    const last = d.pendingLine[d.pendingLine.length - 1];
    if (last !== undefined && samePoint(last, s.point)) {
      return refused(state, refusal('no-change', 'the point is the same as the previous one'));
    }
    const next = [...d.pendingLine, s.point];
    const updated = updateCutPoints(state, d, next);
    return done(updated.state, {
      kind: 'cut-point-placed',
      count: next.length,
      point: s.point,
      snapped: s.kind,
      preview: updated.preview,
    });
  }
  if (d.kind === 'cutting') {
    let targetId = d.targetId;
    if (ref.parcelId !== undefined && ref.parcelId !== d.targetId) {
      if (d.points.length > 0) return refused(state, refusal('draft-open', 'a cutting is open'));
      const t = findTarget(state, ref);
      if (!t.ok) return refused(state, t);
      targetId = t.parcel.id;
    }
    if (d.points.length >= GRID.cutLineMaxPoints) {
      return refused(
        state,
        refusal('cut-point-count', `a cut line needs 2 to ${GRID.cutLineMaxPoints} points`),
      );
    }
    const bad = checkPoint(point);
    if (bad) return refused(state, bad);
    const s = snap(
      point,
      state.document.parcels.map((p) => p.polygon),
      snapMm,
    );
    const last = d.points[d.points.length - 1];
    if (last !== undefined && samePoint(last, s.point)) {
      return refused(state, refusal('no-change', 'the point is the same as the previous one'));
    }
    const next = [...d.points, s.point];
    const preview = cutPreview(state.document.parcels, targetId, next);
    return done(
      {
        ...state,
        selection: targetId,
        draft: { kind: 'cutting', targetId, points: next, preview },
      },
      {
        kind: 'cut-point-placed',
        count: next.length,
        point: s.point,
        snapped: s.kind,
        preview,
      },
    );
  }
  if (blocksNewDraft(d)) return refused(state, refusal('draft-open', `a ${d.kind} is open`));
  const t = findTarget(state, ref);
  if (!t.ok) return refused(state, t);
  const bad = checkPoint(point);
  if (bad) return refused(state, bad);
  const s = snap(
    point,
    state.document.parcels.map((p) => p.polygon),
    snapMm,
  );
  const points: GridPoint[] = [s.point];
  const draft: Draft = { kind: 'cutting', targetId: t.parcel.id, points, preview: null };
  return done(
    { ...state, draft, selection: t.parcel.id },
    { kind: 'cut-point-placed', count: 1, point: s.point, snapped: s.kind, preview: null },
  );
}

function setCutPointCoordinate(state: EditorState, index: number, point: GridPoint): ReduceResult {
  const d = state.draft;
  if (d.kind !== 'cutting' && d.kind !== 'split-plan') {
    return refused(state, refusal('not-cutting', 'no cut line is being drawn'));
  }
  const points = d.kind === 'cutting' ? d.points : d.pendingLine;
  if (!Number.isInteger(index) || index < 0 || index >= points.length) {
    return refused(state, refusal('invalid-point-index', `no cut point ${index}`));
  }
  const bad = checkPoint(point);
  if (bad) return refused(state, bad);
  const from = points[index] as GridPoint;
  if (samePoint(from, point)) return refused(state, refusal('no-change', 'point unchanged'));
  const next = points.with(index, [point[0], point[1]]);
  const updated = updateCutPoints(state, d, next);
  return done(updated.state, { kind: 'cut-point-moved', index, preview: updated.preview });
}

function insertCutPoint(
  state: EditorState,
  index: number,
  given: GridPoint | undefined,
): ReduceResult {
  const d = state.draft;
  if (d.kind !== 'cutting' && d.kind !== 'split-plan') {
    return refused(state, refusal('not-cutting', 'no cut line is being drawn'));
  }
  const points = d.kind === 'cutting' ? d.points : d.pendingLine;
  if (points.length >= GRID.cutLineMaxPoints) {
    return refused(
      state,
      refusal('cut-point-count', `a cut line needs 2 to ${GRID.cutLineMaxPoints} points`),
    );
  }
  if (!Number.isInteger(index) || index < 0 || index >= points.length) {
    return refused(state, refusal('invalid-point-index', `no cut point ${index}`));
  }
  let p: GridPoint;
  if (given === undefined) {
    if (index >= points.length - 1) {
      return refused(state, refusal('invalid-point-index', `no segment after point ${index}`));
    }
    const a = points[index] as GridPoint;
    const b = points[index + 1] as GridPoint;
    p = [Math.floor((a[0] + b[0]) / 2), Math.floor((a[1] + b[1]) / 2)];
  } else {
    const bad = checkPoint(given);
    if (bad) return refused(state, bad);
    p = [given[0], given[1]];
  }
  const next = points.toSpliced(index + 1, 0, p);
  const updated = updateCutPoints(state, d, next);
  return done(updated.state, {
    kind: 'cut-point-inserted',
    index: index + 1,
    preview: updated.preview,
  });
}

function removeCutPoint(state: EditorState, index: number): ReduceResult {
  const d = state.draft;
  if (d.kind !== 'cutting' && d.kind !== 'split-plan') {
    return refused(state, refusal('not-cutting', 'no cut line is being drawn'));
  }
  const points = d.kind === 'cutting' ? d.points : d.pendingLine;
  if (!Number.isInteger(index) || index < 0 || index >= points.length) {
    return refused(state, refusal('invalid-point-index', `no cut point ${index}`));
  }
  const next = points.toSpliced(index, 1);
  const updated = updateCutPoints(state, d, next);
  return done(updated.state, {
    kind: 'cut-point-removed',
    count: next.length,
    preview: updated.preview,
  });
}

function removeLastCutPoint(state: EditorState): ReduceResult {
  const d = state.draft;
  if (d.kind !== 'cutting' && d.kind !== 'split-plan') {
    return refused(state, refusal('not-cutting', 'no cut line is being drawn'));
  }
  const points = d.kind === 'cutting' ? d.points : d.pendingLine;
  if (points.length === 0) return refused(state, refusal('no-change', 'no cut points placed'));
  const next = points.slice(0, -1);
  const updated = updateCutPoints(state, d, next);
  return done(updated.state, {
    kind: 'last-cut-point-removed',
    count: next.length,
    preview: updated.preview,
  });
}

function finishCutLine(state: EditorState): ReduceResult {
  const d = state.draft;
  if (d.kind === 'cutting') {
    const t = findTarget(state, { parcelId: d.targetId });
    if (!t.ok) return refused(state, t);
    const bad = checkLine(d.points);
    if (bad) return refused(state, bad);
    const r = cutInSet(state.document.parcels, d.targetId, d.points, OPTIONS);
    if (!r.ok) return refused(state, refusal(r.reason, r.detail));
    return applySplit(state, t, r.pieces, r.neighbours, r.changed, 'cut', [d.points], {
      draft: NO_DRAFT,
    });
  }
  if (d.kind === 'split-plan') {
    const bad = checkLine(d.pendingLine);
    if (bad) return refused(state, bad);
    const lines = [...d.lines, d.pendingLine];
    const r = splitPlanInSet(state.document.parcels, d.targetId, lines, OPTIONS);
    if (!r.ok && (r.reason === 'plan-line-invalid' || r.reason === 'plan-duplicate-line')) {
      return refused(state, planRefusal(r));
    }
    const preview: PlanPreview = r.ok
      ? { ok: true, pieces: r.pieces }
      : { ok: false, reason: r.reason, detail: r.detail };
    return done(
      { ...state, draft: { ...d, lines, preview, pendingLine: [], pendingPreview: null } },
      { kind: 'plan-changed', lines: lines.length },
    );
  }
  return refused(state, refusal('not-cutting', 'no cut line is being drawn'));
}

function cancelCutLine(state: EditorState): ReduceResult {
  const d = state.draft;
  if (d.kind === 'cutting') {
    return done({ ...state, draft: NO_DRAFT }, { kind: 'cut-line-cancelled', inPlan: false });
  }
  if (d.kind === 'split-plan') {
    if (d.pendingLine.length === 0) {
      return refused(state, refusal('no-change', 'no cut line in progress'));
    }
    return done(
      { ...state, draft: { ...d, pendingLine: [], pendingPreview: null } },
      { kind: 'cut-line-cancelled', inPlan: true },
    );
  }
  return refused(state, refusal('not-cutting', 'no cut line is being drawn'));
}

function replacePlanLine(
  state: EditorState,
  d: Extract<Draft, { kind: 'split-plan' }>,
  lineIndex: number,
  nextLine: CutLine,
): ReduceResult {
  const lines = d.lines.with(lineIndex, nextLine);
  const r = splitPlanInSet(state.document.parcels, d.targetId, lines, OPTIONS);
  if (!r.ok && (r.reason === 'plan-line-invalid' || r.reason === 'plan-duplicate-line')) {
    return refused(state, planRefusal(r));
  }
  const preview: PlanPreview = r.ok
    ? { ok: true, pieces: r.pieces }
    : { ok: false, reason: r.reason, detail: r.detail };
  const pendingPreview = pendingPlanPreview(
    state.document.parcels,
    d.targetId,
    lines,
    d.pendingLine,
  );
  return done(
    { ...state, draft: { ...d, lines, preview, pendingPreview } },
    { kind: 'plan-changed', lines: lines.length },
  );
}

function setPlanLinePoint(
  state: EditorState,
  lineIndex: number,
  index: number,
  point: GridPoint,
): ReduceResult {
  const d = state.draft;
  if (d.kind !== 'split-plan')
    return refused(state, refusal('no-split-plan', 'no split plan is open'));
  if (!Number.isInteger(lineIndex) || lineIndex < 0 || lineIndex >= d.lines.length) {
    return refused(state, refusal('invalid-line-index', `no line ${lineIndex}`));
  }
  const line = d.lines[lineIndex] as CutLine;
  if (!Number.isInteger(index) || index < 0 || index >= line.length) {
    return refused(state, refusal('invalid-point-index', `no point ${index} on line ${lineIndex}`));
  }
  const bad = checkPoint(point);
  if (bad) return refused(state, bad);
  if (samePoint(line[index] as GridPoint, point)) {
    return refused(state, refusal('no-change', 'point unchanged'));
  }
  return replacePlanLine(state, d, lineIndex, line.with(index, [point[0], point[1]]));
}

function insertPlanLinePoint(
  state: EditorState,
  lineIndex: number,
  index: number,
  given: GridPoint | undefined,
): ReduceResult {
  const d = state.draft;
  if (d.kind !== 'split-plan')
    return refused(state, refusal('no-split-plan', 'no split plan is open'));
  if (!Number.isInteger(lineIndex) || lineIndex < 0 || lineIndex >= d.lines.length) {
    return refused(state, refusal('invalid-line-index', `no line ${lineIndex}`));
  }
  const line = d.lines[lineIndex] as CutLine;
  if (line.length >= GRID.cutLineMaxPoints) {
    return refused(
      state,
      refusal('cut-point-count', `a cut line needs 2 to ${GRID.cutLineMaxPoints} points`),
    );
  }
  if (!Number.isInteger(index) || index < 0 || index >= line.length) {
    return refused(state, refusal('invalid-point-index', `no point ${index} on line ${lineIndex}`));
  }
  let p: GridPoint;
  if (given === undefined) {
    if (index >= line.length - 1) {
      return refused(state, refusal('invalid-point-index', `no segment after point ${index}`));
    }
    const a = line[index] as GridPoint;
    const b = line[index + 1] as GridPoint;
    p = [Math.floor((a[0] + b[0]) / 2), Math.floor((a[1] + b[1]) / 2)];
  } else {
    const bad = checkPoint(given);
    if (bad) return refused(state, bad);
    p = [given[0], given[1]];
  }
  return replacePlanLine(state, d, lineIndex, line.toSpliced(index + 1, 0, p));
}

function removePlanLinePoint(state: EditorState, lineIndex: number, index: number): ReduceResult {
  const d = state.draft;
  if (d.kind !== 'split-plan')
    return refused(state, refusal('no-split-plan', 'no split plan is open'));
  if (!Number.isInteger(lineIndex) || lineIndex < 0 || lineIndex >= d.lines.length) {
    return refused(state, refusal('invalid-line-index', `no line ${lineIndex}`));
  }
  const line = d.lines[lineIndex] as CutLine;
  if (!Number.isInteger(index) || index < 0 || index >= line.length) {
    return refused(state, refusal('invalid-point-index', `no point ${index} on line ${lineIndex}`));
  }
  if (line.length <= 2) {
    return refused(
      state,
      refusal('cut-point-count', `a cut line needs 2 to ${GRID.cutLineMaxPoints} points`),
    );
  }
  return replacePlanLine(state, d, lineIndex, line.toSpliced(index, 1));
}

function addPlanLine(state: EditorState, line: CutLine): ReduceResult {
  const d = state.draft;
  if (d.kind !== 'split-plan')
    return refused(state, refusal('no-split-plan', 'no split plan is open'));
  const bad = checkLine(line);
  if (bad) return refused(state, bad);
  const lines = [...d.lines, line];
  const r = splitPlanInSet(state.document.parcels, d.targetId, lines, OPTIONS);
  // Each line on its own must be a valid two-piece cut; plan-level problems only block applying.
  if (!r.ok && (r.reason === 'plan-line-invalid' || r.reason === 'plan-duplicate-line')) {
    return refused(state, planRefusal(r));
  }
  const preview: PlanPreview = r.ok
    ? { ok: true, pieces: r.pieces }
    : { ok: false, reason: r.reason, detail: r.detail };
  const pendingPreview = pendingPlanPreview(
    state.document.parcels,
    d.targetId,
    lines,
    d.pendingLine,
  );
  return done(
    { ...state, draft: { ...d, lines, preview, pendingPreview } },
    { kind: 'plan-changed', lines: lines.length },
  );
}

function planRefusal(r: Exclude<SplitPlanInSetResult, { ok: true }>): Refusal {
  if (r.reason === 'plan-line-invalid') return refusal(r.lineReason, r.detail, r.lineIndex);
  if (r.reason === 'plan-duplicate-line') return refusal(r.reason, r.detail, r.lineIndex);
  return refusal(r.reason, r.detail);
}

type DivideComputed = {
  readonly ok: true;
  readonly pieces: readonly ValidPolygon[];
  readonly lines: readonly GridLine[];
  readonly neighbours: readonly SetParcel[];
  readonly changed: readonly string[];
  readonly toleranceMm2: number;
};

/**
 * parcel-geom's divideByArea works on one polygon. Its cut lines are then
 * applied with splitPlanInSet, so neighbours get the same snapped vertices.
 */
function computeDivide(
  state: EditorState,
  parcel: Parcel,
  target: DivideTarget,
  angleDeg: number | undefined,
): DivideComputed | Refusal {
  if (typeof target !== 'object' || target === null) {
    return refusal('divide-invalid-target', 'target must be split-off or equal-parts');
  }
  const d = divideByArea(
    parcel.polygon,
    target,
    angleDeg === undefined ? OPTIONS : { ...OPTIONS, angleDeg },
  );
  if (!d.ok) return refusal(d.reason, d.detail);
  const r = splitPlanInSet(state.document.parcels, parcel.id, d.lines, OPTIONS);
  if (!r.ok) return planRefusal(r);
  // Same faces as divideByArea's pieces (maybe with extra vertices); keep its sweep order.
  const pieces: ValidPolygon[] = [];
  for (const want of d.pieces) {
    const got = r.pieces.find((p) => covers(want, p) && covers(p, want));
    if (got === undefined)
      return refusal('cut-snap-invalid', 'pieces differ after applying to the set');
    pieces.push(got);
  }
  if (pieces.length !== r.pieces.length)
    return refusal('cut-snap-invalid', 'piece count differs in the set');
  return {
    ok: true,
    pieces,
    lines: d.lines,
    neighbours: r.neighbours,
    changed: r.changed,
    toleranceMm2: d.toleranceMm2,
  };
}

/** Replace the target with its pieces (in its place), update neighbours, one undo step. */
function applySplit(
  state: EditorState,
  t: Found,
  pieces: readonly ValidPolygon[],
  neighbours: readonly SetParcel[],
  changedNeighbours: readonly string[],
  via: SplitSource,
  lines: readonly CutLine[],
  patch: Partial<Pick<EditorState, 'draft'>>,
): ReduceResult {
  const parent = t.parcel;
  const { ids, idSeq } = mintIds(state, pieces.length);
  const newParcels: Parcel[] = pieces.map((polygon, i) => ({
    id: ids[i] as string,
    name: pieceName(parent.name, i),
    description: '',
    polygon,
    parentId: parent.id,
  }));
  const moved = new Map(neighbours.map((n) => [n.id, n.polygon]));
  const changed = new Set<string>([...ids, ...changedNeighbours]);
  const parcels = state.document.parcels.flatMap((p) => {
    if (p.id === parent.id) return newParcels;
    const polygon = moved.get(p.id);
    return polygon !== undefined && changed.has(p.id) ? [withPolygon(p, polygon)] : [p];
  });
  const s = settle(parcels, changed);
  if (!s.ok) return refused(state, s);
  return commit(
    state,
    s.parcels,
    {
      kind: 'split',
      via,
      parentId: parent.id,
      parentName: parent.name,
      parentPolygon: parent.polygon,
      pieceIds: ids,
      changed: [...s.changed].filter((id) => !ids.includes(id)).sort(),
      lines,
    },
    { ...patch, idSeq, selection: state.selection === parent.id ? null : state.selection },
  );
}
