// Browser harness for proof scenarios: serves the demo app's production build
// in the local workerd preview and drives it with Playwright Chromium.
//
//   const demo = await openDemo(ctx);      // build (or reuse), serve, launch
//   await demo.page.goto(demo.url('/'));
//   ...
//   return [...assertions, await demo.axe('list page'), demo.noErrors(), ...(await demo.finish())];
//
// Every scenario gets a new browser context (empty localStorage), a fixed
// viewport, a video (video.webm) and a Playwright trace (trace.zip) in its
// outDir. finish() closes the context and returns assertions on the
// artifacts; teardown registered with onCleanup closes whatever is still
// open and stops the server by its process group id. Plain Node 26 type
// stripping: no enums, no namespaces, no path aliases.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync,
  existsSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { type Assertion, type ScenarioContext, check } from './lib.ts';
import { describeNetwork, guardNetwork, isCancelledTile, type NetworkLog } from './network.ts';

export const ROOT = resolve(import.meta.dirname, '..');
export const DEMO_DIR = join(ROOT, 'apps/demo');
const BUILD_OUTPUT = join(DEMO_DIR, '.cloudflare/output/v1');
const BUILD_STAMP = join(DEMO_DIR, '.cloudflare/proof-build-stamp.txt');
/** Inputs of the demo build; a change to any of them triggers a rebuild. */
const BUILD_INPUTS = ['apps/demo', 'packages', 'package.json', 'pnpm-lock.yaml'];

export const VIEWPORT = { width: 1100, height: 900 } as const;
/** Same aspect ratio as the viewport; small enough to keep videos well under the limit. */
const VIDEO_SIZE = { width: 880, height: 720 } as const;
export const MAX_ARTIFACT_BYTES = 25 * 1024 * 1024;

/** WCAG 2.0, 2.1 and 2.2 A and AA rules, as in the package browser tests. */
export const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] as const;

const SERVER_START_MS = 60_000;
const SERVER_STOP_MS = 5_000;

/** Hash of every tracked or untracked (not ignored) build input, path and content. */
export function buildInputsHash(): string {
  const listed = spawnSync(
    'git',
    ['ls-files', '-z', '-co', '--exclude-standard', '--', ...BUILD_INPUTS],
    { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  if (listed.status !== 0) throw new Error(`git ls-files failed: ${listed.stderr}`);
  const hash = createHash('sha256');
  for (const path of listed.stdout.split('\0').filter(Boolean).toSorted()) {
    const file = join(ROOT, path);
    if (!existsSync(file)) continue;
    hash.update(`${path}\0`);
    hash.update(readFileSync(file));
    hash.update('\0');
  }
  return hash.digest('hex');
}

/**
 * Builds the demo unless the build output matches the current inputs.
 * Returns how the build was obtained, for the assertion detail.
 */
export function ensureDemoBuild(logPath?: string): { built: boolean; ms: number } {
  const t0 = performance.now();
  const stamp = existsSync(BUILD_STAMP) ? readFileSync(BUILD_STAMP, 'utf8').trim() : '';
  if (existsSync(join(BUILD_OUTPUT, 'config.json')) && stamp === buildInputsHash()) {
    return { built: false, ms: Math.round(performance.now() - t0) };
  }
  const log = logPath === undefined ? 'inherit' : openSync(logPath, 'w');
  try {
    const result = spawnSync(join(DEMO_DIR, 'node_modules/.bin/vite'), ['build'], {
      cwd: DEMO_DIR,
      stdio: ['ignore', log, log],
      timeout: 180_000,
    });
    if (result.status !== 0) {
      throw new Error(`demo build failed (exit ${String(result.status)}); see the build log`);
    }
  } finally {
    if (typeof log === 'number') closeSync(log);
  }
  // Hashed after the build: the build regenerates src/routeTree.gen.ts.
  writeFileSync(BUILD_STAMP, `${buildInputsHash()}\n`);
  return { built: true, ms: Math.round(performance.now() - t0) };
}

export async function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      server.close(() => resolvePort(port));
    });
  });
}

function exited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null;
}

