// Smoke scenario: proves the runner, seeding and artifact output work.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Assertion, type ScenarioContext, check, mulberry32 } from '../lib.ts';

// Repo paths (globs) whose changes select this scenario on a PR. Changes to
// the runner, proof helpers and packages/* select every scenario anyway.
export const covers: string[] = [];

export default async function smoke({ seed, outDir }: ScenarioContext): Promise<Assertion[]> {
  const draw = (n: number): number[] => {
    const next = mulberry32(seed);
    return Array.from({ length: n }, () => next());
  };
  const first = draw(8);
  const second = draw(8);
  const other = mulberry32(seed + 1)();

  const artifact = join(outDir, 'values.json');
  writeFileSync(artifact, `${JSON.stringify({ seed, values: first }, null, 2)}\n`);
  const roundTrip = JSON.parse(readFileSync(artifact, 'utf8')) as { values: number[] };

  return [
    check(
      'same seed gives the same sequence',
      JSON.stringify(first) === JSON.stringify(second),
      `first=${first[0]}`,
    ),
    check(
      'values are in [0, 1)',
      first.every((v) => v >= 0 && v < 1),
      JSON.stringify(first),
    ),
    check(
      'a different seed gives a different first value',
      other !== first[0],
      `seed+1 first=${other}`,
    ),
    check(
      'artifact written to outDir round-trips',
      JSON.stringify(roundTrip.values) === JSON.stringify(first),
      'values.json',
    ),
  ];
}
