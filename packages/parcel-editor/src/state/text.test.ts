import { describe, expect, test } from 'vite-plus/test';
import { createEditorState, HISTORY_LIMIT, reduce } from './reduce.ts';
import { announce, formatArea, REASON_TEXT } from './text.ts';
import { parcel, rect, run, stateWith } from './test/fixtures.ts';
import { EDITOR_REASONS, type Command } from './types.ts';

describe('announcements', () => {
  test('areas: whole m² below 1 ha, hectares with 2 decimals from 1 ha', () => {
    expect(formatArea(2n * 999_499_999n)).toBe('999 m²');
    expect(formatArea(2n * 2_500_000_000n)).toBe('2,500 m²');
    expect(formatArea(2n * 9_999_499_999n)).toBe('9,999 m²');
    expect(formatArea(2n * 10_000_000_000n)).toBe('1.00 ha');
    expect(formatArea(2n * 123_456_789_000_000n)).toBe('12,345.68 ha');
  });

  test('every editor reason has words', () => {
    for (const r of EDITOR_REASONS) expect(REASON_TEXT[r].length).toBeGreaterThan(5);
  });

  test('refusals name the command and the reason', () => {
    const s = createEditorState();
    const c: Command = { type: 'undo' };
    expect(announce(c, reduce(s, c).outcome, s)).toBe(
      'Undo not possible: there is nothing to undo.',
    );
  });

  test('select, split plan and undo texts', () => {
    const s0 = stateWith(parcel('f', rect(0, 0, 200, 100), 'Field'));
    const sel: Command = { type: 'select', parcelId: 'f' };
    const r = reduce(s0, sel);
    expect(announce(sel, r.outcome, r.state)).toBe('Field selected, 2.00 ha.');
    const plan: Command = { type: 'startSplitPlan' };
    const p = reduce(r.state, plan);
    expect(announce(plan, p.outcome, p.state)).toBe('Split plan for Field. Add cut lines.');
  });
});

describe('robustness', () => {
  test('malformed commands are refused, never thrown', () => {
    const s = stateWith(parcel('f', rect(0, 0, 50, 40)));
    const bad = [
      { type: 'bogus' },
      { type: 'placeCorner', point: null },
      { type: 'placeCorner', point: [Number.NaN, 1] },
      { type: 'cut', parcelId: 'f', line: 'x' },
      { type: 'cut', parcelId: 'f', line: [[1, 2]] },
      { type: 'placeCutPoint', parcelId: 'f', point: null },
      { type: 'setCutPointCoordinate', index: 0, point: [1, 2] },
      { type: 'insertCutPoint', index: -1 },
      { type: 'removeCutPoint', index: 0 },
      { type: 'removeLastCutPoint' },
      { type: 'finishCutLine' },
      { type: 'cancelCutLine' },
      { type: 'setPlanLinePoint', lineIndex: 0, index: 0, point: [1, 2] },
      { type: 'insertPlanLinePoint', lineIndex: 0, index: 0 },
      { type: 'removePlanLinePoint', lineIndex: 0, index: 0 },
      { type: 'moveCorner', parcelId: 'f', index: 0.5, to: [0, 0] },
      { type: 'insertCorner', parcelId: 'f', edge: -1 },
      { type: 'divideByArea', parcelId: 'f', target: null },
      { type: 'divideByArea', parcelId: 'f', target: { mode: 'equal-parts', parts: 1 } },
      {
        type: 'divideByArea',
        parcelId: 'f',
        target: { mode: 'equal-parts', parts: 2 },
        angleDeg: Number.NaN,
      },
      { type: 'rename', parcelId: 'f', name: 42 },
      { type: 'setDeclaredArea', parcelId: 'f', areaMm2: 1.5 },
      { type: 'load', document: null },
      { type: 'load', document: { parcels: [{ id: 'x' }] } },
    ] as unknown as Command[];
    for (const c of bad) {
      const r = reduce(s, c);
      expect(r.state, JSON.stringify(c)).toBe(s);
      expect(r.outcome.ok).toBe(false);
      if (!r.outcome.ok) expect(r.outcome.reason, JSON.stringify(c)).not.toBe('internal-error');
    }
  });

  test('history keeps the last HISTORY_LIMIT steps', () => {
    let s = stateWith(parcel('f', rect(0, 0, 50, 40)));
    for (let i = 0; i <= HISTORY_LIMIT; i++)
      s = run(s, { type: 'setDescription', parcelId: 'f', description: `d${i}` });
    expect(s.history.past).toHaveLength(HISTORY_LIMIT);
  });
});
