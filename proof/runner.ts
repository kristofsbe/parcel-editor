// Parent side of the proof runner. Each scenario runs in its own process
// (proof/child.ts), so exit() mid-scenario, an import-time crash or a hang
// cannot produce a pass. A scenario passes only when its process exits 0
// and leaves a fresh summary.json from this run with `completed: true` and
// all assertions passing. In every other case the runner writes a failed
// summary with `completed: false`.
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { type Assertion, type Summary, check } from './lib.ts';

const CHILD = join(import.meta.dirname, 'child.ts');
const DEFAULT_TIMEOUT_MS = 5 * 60 * 1000;

export interface ChildJob {
  file: string;
  scenario: string;
  seed: number;
  outDir: string;
  sha: string;
  dirty: boolean;
  runId: string;
  root: string;
  versions: Summary['versions'];
}

export interface RunOptions {
  /** Repo root: child working directory and the prefix removed from error text. */
  root: string;
  scenariosDir: string;
  outRoot: string;
  scenarios: readonly string[];
  seed: number;
  sha: string;
  dirty: boolean;
  versions: Summary['versions'];
  timeoutMs?: number;
  /** Capture child output instead of streaming it (tests). */
  captureOutput?: boolean;
}

export interface ScenarioResult {
  scenario: string;
  pass: boolean;
  summaryPath: string;
  summary: Summary;
}

export function errorDetail(error: unknown, root: string): string {
  const text = error instanceof Error ? (error.stack ?? error.message) : String(error);
  // Keep local paths out of summaries that may be published.
  return redact(text, root);
}

function redact(text: string, root: string): string {
  return text.replaceAll(pathToFileURL(root).href, '.').replaceAll(root, '.');
}

export function isAssertion(value: unknown): value is Assertion {
  if (typeof value !== 'object' || value === null) return false;
  const a = value as Record<string, unknown>;
  return (
    typeof a['name'] === 'string' &&
    typeof a['pass'] === 'boolean' &&
    typeof a['detail'] === 'string'
  );
}

export function outDirFor(
  outRoot: string,
  sha: string,
  dirty: boolean,
  scenario: string,
  seed: number,
): string {
  return join(outRoot, dirty ? `${sha}-dirty` : sha, scenario, String(seed));
}

interface ChildExit {
  status: number | null;
  signal: string | null;
  timedOut: boolean;
}

/**
 * Returns the reasons a summary cannot be trusted, or [] when the summary is
 * fresh, complete, consistent and its process exit matches its verdict.
 */
export function summaryProblems(raw: unknown, job: ChildJob, exit: ChildExit): string[] {
  const problems: string[] = [];
  if (exit.timedOut) problems.push('scenario process timed out and was killed');
  else if (exit.signal !== null) problems.push(`scenario process was killed by ${exit.signal}`);
  if (raw === undefined) {
    problems.push('no summary.json: the scenario process ended before the scenario settled');
    return problems;
  }
  if (typeof raw !== 'object' || raw === null)
    return [...problems, 'summary.json is not an object'];
  const s = raw as Partial<Summary>;
  if (s.runId !== job.runId) problems.push('summary.json is not from this run');
  if (s.completed !== true) problems.push('summary.json is not marked completed');
  if (
    s.scenario !== job.scenario ||
    s.seed !== job.seed ||
    s.sha !== job.sha ||
    s.dirty !== job.dirty
  ) {
    problems.push('summary.json is for a different scenario, seed or commit');
  }
  const assertions = s.assertions;
  if (!Array.isArray(assertions) || assertions.length === 0 || !assertions.every(isAssertion)) {
    problems.push('summary.json has no well-formed assertions');
  } else if (s.pass !== assertions.every((a) => a.pass)) {
    problems.push('summary.json pass does not match its assertions');
  }
  if (!exit.timedOut && exit.signal === null && exit.status !== (s.pass === true ? 0 : 1)) {
    problems.push(`scenario process exited ${String(exit.status)} for pass=${String(s.pass)}`);
  }
  return problems;
}

