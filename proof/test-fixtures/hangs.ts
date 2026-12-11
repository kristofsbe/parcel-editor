// Test-only scenario fixture (see proof/runner.test.ts): never settles and
// keeps the process alive, so only the runner timeout ends it.
import type { Assertion } from '../lib.ts';

export default function hangs(): Promise<Assertion[]> {
  setInterval(() => {}, 1000);
  return new Promise<Assertion[]>(() => {});
}
