/**
 * Usage: node scripts/gen-results.ts <out.json> [fixtures-dir]
 * Writes parcel-geom's results over the fixture corpus. The git SHA comes from
 * GIT_SHA or `git rev-parse HEAD` ("unknown" outside a checkout).
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildResults, serialise } from './results.ts';

const out = process.argv[2];
if (out === undefined) {
  process.stderr.write('usage: node scripts/gen-results.ts <out.json> [fixtures-dir]\n');
  process.exit(2);
}
const fixturesDir =
  process.argv[3] ?? fileURLToPath(new URL('../../../fixtures/', import.meta.url));

function gitSha(): string {
  const fromEnv = process.env['GIT_SHA'];
  if (fromEnv !== undefined && /^[0-9a-f]{40}$/.test(fromEnv)) return fromEnv;
  try {
    const sha = execFileSync('git', ['rev-parse', 'HEAD'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return /^[0-9a-f]{40}$/.test(sha) ? sha : 'unknown';
  } catch {
    return 'unknown';
  }
}

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  version: string;
};
writeFileSync(out, serialise(buildResults(fixturesDir, gitSha(), pkg.version)));
process.stdout.write(`wrote ${out}\n`);
