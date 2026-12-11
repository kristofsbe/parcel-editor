/**
 * Runs parcel-geom over every fixture case and builds results.json (see
 * fixtures/schema/results.schema.json). Output is deterministic: fixed key
 * order, fixture case order, pieces sorted by ring (divide: sweep order).
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  area2,
  areaMm2,
  comparePoints,
  cut,
  cutInSet,
  divideByArea,
  fromGrid,
  splitPlan,
  splitPlanInSet,
  toGrid,
  validate,
  type DivideTarget,
  type GridLine,
  type GridPoint,
  type InsertedVertex,
  type ValidPolygon,
} from '../src/index.ts';

type Pt = [number, number];
interface Case {
  readonly id: string;
  readonly input: Record<string, unknown>;
}

export const FIXTURE_FILES = [
  'grid.json',
  'validate.json',
  'cut.json',
  'split-plan.json',
  'divide.json',
  'neighbour-cut.json',
  'roundtrip.json',
] as const;

function polygon(p: ValidPolygon): {
  ring: readonly GridPoint[];
  areaMm2: number;
  area2Mm2: string;
} {
  return { ring: p.ring, areaMm2: areaMm2(p), area2Mm2: area2(p).toString() };
}

function points(inserted: readonly InsertedVertex[]): GridPoint[] {
  return inserted.map((v) => v.point).sort(comparePoints);
}

type Failure = { id: string; ok: false; reason: string; lineIndex?: number; lineReason?: string };

function failure(
  id: string,
  r: { reason: string; lineIndex?: number; lineReason?: string },
): Failure {
  const out: Failure = { id, ok: false, reason: r.reason };
  if (r.lineIndex !== undefined) out.lineIndex = r.lineIndex;
  if (r.lineReason !== undefined) out.lineReason = r.lineReason;
  return out;
}

function minArea(input: Record<string, unknown>): { minAreaMm2?: number } {
  return typeof input['minAreaMm2'] === 'number' ? { minAreaMm2: input['minAreaMm2'] } : {};
}

export function buildResults(fixturesDir: string, gitSha: string, packageVersion: string): unknown {
  const read = (file: string): string => readFileSync(join(fixturesDir, file), 'utf8');
  const cases = (file: string): Case[] => (JSON.parse(read(file)) as { cases: Case[] }).cases;
  const fixturesSha256: Record<string, string> = {};
  for (const f of FIXTURE_FILES)
    fixturesSha256[f] = createHash('sha256').update(read(f)).digest('hex');

  const validateResults = cases('validate.json').map((c) => {
    const r = validate(c.input['ring'] as number[][]);
    return r.ok ? { id: c.id, ok: true, ...polygon(r.polygon) } : failure(c.id, r);
  });

  const cutResults = cases('cut.json').map((c) => {
    const v = validate(c.input['ring'] as Pt[]);
    if (!v.ok) return failure(c.id, v);
    const r = cut(v.polygon, c.input['line'] as GridLine, minArea(c.input));
    return r.ok
      ? {
          id: c.id,
          ok: true,
          pieces: r.pieces.map(polygon),
          parent: polygon(r.parent),
          inserted: points(r.inserted),
        }
      : failure(c.id, r);
  });

  const planResults = cases('split-plan.json').map((c) => {
    const v = validate(c.input['ring'] as Pt[]);
    if (!v.ok) return failure(c.id, v);
    const r = splitPlan(v.polygon, c.input['lines'] as GridLine[], minArea(c.input));
    return r.ok
      ? {
          id: c.id,
          ok: true,
          pieces: r.pieces.map(polygon),
          parent: polygon(r.parent),
          inserted: points(r.inserted),
        }
      : failure(c.id, r);
  });

  const divideResults = cases('divide.json').map((c) => {
    const v = validate(c.input['ring'] as Pt[]);
    if (!v.ok) return failure(c.id, v);
    const angle = typeof c.input['angleDeg'] === 'number' ? { angleDeg: c.input['angleDeg'] } : {};
    const r = divideByArea(v.polygon, c.input['target'] as DivideTarget, {
      ...angle,
      ...minArea(c.input),
    });
    return r.ok
      ? {
          id: c.id,
          ok: true,
          pieces: r.pieces.map(polygon),
          parent: polygon(r.parent),
          inserted: points(r.inserted),
          lines: r.lines,
          targetsMm2: r.targetsMm2,
          toleranceMm2: r.toleranceMm2,
        }
      : failure(c.id, r);
  });

  const neighbourResults = cases('neighbour-cut.json').map((c) => {
    const parcels = c.input['parcels'] as { id: string; ring: Pt[] }[];
    const set = [];
    for (const p of parcels) {
      const v = validate(p.ring);
      if (!v.ok) return failure(c.id, v);
      set.push({ id: p.id, polygon: v.polygon });
    }
    const lines = c.input['lines'] as GridLine[];
    const target = c.input['targetId'] as string;
    const r =
      lines.length === 1
        ? cutInSet(set, target, lines[0] as GridLine, minArea(c.input))
        : splitPlanInSet(set, target, lines, minArea(c.input));
    if (!r.ok) return failure(c.id, r);
    return {
      id: c.id,
      ok: true,
      pieces: r.pieces.map(polygon),
      parent: polygon(r.parent),
      inserted: points(r.inserted),
      neighbours: r.neighbours.map((n) => ({
        id: n.id,
        ...polygon(n.polygon),
        changed: r.changed.includes(n.id),
      })),
    };
  });

  const roundtripResults = cases('roundtrip.json').map((c) => {
    const grid = c.input['grid'] as Pt;
    const lonLat = fromGrid(grid);
    const again = toGrid(lonLat) ?? [Number.NaN, Number.NaN];
    return {
      id: c.id,
      ok: again[0] === grid[0] && again[1] === grid[1],
      grid,
      lonLat,
      gridAgain: again,
    };
  });

  return {
    generator: { package: '@kristofsbe/parcel-geom', version: packageVersion, gitSha },
    fixturesVersion: read('VERSION').trim(),
    fixturesSha256,
    results: {
      validate: validateResults,
      cut: cutResults,
      'split-plan': planResults,
      divide: divideResults,
      'neighbour-cut': neighbourResults,
      roundtrip: roundtripResults,
    },
  };
}

/** Pretty JSON with every [x, y] pair on one line. */
export function serialise(results: unknown): string {
  const text = JSON.stringify(results, null, 2).replace(
    /\[\s+(-?[0-9.e+-]+),\s+(-?[0-9.e+-]+)\s+\]/g,
    '[$1, $2]',
  );
  return `${text}\n`;
}
