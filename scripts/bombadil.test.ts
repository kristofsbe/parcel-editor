import { describe, expect, it } from 'vite-plus/test';
import {
  capLogText,
  formatStepSummary,
  parseArgs,
  parseBombadilLog,
  type BombadilSummary,
} from './bombadil.ts';

describe('scripts/bombadil helpers', () => {
  it('parses default and overridden CLI arguments', () => {
    const def = parseArgs([]);
    expect(def.ok).toBe(true);
    if (def.ok) {
      expect(def.options.timeLimit).toBe('120s');
      expect(def.options.path).toBe('/edit/sample');
      expect(def.options.outDir.endsWith('/reports/bombadil')).toBe(true);
    }

    const custom = parseArgs(['--time-limit', '20s', '--out', '/tmp/b-out', '--path', '/']);
    expect(custom).toEqual({
      ok: true,
      options: { timeLimit: '20s', outDir: '/tmp/b-out', path: '/' },
    });
  });

  it('rejects bad arguments', () => {
    expect(parseArgs(['--time-limit', 'soon']).ok).toBe(false);
    expect(parseArgs(['--out']).ok).toBe(false);
    expect(parseArgs(['--path', 'edit/sample']).ok).toBe(false);
    expect(parseArgs(['--unknown']).ok).toBe(false);
  });

  it('extracts action counts, violations and violated property names from logs', () => {
    const log = [
      '00:00.000 Clicking <button> (x: 10.0, y: 20.0, content: "Save")',
      '00:00.050 Typing "hello"',
      '',
      'main_stays_rendered was violated:',
      '',
      'as of 00:00.000, ...',
      '00:00.120 Reloading page',
      '',
      'no_duplicate_editor_ids was violated:',
      '',
      'Test finished after time limit, finding 2 violations!',
    ].join('\n');
    const parsed = parseBombadilLog(log);
    expect(parsed.actionCount).toBe(3);
    expect(parsed.violationCount).toBe(2);
    expect(parsed.violatedProperties).toEqual(['main_stays_rendered', 'no_duplicate_editor_ids']);
    expect(parsed.logSnippet).toContain('finding 2 violations!');
  });

  it('caps large logs well under 1 MiB while preserving head and tail', () => {
    const small = 'short log\n';
    expect(capLogText(small)).toBe(small);

    const big = `${'A'.repeat(100_000)}\n${'B'.repeat(200_000)}\nEND_MARKER\n`;
    const capped = capLogText(big);
    expect(Buffer.byteLength(capped, 'utf8')).toBeLessThan(256 * 1024);
    expect(capped.startsWith('AAAA')).toBe(true);
    expect(capped.endsWith('END_MARKER\n')).toBe(true);
    expect(capped).toContain('bytes omitted to keep report compact');
  });

  it('formats a readable markdown step summary', () => {
    const summary: BombadilSummary = {
      tool: '@antithesishq/bombadil',
      toolVersion: '0.8.1',
      status: 'pass',
      exitCode: 0,
      timeLimit: '180s',
      durationMs: 180_500,
      url: 'http://127.0.0.1:12345/edit/sample',
      spec: 'proof/bombadil/demo-spec.js',
      browser: '/path/to/chrome',
      actionCount: 1200,
      violationCount: 0,
      violatedProperties: [],
      logSnippet: 'Test finished after time limit!',
    };
    const md = formatStepSummary(summary);
    expect(md).toContain('## Bombadil campaign (report-only)');
    expect(md).toContain('`pass` (exit 0)');
    expect(md).toContain('Actions observed: 1200');
    expect(md).toContain('Violations reported: 0');
  });
});
