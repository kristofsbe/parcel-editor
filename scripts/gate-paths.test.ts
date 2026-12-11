import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vite-plus/test';
import * as local from './gate-paths.ts';

interface GatePaths {
  GATE_PREFIXES: string[];
  GATE_EXCLUDED: string[];
  GATE_PATTERNS: RegExp[];
  isGatePath: (path: string) => boolean;
  packageScriptsChanged: (baseText: string | null, headText: string | null) => boolean;
}

/** Evaluates the predicate block that gate-guard.yml runs in github-script. */
function workflowCopy(): GatePaths {
  const yml = readFileSync(
    resolve(import.meta.dirname, '../.github/workflows/gate-guard.yml'),
    'utf8',
  );
  const lines = yml.split('\n');
  const begin = lines.findIndex((l) => l.trim() === '// gate-paths:begin');
  const end = lines.findIndex((l) => l.trim() === '// gate-paths:end');
  expect(begin).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(begin);
  const block = lines.slice(begin + 1, end).join('\n');
  // Plain JavaScript from this repo's own workflow file, run in an empty context.
  return runInNewContext(
    `${block}\n({ GATE_PREFIXES, GATE_EXCLUDED, GATE_PATTERNS, isGatePath, packageScriptsChanged });`,
  ) as GatePaths;
}

const workflow = workflowCopy();
const copies: [string, GatePaths][] = [
  ['workflow', workflow],
  ['scripts/gate-paths.ts', local],
];

const gated = [
  '.github/workflows/ci.yml',
  '.github/workflows/gate-guard.yml',
  'lint/rules/001-geom-no-framework-imports.yml',
  'lint/canaries/canaries.json',
  'sgconfig.yml',
  'proof/run.ts',
  'proof/lib.ts',
  'proof/runner.ts',
  'proof/scenarios/smoke.ts',
  'proof/test-fixtures/exit-zero.ts',
  'scripts/select-proof.ts',
  'scripts/tools/gitleaks.ts',
  'tsconfig.json',
  'tsconfig.base.json',
  'tsconfig.repo.json',
  'packages/parcel-geom/tsconfig.json',
  'packages/parcel-geom/tsconfig.build.json',
  'vite.config.ts',
  'packages/parcel-geom/vite.config.ts',
  'apps/demo/vitest.config.mts',
  '.gitleaks.toml',
  '.gitleaksignore',
  'stryker.config.mjs',
  'packages/parcel-geom/thresholds.json',
  '.gitignore',
  'packages/parcel-editor/.gitignore',
  '.ignore',
  '.gitattributes',
  '.node-version',
  '.npmrc',
  'packages/parcel-geom/.npmrc',
  'pnpm-workspace.yaml',
];

const notGated = [
  'package.json',
  'pnpm-lock.yaml',
  'packages/parcel-geom/package.json',
  'packages/parcel-geom/src/area.ts',
  'packages/parcel-geom/src/scripts/x.ts',
  'apps/demo/src/routes/index.tsx',
  'fixtures/cut.json',
  'docs/decisions.md',
  'README.md',
  'AGENTS.md',
  'proof/out/abc/smoke/1/summary.json',
  'myproof/run.ts',
  'tsconfig.json.md',
  'docs/.gitignore.md',
  'packages/parcel-geom/pnpm-workspace.yaml.bak',
];

describe('gate paths', () => {
  it('has the same lists in the workflow and in scripts/gate-paths.ts', () => {
    expect(workflow.GATE_PREFIXES).toEqual(local.GATE_PREFIXES);
    expect(workflow.GATE_EXCLUDED).toEqual(local.GATE_EXCLUDED);
    const show = (patterns: RegExp[]) => patterns.map((re) => `${re.source}/${re.flags}`);
    expect(show(workflow.GATE_PATTERNS)).toEqual(show(local.GATE_PATTERNS));
  });

  for (const [label, copy] of copies) {
    it(`${label}: gates the gate implementation`, () => {
      expect(gated.filter((p) => !copy.isGatePath(p))).toEqual([]);
    });

    it(`${label}: leaves code, dependencies and docs label-free`, () => {
      expect(notGated.filter((p) => copy.isGatePath(p))).toEqual([]);
    });

    it(`${label}: flags changed package.json scripts only`, () => {
      const pkg = (scripts: object, extra: object = {}) =>
        JSON.stringify({ name: 'x', scripts, ...extra });
      const verify = { verify: 'vp check && tsc -b' };
      expect(
        copy.packageScriptsChanged(pkg(verify), pkg(verify, { devDependencies: { a: '2' } })),
      ).toBe(false);
      expect(copy.packageScriptsChanged(pkg(verify), pkg({ verify: 'vp check' }))).toBe(true);
      expect(copy.packageScriptsChanged(pkg(verify), pkg({ ...verify, extra: 'x' }))).toBe(true);
      expect(copy.packageScriptsChanged(pkg(verify), '{ not json')).toBe(true);
      expect(copy.packageScriptsChanged(pkg(verify), null)).toBe(true);
      expect(copy.packageScriptsChanged(null, null)).toBe(false);
    });
  }
});
