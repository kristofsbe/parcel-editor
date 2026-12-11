// Runs a report-only Bombadil campaign against the built demo app.
//
//   node scripts/bombadil.ts [--time-limit 120s] [--out reports/bombadil]
//
// Starts the demo's production preview server (workerd), runs Bombadil via
// `vp dlx @antithesishq/bombadil@0.8.1` against `/edit/sample` using
// Playwright's full Chromium binary, writes a compact `summary.json` and
// capped `bombadil.log` to `--out`, and removes the temporary trace file.
//
// Report-only: exits 0 on Bombadil exit 0 (clean) or 2 (violations reported).
// Exits non-zero only if the harness itself fails to run.
import { spawn } from 'node:child_process';
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { ensureDemoBuild, ROOT, startPreviewServer } from '../proof/browser.ts';

export const BOMBADIL_VERSION = '0.8.1';
const DEFAULT_TIME_LIMIT = '120s';
const DEFAULT_OUT = 'reports/bombadil';
const DEFAULT_PATH = '/edit/sample';
const SPEC_REL_PATH = 'proof/bombadil/demo-spec.js';
const SPEC_PATH = join(ROOT, SPEC_REL_PATH);
// Tall viewport keeps the parcel table and split/divide panels visible below
// the MapLibre canvas (which captures wheel events over its centre).
const VIEWPORT_WIDTH = '1280';
const VIEWPORT_HEIGHT = '1400';

const DURATION_RE = /^\d+[smhd]$/;
const MAX_LOG_BYTES = 192 * 1024;
const HEAD_LOG_BYTES = 48 * 1024;
const TAIL_LOG_BYTES = 128 * 1024;
const MAX_SNIPPET_LINES = 30;
const MAX_SNIPPET_CHARS = 4_000;

export interface BombadilOptions {
  readonly timeLimit: string;
  readonly outDir: string;
  readonly path: string;
}

export interface ParsedBombadilLog {
  readonly actionCount: number;
  readonly violationCount: number;
  readonly violatedProperties: string[];
  readonly logSnippet: string;
}

export interface BombadilSummary {
  readonly tool: '@antithesishq/bombadil';
  readonly toolVersion: string;
  readonly status: 'pass' | 'violations-reported' | 'error';
  readonly exitCode: number;
  readonly timeLimit: string;
  readonly durationMs: number;
  readonly url: string;
  readonly spec: string;
  readonly browser: string;
  readonly actionCount: number;
  readonly violationCount: number;
  readonly violatedProperties: readonly string[];
  readonly logSnippet: string;
}

export function parseArgs(
  argv: readonly string[],
): { ok: true; options: BombadilOptions } | { ok: false; error: string } {
  let timeLimit = DEFAULT_TIME_LIMIT;
  let outDir = DEFAULT_OUT;
  let path = DEFAULT_PATH;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === '--time-limit') {
      if (next === undefined || !DURATION_RE.test(next)) {
        return { ok: false, error: `invalid --time-limit value: ${String(next)}` };
      }
      timeLimit = next;
      i += 1;
    } else if (arg === '--out') {
      if (next === undefined || next === '') {
        return { ok: false, error: 'missing value for --out' };
      }
      outDir = next;
      i += 1;
    } else if (arg === '--path') {
      if (next === undefined || !next.startsWith('/')) {
        return { ok: false, error: `invalid --path value: ${String(next)}` };
      }
      path = next;
      i += 1;
    } else {
      return { ok: false, error: `unknown argument: ${String(arg)}` };
    }
  }
  return { ok: true, options: { timeLimit, outDir: resolve(ROOT, outDir), path } };
}

