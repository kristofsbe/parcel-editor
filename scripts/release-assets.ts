/**
 * Usage: node scripts/release-assets.ts <tag> <out-dir>
 *
 * Builds the release assets other repos pin by URL + sha256:
 * - results.json: parcel-geom's output over the fixture corpus
 * - parcel-fixtures-<version>.tar.gz: the fixtures/ directory
 * - <package>-<version>.tgz: `pnpm pack` of every non-private workspace package
 * - proof-pack-<tag>.zip: docs/proof.md, proof summaries and test reports (requires proof/out)
 * - SHA256SUMS
 *
 * The tag must be v<version> and match every packed package version. The fixtures
 * keep their own version (fixtures/VERSION), which names the fixtures tarball.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { listFiles, tarFiles } from './lib/tar.ts';

const [tag, outArg] = process.argv.slice(2);
if (tag === undefined || outArg === undefined || !/^v\d+\.\d+\.\d+$/.test(tag)) {
  process.stderr.write('usage: node scripts/release-assets.ts v<major.minor.patch> <out-dir>\n');
  process.exit(2);
}
const version = tag.slice(1);
const root = resolve(import.meta.dirname, '..');
const out = resolve(outArg);
// Start from an empty folder so stale files never reach SHA256SUMS. Never inside or above the repo.
const inside = (child: string, parent: string): boolean => {
  const rel = relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
};
if (inside(root, out) || inside(out, root)) {
  process.stderr.write('release-assets: out-dir must be outside the repository\n');
  process.exit(2);
}
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

function run(cmd: string, args: string[], cwd = root): string {
  return execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
}

function fail(message: string): never {
  process.stderr.write(`release-assets: ${message}\n`);
  process.exit(1);
}

const fixturesVersion = readFileSync(join(root, 'fixtures/VERSION'), 'utf8').trim();
if (!/^\d+\.\d+\.\d+$/.test(fixturesVersion))
  fail(`fixtures/VERSION is not x.y.z: ${fixturesVersion}`);

// Workspace packages that ship as tarballs.
const packed: string[] = [];
for (const dir of readdirSync(join(root, 'packages')).sort()) {
  const pkgPath = join(root, 'packages', dir, 'package.json');
  if (!existsSync(pkgPath)) continue;
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as {
    name: string;
    version: string;
    private?: boolean;
    scripts?: Record<string, string>;
  };
  if (pkg.private === true) continue;
  if (pkg.version !== version) fail(`${pkg.name} is ${pkg.version}, tag is ${tag}`);
  const cwd = join(root, 'packages', dir);
  if (pkg.scripts?.['build'] !== undefined) run('pnpm', ['run', 'build'], cwd);
  const file = run('pnpm', ['pack', '--pack-destination', out], cwd).trim().split('\n').pop();
  if (file === undefined || file === '') fail(`pnpm pack printed no file for ${pkg.name}`);
  packed.push(file);
}

// results.json over the fixture corpus.
run('node', [
  join(root, 'packages/parcel-geom/scripts/gen-results.ts'),
  join(out, 'results.json'),
  join(root, 'fixtures'),
]);

// Fixtures tarball: written in-process (ustar, sorted names, zero mtime and owner) so a
// rebuild of the same commit gives the same bytes.
const fixturesTar = `parcel-fixtures-${fixturesVersion}.tar.gz`;
const fixturesGz = gzipSync(tarFiles(root, listFiles(root, 'fixtures')), { level: 9 });
// The gzip header's OS byte depends on the platform zlib (macOS writes 19);
// pin it to 3 (Unix) so local and CI builds give the same bytes.
fixturesGz[9] = 3;
writeFileSync(join(out, fixturesTar), fixturesGz);

// Proof pack: docs/proof.md, proof summaries (proof/out) and test reports
// (reports/), staged so the zip has a fixed layout.
const stage = mkdtempSync(join(tmpdir(), 'proof-pack-'));
try {
  const pack = join(stage, `proof-pack-${tag}`);
  mkdirSync(pack, { recursive: true });
  const parts: [string, string][] = [
    ['docs/proof.md', 'proof.md'],
    ['proof/out', 'summaries'],
    ['reports', 'reports'],
  ];
  for (const [from, to] of parts) {
    if (existsSync(join(root, from))) cpSync(join(root, from), join(pack, to), { recursive: true });
  }
  if (!existsSync(join(pack, 'summaries')))
    fail('no proof summaries in proof/out; run `vp run proof all` first');
  run('zip', ['-r', '-X', '-q', join(out, `proof-pack-${tag}.zip`), `proof-pack-${tag}`], stage);
} finally {
  rmSync(stage, { recursive: true, force: true });
}

// Checksums over every asset.
const assets = readdirSync(out)
  .filter((f) => f !== 'SHA256SUMS')
  .sort();
const sums = assets
  .map(
    (f) =>
      `${createHash('sha256')
        .update(readFileSync(join(out, f)))
        .digest('hex')}  ${f}`,
  )
  .join('\n');
writeFileSync(join(out, 'SHA256SUMS'), `${sums}\n`);
process.stdout.write(`${sums}\n`);
