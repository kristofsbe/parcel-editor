// Proof runner: vp run proof <scenario...|all> [--seed N]
//
// Runs each proof/scenarios/<scenario>.ts in its own process (see
// proof/runner.ts) and writes proof/out/<sha>/<scenario>/<seed>/summary.json.
// Exits 1 if any scenario fails or does not complete (the failed summary is
// kept), 2 on bad usage.
import { execFileSync } from 'node:child_process';
import { getRandomValues } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { USAGE, parseArgs } from './lib.ts';
import { runScenarios } from './runner.ts';

const root = resolve(import.meta.dirname, '..');
const scenariosDir = join(root, 'proof/scenarios');

function git(args: string[]): string | undefined {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  } catch {
    return undefined;
  }
}

function vitePlusVersion(): string {
  try {
    const pkg = JSON.parse(
      readFileSync(join(root, 'node_modules/vite-plus/package.json'), 'utf8'),
    ) as {
      version?: string;
    };
    return pkg.version ?? 'unknown';
  } catch {
    return 'not installed';
  }
}

function listScenarios(): string[] {
  return readdirSync(scenariosDir)
    .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
    .map((name) => name.slice(0, -'.ts'.length))
    .toSorted();
}

const args = parseArgs(process.argv.slice(2));
if (!args.ok) {
  console.error(`${args.error}\n${USAGE}`);
  process.exit(2);
}

const available = listScenarios();
const selected = args.scenarios[0] === 'all' ? available : args.scenarios;
const missing = selected.filter((name) => !existsSync(join(scenariosDir, `${name}.ts`)));
if (missing.length > 0 || selected.length === 0) {
  console.error(`unknown scenario: ${missing.join(', ') || '(none found)'}`);
  console.error(`available: ${available.join(', ')}`);
  process.exit(2);
}

const seed = args.seed ?? getRandomValues(new Uint32Array(1))[0] ?? 0;
if (args.seed === undefined) console.log(`seed ${seed} (random; replay with --seed ${seed})`);

const { pass, results } = runScenarios({
  root,
  scenariosDir,
  outRoot: join(root, 'proof/out'),
  scenarios: selected,
  seed,
  sha: git(['rev-parse', 'HEAD']) ?? 'no-git',
  dirty: (git(['status', '--porcelain']) ?? '') !== '',
  versions: { node: process.version, vitePlus: vitePlusVersion() },
});

for (const result of results) {
  for (const a of result.summary.assertions) {
    console.log(`  ${a.pass ? 'pass' : 'FAIL'}  ${a.name}${a.pass ? '' : `: ${a.detail}`}`);
  }
  console.log(
    `${result.pass ? 'PASS' : 'FAIL'} ${result.scenario} seed=${seed} -> ${relative(root, result.summaryPath)}`,
  );
}
process.exit(pass ? 0 : 1);