async function waitForExit(child: ChildProcess, ms: number): Promise<boolean> {
  if (exited(child)) return true;
  return new Promise((done) => {
    const timer = setTimeout(() => done(false), ms);
    child.once('exit', () => {
      clearTimeout(timer);
      done(true);
    });
  });
}

/** Stops the server and its workerd child: SIGTERM to the process group, SIGKILL after a grace period. */
async function stopServer(child: ChildProcess): Promise<void> {
  const pid = child.pid;
  if (pid === undefined || exited(child)) return;
  const signalGroup = (signal: NodeJS.Signals): void => {
    try {
      process.kill(-pid, signal);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
    }
  };
  signalGroup('SIGTERM');
  if (!(await waitForExit(child, SERVER_STOP_MS))) {
    signalGroup('SIGKILL');
    await waitForExit(child, SERVER_STOP_MS);
  }
  // workerd may outlive the parent for a moment; make sure the group is gone.
  signalGroup('SIGKILL');
}

export interface PreviewServer {
  readonly baseUrl: string;
  readonly pid: number;
  readonly stop: () => Promise<void>;
}

/**
 * Serves the demo build with `vite preview` (workerd through the Cloudflare
 * Vite plugin) on a free port. Returns the base URL once `/` answers 200.
 * Callers must call `stop()` in a `finally` block.
 */
