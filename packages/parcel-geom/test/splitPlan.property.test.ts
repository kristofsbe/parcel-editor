import fc from 'fast-check';
import { describe, expect, it } from 'vite-plus/test';
import {
  cut,
  PLAN_REASONS,
  splitPlan,
  type GridLine,
  type GridPoint,
  type ValidPolygon,
} from '../src/index.ts';
import { lineSegmentPoint, locate, properlyCross } from '../src/predicates.ts';
import {
  anyPolygon,
  centrePoint,
  convexPolygon,
  direction,
  lineAcross,
  lineThrough,
  lineThroughCentre,
} from './helpers/arbitraries.ts';
import { FC_RUNS } from './helpers/fc.ts';
import { expectAreaBound, expectInsertedUsed, expectTiles } from './helpers/invariants.ts';
import { expectOracleTiling } from './helpers/oracle.ts';

const noMinimum = { minAreaMm2: 0 };

// Minimum share of runs that must end in a successful plan, so a regression
// that refuses multi-line plans cannot pass by returning refusals only.
const MIN_OK_RANDOM = 0.4; // random lines across any polygon: about 0.55-0.63 succeed
const MIN_OK_CENTRE = 0.9; // lines through the centre of a convex polygon: about 1.0
const MIN_OK_CONCURRENT = 0.9; // concurrent lines through an interior point: about 1.0

/** A polygon and 2..max lines (a plan with one line is covered by 'a plan with one line equals cut()'). */
const withLines = (
  poly: fc.Arbitrary<ValidPolygon>,
  line: (p: ValidPolygon) => fc.Arbitrary<GridLine>,
  max = 4,
) =>
  poly.chain((p) => fc.tuple(fc.constant(p), fc.array(line(p), { minLength: 2, maxLength: max })));

/** Run the independent oracle on every 25th success. */
const ORACLE_EVERY = 25;

