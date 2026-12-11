// Test-only scenario fixture (see proof/runner.test.ts): writes its own
// passing summary.json, then exits 0 before the scenario settles.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Assertion, type ScenarioContext, check } from '../lib.ts';

export default async function fakeSummary({ outDir, seed }: ScenarioContext): Promise<Assertion[]> {
  const assertions = [check('it passes', true, '')];
  const summary = { scenario: 'fake-summary', seed, completed: true, assertions, pass: true };
  writeFileSync(join(outDir, 'summary.json'), JSON.stringify(summary));
  await Promise.resolve();
  process.exit(0);
  return assertions;
}
