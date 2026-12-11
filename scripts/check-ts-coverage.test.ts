import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vite-plus/test';
import { requiredFiles, uncovered } from './check-ts-coverage.ts';

const script = resolve(import.meta.dirname, 'check-ts-coverage.ts');
const repo = realpathSync(mkdtempSync(join(tmpdir(), 'parcel-ts-coverage-')));
afterAll(() => {
  rmSync(repo, { recursive: true, force: true });
});

function write(path: string, content: string): void {
  mkdirSync(dirname(join(repo, path)), { recursive: true });
  writeFileSync(join(repo, path), content);
}

const project = (include: string[]) =>
  JSON.stringify({ compilerOptions: { composite: true, noEmit: true, types: [] }, include });

function check() {
  return spawnSync(process.execPath, [script, repo], { encoding: 'utf8' });
}

describe('requiredFiles', () => {
  it('keeps TypeScript sources outside node_modules, canaries and proof output', () => {
    expect(
      requiredFiles([
        'src/a.ts',
        'apps/demo/src/b.tsx',
        'vite.config.mts',
        'types/env.d.ts',
        'node_modules/x/index.ts',
        'packages/p/node_modules/y.ts',
        'lint/canaries/001-require.ts',
        'proof/out/sha/x.ts',
        'README.md',
        'data.json',
      ]),
    ).toEqual(['apps/demo/src/b.tsx', 'src/a.ts', 'types/env.d.ts', 'vite.config.mts']);
  });

  it('reports files no project lists', () => {
    expect(uncovered(['a.ts', 'b.ts'], new Set(['a.ts']))).toEqual(['b.ts']);
  });
});

describe('check-ts-coverage', () => {
  it('fails for a package without a root reference, passes once it is referenced', () => {
    spawnSync('git', ['init', '-q'], { cwd: repo });
    write(
      'tsconfig.json',
      JSON.stringify({ files: [], references: [{ path: './tsconfig.repo.json' }] }),
    );
    write('tsconfig.repo.json', project(['scripts/**/*.ts']));
    write('scripts/a.ts', 'export const a = 1;\n');
    write('lint/canaries/bad.ts', 'export const bad: number = "x";\n');
    write('packages/p/tsconfig.json', project(['src/**/*.ts']));
    write('packages/p/src/b.ts', 'export const b = 2;\n');

    const missing = check();
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain('packages/p/src/b.ts');
    expect(missing.stderr).not.toContain('scripts/a.ts');
    expect(missing.stderr).not.toContain('lint/canaries');

    write(
      'tsconfig.json',
      JSON.stringify({
        files: [],
        references: [{ path: './tsconfig.repo.json' }, { path: './packages/p' }],
      }),
    );
    const ok = check();
    expect(ok.stderr).toBe('');
    expect(ok.status).toBe(0);
  });
});
