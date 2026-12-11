import {
  area2,
  overlaps,
  sharedEdgeMismatches,
  vertices,
  type ValidPolygon,
} from '@kristofsbe/parcel-geom';
import { describe, expect, test } from 'vite-plus/test';
import { createEditorState, reduce } from './reduce.ts';
import { announce } from './text.ts';
import { byId, lField, line, m, parcel, rect, run, stateWith } from './test/fixtures.ts';
import type { Command, EditorState, Refusal } from './types.ts';

function refusedWith(state: EditorState, command: Command): Refusal {
  const r = reduce(state, command);
  expect(r.state).toBe(state);
  if (r.outcome.ok) throw new Error(`${command.type} was not refused`);
  return r.outcome;
}

function m2(p: ValidPolygon): number {
  return Number(area2(p)) / 2 / 1_000_000;
}

function polygons(state: EditorState): ValidPolygon[] {
  return state.document.parcels.map((p) => p.polygon);
}

function expectClean(state: EditorState): void {
  expect(overlaps(polygons(state))).toEqual([]);
  expect(sharedEdgeMismatches(polygons(state))).toEqual([]);
}

/** Two 50 m x 40 m fields side by side, sharing the edge x = 50. */
function twoFields(): EditorState {
  return stateWith(
    parcel('a', rect(0, 0, 50, 40), 'West'),
    parcel('b', rect(50, 0, 100, 40), 'East'),
  );
}

describe('drawing', () => {
  test('four clicks and close make a parcel; undo and redo', () => {
    const s0 = createEditorState();
    const s1 = run(
      s0,
      { type: 'placeCorner', point: m(0, 0) },
      { type: 'placeCorner', point: m(50, 0) },
      { type: 'placeCorner', point: m(50, 50) },
      { type: 'placeCorner', point: m(0, 50) },
    );
    expect(s1.draft).toEqual({ kind: 'drawing', points: [m(0, 0), m(50, 0), m(50, 50), m(0, 50)] });
    expect(s1.document).toBe(s0.document);
    const r = reduce(s1, { type: 'closeDraft' });
    expect(r.outcome).toEqual({ ok: true, effect: { kind: 'parcel-created', parcelId: 'p1' } });
    const s2 = r.state;
    expect(s2.document.parcels).toHaveLength(1);
    expect(byId(s2, 'p1').name).toBe('Parcel 1');
    expect(s2.selection).toBe('p1');
    expect(s2.draft.kind).toBe('none');
    expect(announce({ type: 'closeDraft' }, r.outcome, s2)).toBe('Parcel 1 created, 2,500 m².');

    const undone = run(s2, { type: 'undo' });
    expect(undone.document).toEqual(s0.document);
    expect(undone.selection).toBeNull();
    const redone = run(undone, { type: 'redo' });
    expect(redone.document).toEqual(s2.document);
  });

  test('a repeated corner, a too-short draft and a crossing outline are refused', () => {
    const s = run(
      createEditorState(),
      { type: 'placeCorner', point: m(0, 0) },
      { type: 'placeCorner', point: m(10, 0) },
    );
    expect(refusedWith(s, { type: 'placeCorner', point: m(10, 0) }).reason).toBe(
      'duplicate-vertex',
    );
    expect(refusedWith(s, { type: 'closeDraft' }).reason).toBe('too-few-vertices');
    const bowTie = run(
      s,
      { type: 'placeCorner', point: m(0, 10) },
      { type: 'placeCorner', point: m(10, 10) },
    );
    expect(refusedWith(bowTie, { type: 'closeDraft' }).reason).toBe('self-intersection');
    expect(refusedWith(s, { type: 'placeCorner', point: [1.5, 2] }).reason).toBe(
      'non-integer-coordinate',
    );
    expect(refusedWith(s, { type: 'placeCorner', point: [0, 0] }).reason).toBe('out-of-extent');
  });

  test('removeLastCorner and cancelDraft', () => {
    const s = run(
      createEditorState(),
      { type: 'placeCorner', point: m(0, 0) },
      { type: 'placeCorner', point: m(10, 0) },
    );
    const back = run(s, { type: 'removeLastCorner' });
    expect(back.draft).toEqual({ kind: 'drawing', points: [m(0, 0)] });
    const cancelled = reduce(s, { type: 'cancelDraft' });
    expect(cancelled.state.draft.kind).toBe('none');
    expect(refusedWith(cancelled.state, { type: 'cancelDraft' }).reason).toBe('no-draft');
    expect(refusedWith(createEditorState(), { type: 'removeLastCorner' }).reason).toBe(
      'not-drawing',
    );
    expect(refusedWith(createEditorState(), { type: 'closeDraft' }).reason).toBe('not-drawing');
  });

  test('a drawn parcel that overlaps another is refused', () => {
    const s = run(
      stateWith(parcel('a', rect(0, 0, 50, 40))),
      { type: 'placeCorner', point: m(40, 10) },
      { type: 'placeCorner', point: m(90, 10) },
      { type: 'placeCorner', point: m(90, 30) },
    );
    expect(refusedWith(s, { type: 'closeDraft' }).reason).toBe('would-overlap');
  });

  test('a corner near an existing corner snaps to it; a drawn neighbour shares the edge exactly', () => {
    const s0 = stateWith(parcel('a', rect(0, 0, 50, 40)));
    const r = reduce(s0, { type: 'placeCorner', point: m(50.3, 0.2), snapMm: 500 });
    expect(r.outcome).toMatchObject({
      ok: true,
      effect: { kind: 'corner-placed', snapped: 'vertex', point: m(50, 0) },
    });
    // The new parcel's corners at y = 20 lies on a's edge: a gets that corner too.
    const s1 = run(
      r.state,
      { type: 'placeCorner', point: m(80, 0) },
      { type: 'placeCorner', point: m(80, 20) },
      { type: 'placeCorner', point: m(50, 20) },
      { type: 'closeDraft', name: 'Strip' },
    );
    expect(byId(s1, 'p100').name).toBe('Strip');
    expect(vertices(byId(s1, 'a').polygon)).toContainEqual(m(50, 20));
    expect(m2(byId(s1, 'a').polygon)).toBe(2000);
    expectClean(s1);
  });
});

