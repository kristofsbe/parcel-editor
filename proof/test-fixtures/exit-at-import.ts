// Test-only scenario fixture (see proof/runner.test.ts): exits 0 while loading.
import { type Assertion, check } from '../lib.ts';

process.exit(0);

export default async function exitAtImport(): Promise<Assertion[]> {
  await Promise.resolve();
  return [check('never reached', true, '')];
}
