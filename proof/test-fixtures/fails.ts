// Test-only scenario fixture (see proof/runner.test.ts): an assertion fails.
import { type Assertion, check } from '../lib.ts';

export default async function fails(): Promise<Assertion[]> {
  await Promise.resolve();
  return [check('it passes', true, ''), check('it fails', false, 'expected')];
}