describe('corners', () => {
  test('moving a shared corner moves it in both parcels', () => {
    const s0 = twoFields();
    const index = vertices(byId(s0, 'a').polygon).findIndex(
      (p) => p[0] === m(50, 40)[0] && p[1] === m(50, 40)[1],
    );
    const r = reduce(s0, { type: 'moveCorner', parcelId: 'a', index, to: m(60, 40) });
    expect(r.outcome).toMatchObject({
      ok: true,
      effect: { kind: 'corner-moved', parcelId: 'a', changed: ['b'] },
    });
    expect(m2(byId(r.state, 'a').polygon)).toBe(2200);
    expect(m2(byId(r.state, 'b').polygon)).toBe(1800);
    expectClean(r.state);
    expect(announce({ type: 'moveCorner', index, to: m(60, 40) }, r.outcome, r.state)).toMatch(
      /^Corner \d of West moved\. Area 2,200 m²\. 1 neighbouring parcel changed with it\.$/,
    );
  });

  test('a move that would overlap a neighbour is refused', () => {
    const s0 = stateWith(parcel('a', rect(0, 0, 50, 40)), parcel('b', rect(60, 0, 100, 40)));
    // a's corner (50, 40) moved to (70, 40) keeps a valid but covers part of b.
    const index = vertices(byId(s0, 'a').polygon).findIndex(
      (p) => p[0] === m(50, 40)[0] && p[1] === m(50, 40)[1],
    );
    expect(
      refusedWith(s0, { type: 'moveCorner', parcelId: 'a', index, to: m(70, 40) }).reason,
    ).toBe('would-overlap');
  });

  test('a move that would make the outline cross itself is refused', () => {
    const s0 = stateWith(parcel('a', rect(0, 0, 50, 40)));
    // corners: (0,0) (50,0) (50,40) (0,40); moving (0,0) to (60, 20) crosses the right edge.
    expect(
      refusedWith(s0, { type: 'moveCorner', parcelId: 'a', index: 0, to: m(60, 20) }).reason,
    ).toBe('self-intersection');
    expect(
      refusedWith(s0, { type: 'moveCorner', parcelId: 'a', index: 4, to: m(1, 1) }).reason,
    ).toBe('invalid-corner-index');
    expect(
      refusedWith(s0, { type: 'moveCorner', parcelId: 'a', index: 0, to: m(0, 0) }).reason,
    ).toBe('no-change');
  });

  test('setCornerCoordinate types an exact coordinate; the effect gives the new index', () => {
    const s0 = stateWith(parcel('a', rect(0, 0, 50, 40)));
    const r = reduce(s0, {
      type: 'setCornerCoordinate',
      parcelId: 'a',
      index: 2,
      point: m(55.5, 41.25),
    });
    if (!r.outcome.ok || r.outcome.effect.kind !== 'corner-moved') throw new Error('refused');
    expect(vertices(byId(r.state, 'a').polygon)[r.outcome.effect.index]).toEqual(m(55.5, 41.25));
  });

  test('inserting a corner on a shared edge inserts it into the neighbour too', () => {
    const s0 = twoFields();
    const ring = vertices(byId(s0, 'a').polygon);
    const edge = ring.findIndex((p) => p[0] === m(50, 0)[0] && p[1] === m(50, 0)[1]); // (50,0)->(50,40)
    const r = reduce(s0, { type: 'insertCorner', parcelId: 'a', edge, point: m(55, 20) });
    expect(r.outcome).toMatchObject({
      ok: true,
      effect: { kind: 'corner-inserted', changed: ['b'] },
    });
    expect(vertices(byId(r.state, 'b').polygon)).toContainEqual(m(55, 20));
    expect(m2(byId(r.state, 'a').polygon) + m2(byId(r.state, 'b').polygon)).toBe(4000);
    expectClean(r.state);
    // Default point: the edge midpoint.
    const mid = run(s0, { type: 'insertCorner', parcelId: 'a', edge });
    expect(vertices(byId(mid, 'a').polygon)).toContainEqual(m(50, 20));
    expect(refusedWith(s0, { type: 'insertCorner', parcelId: 'a', edge: 9 }).reason).toBe(
      'invalid-edge-index',
    );
  });

  test('removing a corner: a triangle is refused; a shared corner leaves both parcels', () => {
    const tri = stateWith(parcel('t', rect(0, 0, 10, 10)));
    const s1 = run(tri, { type: 'removeCorner', parcelId: 't', index: 1 });
    expect(vertices(byId(s1, 't').polygon)).toHaveLength(3);
    expect(refusedWith(s1, { type: 'removeCorner', parcelId: 't', index: 0 }).reason).toBe(
      'too-few-vertices',
    );

    const s0 = run(twoFields(), { type: 'insertCorner', parcelId: 'a', edge: 1, point: m(50, 20) });
    const i = vertices(byId(s0, 'a').polygon).findIndex(
      (p) => p[0] === m(50, 20)[0] && p[1] === m(50, 20)[1],
    );
    const r = reduce(s0, { type: 'removeCorner', parcelId: 'a', index: i });
    expect(r.outcome).toMatchObject({
      ok: true,
      effect: { kind: 'corner-removed', changed: ['b'] },
    });
    expect(vertices(byId(r.state, 'b').polygon)).not.toContainEqual(m(50, 20));
    expectClean(r.state);
  });
});

