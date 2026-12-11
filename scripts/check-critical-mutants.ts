// Checks a StrykerJS mutation-testing report against a list of critical
// mutants and a score floor.
//
// A critical mutant is named by stable identity, not by Stryker's numeric id
// or line number: file, enclosing top-level function, mutator name, the
// original source text and the replacement. An entry fails when a mutant it
// matches was not killed, and also when it matches no mutant at all (the code
// or the mutator changed), so the list cannot rot silently. The run also fails
// when the overall mutation score is below the floor.
//
// Run: node scripts/check-critical-mutants.ts <report.json> <thresholds.json> [summary.md]
// The Markdown summary is appended to the given file, or to $GITHUB_STEP_SUMMARY.
import { appendFileSync, readFileSync } from 'node:fs';

export interface Position {
  readonly line: number;
  readonly column: number;
}

export interface ReportMutant {
  readonly id: string;
  readonly mutatorName: string;
  readonly replacement?: string;
  readonly location: { readonly start: Position; readonly end: Position };
  readonly status: string;
}

export interface Report {
  readonly files: Readonly<
    Record<string, { readonly source: string; readonly mutants: readonly ReportMutant[] }>
  >;
}

export interface CriticalMutant {
  /** Why this mutant matters, in a few words. */
  readonly why: string;
  readonly file: string;
  readonly function: string;
  readonly mutator: string;
  readonly original: string;
  readonly replacement: string;
}

export interface Thresholds {
  /** Minimum overall mutation score in percent. */
  readonly floor: number;
  readonly critical: readonly CriticalMutant[];
}

export interface CriticalRow {
  readonly entry: CriticalMutant;
  /** Statuses of every mutant the entry matched (empty: stale). */
  readonly statuses: readonly string[];
  readonly ok: boolean;
}

export interface CheckResult {
  readonly ok: boolean;
  readonly score: number;
  readonly floor: number;
  readonly counts: Readonly<Record<string, number>>;
  readonly rows: readonly CriticalRow[];
  readonly failures: readonly string[];
}

/** Statuses that count as detected (killed). */
const DETECTED = new Set(['Killed', 'Timeout']);
/** Statuses that count as undetected; everything else is left out of the score. */
const UNDETECTED = new Set(['Survived', 'NoCoverage']);

const TOP_LEVEL_DECLARATION =
  /^(?:export\s+)?(?:async\s+)?(?:function\s*\*?\s*([A-Za-z_$][\w$]*)|(?:const|let)\s+([A-Za-z_$][\w$]*)\s*[=:])/;

/**
 * Name of the top-level function or constant whose declaration starts last
 * at or before `line` (1-based). Nested arrows belong to their outer function.
 */
export function enclosingFunction(source: string, line: number): string {
  const lines = source.split('\n');
  for (let i = Math.min(line, lines.length) - 1; i >= 0; i--) {
    const m = TOP_LEVEL_DECLARATION.exec(lines[i] ?? '');
    if (m !== null) return m[1] ?? m[2] ?? '';
  }
  return '';
}

/** Source text between two 1-based (line, column) positions, end exclusive. */
export function sourceText(source: string, start: Position, end: Position): string {
  const lines = source.split('\n');
  const offset = (p: Position): number => {
    let o = 0;
    for (let i = 0; i < p.line - 1; i++) o += (lines[i] ?? '').length + 1;
    return o + p.column - 1;
  };
  return source.slice(offset(start), offset(end));
}

const normalise = (s: string): string => s.replace(/\s+/g, ' ').trim();

/** Overall mutation score in percent, as Stryker computes it (100 when nothing counts). */
export function mutationScore(counts: Readonly<Record<string, number>>): number {
  let detected = 0;
  let undetected = 0;
  for (const [status, n] of Object.entries(counts)) {
    if (DETECTED.has(status)) detected += n;
    else if (UNDETECTED.has(status)) undetected += n;
  }
  const total = detected + undetected;
  return total === 0 ? 100 : (100 * detected) / total;
}

