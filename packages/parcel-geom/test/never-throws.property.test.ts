/** Errors are values: no public function throws, whatever it is given. */
import fc from 'fast-check';
import { describe, expect, it } from 'vite-plus/test';
import {
  cut,
  cutInSet,
  divideByArea,
  fromGeoJson,
  fromGrid,
  fromGridJson,
  snap,
  splitPlan,
  splitPlanInSet,
  toGrid,
  validate,
  type DivideTarget,
  type CutLine,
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
const polyline = fc.array(point, { minLength: 2, maxLength: 8 }) as fc.Arbitrary<CutLine>;

// Malformed shapes: what a JSON body or a careless caller can send.
const junkScalar = fc.oneof(
  fc.constantFrom(null, undefined, Number.NaN, '650000000', '', true, 0),
  fc.string(),
  fc.object(),
);
const junkPoint: fc.Arbitrary<unknown> = fc.oneof(
  junkScalar,
  fc.constant([]),
  fc.tuple(num),
  fc.tuple(num, num, num),
  fc.tuple(fc.tuple(num, num), num),
  fc.tuple(num, junkScalar),
  fc.tuple(junkScalar, num),
  point,
);
const junkLine: fc.Arbitrary<unknown> = fc.oneof(
  junkScalar,
  fc.constant([]),
  fc.tuple(junkPoint),
  fc.tuple(junkPoint, junkPoint),
  fc.tuple(junkPoint, junkPoint, junkPoint),
  fc.tuple(fc.tuple(point, point)),
  line,
  polyline,
  fc.array(junkPoint, { minLength: 3, maxLength: 6 }),
  fc.array(point, { minLength: 63, maxLength: 70 }),
  // A sparse array: a hole is not a point.
  point.map((p) => {
    const a: unknown[] = [p];
    a[2] = p;
    return a;
  }),
);
const junkTarget: fc.Arbitrary<unknown> = fc.oneof(
  junkScalar,
  fc.record({ mode: fc.constantFrom('split-off', 'equal-parts', 'x'), targetMm2: junkScalar }),
  fc.record({ mode: fc.constantFrom('split-off', 'equal-parts'), parts: junkScalar }),
  fc.anything(),
);
const junkOptions: fc.Arbitrary<unknown> = fc.oneof(
  junkScalar,
  fc.record({ minAreaMm2: junkScalar, angleDeg: junkScalar }, { requiredKeys: [] }),
  fc.anything(),
);

/** Independent shape check: two points of two safe integers. */
function wellFormedPoints(l: unknown): boolean {
  if (!Array.isArray(l)) return false;
  for (let i = 0; i < l.length; i++) {
    const p: unknown = l[i];
    if (!Array.isArray(p) || p.length !== 2 || !p.every((v) => Number.isSafeInteger(v)))
      return false;
  }
  return true;
}

/** The shape reason a cut line must get (grid.json inputShape.lines), or undefined when well formed. */
function shapeReason(l: unknown): string | undefined {
  if (!wellFormedPoints(l)) return 'non-integer-coordinate';
  const n = (l as unknown[]).length;
  return n < 2 || n > 64 ? 'cut-point-count' : undefined;
}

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
        fc.oneof(line, polyline),
        fc.array(fc.oneof(line, polyline), { maxLength: 3 }),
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

  it('malformed lines, points, targets, options and sets get a reason, not an exception', () => {
    fc.assert(
      fc.property(
        anyPolygon(),
        junkLine,
        fc.oneof(junkScalar, fc.array(junkLine, { maxLength: 3 })),
        junkPoint,
        junkTarget,
        junkOptions,
        fc.oneof(junkScalar, fc.anything()),
        (p, l, ls, pt, t, opts, set) => {
          const one = [{ id: 'a', polygon: p }];
          const c = cut(p, l as CutLine, opts as never);
          const lineShape = shapeReason(l);
          if (lineShape !== undefined) expect(c.ok ? 'ok' : c.reason).toBe(lineShape);
          const s = splitPlan(p, ls as CutLine[], opts as never);
          const firstShape = Array.isArray(ls) ? shapeReason(ls[0]) : undefined;
          if (!Array.isArray(ls) || ls.length === 0)
            expect(s.ok ? 'ok' : s.reason).toBe('plan-empty');
          else if (firstShape !== undefined) {
            expect(s).toMatchObject({
              ok: false,
              reason: 'plan-line-invalid',
              lineIndex: 0,
              lineReason: firstShape,
            });
          }
          const ci = cutInSet(one, 'a', l as CutLine, opts as never);
          if (lineShape !== undefined) expect(ci.ok ? 'ok' : ci.reason).toBe(lineShape);
          expect(() => splitPlanInSet(one, 'a', ls as CutLine[], opts as never)).not.toThrow();
          const bad = cutInSet(set as never, 'a', l as CutLine);
          if (!Array.isArray(set)) expect(bad.ok ? 'ok' : bad.reason).toBe('unknown-parcel');
          expect(() => splitPlanInSet(set as never, 'a', ls as CutLine[])).not.toThrow();
          const sn = snap(pt as GridPoint, [p], 10);
          if (!wellFormedPoints([pt, pt])) expect(sn.kind).toBe('none');
          expect(() => snap(pt as GridPoint, set as never, opts as never)).not.toThrow();
          const d = divideByArea(p, t as DivideTarget, opts as never);
          if (typeof t !== 'object' || t === null) {
            expect(d.ok ? 'ok' : d.reason).toBe('divide-invalid-target');
          }
          expect(() => validate([pt, pt, pt] as never)).not.toThrow();
          if (!wellFormedPoints([pt, pt])) {
            expect(validate([pt, pt, pt] as never)).toMatchObject({
              ok: false,
              reason: 'non-integer-coordinate',
            });
          }
          expect(() => toGrid(pt as never)).not.toThrow();
          expect(() => fromGrid(pt as never)).not.toThrow();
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

  it('regression: snap and cutInSet ignore malformed or sparse polygon sets without throwing', () => {
    const pt: GridPoint = [650_000_000, 670_000_000];
    expect(snap(pt, ['' as never], 0)).toEqual({ kind: 'none', point: pt });
    // eslint-disable-next-line no-sparse-arrays
    const sparse = [, ,];
    expect(snap(pt, sparse as never, 10)).toEqual({ kind: 'none', point: pt });
    expect(
      snap(
        pt,
        [
          {
            ring: [
              [0, 0],
              [1, 0],
              [1, 1],
            ],
          } as never,
        ],
        10,
      ),
    ).toEqual({
      kind: 'none',
      point: pt,
    });
    // eslint-disable-next-line no-sparse-arrays
    const sparseRing = [[650_000_000, 670_000_000], , , ,];
    expect(
      cutInSet([{ id: 'a', polygon: { ring: sparseRing } as never }], 'a', [
        [650_000_000, 670_000_000],
        [650_010_000, 670_010_000],
      ]),
    ).toMatchObject({ ok: false, reason: 'unknown-parcel' });
  });
});
