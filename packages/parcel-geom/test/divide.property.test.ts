import fc from 'fast-check';
import { describe, expect, it } from 'vite-plus/test';
import {
  area2,
  DIVIDE_REASONS,
  divideByArea,
  divideToleranceMm2,
  overlaps,
  type ValidPolygon,
} from '../src/index.ts';
import { convexPolygon, starPolygon } from './helpers/arbitraries.ts';
import { FC_RUNS_HEAVY } from './helpers/fc.ts';
import { expectTiles } from './helpers/invariants.ts';

const heavy = { numRuns: FC_RUNS_HEAVY };

/** Convex fields of roughly 40 m to 400 m across, at least 0.2 ha. */
const field = convexPolygon(200_000, 10).filter((p) => area2(p) >= 4_000_000_000n);

const angle = fc.option(fc.integer({ min: 0, max: 359 }), { nil: undefined });

function nth(pieces: readonly ValidPolygon[], i: number): ValidPolygon {
  const p = pieces[i];
  if (p === undefined) throw new Error(`no piece ${i}`);
  return p;
}

function within(p: ValidPolygon, targetMm2: number, toleranceMm2: number): boolean {
  return Math.abs(Number(area2(p)) / 2 - targetMm2) <= toleranceMm2;
}

describe('divideByArea properties', () => {
  it('split-off on convex fields hits the target within tolerance, at any angle', () => {
    fc.assert(
      fc.property(field, fc.integer({ min: 5, max: 95 }), angle, (p, percent, angleDeg) => {
        const targetMm2 = Math.round((Number(area2(p)) / 2) * (percent / 100));
        const r = divideByArea(
          p,
          { mode: 'split-off', targetMm2 },
          angleDeg === undefined ? {} : { angleDeg },
        );
        if (!r.ok) throw new Error(`${r.reason}: ${r.detail}`);
        expect(r.pieces.length).toBe(2);
        expect(r.toleranceMm2).toBe(divideToleranceMm2(p));
        expect(within(nth(r.pieces, 0), targetMm2, r.toleranceMm2)).toBe(true);
        expectTiles(r.parent, r.pieces);
      }),
      heavy,
    );
  });

  it('equal parts on convex fields: every part within tolerance of area / n', () => {
    fc.assert(
      fc.property(field, fc.integer({ min: 2, max: 5 }), angle, (p, parts, angleDeg) => {
        const r = divideByArea(
          p,
          { mode: 'equal-parts', parts },
          angleDeg === undefined ? { minAreaMm2: 0 } : { angleDeg, minAreaMm2: 0 },
        );
        if (!r.ok) throw new Error(`${r.reason}: ${r.detail}`);
        expect(r.pieces.length).toBe(parts);
        const each = Number(area2(p)) / 2 / parts;
        for (const piece of r.pieces) expect(within(piece, each, r.toleranceMm2)).toBe(true);
        expect(overlaps(r.pieces)).toEqual([]);
        expectTiles(r.parent, r.pieces);
      }),
      heavy,
    );
  });

  it('concave parcels: never throws; either within tolerance or a known reason', () => {
    fc.assert(
      fc.property(
        starPolygon(),
        fc.integer({ min: 5, max: 95 }),
        angle,
        fc.boolean(),
        (p, percent, angleDeg, split) => {
          const total = Number(area2(p)) / 2;
          const target = split
            ? { mode: 'split-off' as const, targetMm2: Math.round((total * percent) / 100) }
            : { mode: 'equal-parts' as const, parts: 2 + (percent % 3) };
          const r = divideByArea(
            p,
            target,
            angleDeg === undefined ? { minAreaMm2: 0 } : { angleDeg, minAreaMm2: 0 },
          );
          if (!r.ok) {
            expect(DIVIDE_REASONS).toContain(r.reason);
            return;
          }
          r.targetsMm2.forEach((t, i) =>
            expect(within(nth(r.pieces, i), t, r.toleranceMm2)).toBe(true),
          );
          expectTiles(r.parent, r.pieces);
        },
      ),
      heavy,
    );
  });

  it('is deterministic', () => {
    fc.assert(
      fc.property(field, fc.integer({ min: 2, max: 4 }), angle, (p, parts, angleDeg) => {
        const options = angleDeg === undefined ? {} : { angleDeg };
        expect(divideByArea(p, { mode: 'equal-parts', parts }, options)).toEqual(
          divideByArea(p, { mode: 'equal-parts', parts }, options),
        );
      }),
      { numRuns: Math.max(20, Math.floor(FC_RUNS_HEAVY / 5)) },
    );
  });
});
