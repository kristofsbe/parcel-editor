// Test-only scenario fixture (see proof/runner.test.ts): throws while loading.
import { type Assertion, check } from '../lib.ts';

if (import.meta.url !== '') throw new Error('broken at import');

export default async function throwsAtImport(): Promise<Assertion[]> {
  await Promise.resolve();
  return [check('never reached', true, '')];
}
