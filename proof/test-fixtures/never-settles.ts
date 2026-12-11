// Test-only scenario fixture (see proof/runner.test.ts): returns a promise
// that never settles and keeps nothing alive, so the process just ends.
import type { Assertion } from '../lib.ts';

export default function neverSettles(): Promise<Assertion[]> {
  return new Promise<Assertion[]>(() => {});
}
