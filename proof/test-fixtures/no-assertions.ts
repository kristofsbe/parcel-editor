// Test-only scenario fixture (see proof/runner.test.ts): returns no assertions.
import type { Assertion } from '../lib.ts';

export default async function noAssertions(): Promise<Assertion[]> {
  await Promise.resolve();
  return [];
}
