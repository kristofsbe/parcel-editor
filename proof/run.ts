// Proof runner: vp run proof <scenario|all> [--seed N]
//
// Loads proof/scenarios/<scenario>.ts, runs its default export with
// { seed, outDir } and writes proof/out/<sha>/<scenario>/<seed>/summary.json.
// Exits 1 if any assertion fails (the failed summary is kept), 2 on bad usage.
import { execFileSync } from 'node:child_process';
import { getRandomValues } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { type Assertion, type Summary, USAGE, check, parseArgs } from './lib.ts';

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

function errorDetail(error: unknown): string {
  const text = error instanceof Error ? (error.stack ?? error.message) : String(error);
  // Keep local paths out of summaries that may be published.
  return text.replaceAll(pathToFileURL(root).href, '.').replaceAll(root, '.');
}

async function runScenario(
  name: string,
  seed: number,
  sha: string,
  dirty: boolean,
): Promise<boolean> {
  const outDir = join(root, 'proof/out', dirty ? `${sha}-dirty` : sha, name, String(seed));
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });

  const startedAt = new Date();
  const t0 = performance.now();
  let assertions: Assertion[];
  let t1 = t0;
  try {
    const mod = (await import(pathToFileURL(join(scenariosDir, `${name}.ts`)).href)) as {
      default?: unknown;
    };
    t1 = performance.now();
    if (typeof mod.default !== 'function') {
      throw new Error(`proof/scenarios/${name}.ts has no default export function`);
    }
    const result: unknown = await mod.default({ seed, outDir });
    if (!Array.isArray(result) || result.length === 0) {
      throw new Error('scenario returned no assertions');
    }
    assertions = result as Assertion[];
  } catch (error) {
    if (t1 === t0) t1 = performance.now();
    assertions = [check('scenario completed', false, errorDetail(error))];
  }
  const t2 = performance.now();

  const summary: Summary = {
    sha,
    dirty,
    scenario: name,
    seed,
    startedAt: startedAt.toISOString(),
    finishedAt: new Date().toISOString(),
    timings: {
      loadMs: Math.round(t1 - t0),
      runMs: Math.round(t2 - t1),
      totalMs: Math.round(t2 - t0),
    },
    versions: { node: process.version, vitePlus: vitePlusVersion() },
    assertions,
    pass: assertions.every((a) => a.pass === true),
  };
  const summaryPath = join(outDir, 'summary.json');
  writeFileSync(summaryPath, `${JSON.stringify(summary, null, 2)}\n`);

  for (const a of assertions) {
    console.log(`  ${a.pass ? 'pass' : 'FAIL'}  ${a.name}${a.pass ? '' : `: ${a.detail}`}`);
  }
  console.log(
    `${summary.pass ? 'PASS' : 'FAIL'} ${name} seed=${seed} -> ${relative(root, summaryPath)}`,
  );
  return summary.pass;
}

const args = parseArgs(process.argv.slice(2));
if (!args.ok) {
  console.error(`${args.error}\n${USAGE}`);
  process.exit(2);
}

const available = listScenarios();
const selected = args.scenario === 'all' ? available : [args.scenario];
const missing = selected.filter((name) => !existsSync(join(scenariosDir, `${name}.ts`)));
if (missing.length > 0 || selected.length === 0) {
  console.error(`unknown scenario: ${missing.join(', ') || '(none found)'}`);
  console.error(`available: ${available.join(', ')}`);
  process.exit(2);
}

const seed = args.seed ?? getRandomValues(new Uint32Array(1))[0] ?? 0;
if (args.seed === undefined) console.log(`seed ${seed} (random; replay with --seed ${seed})`);

const sha = git(['rev-parse', 'HEAD']) ?? 'no-git';
const dirty = (git(['status', '--porcelain']) ?? '') !== '';

let allPass = true;
for (const name of selected) {
  if (!(await runScenario(name, seed, sha, dirty))) allPass = false;
}
process.exit(allPass ? 0 : 1);
