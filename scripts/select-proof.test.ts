import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vite-plus/test';
import {
  type ScenarioInfo,
  parseCovers,
  parseNameStatus,
  scenarioInventory,
  selectScenarios,
  usesBrowser,
} from './select-proof.ts';

const head: ScenarioInfo[] = [
  { name: 'smoke', covers: [] },
  { name: 'split', covers: ['apps/demo/**', 'fixtures/split/**'] },
  { name: 'keyboard', covers: ['apps/demo/src/keys/**'] },
];
const base = ['keyboard', 'smoke', 'split'];

function select(diff: string, options: { base?: string[]; gateChange?: boolean } = {}) {
  return selectScenarios({
    changes: parseNameStatus(diff.replaceAll('\t', '\0').replaceAll('\n', '\0')),
    base: options.base ?? base,
    head,
    gateChange: options.gateChange ?? false,
  });
}

const all = { ok: true, scenarios: ['keyboard', 'smoke', 'split'] };

describe('selectScenarios', () => {
  it('selects nothing for an empty diff', () => {
    expect(select('')).toMatchObject({ ok: true, scenarios: [] });
  });

  it('selects nothing for a docs-only diff', () => {
    expect(select('M\tREADME.md\nA\tdocs/notes.md\nM\tLICENSE')).toMatchObject({
      ok: true,
      scenarios: [],
    });
  });

  it('selects the scenarios whose covers match', () => {
    expect(select('M\tapps/demo/src/keys/map.ts')).toMatchObject({
      ok: true,
      scenarios: ['keyboard', 'split'],
    });
    expect(select('A\tfixtures/split/case-1.json\nM\tREADME.md')).toMatchObject({
      ok: true,
      scenarios: ['split'],
    });
  });

  it('selects a scenario when its own file changes', () => {
    expect(select('M\tproof/scenarios/smoke.ts')).toMatchObject({ ok: true, scenarios: ['smoke'] });
  });

  it('selects all for the runner, proof helpers and shared packages', () => {
    expect(select('M\tproof/run.ts')).toMatchObject(all);
    expect(select('M\tproof/lib.ts')).toMatchObject(all);
    expect(select('M\tpackages/parcel-geom/src/area.ts')).toMatchObject(all);
  });

  it('falls back to all when a code path is not covered by any scenario', () => {
    expect(select('M\tpackage.json')).toMatchObject(all);
    expect(select('M\tfixtures/cut/case-1.json\nM\tapps/demo/src/keys/map.ts')).toMatchObject(all);
    expect(select('M\t.github/workflows/ci.yml')).toMatchObject(all);
  });

  it('checks both sides of a rename', () => {
    // `git diff --no-renames` lists a rename as a delete plus an add.
    const diff = 'D\tapps/demo/src/keys/old.ts\nA\tapps/other/new.ts';
    expect(select(diff)).toMatchObject(all);
    const inside = 'D\tfixtures/split/a.json\nA\tdocs/a.md';
    expect(select(inside)).toMatchObject({ ok: true, scenarios: ['split'] });
  });

  it('fails when a base scenario was deleted, unless gate-change is set', () => {
    const diff = 'D\tproof/scenarios/legacy.ts';
    const withLegacy = [...base, 'legacy'];
    const result = select(diff, { base: withLegacy });
    expect(result.ok).toBe(false);
    expect(result.ok ? '' : result.error).toContain('legacy');
    expect(select(diff, { base: withLegacy, gateChange: true })).toMatchObject(all);
  });

  it('treats a renamed scenario as a deleted one', () => {
    const diff = 'D\tproof/scenarios/legacy.ts\nA\tproof/scenarios/smoke.ts';
    expect(select(diff, { base: [...base, 'legacy'] }).ok).toBe(false);
  });

  it('allows a new scenario', () => {
    expect(select('A\tproof/scenarios/split.ts', { base: ['keyboard', 'smoke'] })).toMatchObject({
      ok: true,
      scenarios: ['split'],
    });
  });
});

describe('selectScenarios inventory checks', () => {
  it('fails on an empty inventory, even for a docs-only diff', () => {
    const r = selectScenarios({ changes: [], base: [], head: [], gateChange: true });
    expect(r.ok).toBe(false);
  });
  it('fails on a scenario name that is not kebab-case', () => {
    const r = selectScenarios({
      changes: [],
      base: [],
      head: [{ name: 'Bad Name', covers: [] }],
      gateChange: false,
    });
    expect(r.ok).toBe(false);
  });
});

describe('parseNameStatus', () => {
  it('reads NUL-separated status and path fields', () => {
    expect(parseNameStatus('M\0a.ts\0D\0b with\ttab.ts\0')).toEqual([
      { status: 'M', path: 'a.ts' },
      { status: 'D', path: 'b with\ttab.ts' },
    ]);
  });
});

describe('scenarioInventory', () => {
  it('lists scenario files directly under proof/scenarios', () => {
    expect(
      scenarioInventory([
        'proof/scenarios/smoke.ts',
        'proof/scenarios/smoke.test.ts',
        'proof/scenarios/data/x.ts',
        'proof/lib.ts',
        'proof/scenarios/README.md',
        'proof/scenarios/split.ts',
      ]),
    ).toEqual(['smoke', 'split']);
  });
});

describe('parseCovers', () => {
  it('reads string globs', () => {
    expect(parseCovers('export const covers: string[] = [\'a/**\', "b/*.ts"];')).toEqual([
      'a/**',
      'b/*.ts',
    ]);
    expect(parseCovers('export const covers = [\n  "a/**",\n  \'c/**\',\n];')).toEqual([
      'a/**',
      'c/**',
    ]);
    expect(parseCovers('export const covers: string[] = [];')).toEqual([]);
  });

  it('rejects a missing or non-literal list', () => {
    expect(parseCovers('export default async function x() {}')).toBeUndefined();
    expect(parseCovers('export const covers = [...shared];')).toBeUndefined();
  });

  it('matches the exported value of every real scenario', async () => {
    const dir = resolve(import.meta.dirname, '../proof/scenarios');
    const names = scenarioInventory(readdirSync(dir).map((f) => `proof/scenarios/${f}`));
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) {
      const file = join(dir, `${name}.ts`);
      const mod = (await import(pathToFileURL(file).href)) as { covers?: unknown };
      expect(parseCovers(readFileSync(file, 'utf8'))).toEqual(mod.covers);
    }
  });
});

describe('usesBrowser', () => {
  it('detects an import of the browser harness or the demo helpers', () => {
    expect(usesBrowser("import { openDemo } from '../browser.ts';")).toBe(true);
    expect(usesBrowser("import {\n  status,\n  waitForStatus,\n} from '../demo.ts';")).toBe(true);
    expect(usesBrowser("import { check } from '../lib.ts';")).toBe(false);
    expect(usesBrowser("// see '../browser.ts'\nimport { check } from '../lib.ts';")).toBe(false);
    expect(usesBrowser("import { x } from '../../browser.ts';")).toBe(false);
  });

  it('marks the real browser scenarios and not smoke', () => {
    const dir = resolve(import.meta.dirname, '../proof/scenarios');
    const uses = (name: string) => usesBrowser(readFileSync(join(dir, `${name}.ts`), 'utf8'));
    expect(['pointer', 'split-plan', 'divide'].map(uses)).toEqual([true, true, true]);
    expect(uses('smoke')).toBe(false);
  });
});