function readJson(path: string): unknown {
  if (!existsSync(path)) return undefined;
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as unknown;
  } catch {
    return 'unparseable';
  }
}

export function runScenario(options: RunOptions, scenario: string): ScenarioResult {
  const outDir = outDirFor(options.outRoot, options.sha, options.dirty, scenario, options.seed);
  const summaryPath = join(outDir, 'summary.json');
  // Fail closed: nothing from an earlier run may count for this one.
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });

  const job: ChildJob = {
    file: join(options.scenariosDir, `${scenario}.ts`),
    scenario,
    seed: options.seed,
    outDir,
    sha: options.sha,
    dirty: options.dirty,
    runId: randomUUID(),
    root: options.root,
    versions: options.versions,
  };
  const startedAt = new Date();
  const t0 = performance.now();
  const child = spawnSync(process.execPath, [CHILD, JSON.stringify(job)], {
    cwd: options.root,
    stdio: options.captureOutput === true ? 'pipe' : 'inherit',
    encoding: 'utf8',
    timeout: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    killSignal: 'SIGKILL',
    maxBuffer: 64 * 1024 * 1024,
  });
  const t1 = performance.now();
  const timedOut = (child.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT';
  if (child.error !== undefined && !timedOut) throw child.error;

  const raw = readJson(summaryPath);
  const problems = summaryProblems(raw, job, {
    status: child.status,
    signal: child.signal,
    timedOut,
  });
  if (problems.length === 0) {
    return { scenario, pass: (raw as Summary).pass, summaryPath, summary: raw as Summary };
  }

  const reported =
    typeof raw === 'object' && raw !== null && Array.isArray((raw as Summary).assertions)
      ? (raw as Summary).assertions.filter(isAssertion)
      : [];
  const stderr = typeof child.stderr === 'string' ? child.stderr.trim().slice(-2000) : '';
  const detail = [...problems, ...(stderr === '' ? [] : [`stderr: ${stderr}`])].join('; ');
  const totalMs = Math.round(t1 - t0);
  const summary: Summary = {
    sha: job.sha,
    dirty: job.dirty,
    scenario,
    seed: job.seed,
    runId: job.runId,
    completed: false,
    startedAt: startedAt.toISOString(),
    finishedAt: new Date().toISOString(),
    timings: { loadMs: 0, runMs: totalMs, totalMs },
    versions: job.versions,
    assertions: [
      ...reported,
      check('scenario process completed', false, redact(detail, options.root)),
    ],
    pass: false,
  };
  writeFileSync(summaryPath, `${JSON.stringify(summary, null, 2)}\n`);
  return { scenario, pass: false, summaryPath, summary };
}

/**
 * Runs every scenario, then re-reads each summary from disk so a later
 * scenario cannot overwrite an earlier verdict. Passes only if every
 * selected scenario passed.
 */
export function runScenarios(options: RunOptions): { pass: boolean; results: ScenarioResult[] } {
  const results = options.scenarios.map((name) => runScenario(options, name));
  let pass = results.length === options.scenarios.length && results.length > 0;
  for (const result of results) {
    const onDisk = readJson(result.summaryPath) as Partial<Summary> | undefined;
    const intact =
      onDisk?.runId === result.summary.runId &&
      onDisk.pass === result.pass &&
      onDisk.completed === result.summary.completed;
    if (!intact) {
      result.pass = false;
      result.summary = { ...result.summary, completed: false, pass: false };
      result.summary.assertions = [
        ...result.summary.assertions,
        check('summary unchanged after the run', false, 'summary.json was changed or removed'),
      ];
      mkdirSync(dirname(result.summaryPath), { recursive: true });
      writeFileSync(result.summaryPath, `${JSON.stringify(result.summary, null, 2)}\n`);
    }
    if (!result.pass) pass = false;
  }
  return { pass, results };
}