describe('properties of a parcel', () => {
  test('rename, description and declared area, with refusals', () => {
    const s0 = stateWith(parcel('a', rect(0, 0, 50, 50), 'Field'));
    const s1 = run(s0, { type: 'rename', parcelId: 'a', name: '  North field ' });
    expect(byId(s1, 'a').name).toBe('North field');
    expect(refusedWith(s1, { type: 'rename', parcelId: 'a', name: ' ' }).reason).toBe(
      'invalid-name',
    );
    expect(refusedWith(s1, { type: 'rename', parcelId: 'a', name: 'North field' }).reason).toBe(
      'no-change',
    );
    const s2 = run(s1, { type: 'setDescription', parcelId: 'a', description: 'Grazing' });
    expect(byId(s2, 'a').description).toBe('Grazing');

    expect(refusedWith(s2, { type: 'setDeclaredArea', parcelId: 'a', areaMm2: -1 }).reason).toBe(
      'invalid-declared-area',
    );
    const r = reduce(s2, { type: 'setDeclaredArea', parcelId: 'a', areaMm2: 2_700_000_000 });
    expect(byId(r.state, 'a').declaredAreaMm2).toBe(2_700_000_000);
    expect(announce({ type: 'setDeclaredArea', areaMm2: 2_700_000_000 }, r.outcome, r.state)).toBe(
      'Declared area of North field set to 2,700 m². Warning: the drawn area 2,500 m² differs 7.4 % from the declared 2,700 m².',
    );
    const close = reduce(s2, { type: 'setDeclaredArea', parcelId: 'a', areaMm2: 2_520_000_000 });
    expect(
      announce({ type: 'setDeclaredArea', areaMm2: 2_520_000_000 }, close.outcome, close.state),
    ).toBe('Declared area of North field set to 2,520 m².');
    const cleared = run(r.state, { type: 'setDeclaredArea', parcelId: 'a', areaMm2: null });
    expect('declaredAreaMm2' in byId(cleared, 'a')).toBe(false);
    expect(run(cleared, { type: 'undo' }).document).toEqual(r.state.document);
  });

  test('commands without a parcel id use the selection', () => {
    const s0 = stateWith(parcel('a', rect(0, 0, 50, 50)));
    expect(refusedWith(s0, { type: 'deleteParcel' }).reason).toBe('no-selection');
    expect(refusedWith(s0, { type: 'select', parcelId: 'zz' }).reason).toBe('unknown-parcel');
    const s1 = run(s0, { type: 'select', parcelId: 'a' }, { type: 'deleteParcel' });
    expect(s1.document.parcels).toEqual([]);
    expect(s1.selection).toBeNull();
    expect(run(s1, { type: 'undo' }).document).toEqual(s0.document);
  });
});

