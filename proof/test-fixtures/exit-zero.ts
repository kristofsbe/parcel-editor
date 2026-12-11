// Test-only scenario fixture (see proof/runner.test.ts): exits 0 mid-scenario.
import { type Assertion, check } from '../lib.ts';

export default async function exitZero(): Promise<Assertion[]> {
  await Promise.resolve();
  process.exit(0);
  return [check('never reached', true, '')];
}
