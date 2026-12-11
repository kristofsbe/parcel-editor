import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vite-plus/test';
import type { Summary } from './lib.ts';
import { type RunOptions, outDirFor, runScenarios } from './runner.ts';

const root = resolve(import.meta.dirname, '..');
const outRoot = mkdtempSync(join(tmpdir(), 'parcel-proof-test-'));
afterAll(() => {
  rmSync(outRoot, { recursive: true, force: true });
});

function run(scenarios: string[], extra: Partial<RunOptions> = {}) {
  return runScenarios({
    root,
    scenariosDir: join(root, 'proof/test-fixtures'),
    outRoot,
    scenarios,
    seed: 7,
    sha: 'test',
    dirty: false,
    versions: { node: process.version, vitePlus: 'test' },
    timeoutMs: 10_000,
    captureOutput: true,
    ...extra,
  });
}

function summaryOf(scenario: string): Summary {
  const path = join(outDirFor(outRoot, 'test', false, scenario, 7), 'summary.json');
  return JSON.parse(readFileSync(path, 'utf8')) as Summary;
}

function detail(scenario: string): string {
  return summaryOf(scenario)
    .assertions.map((a) => a.detail)
    .join('\n');
}

describe('runScenarios', () => {
  it('passes a scenario that settles with passing assertions and runs its cleanup', () => {
    const { pass } = run(['passes']);
    expect(pass).toBe(true);
    const summary = summaryOf('passes');
    expect(summary.completed).toBe(true);
    expect(summary.pass).toBe(true);
    const outDir = outDirFor(outRoot, 'test', false, 'passes', 7);
    expect(readFileSync(join(outDir, 'cleaned.txt'), 'utf8')).toBe('ok\n');
  });

  it('fails a completed scenario with a failing assertion', () => {
    expect(run(['fails']).pass).toBe(false);
    expect(summaryOf('fails')).toMatchObject({ completed: true, pass: false });
  });

  it('fails when one of several scenarios fails', () => {
    const { pass, results } = run(['passes', 'fails']);
    expect(pass).toBe(false);
    expect(results.map((r) => r.pass)).toEqual([true, false]);
  });

  it.each([
    ['exit-zero', 'no summary.json'],
    ['exit-at-import', 'no summary.json'],
    ['never-settles', 'no summary.json'],
    ['fake-summary', 'not from this run'],
    ['late-rejection', 'exited 1 for pass=true'],
  ])('fails closed when %s', (scenario, reason) => {
    expect(run([scenario]).pass).toBe(false);
    expect(summaryOf(scenario)).toMatchObject({ completed: false, pass: false });
    expect(detail(scenario)).toContain(reason);
  });

  it('fails a scenario that throws at import', () => {
    expect(run(['throws-at-import']).pass).toBe(false);
    expect(summaryOf('throws-at-import').pass).toBe(false);
    expect(detail('throws-at-import')).toContain('broken at import');
  });

  it('fails a scenario that returns no assertions', () => {
    expect(run(['no-assertions']).pass).toBe(false);
    expect(detail('no-assertions')).toContain('no assertions');
  });

  it('fails a scenario whose cleanup throws', () => {
    expect(run(['cleanup-throws']).pass).toBe(false);
    const summary = summaryOf('cleanup-throws');
    expect(summary.pass).toBe(false);
    expect(summary.assertions.find((a) => !a.pass)?.name).toBe('cleanup 1 succeeded');
    expect(detail('cleanup-throws')).toContain('teardown failed');
  });

  it('kills a scenario that hangs past the timeout', () => {
    expect(run(['hangs'], { timeoutMs: 1500 }).pass).toBe(false);
    expect(detail('hangs')).toContain('timed out');
  });

  it('never reuses a summary from an earlier run', () => {
    const outDir = outDirFor(outRoot, 'test', false, 'exit-zero', 7);
    mkdirSync(outDir, { recursive: true });
    const stale = { ...summaryOf('passes'), scenario: 'exit-zero' };
    writeFileSync(join(outDir, 'summary.json'), JSON.stringify(stale));
    expect(run(['exit-zero']).pass).toBe(false);
    expect(summaryOf('exit-zero').runId).not.toBe(stale.runId);
  });

  it('fails an empty selection', () => {
    expect(run([]).pass).toBe(false);
  });
});