export function parseBombadilLog(raw: string): ParsedBombadilLog {
  const lines = raw.split(/\r?\n/);
  let actionCount = 0;
  let reportedViolations: number | undefined;
  let blockViolations = 0;
  const violated = new Set<string>();

  for (const line of lines) {
    if (/^\d{2}:\d{2}\.\d{3}\s+\S/.test(line)) {
      actionCount += 1;
    }
    const propMatch = /^([A-Za-z0-9_.-]+)\s+was violated:/.exec(line);
    if (propMatch?.[1] !== undefined) {
      violated.add(propMatch[1]);
      blockViolations += 1;
    }
    const summaryMatch = /finding (\d+) violations?!/.exec(line);
    if (summaryMatch?.[1] !== undefined) {
      reportedViolations = Number(summaryMatch[1]);
    }
  }

  const nonEmpty = lines.filter((l) => l.trim() !== '');
  const snippetRaw = nonEmpty.slice(-MAX_SNIPPET_LINES).join('\n');
  const logSnippet =
    snippetRaw.length > MAX_SNIPPET_CHARS
      ? `…\n${snippetRaw.slice(-MAX_SNIPPET_CHARS)}`
      : snippetRaw;

  return {
    actionCount,
    violationCount: reportedViolations ?? blockViolations,
    violatedProperties: [...violated].toSorted(),
    logSnippet,
  };
}

export function capLogText(raw: string): string {
  const bytes = Buffer.byteLength(raw, 'utf8');
  if (bytes <= MAX_LOG_BYTES) return raw;
  const buf = Buffer.from(raw, 'utf8');
  const head = buf.subarray(0, HEAD_LOG_BYTES).toString('utf8');
  const tail = buf.subarray(bytes - TAIL_LOG_BYTES).toString('utf8');
  const omitted = bytes - HEAD_LOG_BYTES - TAIL_LOG_BYTES;
  return `${head}\n\n... [${omitted} bytes omitted to keep report compact] ...\n\n${tail}`;
}

export function formatStepSummary(summary: BombadilSummary): string {
  const lines = [
    '## Bombadil campaign (report-only)',
    '',
    `- Status: \`${summary.status}\` (exit ${summary.exitCode})`,
    `- Tool: \`${summary.tool}@${summary.toolVersion}\``,
    `- Time limit: \`${summary.timeLimit}\` (elapsed ${(summary.durationMs / 1000).toFixed(1)} s)`,
    `- Target: \`${summary.url}\` with \`${summary.spec}\``,
    `- Actions observed: ${summary.actionCount}`,
    `- Violations reported: ${summary.violationCount}`,
  ];
  if (summary.violatedProperties.length > 0) {
    lines.push(
      `- Properties violated: ${summary.violatedProperties.map((p) => `\`${p}\``).join(', ')}`,
    );
  }
  lines.push('');
  return `${lines.join('\n')}\n`;
}

function resolveChrome(): string {
  const envChrome = process.env['CHROME'];
  if (envChrome !== undefined && envChrome !== '' && existsSync(envChrome)) {
    return envChrome;
  }
  const playwrightChrome = chromium.executablePath();
  if (existsSync(playwrightChrome)) {
    return playwrightChrome;
  }
  throw new Error(
    `Playwright full Chromium not found at ${playwrightChrome}. Run: vp exec playwright install --with-deps chromium`,
  );
}

/**
 * On headless Linux (ubuntu-latest has no GPU), Bombadil's full Chrome launch
 * needs SwiftShader flags so MapLibre WebGL2 initializes without throwing
 * GPUInitializationError.
 */
function prepareChrome(chrome: string, tmpDir: string): string {
  if (process.platform !== 'linux') return chrome;
  const wrapper = join(tmpDir, 'chrome-swiftshader.sh');
  const quoted = `'${chrome.replaceAll("'", "'\\''")}'`;
  writeFileSync(
    wrapper,
    `#!/bin/sh\nexec ${quoted} --use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader "$@"\n`,
  );
  chmodSync(wrapper, 0o755);
  return wrapper;
}

