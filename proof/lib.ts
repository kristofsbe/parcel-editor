// Shared types and pure helpers for the proof runner and its scenarios.
// Plain Node 26 type stripping: no enums, no namespaces, no path aliases.

export interface Assertion {
  name: string;
  pass: boolean;
  detail: string;
}

export type Cleanup = () => void | Promise<void>;

export interface ScenarioContext {
  /** Seed for every random choice the scenario makes. */
  seed: number;
  /** Absolute path of proof/out/<sha>/<scenario>/<seed>/ for artifacts. */
  outDir: string;
  /**
   * Registers a teardown step. Steps run in reverse order after the scenario
   * settles; a step that throws fails the scenario.
   */
  onCleanup: (cleanup: Cleanup) => void;
}

export type Scenario = (context: ScenarioContext) => Promise<Assertion[]>;

export interface Summary {
  sha: string;
  dirty: boolean;
  scenario: string;
  seed: number;
  /** Random id of this run; the runner rejects a summary from another run. */
  runId: string;
  /** True only when the scenario settled and its cleanups ran. */
  completed: boolean;
  startedAt: string;
  finishedAt: string;
  timings: { loadMs: number; runMs: number; totalMs: number };
  versions: { node: string; vitePlus: string };
  assertions: Assertion[];
  pass: boolean;
}

export type ParsedArgs =
  | { ok: true; scenarios: string[]; seed: number | undefined }
  | { ok: false; error: string };

export const USAGE = 'usage: vp run proof <scenario...|all> [--seed N]';

const MAX_SEED = 2 ** 32 - 1;

export function parseSeed(text: string): number | undefined {
  if (!/^\d+$/.test(text)) return undefined;
  const value = Number(text);
  return Number.isSafeInteger(value) && value <= MAX_SEED ? value : undefined;
}

export const SCENARIO_NAME = /^[a-z0-9][a-z0-9-]*$/;

export function parseArgs(argv: readonly string[]): ParsedArgs {
  const scenarios: string[] = [];
  let seed: number | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? '';
    if (arg === '--seed' || arg.startsWith('--seed=')) {
      const text = arg === '--seed' ? argv[++i] : arg.slice('--seed='.length);
      const value = text === undefined ? undefined : parseSeed(text);
      if (value === undefined) {
        return { ok: false, error: `--seed needs an integer from 0 to ${MAX_SEED}` };
      }
      seed = value;
    } else if (arg.startsWith('-')) {
      return { ok: false, error: `unknown option ${arg}` };
    } else if (!SCENARIO_NAME.test(arg)) {
      return { ok: false, error: `invalid scenario name ${arg}` };
    } else if (scenarios.includes(arg)) {
      return { ok: false, error: `duplicate scenario ${arg}` };
    } else {
      scenarios.push(arg);
    }
  }
  if (scenarios.length === 0) return { ok: false, error: 'missing scenario name' };
  if (scenarios.includes('all') && scenarios.length > 1) {
    return { ok: false, error: '"all" cannot be combined with other scenarios' };
  }
  return { ok: true, scenarios, seed };
}

/** mulberry32: small, fast, seedable PRNG returning floats in [0, 1). */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function check(name: string, pass: boolean, detail: string): Assertion {
  return { name, pass, detail };
}