export async function startPreviewServer(logPath: string): Promise<PreviewServer> {
  const port = await freePort();
  const log = openSync(logPath, 'w');
  const child = spawn(
    join(DEMO_DIR, 'node_modules/.bin/vite'),
    ['preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    // Own process group, so teardown reaches workerd too.
    { cwd: DEMO_DIR, stdio: ['ignore', log, log], detached: true },
  );
  closeSync(log);
  const stop = () => stopServer(child);
  const pid = child.pid;
  if (pid === undefined) {
    await stop();
    throw new Error('demo server did not start');
  }

  const baseUrl = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + SERVER_START_MS;
  try {
    for (;;) {
      if (exited(child)) {
        throw new Error(`demo server exited early (${String(child.exitCode)}); see server.log`);
      }
      try {
        const response = await fetch(`${baseUrl}/`, { signal: AbortSignal.timeout(2_000) });
        if (response.ok) return { baseUrl, pid, stop };
      } catch {
        // not listening yet
      }
      if (Date.now() > deadline) throw new Error('demo server not ready after 60 s');
      await new Promise((r) => setTimeout(r, 250));
    }
  } catch (error) {
    await stop();
    throw error;
  }
}

/**
 * Serves the demo build with `vite preview` (workerd through the Cloudflare
 * Vite plugin) on a free port and registers teardown on `ctx`.
 */
export async function startDemoServer(
  ctx: ScenarioContext,
): Promise<{ baseUrl: string; pid: number }> {
  const server = await startPreviewServer(join(ctx.outDir, 'server.log'));
  ctx.onCleanup(server.stop);
  return { baseUrl: server.baseUrl, pid: server.pid };
}

export interface DemoSession {
  page: Page;
  context: BrowserContext;
  browser: Browser;
  /** Absolute URL of a demo path. */
  url: (path: string) => string;
  /** Console errors, page errors, failed requests and blocked requests to other hosts so far. */
  errors: string[];
  /** Requests that left the demo's own host: stubbed tiles and geocoder, blocked others. */
  network: NetworkLog;
  /** One assertion: axe finds no WCAG A/AA violation in the page now. */
  axe: (label: string) => Promise<Assertion>;
  /** One assertion: no console error, page error, failed request or request to another host so far. */
  noErrors: () => Assertion;
  /** One assertion: no drag in the current page (pointer move with a button held, drag and drop). */
  noDrags: () => Promise<Assertion>;
  /** One assertion: no mouse, pointer, touch or wheel input in the current page. */
  noMouse: () => Promise<Assertion>;
  /** How the demo was built and served (for assertion details). */
  setup: Assertion;
  /** Stops tracing, closes the context, saves video and trace; asserts on them. */
  finish: () => Promise<Assertion[]>;
}

/** Builds (or reuses) and serves the demo, then opens a recorded browser context. */
export interface DemoOptions {
  /**
   * Leave dialogs (confirm, beforeunload) to the scenario. By default a
   * dialog is dismissed and counted as an error.
   */
  handleDialogs?: boolean;
}

export async function openDemo(
  ctx: ScenarioContext,
  options: DemoOptions = {},
): Promise<DemoSession> {
  const build = ensureDemoBuild(join(ctx.outDir, 'build.log'));
  const server = await startDemoServer(ctx);

  const browser = await chromium.launch({ headless: true });
  ctx.onCleanup(() => browser.close());
  const context = await browser.newContext({
    viewport: VIEWPORT,
    deviceScaleFactor: 1,
    locale: 'en-GB',
    timezoneId: 'Europe/Brussels',
    reducedMotion: 'reduce',
    recordVideo: { dir: join(ctx.outDir, 'video'), size: VIDEO_SIZE },
  });
  await context.tracing.start({ screenshots: true, snapshots: true, sources: false });
  // Counts events that would mean a drag: a pointer move with a button held, or HTML drag and drop.
  await context.addInitScript(() => {
    type Listen = (
      type: string,
      listener: (event: { buttons?: number }) => void,
      capture: boolean,
    ) => void;
    const w = globalThis as unknown as {
      __proofDrags: number;
      document: { addEventListener: Listen };
    };
    w.__proofDrags = 0;
    const onMove = (event: { buttons?: number }) => {
      if ((event.buttons ?? 0) !== 0) w.__proofDrags += 1;
    };
    w.document.addEventListener('pointermove', onMove, true);
    w.document.addEventListener('mousemove', onMove, true);
    w.document.addEventListener('dragstart', () => (w.__proofDrags += 1), true);
    // Counts mouse, pointer, touch and wheel input; a click from the keyboard
    // (Enter or Space on a button) has detail 0 and is not counted.
    const m = globalThis as unknown as { __proofMouse: Record<string, number> };
    m.__proofMouse = {};
    const onInput = (event: { type: string; isTrusted: boolean; detail?: number }) => {
      if (!event.isTrusted || (event.type === 'click' && (event.detail ?? 0) === 0)) return;
      m.__proofMouse[event.type] = (m.__proofMouse[event.type] ?? 0) + 1;
    };
    for (const type of [
      'pointerdown',
      'pointerup',
      'pointermove',
      'mousedown',
      'mouseup',
      'mousemove',
      'click',
      'dblclick',
      'contextmenu',
      'wheel',
      'touchstart',
    ]) {
      w.document.addEventListener(type, onInput as never, true);
    }
  });
  const errors: string[] = [];
  // Only the demo's own host; the aerial tiles and the geocoder get stub answers.
  const ownOrigin = new URL(server.baseUrl).origin;
  const network = await guardNetwork(context, ownOrigin, errors);
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);

  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => errors.push(`page error: ${error.message}`));
  page.on('requestfailed', (request) => {
    const errorText = request.failure()?.errorText ?? '';
    if (isCancelledTile(request.url(), errorText, ownOrigin)) network.tilesCancelled += 1;
    else errors.push(`request failed: ${request.url()} ${errorText}`);
  });
  if (options.handleDialogs !== true) {
    page.on('dialog', (dialog) => {
      errors.push(`unexpected dialog: ${dialog.type()} ${dialog.message()}`);
      void dialog.dismiss();
    });
  }

  const axeSource = createRequire(join(DEMO_DIR, 'package.json')).resolve('axe-core/axe.min.js');
  const tracePath = join(ctx.outDir, 'trace.zip');
  const videoPath = join(ctx.outDir, 'video.webm');
  let finished = false;

  const close = async (failed: boolean): Promise<void> => {
    if (finished) return;
    finished = true;
    // A scenario that threw never reached finish(): keep its last screen.
    if (failed) await page.screenshot({ path: join(ctx.outDir, 'failure.png') }).catch(() => {});
    const video = page.video();
    await context.tracing.stop({ path: tracePath });
    await context.close();
    if (video !== null) renameSync(await video.path(), videoPath);
    rmSync(join(ctx.outDir, 'video'), { recursive: true, force: true });
  };
  ctx.onCleanup(() => close(true));

  return {
    page,
    context,
    browser,
    url: (path) => new URL(path, server.baseUrl).href,
    errors,
    network,
    setup: check(
      'demo build served in workerd',
      true,
      `${build.built ? `built in ${build.ms} ms` : 'reused build'}; vite preview on a free port; Chromium ${browser.version()}, ${VIEWPORT.width}x${VIEWPORT.height}`,
    ),
    axe: async (label) => {
      const loaded = await page.evaluate(() => 'axe' in globalThis);
      if (!loaded) await page.addScriptTag({ path: axeSource });
      const result = await page.evaluate(
        async (tags) => {
          const axe = (globalThis as unknown as { axe: AxeApi }).axe;
          const run = await axe.run((globalThis as unknown as { document: unknown }).document, {
            runOnly: { type: 'tag', values: tags },
            resultTypes: ['violations'],
          });
          return {
            version: axe.version,
            violations: run.violations.map(
              (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`,
            ),
            passes: run.passes.length,
          };
        },
        AXE_TAGS as unknown as string[],
      );
      return check(
        `axe: no WCAG A/AA violations (${label})`,
        result.violations.length === 0,
        result.violations.length === 0
          ? `axe-core ${result.version}: 0 violations, ${result.passes} rules passed`
          : result.violations.join('; '),
      );
    },
    noErrors: () =>
      check(
        'no console errors, page errors, failed requests or requests to other hosts',
        errors.length === 0,
        `${errors.length === 0 ? 'none' : errors.slice(0, 10).join('; ')}. Network: ${describeNetwork(network)}`,
      ),
    noDrags: async () => {
      const drags = await page.evaluate(
        () => (globalThis as unknown as { __proofDrags: number }).__proofDrags,
      );
      return check(
        'no drag events',
        drags === 0,
        `${drags} pointer moves with a button held or drag starts since the last page load`,
      );
    },
    noMouse: async () => {
      const counts = await page.evaluate(
        () => (globalThis as unknown as { __proofMouse: Record<string, number> }).__proofMouse,
      );
      const seen = Object.entries(counts).map(([type, n]) => `${type} ${n}`);
      return check(
        'no mouse, pointer, touch or wheel input',
        seen.length === 0,
        seen.length === 0 ? 'none since the last page load' : seen.join(', '),
      );
    },
    finish: async () => {
      await close(false);
      return [artifact('video.webm', videoPath), artifact('trace.zip', tracePath)];
    },
  };
}

/** Minimal shape of the injected axe-core global used in page.evaluate. */
interface AxeApi {
  version: string;
  run: (
    context: unknown,
    options: { runOnly: { type: 'tag'; values: string[] }; resultTypes: string[] },
  ) => Promise<{
    violations: { id: string; nodes: { target: string[] }[] }[];
    passes: unknown[];
  }>;
}

function artifact(name: string, path: string): Assertion {
  if (!existsSync(path)) return check(`${name} recorded`, false, 'missing');
  const bytes = statSync(path).size;
  const mib = (bytes / 1024 / 1024).toFixed(2);
  return check(
    `${name} recorded, under 25 MiB`,
    bytes > 0 && bytes < MAX_ARTIFACT_BYTES,
    `${mib} MiB`,
  );
}

/** Polls `read` until `accept` holds; throws with the last value after `ms`. */
export async function until<T>(
  read: () => Promise<T>,
  accept: (value: T) => boolean,
  what: string,
  ms = 10_000,
): Promise<T> {
  const deadline = Date.now() + ms;
  let last = await read();
  while (!accept(last)) {
    if (Date.now() > deadline)
      throw new Error(`timed out waiting for ${what}; last: ${String(last)}`);
    await new Promise((r) => setTimeout(r, 50));
    last = await read();
  }
  return last;
}

// `node proof/browser.ts build`: build the demo ahead of the scenarios (CI),
// so they reuse it.
if (import.meta.main) {
  if (process.argv[2] !== 'build') {
    console.error('usage: node proof/browser.ts build');
    process.exit(2);
  }
  const { built, ms } = ensureDemoBuild();
  console.log(built ? `demo built in ${ms} ms` : 'demo build is up to date');
}