export function checkReport(report: Report, thresholds: Thresholds): CheckResult {
  const counts: Record<string, number> = {};
  const indexed: Array<{
    file: string;
    fn: string;
    mutator: string;
    original: string;
    replacement: string;
    status: string;
  }> = [];
  for (const [file, { source, mutants }] of Object.entries(report.files)) {
    for (const m of mutants) {
      counts[m.status] = (counts[m.status] ?? 0) + 1;
      indexed.push({
        file,
        fn: enclosingFunction(source, m.location.start.line),
        mutator: m.mutatorName,
        original: normalise(sourceText(source, m.location.start, m.location.end)),
        replacement: normalise(m.replacement ?? ''),
        status: m.status,
      });
    }
  }

  const failures: string[] = [];
  const rows = thresholds.critical.map((entry): CriticalRow => {
    const original = normalise(entry.original);
    const replacement = normalise(entry.replacement);
    const statuses = indexed
      .filter(
        (m) =>
          m.file === entry.file &&
          m.fn === entry.function &&
          m.mutator === entry.mutator &&
          m.original === original &&
          m.replacement === replacement,
      )
      .map((m) => m.status);
    const name = `${entry.file} ${entry.function}: ${entry.mutator} \`${original}\` -> \`${replacement}\``;
    if (statuses.length === 0) {
      failures.push(`stale critical mutant (matches nothing): ${name}`);
      return { entry, statuses, ok: false };
    }
    const bad = statuses.filter((s) => !DETECTED.has(s));
    if (bad.length > 0) failures.push(`critical mutant not killed (${bad.join(', ')}): ${name}`);
    return { entry, statuses, ok: bad.length === 0 };
  });

  const score = mutationScore(counts);
  if (score < thresholds.floor) {
    failures.push(`mutation score ${score.toFixed(2)}% is below the floor ${thresholds.floor}%`);
  }
  return { ok: failures.length === 0, score, floor: thresholds.floor, counts, rows, failures };
}

const cell = (s: string): string => s.replaceAll('|', '\\|').replaceAll('`', "'");

export function renderSummary(result: CheckResult): string {
  const killed = result.rows.filter((r) => r.ok).length;
  const out = [
    '## Mutation testing (parcel-geom)',
    '',
    `- Mutation score: ${result.score.toFixed(2)}% (floor ${result.floor}%)`,
    `- Critical mutants killed: ${killed}/${result.rows.length}`,
    `- Mutants by status: ${Object.entries(result.counts)
      .toSorted(([a], [b]) => a.localeCompare(b))
      .map(([s, n]) => `${s} ${n}`)
      .join(', ')}`,
    `- Result: ${result.ok ? 'pass' : 'FAIL'}`,
    '',
  ];
  if (result.failures.length > 0) {
    out.push('### Failures', '', ...result.failures.map((f) => `- ${f}`), '');
  }
  out.push(
    '### Critical mutants',
    '',
    '| | File | Function | Mutation | Why |',
    '|---|---|---|---|---|',
    ...result.rows.map(
      (r) =>
        `| ${r.ok ? 'killed' : r.statuses.length === 0 ? 'STALE' : 'SURVIVED'} | ${cell(r.entry.file)} | ${cell(r.entry.function)} | ${cell(`${r.entry.mutator}: ${r.entry.original} -> ${r.entry.replacement}`)} | ${cell(r.entry.why)} |`,
    ),
    '',
  );
  return out.join('\n');
}

function main(args: readonly string[]): number {
  const [reportPath, thresholdsPath, summaryArg] = args;
  if (reportPath === undefined || thresholdsPath === undefined) {
    console.error(
      'usage: node scripts/check-critical-mutants.ts <report.json> <thresholds.json> [summary.md]',
    );
    return 2;
  }
  const report = JSON.parse(readFileSync(reportPath, 'utf8')) as Report;
  const thresholds = JSON.parse(readFileSync(thresholdsPath, 'utf8')) as Thresholds;
  const result = checkReport(report, thresholds);
  const summary = renderSummary(result);
  console.log(summary);
  const summaryPath = summaryArg ?? process.env['GITHUB_STEP_SUMMARY'];
  if (summaryPath !== undefined && summaryPath !== '') appendFileSync(summaryPath, `${summary}\n`);
  return result.ok ? 0 : 1;
}

if (import.meta.main) {
  process.exit(main(process.argv.slice(2)));
}
