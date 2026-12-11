/** Errors are values: no public function throws, whatever it is given. */
import fc from 'fast-check';
import { describe, expect, it } from 'vite-plus/test';
import {
  cut,
  cutInSet,
  divideByArea,
  fromGeoJson,
  fromGridJson,
  snap,
  splitPlan,
  splitPlanInSet,
  toGrid,
  validate,
  type DivideTarget,
  type GridLine,
  type GridPoint,
} from '../src/index.ts';
import { anyPolygon } from './helpers/arbitraries.ts';

const num = fc.oneof(
  fc.integer(),
  fc.double(),
  fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, -0, 650_000_000, 1e300),
);
const point = fc.tuple(num, num) as fc.Arbitrary<GridPoint>;
const line = fc.tuple(point, point) as fc.Arbitrary<GridLine>;

describe('never throws', () => {
  it('validate and the parsers accept anything', () => {
    fc.assert(
      fc.property(
        fc.anything(),
        fc.array(fc.array(num, { maxLength: 3 }), { maxLength: 6 }),
        (junk, ring) => {
          expect(() => validate(junk as number[][])).not.toThrow();
          expect(validate(ring).ok === true || validate(ring).ok === false).toBe(true);
          expect(() => fromGeoJson(junk)).not.toThrow();
          expect(() => fromGeoJson({ type: 'Polygon', coordinates: [ring] })).not.toThrow();
          expect(() => fromGridJson(junk)).not.toThrow();
          expect(() => toGrid([ring[0]?.[0] ?? 0, ring[0]?.[1] ?? 0])).not.toThrow();
        },
      ),
    );
  });

  it('cut, splitPlan, cutInSet, splitPlanInSet, snap and divide accept odd numbers', () => {
    const target: fc.Arbitrary<DivideTarget> = fc.oneof(
      num.map((targetMm2) => ({ mode: 'split-off' as const, targetMm2 })),
      num.map((parts) => ({ mode: 'equal-parts' as const, parts })),
    );
    fc.assert(
      fc.property(
        anyPolygon(),
        line,
        fc.array(line, { maxLength: 3 }),
        num,
        num,
        target,
        point,
        (p, l, ls, minArea, angle, t, pt) => {
          expect(() => cut(p, l, { minAreaMm2: minArea })).not.toThrow();
          expect(() => splitPlan(p, ls, { minAreaMm2: minArea })).not.toThrow();
          expect(() => cutInSet([{ id: 'a', polygon: p }], 'a', l)).not.toThrow();
          expect(() => splitPlanInSet([{ id: 'a', polygon: p }], 'b', ls)).not.toThrow();
          expect(() => snap(pt, [p], minArea)).not.toThrow();
          expect(() => divideByArea(p, t, { angleDeg: angle, minAreaMm2: minArea })).not.toThrow();
        },
      ),
      {
        numRuns: Math.max(
          100,
          Math.floor(Number.parseInt(process.env['FC_RUNS'] ?? '1000', 10) / 10),
        ),
      },
    );
  });

  it('regression: a minimum area so large that doubling it overflows', () => {
    const r = validate([
      [650000000, 670000000],
      [650100000, 670000000],
      [650100000, 670100000],
    ]);
    if (!r.ok) throw new Error(r.reason);
    const huge = { minAreaMm2: Number.MAX_VALUE };
    expect(
      cut(
        r.polygon,
        [
          [650050000, 669990000],
          [650050000, 670110000],
        ],
        huge,
      ),
    ).toMatchObject({ ok: false, reason: 'piece-below-minimum-area' });
    expect(divideByArea(r.polygon, { mode: 'equal-parts', parts: 2 }, huge)).toMatchObject({
      ok: false,
      reason: 'piece-below-minimum-area',
    });
  });
});