async function runBombadilProcess(input: {
  chrome: string;
  timeLimit: string;
  tracePath: string;
  url: string;
  specPath: string;
}): Promise<{ exitCode: number; output: string }> {
  const args = [
    'dlx',
    '-s',
    `@antithesishq/bombadil@${BOMBADIL_VERSION}`,
    'browser',
    'test',
    '--headless',
    '--chrome-variant',
    'full',
    '--width',
    VIEWPORT_WIDTH,
    '--height',
    VIEWPORT_HEIGHT,
    '--time-limit',
    input.timeLimit,
    '--output-path',
    input.tracePath,
  ];
  if (process.platform === 'linux') {
    args.push('--no-sandbox');
  }
  args.push(input.url, input.specPath);

  return new Promise((resolveRun, rejectRun) => {
    const child = spawn('vp', args, {
      cwd: ROOT,
      env: { ...process.env, CHROME: input.chrome },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const chunks: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.on('error', rejectRun);
    child.on('close', (code, signal) => {
      const output = Buffer.concat(chunks).toString('utf8');
      if (code === null) {
        resolveRun({
          exitCode: 1,
          output: `${output}\n[bombadil terminated by signal ${String(signal)}]\n`,
        });
        return;
      }
      resolveRun({ exitCode: code, output });
    });
  });
}

async function main(): Promise<number> {
  const parsed = parseArgs(process.argv.slice(2));
  if (!parsed.ok) {
    console.error(
      `${parsed.error}\nusage: node scripts/bombadil.ts [--time-limit 120s] [--out reports/bombadil] [--path /edit/sample]`,
    );
    return 2;
  }
  const { timeLimit, outDir, path } = parsed.options;
  if (!existsSync(SPEC_PATH)) {
    console.error(`bombadil: spec not found at ${SPEC_PATH}`);
    return 1;
  }
  const chrome = resolveChrome();
  mkdirSync(outDir, { recursive: true });
  const tmpDir = mkdtempSync(join(tmpdir(), 'bombadil-run-'));
  const tracePath = join(tmpDir, 'trace.bin');
  let stopServer: (() => Promise<void>) | undefined;

  try {
    ensureDemoBuild(join(tmpDir, 'build.log'));
    const server = await startPreviewServer(join(tmpDir, 'server.log'));
    stopServer = server.stop;
    const url = new URL(path, server.baseUrl).href;

    const chromeBin = prepareChrome(chrome, tmpDir);
    const t0 = performance.now();
    const run = await runBombadilProcess({
      chrome: chromeBin,
      timeLimit,
      tracePath,
      url,
      specPath: SPEC_REL_PATH,
    });
    const durationMs = Math.round(performance.now() - t0);
    const stats = parseBombadilLog(run.output);
    const status: BombadilSummary['status'] =
      run.exitCode === 0 ? 'pass' : run.exitCode === 2 ? 'violations-reported' : 'error';

    const summary: BombadilSummary = {
      tool: '@antithesishq/bombadil',
      toolVersion: BOMBADIL_VERSION,
      status,
      exitCode: run.exitCode,
      timeLimit,
      durationMs,
      url,
      spec: 'proof/bombadil/demo-spec.js',
      browser: chrome,
      actionCount: stats.actionCount,
      violationCount: stats.violationCount,
      violatedProperties: stats.violatedProperties,
      logSnippet: stats.logSnippet,
    };

    writeFileSync(join(outDir, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
    writeFileSync(join(outDir, 'bombadil.log'), capLogText(run.output));

    const stepSummary = process.env['GITHUB_STEP_SUMMARY'];
    if (stepSummary !== undefined && stepSummary !== '') {
      appendFileSync(stepSummary, formatStepSummary(summary));
    }

    console.log(
      `bombadil: ${summary.status} (exit ${summary.exitCode}, ${summary.actionCount} actions, ${summary.violationCount} violations, ${(durationMs / 1000).toFixed(1)} s)`,
    );
    if (summary.violatedProperties.length > 0) {
      console.log(`bombadil: violated properties: ${summary.violatedProperties.join(', ')}`);
    }

    // Report-only: exit 0 on clean run (0) or reported violations (2).
    return run.exitCode === 0 || run.exitCode === 2 ? 0 : 1;
  } finally {
    if (stopServer !== undefined) await stopServer();
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  process.exit(await main());
}
