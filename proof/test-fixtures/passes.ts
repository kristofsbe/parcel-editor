// Test-only scenario fixture (see proof/runner.test.ts): passes and cleans up.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Assertion, type ScenarioContext, check } from '../lib.ts';

export default async function passes({ outDir, onCleanup }: ScenarioContext): Promise<Assertion[]> {
  onCleanup(() => {
    writeFileSync(join(outDir, 'cleaned.txt'), 'ok\n');
  });
  await Promise.resolve();
  return [check('it passes', true, '')];
}
