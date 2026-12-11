// Runs one scenario in its own process. Started by proof/runner.ts only.
//
// Writes summary.json with `completed: true` after the scenario has settled
// and every cleanup has run. If the process ends any other way (exit() mid
// scenario, a crash, a hang killed by the timeout), no summary is written
// and the parent fails the scenario.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { type Assertion, type Cleanup, type Summary, check } from './lib.ts';
import { type ChildJob, errorDetail, isAssertion } from './runner.ts';

const job = JSON.parse(process.argv[2] ?? '') as ChildJob;
const cleanups: Cleanup[] = [];
const assertions: Assertion[] = [];

const startedAt = new Date();
const t0 = performance.now();
let t1 = t0;
try {
  const mod = (await import(pathToFileURL(job.file).href)) as { default?: unknown };
  t1 = performance.now();
  if (typeof mod.default !== 'function') {
    throw new Error(`${job.scenario} has no default export function`);
  }
  const result: unknown = await mod.default({
    seed: job.seed,
    outDir: job.outDir,
    onCleanup: (cleanup: Cleanup) => {
      cleanups.push(cleanup);
    },
  });
  if (!Array.isArray(result) || result.length === 0) {
    throw new Error('scenario returned no assertions');
  }
  if (!result.every(isAssertion)) {
    throw new Error('scenario returned a malformed assertion');
  }
  assertions.push(...result);
} catch (error) {
  if (t1 === t0) t1 = performance.now();
  assertions.push(check('scenario completed', false, errorDetail(error, job.root)));
}

// Teardown runs in reverse registration order; every failure is reported.
for (let step = cleanups.length - 1; step >= 0; step--) {
  try {
    await cleanups[step]?.();
  } catch (error) {
    assertions.push(check(`cleanup ${step + 1} succeeded`, false, errorDetail(error, job.root)));
  }
}
const t2 = performance.now();

const pass = assertions.every((a) => a.pass);
const summary: Summary = {
  sha: job.sha,
  dirty: job.dirty,
  scenario: job.scenario,
  seed: job.seed,
  runId: job.runId,
  completed: true,
  startedAt: startedAt.toISOString(),
  finishedAt: new Date().toISOString(),
  timings: {
    loadMs: Math.round(t1 - t0),
    runMs: Math.round(t2 - t1),
    totalMs: Math.round(t2 - t0),
  },
  versions: job.versions,
  assertions,
  pass,
};
writeFileSync(join(job.outDir, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
process.exitCode = pass ? 0 : 1;
