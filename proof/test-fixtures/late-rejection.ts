// Test-only scenario fixture (see proof/runner.test.ts): passes, then an
// unhandled rejection crashes the process after the summary is written.
import { type Assertion, check } from '../lib.ts';

export default async function lateRejection(): Promise<Assertion[]> {
  setTimeout(() => {
    void Promise.reject(new Error('late failure'));
  }, 20);
  await Promise.resolve();
  return [check('it passes', true, '')];
}