describe('splitPlan properties', () => {
  it('random line sets on convex and concave parcels: pieces valid, disjoint, inside the parent, exact area sum; refusals have reasons', () => {
    let ok = 0;
    fc.assert(
      fc.property(withLines(anyPolygon(), lineAcross), ([p, lines]) => {
        const r = splitPlan(p, lines, noMinimum);
        if (!r.ok) {
          expect(PLAN_REASONS).toContain(r.reason);
          if (r.reason === 'plan-line-invalid') {
            // The named line is indeed refused as a single cut, with the same reason.
            const single = cut(p, lines[r.lineIndex] as GridLine, noMinimum);
            expect(single.ok ? 'ok' : single.reason).toBe(r.lineReason);
          }
          return;
        }
        expectTiles(r.parent, r.pieces);
        expectInsertedUsed(r.parent, r.pieces, r.inserted);
        expectAreaBound(p, r.parent, r.inserted);
        if (ok % ORACLE_EVERY === 0) expectOracleTiling(r.parent, r.pieces);
        ok++;
      }),
    );
    expect(ok).toBeGreaterThan(FC_RUNS * MIN_OK_RANDOM);
  });

  it('crossing lines through convex parcels: pieces = 1 + lines + crossings (general position)', () => {
    let checked = 0;
    fc.assert(
      fc.property(withLines(convexPolygon(), lineThroughCentre, 4), ([p, lines]) => {
        const ring = p.ring.slice(0, -1);
        let crossings = 0;
        const seen = new Set<string>();
        for (let i = 0; i < lines.length; i++) {
          for (let j = i + 1; j < lines.length; j++) {
            const [a, b] = lines[i] as GridLine;
            const [c, d] = lines[j] as GridLine;
            if (!properlyCross(a, b, c, d)) continue;
            const x = lineSegmentPoint(a, b, c, d);
            if (locate(x, ring) !== 'inside') continue;
            const key = `${x.x}/${x.y}/${x.d}`;
            fc.pre(!seen.has(key)); // three lines through one point: covered by the next property
            seen.add(key);
            crossings++;
          }
        }
        const r = splitPlan(p, lines, noMinimum);
        if (!r.ok) {
          expect(['cut-snap-invalid', 'plan-duplicate-line', 'plan-line-invalid']).toContain(
            r.reason,
          );
          return;
        }
        if (checked % ORACLE_EVERY === 0) expectOracleTiling(r.parent, r.pieces);
        checked++;
        expect(r.pieces.length).toBe(1 + lines.length + crossings);
        expectTiles(r.parent, r.pieces);
      }),
    );
    expect(checked).toBeGreaterThan(FC_RUNS * MIN_OK_CENTRE);
  });

  it('k lines through one interior grid point give 2k pieces that all share that vertex', () => {
    let ok = 0;
    fc.assert(
      fc.property(
        convexPolygon().chain((p) =>
          fc.tuple(
            fc.constant(p),
            centrePoint(p),
            fc.uniqueArray(direction(), {
              minLength: 2,
              maxLength: 4,
              selector: ([x, y]) => Math.atan2(y, x) % Math.PI,
            }),
          ),
        ),
        ([p, c, dirs]) => {
          fc.pre(
            locate({ x: BigInt(c[0]), y: BigInt(c[1]), d: 1n }, p.ring.slice(0, -1)) === 'inside',
          );
          // Directions must be pairwise non-parallel.
          for (let i = 0; i < dirs.length; i++) {
            for (let j = i + 1; j < dirs.length; j++) {
              const [ax, ay] = dirs[i] as readonly [number, number];
              const [bx, by] = dirs[j] as readonly [number, number];
              fc.pre(ax * by - ay * bx !== 0);
            }
          }
          const lines = dirs.map((d) => lineThrough(p, c, d));
          const r = splitPlan(p, lines, noMinimum);
          if (!r.ok) {
            expect(['cut-snap-invalid', 'plan-line-invalid']).toContain(r.reason);
            if (r.reason === 'plan-line-invalid') expect(r.lineReason).toBe('cut-snap-invalid');
            return;
          }
          expect(r.pieces.length).toBe(2 * lines.length);
          for (const piece of r.pieces) expect(piece.ring).toContainEqual(c as GridPoint);
          expectTiles(r.parent, r.pieces);
          if (ok % ORACLE_EVERY === 0) expectOracleTiling(r.parent, r.pieces);
          ok++;
        },
      ),
    );
    expect(ok).toBeGreaterThan(FC_RUNS * MIN_OK_CONCURRENT);
  });

  it('does not depend on the order of the lines', () => {
    let ok = 0;
    fc.assert(
      fc.property(withLines(anyPolygon(), lineAcross, 3), fc.nat(), ([p, lines], k) => {
        const rotated = [...lines.slice(k % lines.length), ...lines.slice(0, k % lines.length)];
        const a = splitPlan(p, lines, noMinimum);
        const b = splitPlan(p, rotated, noMinimum);
        if (a.ok && b.ok) {
          ok++;
          expect(b.pieces).toEqual(a.pieces);
          expect(b.inserted).toEqual(a.inserted);
          expect(b.parent).toEqual(a.parent);
        } else {
          expect(a.ok).toBe(b.ok);
        }
      }),
    );
    expect(ok).toBeGreaterThan(FC_RUNS * MIN_OK_RANDOM);
  });

  it('a plan with one line equals cut()', () => {
    fc.assert(
      fc.property(
        anyPolygon().chain((p) => fc.tuple(fc.constant(p), lineAcross(p))),
        ([p, line]) => {
          const c = cut(p, line, noMinimum);
          const s = splitPlan(p, [line], noMinimum);
          if (c.ok) {
            expect(s.ok && s.pieces).toEqual(c.pieces);
          } else {
            expect(s.ok ? 'ok' : s.reason === 'plan-line-invalid' ? s.lineReason : s.reason).toBe(
              c.reason,
            );
          }
        },
      ),
    );
  });

  it('identical lines are refused as duplicates', () => {
    fc.assert(
      fc.property(
        convexPolygon().chain((p) => fc.tuple(fc.constant(p), lineThroughCentre(p))),
        ([p, line]) => {
          const r = splitPlan(p, [line, [line[1], line[0]]], noMinimum);
          if (cut(p, line, noMinimum).ok)
            expect(r.ok ? 'ok' : r.reason).toBe('plan-duplicate-line');
        },
      ),
    );
  });
});
