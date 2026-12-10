// Downloads the pinned gitleaks release for this platform, verifies its
// sha256, and scans the git history plus uncommitted changes with redaction.
//
// Run: node scripts/tools/gitleaks.ts
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const VERSION = '8.30.1';

// From gitleaks_8.30.1_checksums.txt on the official GitHub release.
const SHA256: Record<string, string> = {
  darwin_arm64: 'b40ab0ae55c505963e365f271a8d3846efbc170aa17f2607f13df610a9aeb6a5',
  darwin_x64: 'dfe101a4db2255fc85120ac7f3d25e4342c3c20cf749f2c20a18081af1952709',
  linux_arm64: 'e4a487ee7ccd7d3a7f7ec08657610aa3606637dab924210b3aee62570fb4b080',
  linux_x64: '551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb',
};

const root = resolve(import.meta.dirname, '../..');
const platform = `${process.platform}_${process.arch}`;
const expected = SHA256[platform];
if (expected === undefined) {
  console.error(`gitleaks: no pinned checksum for ${platform}`);
  process.exit(2);
}

const cacheDir = join(root, '.cache/tools', `gitleaks-${VERSION}-${platform}`);
const archive = join(cacheDir, `gitleaks_${VERSION}_${platform}.tar.gz`);
const binary = join(cacheDir, 'gitleaks');

function sha256(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

async function download(): Promise<void> {
  const url = `https://github.com/gitleaks/gitleaks/releases/download/v${VERSION}/gitleaks_${VERSION}_${platform}.tar.gz`;
  console.log(`gitleaks: downloading ${url}`);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`download failed: HTTP ${response.status}`);
  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(archive, Buffer.from(await response.arrayBuffer()));
}

function run(args: string[]): number {
  const result = spawnSync(binary, args, { cwd: root, stdio: 'inherit' });
  if (result.error !== undefined) throw result.error;
  return result.status ?? 1;
}

if (!existsSync(archive)) await download();
const actual = sha256(archive);
if (actual !== expected) {
  rmSync(cacheDir, { recursive: true, force: true });
  console.error(
    `gitleaks: sha256 mismatch for ${archive}\n  expected ${expected}\n  actual   ${actual}`,
  );
  process.exit(2);
}
// Extract on every run so the binary always comes from the verified archive.
rmSync(binary, { force: true });
const tar = spawnSync('tar', ['-xzf', archive, '-C', cacheDir, 'gitleaks'], { stdio: 'inherit' });
if (tar.status !== 0) {
  console.error('gitleaks: could not extract the archive');
  process.exit(2);
}

const common = ['--redact', '--no-banner', '--exit-code', '1'];
const scans: [string, string[]][] = [
  ['history', ['git', ...common, '.']],
  ['staged changes', ['git', '--staged', ...common, '.']],
  ['unstaged changes', ['git', '--pre-commit', ...common, '.']],
];
let failed = false;
for (const [label, args] of scans) {
  console.log(`gitleaks: scanning ${label}`);
  if (run(args) !== 0) failed = true;
}
process.exit(failed ? 1 : 0);
