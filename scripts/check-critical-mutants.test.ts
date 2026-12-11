import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vite-plus/test';
import {
  checkReport,
  enclosingFunction,
  mutationScore,
  renderSummary,
  sourceText,
  type CriticalMutant,
  type Report,
  type ReportMutant,
  type Thresholds,
} from './check-critical-mutants.ts';

const SOURCE = [
  "import { x } from './x.ts';", // 1
  'const LIMIT = 2 ** 26;', // 2
  '', // 3
  'export function orient(a: number, b: number): number {', // 4
  '  const f = (v: number) => v > 0;', // 5
  '  return a * b < 0 ? -1 : 1;', // 6
  '}', // 7
  '', // 8
  'function area2(n: number): bigint {', // 9
  '  return BigInt(n) * 2n;', // 10
  '}', // 11
].join('\n');

let nextId = 0;
function mutant(
  mutatorName: string,
  line: number,
  startColumn: number,
  endColumn: number,
  replacement: string,
  status: string,
): ReportMutant {
  nextId++;
  return {
    id: String(nextId),
    mutatorName,
    replacement,
    location: { start: { line, column: startColumn }, end: { line, column: endColumn } },
    status,
  };
}

// Line 6: `a * b < 0` spans columns 10-19; line 10: `BigInt(n) * 2n` spans 10-24.
const report = (statusLt: string, statusArith = 'Killed'): Report => ({
  files: {
    'src/geom.ts': {
      source: SOURCE,
      mutants: [
        mutant('EqualityOperator', 6, 10, 19, 'a * b <= 0', statusLt),
        mutant('ArithmeticOperator', 10, 10, 24, 'BigInt(n) / 2n', statusArith),
        mutant('ConditionalExpression', 5, 29, 34, 'true', 'Survived'),
        mutant('ArithmeticOperator', 2, 15, 22, '2 / 26', 'Ignored'),
        mutant('BlockStatement', 4, 54, 1, '{}', 'Timeout'),
      ],
    },
  },
});

const lt: CriticalMutant = {
  why: 'orientation boundary',
  file: 'src/geom.ts',
  function: 'orient',
  mutator: 'EqualityOperator',
  original: 'a * b < 0',
  replacement: 'a * b <= 0',
};
const doubling: CriticalMutant = {
  why: 'area doubling',
  file: 'src/geom.ts',
  function: 'area2',
  mutator: 'ArithmeticOperator',
  original: 'BigInt(n) * 2n',
  replacement: 'BigInt(n) / 2n',
};
const thresholds = (critical: CriticalMutant[], floor = 50): Thresholds => ({ floor, critical });

describe('enclosingFunction', () => {
  it('names the top-level declaration that starts last before the line', () => {
    expect(enclosingFunction(SOURCE, 2)).toBe('LIMIT');
    expect(enclosingFunction(SOURCE, 5)).toBe('orient'); // nested arrow belongs to orient
    expect(enclosingFunction(SOURCE, 6)).toBe('orient');
    expect(enclosingFunction(SOURCE, 10)).toBe('area2');
    expect(enclosingFunction(SOURCE, 1)).toBe('');
  });
});

describe('sourceText', () => {
  it('reads the text between 1-based positions, end exclusive, across lines', () => {
    expect(sourceText(SOURCE, { line: 6, column: 10 }, { line: 6, column: 19 })).toBe('a * b < 0');
    expect(sourceText(SOURCE, { line: 10, column: 10 }, { line: 10, column: 24 })).toBe(
      'BigInt(n) * 2n',
    );
    expect(sourceText(SOURCE, { line: 9, column: 35 }, { line: 11, column: 2 })).toBe(
      '{\n  return BigInt(n) * 2n;\n}',
    );
  });
});

describe('mutationScore', () => {
  it('counts Killed and Timeout as detected, Survived and NoCoverage as not, ignores the rest', () => {
    expect(
      mutationScore({
        Killed: 6,
        Timeout: 2,
        Survived: 1,
        NoCoverage: 1,
        Ignored: 9,
        RuntimeError: 3,
      }),
    ).toBe(80);
    expect(mutationScore({ Ignored: 4 })).toBe(100);
  });
});

