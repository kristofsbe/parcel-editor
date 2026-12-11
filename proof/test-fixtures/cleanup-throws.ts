// Test-only scenario fixture (see proof/runner.test.ts): assertions pass but
// a registered cleanup throws.
import { type Assertion, type ScenarioContext, check } from '../lib.ts';

export default async function cleanupThrows({ onCleanup }: ScenarioContext): Promise<Assertion[]> {
  onCleanup(() => {
    throw new Error('teardown failed');
  });
  onCleanup(async () => {
    await Promise.resolve();
  });
  await Promise.resolve();
  return [check('it passes', true, '')];
}
