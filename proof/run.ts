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
const SCENARIO_NAME = /^[a-z0-9][a-z0-9-]*$/;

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
if (available.length === 0) {
  // An empty inventory must never look like a green run.
  console.error('no proof scenarios found in proof/scenarios');
  process.exit(1);
}
const selected = args.scenarios[0] === 'all' ? available : args.scenarios;
const badNames = selected.filter((name) => !SCENARIO_NAME.test(name));
if (badNames.length > 0) {
  console.error(
    `invalid scenario name: ${badNames.join(', ')} (expected ${String(SCENARIO_NAME)})`,
  );
  process.exit(2);
}
// A named scenario without a file still goes through the runner: it clears any
// earlier output for that path and writes a failed summary.
const missing = selected.filter((name) => !existsSync(join(scenariosDir, `${name}.ts`)));
if (missing.length > 0) {
  console.error(`unknown scenario: ${missing.join(', ')}; available: ${available.join(', ')}`);
}

const seed = args.seed ?? getRandomValues(new Uint32Array(1))[0] ?? 0;
if (args.seed === undefined) console.log(`seed ${seed} (random; replay with --seed ${seed})`);

const { pass, results } = runScenarios({
  root,
  scenariosDir,
  // PROOF_OUT lets tests write somewhere other than proof/out.
  outRoot: resolve(root, process.env['PROOF_OUT'] ?? 'proof/out'),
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
