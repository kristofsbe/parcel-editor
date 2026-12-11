import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';

const root = resolve(import.meta.dirname, '..');
// Keep test output out of proof/out, which goes into the release proof pack.
const outRoot = mkdtempSync(join(tmpdir(), 'proof-run-test-'));

function run(args: string[]): { status: number | null; out: string } {
  const r = spawnSync(process.execPath, [join(root, 'proof/run.ts'), ...args], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, PROOF_OUT: outRoot },
  });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

describe('proof/run.ts', () => {
  it('a missing named scenario replaces an earlier green summary with a failed one', () => {
    const name = 'missing-scenario-for-test';
    const first = run([name, '--seed', '7']);
    expect(first.status).toBe(1);
    const path = /-> (\S+summary\.json)/.exec(first.out)?.[1];
    expect(path).toBeDefined();
    const summaryPath = resolve(root, path ?? '');
    // Plant a stale green summary at the same path.
    const stale = JSON.parse(readFileSync(summaryPath, 'utf8')) as Record<string, unknown>;
    writeFileSync(summaryPath, JSON.stringify({ ...stale, pass: true, assertions: [] }));
    const second = run([name, '--seed', '7']);
    expect(second.status).toBe(1);
    const after = JSON.parse(readFileSync(summaryPath, 'utf8')) as { pass: boolean };
    expect(after.pass).toBe(false);
  });

  it('rejects scenario names that are not plain kebab-case', () => {
    expect(run(['../smoke', '--seed', '1']).status).toBe(2);
  });
});
