/**
 * Refusal order: when several checks fail, the first in grid.json checkOrder
 * is reported. Shapes and expected reasons are worked out by hand.
 */
import { describe, expect, it } from 'vite-plus/test';
import {
  cutInSet,
  divideByArea,
  splitPlanInSet,
  validate,
  type DivideTarget,
  type GridLine,
  type GridPoint,
  type ValidPolygon,
} from '../src/index.ts';

const X0 = 650_000_000;
const Y0 = 670_000_000;
const P = (x: number, y: number): GridPoint => [X0 + x, Y0 + y];

function poly(ring: readonly GridPoint[]): ValidPolygon {
  const r = validate(ring);
  if (!r.ok) throw new Error(r.reason);
  return r.polygon;
}

describe('set operations: cut-snap-invalid before piece-below-minimum-area', () => {
  // neighbour-cut.json/snap-invalid-before-minimum-area: the cut meets the shared
  // edge (100000, 0)-(100001, 100000) at (100000.5, 50000), which snaps to
  // (100001, 50000), already a vertex of b. Pieces: doubled areas 10000050000
  // and 10000100000, both below 6,000 m² (12000000000 doubled).
  const a = poly([P(0, 0), P(100_000, 0), P(100_001, 100_000), P(0, 100_000)]);
  const b = poly([P(100_000, 0), P(100_001, 50_000), P(100_001, 100_000)]);
  const set = [
    { id: 'a', polygon: a },
    { id: 'b', polygon: b },
  ];
  const line: GridLine = [P(-10_000, 50_000), P(110_000, 50_000)];
  const big = { minAreaMm2: 6_000_000_000 };

  it('cutInSet: both fail, cut-snap-invalid is reported', () => {
    expect(cutInSet(set, 'a', line, big)).toMatchObject({ ok: false, reason: 'cut-snap-invalid' });
  });

  it('cutInSet: only the neighbour fails, cut-snap-invalid', () => {
    expect(cutInSet(set, 'a', line, { minAreaMm2: 0 })).toMatchObject({
      ok: false,
      reason: 'cut-snap-invalid',
    });
  });

  it('cutInSet: without the neighbour only the minimum area fails', () => {
    expect(cutInSet([{ id: 'a', polygon: a }], 'a', line, big)).toMatchObject({
      ok: false,
      reason: 'piece-below-minimum-area',
    });
  });

  it('splitPlanInSet with two lines: both fail, cut-snap-invalid is reported', () => {
    // A second line x = 25000. With a 2,000 m² minimum each line passes on its own
    // (smallest single-cut piece 25000 x 100000 mm = 2,500 m²), but two faces are
    // 25000 x 50000 mm = 1,250 m², and b still gets a duplicate vertex.
    const second: GridLine = [P(25_000, -10_000), P(25_000, 110_000)];
    const min = { minAreaMm2: 2_000_000_000 };
    expect(splitPlanInSet(set, 'a', [line, second], min)).toMatchObject({
      ok: false,
      reason: 'cut-snap-invalid',
    });
    expect(splitPlanInSet([{ id: 'a', polygon: a }], 'a', [line, second], min)).toMatchObject({
      ok: false,
      reason: 'piece-below-minimum-area',
    });
  });

  it('splitPlanInSet: each line is first checked as a cut of the target alone (plan-line-invalid)', () => {
    // checkOrder.splitPlan: plan-line-invalid comes first; the line on its own
    // already makes pieces below 6,000 m².
    expect(splitPlanInSet(set, 'a', [line], big)).toMatchObject({
      ok: false,
      reason: 'plan-line-invalid',
      lineIndex: 0,
      lineReason: 'piece-below-minimum-area',
    });
  });
});

describe('divide: divide-invalid-target before divide-invalid-angle', () => {
  const field = poly([P(0, 0), P(100_000, 0), P(100_000, 60_000), P(0, 60_000)]);
  const badTargets: unknown[] = [
    null,
    { mode: 'split-off', targetMm2: -1 },
    { mode: 'split-off', targetMm2: 6_000_000_000 },
    { mode: 'equal-parts', parts: 1 },
    { mode: 'equal-parts', parts: 2.5 },
    { mode: 'other' },
  ];

  it('both invalid: divide-invalid-target', () => {
    for (const t of badTargets) {
      for (const angleDeg of [Number.NaN, Number.POSITIVE_INFINITY, '45' as unknown as number]) {
        expect(divideByArea(field, t as DivideTarget, { angleDeg })).toMatchObject({
          ok: false,
          reason: 'divide-invalid-target',
        });
      }
    }
  });

  it('only the angle invalid: divide-invalid-angle', () => {
    expect(
      divideByArea(
        field,
        { mode: 'split-off', targetMm2: 1_000_000_000 },
        { angleDeg: Number.NaN },
      ),
    ).toMatchObject({ ok: false, reason: 'divide-invalid-angle' });
  });
});