describe('cut', () => {
  test('one line gives two named pieces; the neighbour gets the new corner; one undo step', () => {
    const s0 = twoFields();
    // Slanted cut through West from the bottom edge to the shared edge.
    const r = reduce(s0, { type: 'cut', parcelId: 'a', line: line(m(20, -5), m(55, 30)) });
    if (!r.outcome.ok || r.outcome.effect.kind !== 'split') throw new Error('refused');
    const { pieceIds, changed } = r.outcome.effect;
    expect(pieceIds).toEqual(['p100', 'p101']);
    expect(changed).toEqual(['b']);
    const [one, two] = pieceIds.map((id) => byId(r.state, id));
    expect(one?.name).toBe('West.1');
    expect(two?.name).toBe('West.2');
    expect(one?.parentId).toBe('a');
    expect(r.state.document.parcels.map((p) => p.id)).toEqual(['p100', 'p101', 'b']);
    expect(vertices(byId(r.state, 'b').polygon)).toContainEqual(m(50, 25));
    expectClean(r.state);
    expect(run(r.state, { type: 'undo' }).document).toEqual(s0.document);
    expect(announce({ type: 'cut', line: line(m(0, 0), m(1, 1)) }, r.outcome, r.state)).toBe(
      'West split into 2 pieces: West.1, 1,688 m²; West.2, 313 m². 1 neighbouring parcel changed with it.',
    );
  });

  test('a cut through an L-shaped field that crosses its boundary 4 times is refused', () => {
    const s0 = stateWith(parcel('l', lField(), 'L field'));
    const r = refusedWith(s0, { type: 'cut', parcelId: 'l', line: line(m(-10, 110), m(110, -10)) });
    expect(r.reason).toBe('cut-more-than-two-pieces');
    expect(announce({ type: 'cut', line: line(m(0, 0), m(1, 1)) }, r, s0)).toBe(
      'Cut refused: the line crosses the parcel boundary more than twice and would make more than two pieces.',
    );
    expect(
      refusedWith(s0, { type: 'cut', parcelId: 'l', line: line(m(20, 20), m(20, 120)) }).reason,
    ).toBe('cut-endpoint-inside');
  });

  test('polyline cut draft: place, bend, edit, insert, remove, live preview and finish', () => {
    const s0 = twoFields();
    const s1 = run(
      s0,
      { type: 'placeCutPoint', parcelId: 'a', point: m(25, -5) },
      { type: 'placeCutPoint', point: m(25, 20) },
    );
    expect(s1.draft.kind).toBe('cutting');
    if (s1.draft.kind !== 'cutting') throw new Error('expected cutting');
    expect(s1.draft.preview).toMatchObject({ ok: false, reason: 'cut-endpoint-inside' });

    // Adding the exit point outside produces a valid 2-piece live preview.
    const r3 = reduce(s1, { type: 'placeCutPoint', point: m(55, 20) });
    expect(r3.outcome.ok).toBe(true);
    if (r3.state.draft.kind !== 'cutting') throw new Error('expected cutting');
    expect(r3.state.draft.preview?.ok).toBe(true);
    expect(announce({ type: 'placeCutPoint', point: m(55, 20) }, r3.outcome, r3.state)).toMatch(
      /^Cut point 3 placed\. Preview: 2 pieces \(/,
    );

    // Edit bend point, insert midpoint, remove last point, put exit back.
    const edited = run(
      r3.state,
      { type: 'setCutPointCoordinate', index: 1, point: m(20, 20) },
      { type: 'insertCutPoint', index: 0 },
      { type: 'removeCutPoint', index: 1 },
      { type: 'removeLastCutPoint' },
      { type: 'placeCutPoint', point: m(55, 30) },
    );
    expect(edited.draft.kind).toBe('cutting');
    if (edited.draft.kind !== 'cutting') throw new Error('expected cutting');
    expect(edited.draft.points).toEqual([m(25, -5), m(20, 20), m(55, 30)]);
    expect(edited.draft.preview?.ok).toBe(true);

    // Finish applies the bent cut as one undo step and updates the neighbour.
    const fin = reduce(edited, { type: 'finishCutLine' });
    expect(fin.outcome.ok).toBe(true);
    expect(fin.state.draft.kind).toBe('none');
    expect(fin.state.document.parcels).toHaveLength(3);
    expect(vertices(byId(fin.state, 'p100').polygon)).toContainEqual(m(20, 20));
    expect(vertices(byId(fin.state, 'p101').polygon)).toContainEqual(m(20, 20));
    // Neighbour receives the exact boundary snap point on x=50 and never the bend or exterior point.
    const neighbourRing = vertices(byId(fin.state, 'b').polygon);
    expect(
      neighbourRing.some(([x, y]) => x === m(50, 0)[0] && y > m(50, 20)[1] && y < m(50, 30)[1]),
    ).toBe(true);
    expect(neighbourRing).not.toContainEqual(m(20, 20));
    expect(neighbourRing).not.toContainEqual(m(55, 30));
    expectClean(fin.state);
    expect(run(fin.state, { type: 'undo' }).document).toEqual(s0.document);

    // Removing the last remaining point clears the cutting draft completely.
    const onePt = run(s0, { type: 'placeCutPoint', parcelId: 'a', point: m(25, -5) });
    expect(run(onePt, { type: 'removeCutPoint', index: 0 }).draft.kind).toBe('none');
    expect(run(onePt, { type: 'removeLastCutPoint' }).draft.kind).toBe('none');
  });

  test('polyline cut draft: self-intersecting and re-entering cuts are refused keeping draft open', () => {
    const s0 = stateWith(parcel('f', rect(0, 0, 100, 40), 'Field'));
    // Self-intersecting bowtie polyline
    const selfX = run(
      s0,
      { type: 'placeCutPoint', parcelId: 'f', point: m(20, -10) },
      { type: 'placeCutPoint', point: m(80, 30) },
      { type: 'placeCutPoint', point: m(20, 30) },
      { type: 'placeCutPoint', point: m(80, -10) },
    );
    expect(refusedWith(selfX, { type: 'finishCutLine' }).reason).toBe('cut-self-intersects');
    expect(selfX.draft.kind).toBe('cutting');

    // Re-entering polyline: goes in, exits top, re-enters top, exits right
    const reenter = run(
      s0,
      { type: 'placeCutPoint', parcelId: 'f', point: m(20, -10) },
      { type: 'placeCutPoint', point: m(20, 50) },
      { type: 'placeCutPoint', point: m(60, 50) },
      { type: 'placeCutPoint', point: m(60, -10) },
    );
    expect(refusedWith(reenter, { type: 'finishCutLine' }).reason).toBe('cut-reenters-parcel');

    // Cancel clears the draft; >64 points refused.
    expect(run(selfX, { type: 'cancelCutLine' }).draft.kind).toBe('none');
    let many = s0;
    for (let i = 0; i < 64; i++) {
      many = run(many, { type: 'placeCutPoint', parcelId: 'f', point: m(i, -5) });
    }
    expect(refusedWith(many, { type: 'placeCutPoint', point: m(64, -5) }).reason).toBe(
      'cut-point-count',
    );
    expect(refusedWith(many, { type: 'insertCutPoint', index: 0 }).reason).toBe('cut-point-count');
  });
});

describe('split plan', () => {
  test('three crossing lines: preview, apply as one step, undo', () => {
    const s0 = stateWith(parcel('f', rect(0, 0, 90, 60), 'Field'));
    const s1 = run(
      s0,
      { type: 'startSplitPlan', parcelId: 'f' },
      { type: 'addPlanLine', line: line(m(30, -1), m(30, 61)) },
      { type: 'addPlanLine', line: line(m(60, -1), m(60, 61)) },
    );
    const r = reduce(s1, { type: 'addPlanLine', line: line(m(-1, 30), m(91, 30)) });
    const d = r.state.draft;
    if (d.kind !== 'split-plan' || !d.preview.ok) throw new Error('no preview');
    expect(d.preview.pieces).toHaveLength(6);
    expect(
      announce({ type: 'addPlanLine', line: line(m(0, 0), m(1, 1)) }, r.outcome, r.state),
    ).toBe('Split plan: 3 lines, 6 pieces: 900 m², 900 m², 900 m², 900 m², 900 m², 900 m².');
    expect(r.state.document).toBe(s0.document);
    const applied = run(r.state, { type: 'applySplitPlan' });
    expect(applied.document.parcels.map((p) => p.name)).toEqual([
      'Field.1',
      'Field.2',
      'Field.3',
      'Field.4',
      'Field.5',
      'Field.6',
    ]);
    expect(applied.draft.kind).toBe('none');
    expect(applied.history.past).toHaveLength(1);
    expect(run(applied, { type: 'undo' }).document).toEqual(s0.document);
    const fewer = run(r.state, { type: 'removePlanLine', index: 2 });
    expect(
      fewer.draft.kind === 'split-plan' &&
        fewer.draft.preview.ok &&
        fewer.draft.preview.pieces.length,
    ).toBe(3);
  });

  test('a plan with a piece below the minimum area is refused when applied', () => {
    const s0 = stateWith(parcel('f', rect(0, 0, 100, 100), 'Field'));
    // Each line alone is fine; together they cut off a 1 m x 0.5 m corner.
    const s1 = run(
      s0,
      { type: 'startSplitPlan', parcelId: 'f' },
      { type: 'addPlanLine', line: line(m(1, -1), m(1, 101)) },
      { type: 'addPlanLine', line: line(m(-1, 0.5), m(101, 0.5)) },
    );
    expect(s1.draft).toMatchObject({
      kind: 'split-plan',
      preview: { ok: false, reason: 'piece-below-minimum-area' },
    });
    expect(refusedWith(s1, { type: 'applySplitPlan' }).reason).toBe('piece-below-minimum-area');
  });

  test('a line that is not a valid cut is refused with its index', () => {
    const s1 = run(stateWith(parcel('l', lField())), { type: 'startSplitPlan', parcelId: 'l' });
    const r = refusedWith(s1, { type: 'addPlanLine', line: line(m(-10, 110), m(110, -10)) });
    expect(r).toMatchObject({ reason: 'cut-more-than-two-pieces', lineIndex: 0 });
    expect(refusedWith(createEditorState(), { type: 'applySplitPlan' }).reason).toBe(
      'no-split-plan',
    );
    const s2 = run(s1, { type: 'addPlanLine', line: line(m(20, -1), m(20, 101)) });
    expect(refusedWith(s2, { type: 'startSplitPlan', parcelId: 'l' }).reason).toBe('draft-open');
    expect(refusedWith(s2, { type: 'addPlanLine', line: line(m(20, -1), m(20, 101)) }).reason).toBe(
      'plan-duplicate-line',
    );
  });

  test('split plan pending polyline, live preview, cancelCutLine, and editing committed plan lines', () => {
    const s0 = stateWith(parcel('f', rect(0, 0, 100, 60), 'Field'));
    const s1 = run(
      s0,
      { type: 'startSplitPlan', parcelId: 'f' },
      { type: 'placeCutPoint', point: m(30, -5) },
      { type: 'placeCutPoint', point: m(40, 30) },
      { type: 'placeCutPoint', point: m(30, 65) },
    );
    expect(s1.draft.kind).toBe('split-plan');
    if (s1.draft.kind !== 'split-plan') throw new Error('expected split-plan');
    expect(s1.draft.pendingLine).toHaveLength(3);
    expect(s1.draft.pendingPreview?.ok).toBe(true);

    // Finish pending polyline adds it to lines and clears pendingLine.
    const s2 = run(s1, { type: 'finishCutLine' });
    if (s2.draft.kind !== 'split-plan') throw new Error('expected split-plan');
    expect(s2.draft.lines).toHaveLength(1);
    expect(s2.draft.pendingLine).toHaveLength(0);
    expect(s2.draft.pendingPreview).toBeNull();

    // Start a second pending line, cancelCutLine clears only pendingLine.
    const s3 = run(
      s2,
      { type: 'placeCutPoint', point: m(-5, 30) },
      { type: 'placeCutPoint', point: m(50, 20) },
    );
    const cleared = run(s3, { type: 'cancelCutLine' });
    if (cleared.draft.kind !== 'split-plan') throw new Error('expected split-plan');
    expect(cleared.draft.lines).toHaveLength(1);
    expect(cleared.draft.pendingLine).toHaveLength(0);

    // Add crossing bent line, edit point on committed line 0, insert/remove point on committed line 0.
    const s4 = run(
      cleared,
      { type: 'placeCutPoint', point: m(-5, 30) },
      { type: 'placeCutPoint', point: m(50, 20) },
      { type: 'placeCutPoint', point: m(105, 30) },
      { type: 'finishCutLine' },
      { type: 'setPlanLinePoint', lineIndex: 0, index: 1, point: m(45, 30) },
      { type: 'insertPlanLinePoint', lineIndex: 0, index: 0 },
      { type: 'removePlanLinePoint', lineIndex: 0, index: 1 },
    );
    if (s4.draft.kind !== 'split-plan') throw new Error('expected split-plan');
    expect(s4.draft.lines).toHaveLength(2);
    expect(s4.draft.lines[0]).toEqual([m(30, -5), m(45, 30), m(30, 65)]);
    expect(s4.draft.preview.ok && s4.draft.preview.pieces.length).toBe(4);

    // Cannot remove a point from a 2-point line.
    const twoPt = run(
      s0,
      { type: 'startSplitPlan', parcelId: 'f' },
      { type: 'addPlanLine', line: line(m(50, -5), m(50, 65)) },
    );
    expect(refusedWith(twoPt, { type: 'removePlanLinePoint', lineIndex: 0, index: 0 }).reason).toBe(
      'cut-point-count',
    );

    // Editing a committed plan line into an invalid or duplicate cut is refused cleanly.
    const twoLines = run(
      s0,
      { type: 'startSplitPlan', parcelId: 'f' },
      { type: 'addPlanLine', line: [m(20, -5), m(40, 20), m(20, 30), m(40, 65)] },
      { type: 'addPlanLine', line: [m(70, -5), m(70, 65)] },
    );
    expect(
      refusedWith(twoLines, {
        type: 'setPlanLinePoint',
        lineIndex: 0,
        index: 0,
        point: m(20, 10),
      }),
    ).toMatchObject({ reason: 'cut-endpoint-inside', lineIndex: 0 });
    expect(
      refusedWith(twoLines, {
        type: 'setPlanLinePoint',
        lineIndex: 0,
        index: 3,
        point: m(40, -5),
      }),
    ).toMatchObject({ reason: 'cut-self-intersects', lineIndex: 0 });
    // Editing line 1 to duplicate line 0 (via a 2-point pair).
    const pair = run(
      s0,
      { type: 'startSplitPlan', parcelId: 'f' },
      { type: 'addPlanLine', line: [m(50, -5), m(50, 65)] },
      { type: 'addPlanLine', line: [m(50, -5), m(70, 65)] },
    );
    expect(
      refusedWith(pair, {
        type: 'setPlanLinePoint',
        lineIndex: 1,
        index: 1,
        point: m(50, 65),
      }),
    ).toMatchObject({ reason: 'plan-duplicate-line', lineIndex: 1 });
    // Removing a bend point that makes the line miss the parcel is refused.
    const bentCorner = run(
      s0,
      { type: 'startSplitPlan', parcelId: 'f' },
      { type: 'addPlanLine', line: [m(-5, 10), m(20, 30), m(-5, 50)] },
    );
    expect(
      refusedWith(bentCorner, { type: 'removePlanLinePoint', lineIndex: 0, index: 1 }),
    ).toMatchObject({ reason: 'cut-misses-parcel', lineIndex: 0 });
    // 64-point limit in split-plan pending line and committed plan line.
    let pending64 = run(s0, { type: 'startSplitPlan', parcelId: 'f' });
    for (let i = 0; i < 64; i++) {
      pending64 = run(pending64, { type: 'placeCutPoint', point: m(i, -5) });
    }
    expect(refusedWith(pending64, { type: 'placeCutPoint', point: m(64, -5) }).reason).toBe(
      'cut-point-count',
    );
    expect(refusedWith(pending64, { type: 'insertCutPoint', index: 0 }).reason).toBe(
      'cut-point-count',
    );
    const maxLine = [
      m(50, -5),
      ...Array.from({ length: 62 }, (_, i) => m(50, 1 + i * 0.9)),
      m(50, 65),
    ];
    const plan64 = run(
      s0,
      { type: 'startSplitPlan', parcelId: 'f' },
      { type: 'addPlanLine', line: maxLine },
    );
    expect(
      refusedWith(plan64, { type: 'insertPlanLinePoint', lineIndex: 0, index: 0 }).reason,
    ).toBe('cut-point-count');

    const applied = run(s4, { type: 'applySplitPlan' });
    expect(applied.document.parcels).toHaveLength(4);
    expectClean(applied);
    expect(run(applied, { type: 'undo' }).document).toEqual(s0.document);
  });
});

describe('divide by area', () => {
  test('equal parts and split-off, with a neighbour kept exact', () => {
    const s0 = stateWith(
      parcel('f', rect(0, 0, 100, 40), 'Field'),
      parcel('n', rect(0, 40, 100, 70), 'North'),
    );
    const r = reduce(s0, {
      type: 'divideByArea',
      parcelId: 'f',
      target: { mode: 'equal-parts', parts: 4 },
    });
    if (!r.outcome.ok || r.outcome.effect.kind !== 'split') throw new Error('refused');
    expect(r.outcome.effect.pieceIds.map((id) => m2(byId(r.state, id).polygon))).toEqual([
      1000, 1000, 1000, 1000,
    ]);
    expectClean(r.state);

    const off = reduce(s0, {
      type: 'divideByArea',
      parcelId: 'f',
      target: { mode: 'split-off', targetMm2: 2_500_000_000 },
      angleDeg: 30,
    });
    if (!off.outcome.ok || off.outcome.effect.kind !== 'split') throw new Error('refused');
    const first = byId(off.state, off.outcome.effect.pieceIds[0] as string);
    expect(Math.abs(m2(first.polygon) - 2500)).toBeLessThanOrEqual(0.5);
    expectClean(off.state);
  });

  test('preview does not change the document; a concave parcel at a bad angle is refused', () => {
    const s0 = stateWith(parcel('l', lField(), 'L field'));
    const p = reduce(s0, {
      type: 'previewDivide',
      parcelId: 'l',
      target: { mode: 'equal-parts', parts: 2 },
      angleDeg: 0,
    });
    expect(p.state.document).toBe(s0.document);
    expect(p.state.draft).toMatchObject({ kind: 'divide-preview', targetId: 'l' });
    // Lines at 45 degrees through the L cross both arms.
    expect(
      refusedWith(s0, {
        type: 'divideByArea',
        parcelId: 'l',
        target: { mode: 'equal-parts', parts: 3 },
        angleDeg: 135,
      }).reason,
    ).toBe('divide-angle-not-possible');
  });
});

describe('history', () => {
  test('nothing to undo or redo', () => {
    expect(refusedWith(createEditorState(), { type: 'undo' }).reason).toBe('nothing-to-undo');
    expect(refusedWith(createEditorState(), { type: 'redo' }).reason).toBe('nothing-to-redo');
  });

  test('a new change after undo clears redo; ids never repeat', () => {
    const s0 = stateWith(parcel('f', rect(0, 0, 100, 40)));
    const s1 = run(
      s0,
      { type: 'cut', parcelId: 'f', line: line(m(50, -1), m(50, 41)) },
      { type: 'undo' },
    );
    expect(s1.history.future).toHaveLength(1);
    const s2 = run(s1, { type: 'cut', parcelId: 'f', line: line(m(40, -1), m(40, 41)) });
    expect(s2.history.future).toHaveLength(0);
    expect(s2.document.parcels.map((p) => p.id)).toEqual(['p102', 'p103']);
  });

  test('undo closes a split plan whose parcel changed', () => {
    const s0 = stateWith(parcel('f', rect(0, 0, 100, 40)));
    const s1 = run(
      s0,
      { type: 'rename', parcelId: 'f', name: 'Field' },
      { type: 'startSplitPlan', parcelId: 'f' },
      { type: 'addPlanLine', line: line(m(50, -1), m(50, 41)) },
    );
    // Renaming keeps the polygon, so the plan stays open after undo.
    expect(run(s1, { type: 'undo' }).draft.kind).toBe('split-plan');
    const s2 = run(
      s1,
      { type: 'cancelDraft' },
      { type: 'cut', parcelId: 'f', line: line(m(20, -1), m(20, 41)) },
    );
    expect(s2.draft.kind).toBe('none');
  });
});

describe('split effect lines', () => {
  test('reports the committed cut lines for cut, finishCutLine, applySplitPlan and divideByArea', () => {
    const s0 = stateWith(parcel('f', rect(0, 0, 100, 60), 'Field'));

    const cutLine = [m(30, -5), m(45, 30), m(30, 65)] as const;
    const cutRes = reduce(s0, { type: 'cut', parcelId: 'f', line: cutLine });
    expect(cutRes.outcome.ok).toBe(true);
    if (!cutRes.outcome.ok || cutRes.outcome.effect.kind !== 'split')
      throw new Error('expected split');
    expect(cutRes.outcome.effect.via).toBe('cut');
    expect(cutRes.outcome.effect.lines).toEqual([cutLine]);
    expect(cutRes.outcome.effect.parentPolygon).toEqual(s0.document.parcels[0]?.polygon);

    const draft = run(
      s0,
      { type: 'placeCutPoint', parcelId: 'f', point: m(25, -5) },
      { type: 'placeCutPoint', point: m(35, 30) },
      { type: 'placeCutPoint', point: m(25, 65) },
    );
    const finRes = reduce(draft, { type: 'finishCutLine' });
    expect(finRes.outcome.ok).toBe(true);
    if (!finRes.outcome.ok || finRes.outcome.effect.kind !== 'split')
      throw new Error('expected split');
    expect(finRes.outcome.effect.via).toBe('cut');
    expect(finRes.outcome.effect.lines).toEqual([[m(25, -5), m(35, 30), m(25, 65)]]);

    const planLine1 = [m(30, -5), m(40, 30), m(30, 65)] as const;
    const planLine2 = [m(-5, 30), m(105, 30)] as const;
    const planned = run(
      s0,
      { type: 'startSplitPlan', parcelId: 'f' },
      { type: 'addPlanLine', line: planLine1 },
      { type: 'addPlanLine', line: planLine2 },
    );
    const planRes = reduce(planned, { type: 'applySplitPlan' });
    expect(planRes.outcome.ok).toBe(true);
    if (!planRes.outcome.ok || planRes.outcome.effect.kind !== 'split')
      throw new Error('expected split');
    expect(planRes.outcome.effect.via).toBe('plan');
    expect(planRes.outcome.effect.lines).toEqual([planLine1, planLine2]);

    const divRes = reduce(s0, {
      type: 'divideByArea',
      parcelId: 'f',
      target: { mode: 'equal-parts', parts: 3 },
    });
    expect(divRes.outcome.ok).toBe(true);
    if (!divRes.outcome.ok || divRes.outcome.effect.kind !== 'split')
      throw new Error('expected split');
    expect(divRes.outcome.effect.via).toBe('divide');
    expect(divRes.outcome.effect.lines).toHaveLength(2);
    for (const l of divRes.outcome.effect.lines) {
      expect(l).toHaveLength(2);
    }
  });
});
