// Proves the ast-grep structure rules cannot pass vacuously.
//
// 1. Every rule id in lint/rules has a test file in lint/rule-tests with at
//    least one `invalid` case (ast-grep test fails if a rule stops matching).
// 2. Every rule id is expected by at least one canary case.
// 3. Each canary case copies a known-bad source file into a scratch tree at a
//    real repo path, runs `ast-grep scan` with the real sgconfig.yml and
//    rules, and requires exactly the expected rule ids. This also tests the
//    `files` / `ignores` globs, which `ast-grep test` does not cover.
//    Expected matches must have severity error, and the scratch tree copies
//    the repo's ignore files so an ignored but tracked file is still scanned.
//
// Run: node scripts/lint-canaries.ts
import { spawnSync } from 'node:child_process';
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { defaultAstGrep, scanFiles, sourceFiles } from './lib/sg-scan.ts';

interface CanaryCase {
  source: string;
  placeAt: string;
  expect: string[];
  /** Place the canary on a git-ignored path (still tracked) to prove ignore files cannot hide it. */
  ignoredByGit?: boolean;
}

const root = resolve(import.meta.dirname, '..');
const rulesDir = join(root, 'lint/rules');
const testsDir = join(root, 'lint/rule-tests');
const canaryDir = join(root, 'lint/canaries');
const astGrep = defaultAstGrep(root);
const IGNORE_FILES = ['.gitignore', '.ignore'];

const failures: string[] = [];

function yamlFiles(dir: string): string[] {
  return readdirSync(dir)
    .filter((name) => name.endsWith('.yml'))
    .map((name) => join(dir, name));
}

function ruleIds(): string[] {
  const ids: string[] = [];
  for (const file of yamlFiles(rulesDir)) {
    for (const match of readFileSync(file, 'utf8').matchAll(/^id:\s*(\S+)\s*$/gm)) {
      if (match[1] !== undefined) ids.push(match[1]);
    }
  }
  return ids;
}

function testedIds(): Set<string> {
  const ids = new Set<string>();
  for (const file of yamlFiles(testsDir)) {
    const text = readFileSync(file, 'utf8');
    const id = /^id:\s*(\S+)\s*$/m.exec(text)?.[1];
    const hasInvalidCase = /^invalid:\s*\n\s+-\s+\S/m.test(text);
    if (id !== undefined && hasInvalidCase) ids.add(id);
  }
  return ids;
}

function git(cwd: string, args: string[]): void {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr}`);
}

// The scratch tree mirrors the repo's scan setup: sgconfig.yml, the rules, the
// ignore files and a git index, scanned through the same code path as
// scripts/ast-grep-scan.ts.
function scan(entry: CanaryCase): string[] {
  const scratch = mkdtempSync(join(tmpdir(), 'parcel-canary-'));
  try {
    cpSync(join(root, 'sgconfig.yml'), join(scratch, 'sgconfig.yml'));
    cpSync(rulesDir, join(scratch, 'lint/rules'), { recursive: true });
    for (const ignoreFile of IGNORE_FILES) {
      if (existsSync(join(root, ignoreFile)))
        cpSync(join(root, ignoreFile), join(scratch, ignoreFile));
    }
    if (entry.ignoredByGit === true) {
      // The canary sits on an ignored path; the scan must still see it once tracked.
      appendFileSync(join(scratch, '.gitignore'), `\n${entry.placeAt}\n`);
      appendFileSync(join(scratch, '.ignore'), `\n${entry.placeAt}\n`);
    }
    const target = join(scratch, entry.placeAt);
    mkdirSync(dirname(target), { recursive: true });
    cpSync(join(canaryDir, entry.source), target);
    git(scratch, ['init', '-q']);
    git(scratch, ['add', '-f', entry.placeAt]);
    const matches = scanFiles(scratch, sourceFiles(scratch), astGrep);
    const weak = matches.filter((m) => m.severity !== 'error');
    if (weak.length > 0) {
      failures.push(
        `${entry.source} at ${entry.placeAt}: rule(s) ${[...new Set(weak.map((m) => m.ruleId))].join(', ')} report severity ${weak[0]?.severity ?? '?'}, expected error`,
      );
    }
    return [...new Set(matches.map((m) => m.ruleId))].toSorted();
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

const ids = ruleIds();
const tested = testedIds();
const manifest = JSON.parse(readFileSync(join(canaryDir, 'canaries.json'), 'utf8')) as {
  cases: CanaryCase[];
};
const expectedSomewhere = new Set(manifest.cases.flatMap((c) => c.expect));

for (const id of ids) {
  if (!tested.has(id)) failures.push(`${id}: no lint/rule-tests file with an invalid case`);
  if (!expectedSomewhere.has(id)) failures.push(`${id}: no canary case in canaries.json`);
}

for (const entry of manifest.cases) {
  const expected = entry.expect.toSorted();
  const actual = scan(entry);
  const label = `${entry.source} at ${entry.placeAt}`;
  if (JSON.stringify(actual) === JSON.stringify(expected)) {
    console.log(`ok    ${label}: [${actual.join(', ')}]`);
  } else {
    failures.push(`${label}: expected [${expected.join(', ')}], got [${actual.join(', ')}]`);
  }
}

if (failures.length > 0) {
  for (const failure of failures) console.error(`FAIL  ${failure}`);
  process.exit(1);
}
console.log(`lint canaries: ${manifest.cases.length} cases, ${ids.length} rules covered`);
