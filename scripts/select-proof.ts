// Picks the proof scenarios a change needs.
//
//   node scripts/select-proof.ts [--base <rev>]
//
// Without --base (push to main, local runs) every scenario is selected. With
// --base, the diff <base>...HEAD decides; renames count as a delete plus an
// add, so both paths are checked. Rules, in order, per changed path:
//   - docs (*.md, docs/, LICENSE): no scenario;
//   - proof/scenarios/<name>.ts of a current scenario: that scenario;
//   - anything else under proof/, or under packages/: every scenario;
//   - a path matching a scenario's `covers` globs: those scenarios;
//   - any other path: every scenario (no code change goes unproven).
// A scenario that exists in <base> but not in HEAD fails the selection
// unless GATE_CHANGE=true (the PR has the gate-change label).
//
// Writes `scenarios=<names>` to $GITHUB_OUTPUT when set; prints the
// selection either way. Exits 1 on a deleted scenario, 2 on bad input.
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { join, matchesGlob, resolve } from 'node:path';

export interface Change {
  status: string;
  path: string;
}

export interface ScenarioInfo {
  name: string;
  covers: string[];
}

export type Selection =
  | { ok: true; scenarios: string[]; reasons: string[] }
  | { ok: false; error: string };

const SCENARIO_FILE = /^proof\/scenarios\/([^/]+)\.ts$/;
const DOCS = [/\.md$/, /^docs\//, /^LICENSE$/];

/** Scenario names in a list of repo paths (mirrors proof/run.ts listScenarios). */
export function scenarioInventory(paths: readonly string[]): string[] {
  return paths
    .map((p) => SCENARIO_FILE.exec(p)?.[1])
    .filter((name): name is string => name !== undefined && !name.endsWith('.test'))
    .toSorted();
}

/** Parses `git diff --name-status --no-renames` output. */
export function parseNameStatus(text: string): Change[] {
  return text
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => {
      const [status = '', ...rest] = line.split('\t');
      return { status, path: rest.at(-1) ?? '' };
    });
}

/**
 * Reads `export const covers = [...]` from a scenario's source without
 * running it. Returns undefined when the export is missing.
 */
export function parseCovers(source: string): string[] | undefined {
  const match = /^export const covers\s*(?::[^=]*)?=\s*\[([^\]]*)\]/m.exec(source);
  if (match === null) return undefined;
  const body = match[1] ?? '';
  const globs = [...body.matchAll(/'([^'\\]*)'|"([^"\\]*)"/g)].map((m) => m[1] ?? m[2] ?? '');
  const leftover = body.replaceAll(/'[^'\\]*'|"[^"\\]*"/g, '').replaceAll(/[\s,]/g, '');
  return leftover === '' ? globs : undefined;
}

export function selectScenarios(input: {
  changes: readonly Change[];
  base: readonly string[];
  head: readonly ScenarioInfo[];
  gateChange: boolean;
}): Selection {
  const headNames = input.head.map((s) => s.name);
  const deleted = input.base.filter((name) => !headNames.includes(name));
  if (deleted.length > 0 && !input.gateChange) {
    return {
      ok: false,
      error: `scenario removed without the gate-change label: ${deleted.join(', ')}`,
    };
  }

  const selected = new Set<string>();
  const reasons: string[] = [];
  let all = false;
  for (const { path } of input.changes) {
    if (DOCS.some((re) => re.test(path))) continue;
    const [own] = scenarioInventory([path]);
    if (own !== undefined && headNames.includes(own)) {
      selected.add(own);
      continue;
    }
    if (path.startsWith('proof/') || path.startsWith('packages/')) {
      all = true;
      reasons.push(`${path}: runner, proof helper or shared package`);
      continue;
    }
    const covering = input.head.filter((s) => s.covers.some((glob) => matchesGlob(path, glob)));
    if (covering.length === 0) {
      all = true;
      reasons.push(`${path}: not covered by any scenario`);
      continue;
    }
    for (const s of covering) selected.add(s.name);
  }
  const scenarios = all ? [...headNames] : [...selected];
  return { ok: true, scenarios: scenarios.toSorted(), reasons };
}

function git(root: string, args: string[]): string {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

function main(): number {
  const root = resolve(import.meta.dirname, '..');
  const argv = process.argv.slice(2);
  let base: string | undefined;
  if (argv[0] === '--base' && argv.length === 2) base = argv[1];
  else if (argv.length > 0) {
    console.error('usage: node scripts/select-proof.ts [--base <rev>]');
    return 2;
  }
  if (base === '') base = undefined;
  if (process.env['GITHUB_EVENT_NAME'] === 'pull_request' && base === undefined) {
    console.error('select-proof: a pull_request run needs --base');
    return 2;
  }
  if (base?.startsWith('-') === true) {
    console.error(`select-proof: bad base revision ${base}`);
    return 2;
  }

  const listTree = (rev: string): string[] =>
    git(root, ['ls-tree', '-r', '--name-only', rev, '--', 'proof/scenarios/']).split('\n');
  const head: ScenarioInfo[] = [];
  for (const name of scenarioInventory(listTree('HEAD'))) {
    const covers = parseCovers(readFileSync(join(root, `proof/scenarios/${name}.ts`), 'utf8'));
    if (covers === undefined) {
      console.error(
        `select-proof: proof/scenarios/${name}.ts needs \`export const covers = [...]\``,
      );
      return 1;
    }
    head.push({ name, covers });
  }

  let selection: Selection;
  if (base === undefined) {
    selection = { ok: true, scenarios: head.map((s) => s.name), reasons: ['no base: all'] };
  } else {
    const changes = parseNameStatus(
      git(root, ['diff', '--name-status', '--no-renames', `${base}...HEAD`, '--']),
    );
    selection = selectScenarios({
      changes,
      base: scenarioInventory(listTree(base)),
      head,
      gateChange: process.env['GATE_CHANGE'] === 'true',
    });
  }
  if (!selection.ok) {
    console.error(`select-proof: ${selection.error}`);
    return 1;
  }
  for (const reason of selection.reasons) console.log(`  ${reason}`);
  console.log(`selected: ${selection.scenarios.join(' ') || '(none: docs only)'}`);
  const output = process.env['GITHUB_OUTPUT'];
  if (output !== undefined && output !== '') {
    appendFileSync(output, `scenarios=${selection.scenarios.join(' ')}\n`);
  }
  return 0;
}

if (import.meta.main) process.exit(main());