describe('checkReport', () => {
  it('passes when every critical mutant is killed and the score is above the floor', () => {
    const r = checkReport(report('Killed'), thresholds([lt, doubling]));
    expect(r.failures).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.score).toBe(75); // 3 detected (2 Killed, 1 Timeout), 1 Survived; Ignored left out
    expect(r.rows.map((row) => row.statuses)).toEqual([['Killed'], ['Killed']]);
  });

  it('fails when a critical mutant survived', () => {
    const r = checkReport(report('Survived'), thresholds([lt, doubling], 0));
    expect(r.ok).toBe(false);
    expect(r.failures).toEqual([
      'critical mutant not killed (Survived): src/geom.ts orient: EqualityOperator `a * b < 0` -> `a * b <= 0`',
    ]);
  });

  it('fails when a critical mutant has no coverage or was ignored as static', () => {
    for (const status of ['NoCoverage', 'Ignored', 'RuntimeError']) {
      const r = checkReport(report(status), thresholds([lt], 0));
      expect(r.ok).toBe(false);
      expect(r.failures[0]).toContain(`not killed (${status})`);
    }
  });

  it('counts a timeout as killed', () => {
    expect(checkReport(report('Timeout'), thresholds([lt])).ok).toBe(true);
  });

  it('fails on a stale entry that matches no mutant', () => {
    for (const stale of [
      { ...lt, function: 'orientRenamed' },
      { ...lt, original: 'a * b > 0' },
      { ...lt, replacement: 'a * b >= 0' },
      { ...lt, mutator: 'ConditionalExpression' },
      { ...lt, file: 'src/other.ts' },
    ]) {
      const r = checkReport(report('Killed'), thresholds([stale]));
      expect(r.ok).toBe(false);
      expect(r.failures[0]).toMatch(/^stale critical mutant \(matches nothing\)/);
      expect(r.rows[0]?.statuses).toEqual([]);
    }
  });

  it('ignores whitespace differences in the original and replacement text', () => {
    const r = checkReport(report('Killed'), thresholds([{ ...lt, original: 'a  *  b\n< 0' }]));
    expect(r.ok).toBe(true);
  });

  it('requires every mutant an entry matches to be killed', () => {
    const twice: Report = {
      files: {
        'src/geom.ts': {
          source: SOURCE,
          mutants: [
            mutant('EqualityOperator', 6, 10, 19, 'a * b <= 0', 'Killed'),
            mutant('EqualityOperator', 6, 10, 19, 'a * b <= 0', 'Survived'),
          ],
        },
      },
    };
    const r = checkReport(twice, thresholds([lt], 0));
    expect(r.ok).toBe(false);
    expect(r.rows[0]?.statuses).toEqual(['Killed', 'Survived']);
  });

  it('fails when the score is below the floor, even with all critical mutants killed', () => {
    const r = checkReport(report('Killed'), thresholds([lt], 75.5));
    expect(r.ok).toBe(false);
    expect(r.failures).toEqual(['mutation score 75.00% is below the floor 75.5%']);
  });
});

describe('renderSummary', () => {
  it('shows the score, the floor, critical mutants killed and a row per entry', () => {
    const md = renderSummary(
      checkReport(report('Survived'), thresholds([lt, doubling, { ...lt, function: 'gone' }])),
    );
    expect(md).toContain('- Mutation score: 50.00% (floor 50%)');
    expect(md).toContain('- Critical mutants killed: 1/3');
    expect(md).toContain('- Result: FAIL');
    expect(md).toContain('| SURVIVED | src/geom.ts | orient |');
    expect(md).toContain('| killed | src/geom.ts | area2 |');
    expect(md).toContain('| STALE | src/geom.ts | gone |');
  });
});

describe('command line', () => {
  const dir = mkdtempSync(join(tmpdir(), 'parcel-critical-mutants-'));
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  const script = resolve(import.meta.dirname, 'check-critical-mutants.ts');
  const run = (r: Report, t: Thresholds) => {
    writeFileSync(join(dir, 'report.json'), JSON.stringify(r));
    writeFileSync(join(dir, 'thresholds.json'), JSON.stringify(t));
    writeFileSync(join(dir, 'summary.md'), '');
    const env = { ...process.env };
    delete env['GITHUB_STEP_SUMMARY'];
    return spawnSync(
      process.execPath,
      [script, join(dir, 'report.json'), join(dir, 'thresholds.json'), join(dir, 'summary.md')],
      { encoding: 'utf8', env },
    );
  };

  it('exits 0 and writes the summary when the gate passes', () => {
    const p = run(report('Killed'), thresholds([lt, doubling]));
    expect(p.status).toBe(0);
    expect(readFileSync(join(dir, 'summary.md'), 'utf8')).toContain('Critical mutants killed: 2/2');
  });

  it('exits 1 when a critical mutant survived', () => {
    const p = run(report('Survived'), thresholds([lt]));
    expect(p.status).toBe(1);
    expect(p.stdout).toContain('critical mutant not killed');
  });

  it('exits 2 without arguments', () => {
    expect(spawnSync(process.execPath, [script], { encoding: 'utf8' }).status).toBe(2);
  });
});
