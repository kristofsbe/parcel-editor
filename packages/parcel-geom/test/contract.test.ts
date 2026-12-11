/** The fixtures contract: schemas, grid.json in sync with the code, results.json shape and determinism. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import {
  CUT_REASONS,
  DIVIDE_REASONS,
  EPSG_3812_PROJ4,
  GRID,
  PARSE_REASONS,
  PLAN_REASONS,
  SET_REASONS,
  VALIDATE_REASONS,
} from '../src/index.ts';
import { buildResults, serialise } from '../scripts/results.ts';
import { FIXTURE_FILES, FIXTURES_DIR, readJson } from './helpers/fixtures.ts';
import { validateJson } from './helpers/jsonSchema.ts';

const fixturesSchema = readJson('schema/fixtures.schema.json') as Record<string, unknown>;
const resultsSchema = readJson('schema/results.schema.json') as Record<string, unknown>;
const gridSchema = readJson('schema/grid.schema.json') as Record<string, unknown>;
const ALL_REASONS = new Set<string>([
  ...VALIDATE_REASONS,
  ...CUT_REASONS,
  ...PLAN_REASONS,
  ...SET_REASONS,
  ...DIVIDE_REASONS,
  ...PARSE_REASONS,
]);
const defs = fixturesSchema['$defs'] as Record<string, { enum?: string[] }>;
const SHA = '0123456789abcdef0123456789abcdef01234567';

describe('fixtures contract', () => {
  it.each(FIXTURE_FILES)('%s matches fixtures.schema.json', (file) => {
    expect(validateJson(fixturesSchema, readJson(file))).toEqual([]);
  });

  it('every fixture file carries the fixtures VERSION', () => {
    const version = readFileSync(join(FIXTURES_DIR, 'VERSION'), 'utf8').trim();
    for (const file of FIXTURE_FILES)
      expect((readJson(file) as { version: string }).version).toBe(version);
    expect((readJson('grid.json') as { version: string }).version).toBe(version);
  });

  it('has at least 60 cases with unique ids per file', () => {
    let total = 0;
    for (const file of FIXTURE_FILES) {
      const ids = (readJson(file) as { cases: { id: string }[] }).cases.map((c) => c.id);
      expect(new Set(ids).size).toBe(ids.length);
      total += ids.length;
    }
    expect(total).toBeGreaterThanOrEqual(60);
  });

  it('grid.json matches the constants in src/grid.ts and src/crs.ts', () => {
    const grid = readJson('grid.json') as {
      crs: string;
      unit: string;
      proj4: string;
      extentMm: { minX: number; minY: number; maxX: number; maxY: number };
      minAreaMm2Default: number;
      wgs84: { decimals: number };
      divideTolerance: { floorMm2: number; perimeterFactorMm: number };
    };
    expect(grid.crs).toBe(GRID.crs);
    expect(grid.unit).toBe(GRID.unit);
    expect(grid.proj4).toBe(EPSG_3812_PROJ4);
    expect({
      minX: grid.extentMm.minX,
      minY: grid.extentMm.minY,
      maxX: grid.extentMm.maxX,
      maxY: grid.extentMm.maxY,
    }).toEqual(GRID.extent);
    expect(grid.minAreaMm2Default).toBe(GRID.minAreaMm2Default);
    expect(grid.wgs84.decimals).toBe(GRID.wgs84Decimals);
    expect(grid.divideTolerance.floorMm2).toBe(GRID.divideToleranceFloorMm2);
    expect(grid.divideTolerance.perimeterFactorMm).toBe(GRID.divideTolerancePerimeterFactorMm);
  });

  it('reason codes in the schema are exactly the ones the code returns', () => {
    expect(defs['validateReason']?.enum).toEqual([...VALIDATE_REASONS]);
    expect(defs['cutReason']?.enum).toEqual([...CUT_REASONS]);
    expect(defs['planReason']?.enum).toEqual([...PLAN_REASONS]);
    expect(defs['divideReason']?.enum).toEqual([...DIVIDE_REASONS]);
    expect(defs['setReason']?.enum).toEqual([...SET_REASONS]);
    expect(defs['parseReason']?.enum).toEqual([...PARSE_REASONS]);
  });

  it('grid.json matches grid.schema.json', () => {
    expect(validateJson(gridSchema, readJson('grid.json'))).toEqual([]);
  });

  it('every reason code the code can return is listed once, with the same meaning, in grid.json and both schemas', () => {
    const grid = readJson('grid.json') as { reasonCodes: Record<string, { meaning: string }> };
    expect(new Set(Object.keys(grid.reasonCodes))).toEqual(ALL_REASONS);
    const listed = (
      defs['reasonCode'] as unknown as { oneOf: { const: string; description: string }[] }
    ).oneOf;
    expect(new Set(listed.map((r) => r.const))).toEqual(ALL_REASONS);
    expect(listed.length).toBe(ALL_REASONS.size);
    for (const r of listed) expect(r.description).toBe(grid.reasonCodes[r.const]?.meaning);
    const resultsDefs = resultsSchema['$defs'] as Record<string, { enum: string[] }>;
    expect(new Set(resultsDefs['reasonCode']?.enum)).toEqual(ALL_REASONS);
  });

  it('check order in grid.json matches the code', () => {
    const order = (readJson('grid.json') as { checkOrder: Record<string, string[]> }).checkOrder;
    expect(order['validate']).toEqual([...VALIDATE_REASONS]);
    expect(order['cut']).toEqual([...CUT_REASONS]);
    expect(order['splitPlan']).toEqual([...PLAN_REASONS]);
    // Divide: the two input checks have a fixed order (target, then angle); the rest are phases.
    expect(order['divide']?.slice(0, 2)).toEqual(['divide-invalid-target', 'divide-invalid-angle']);
    expect(DIVIDE_REASONS.slice(0, 2)).toEqual(['divide-invalid-target', 'divide-invalid-angle']);
    expect(order['set']?.slice(0, 3)).toEqual([
      'duplicate-parcel-id',
      'unknown-parcel',
      'set-overlap',
    ]);
  });

  it('grid.json states the 0.1.1 contract fields', () => {
    const grid = readJson('grid.json') as {
      proj4: string;
      proj4WithoutTypeCrs: string;
      wgs84: { crossEngine: { toleranceDeg: number } };
    };
    expect(grid.proj4WithoutTypeCrs).toBe(grid.proj4.replace(' +type=crs', ''));
    expect(grid.proj4WithoutTypeCrs).not.toContain('+type=crs');
    // 2.5e-9 degree (tolerance plus half a 9-decimal unit) stays under 0.5 mm on the ground.
    expect(grid.wgs84.crossEngine.toleranceDeg).toBe(2e-9);
  });

  it('grid.json and the README state the 0.1.2 per-line plan check, with a case for each line reason', () => {
    const rule =
      'plan-line-invalid runs the full single-cut check (snap validity and minimum area included) on each line alone before the plan is judged as a whole.';
    const grid = readJson('grid.json') as { checkOrder: { description: string } };
    expect(grid.checkOrder.description).toContain(rule);
    const readme = readFileSync(join(FIXTURES_DIR, 'README.md'), 'utf8');
    expect(readme).toContain(rule.replace('plan-line-invalid', '`plan-line-invalid`'));
    const plan = readJson('split-plan.json') as {
      cases: { id: string; expected: { reason?: string; lineReason?: string } }[];
    };
    const reasonOf = (id: string) => plan.cases.find((c) => c.id === id)?.expected;
    expect(reasonOf('sliver-line-refuses-plan')).toMatchObject({
      reason: 'plan-line-invalid',
      lineReason: 'piece-below-minimum-area',
    });
    expect(reasonOf('snap-collapsing-line-refuses-plan')).toMatchObject({
      reason: 'plan-line-invalid',
      lineReason: 'cut-snap-invalid',
    });
  });

  it('the schema checker rejects a broken case', () => {
    const bad = {
      version: '0.1.0',
      category: 'cut',
      cases: [
        {
          id: 'Bad Id',
          description: 'x',
          input: { ring: [], line: [[0, 0]] },
          expected: { ok: false, reason: 'nope' },
        },
      ],
    };
    expect(validateJson(fixturesSchema, bad).length).toBeGreaterThan(0);
  });
});

describe('results.json', () => {
  const text = serialise(buildResults(FIXTURES_DIR, SHA, '0.0.1'));

  it('matches results.schema.json', () => {
    expect(validateJson(resultsSchema, JSON.parse(text))).toEqual([]);
  });

  it('is byte-identical across runs', () => {
    expect(serialise(buildResults(FIXTURES_DIR, SHA, '0.0.1'))).toBe(text);
  });

  it('has one result per fixture case, in order, and every round trip holds', () => {
    const parsed = JSON.parse(text) as { results: Record<string, { id: string; ok: boolean }[]> };
    for (const file of FIXTURE_FILES) {
      const ids = (readJson(file) as { cases: { id: string }[] }).cases.map((c) => c.id);
      expect(parsed.results[file.replace(/\.json$/, '')]?.map((r) => r.id)).toEqual(ids);
    }
    expect(parsed.results['roundtrip']?.every((r) => r.ok)).toBe(true);
  });
});
