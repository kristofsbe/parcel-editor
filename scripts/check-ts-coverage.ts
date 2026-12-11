// Fails if a TypeScript file in the repo is not part of any project that
// `tsc -b` checks, so a new directory or package cannot escape the type gate.
//
// Walks the project references from the root tsconfig.json, asks tsc for
// each project's file list, and compares it with every tracked or new
// (not ignored) *.ts/*.tsx/*.mts/*.cts file. lint/canaries/ (known-bad
// code) is excluded on purpose.
//
// Run: node scripts/check-ts-coverage.ts [root]   (root defaults to this repo)
import { execFileSync } from 'node:child_process';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

const EXCLUDED = ['lint/canaries/', 'proof/out/'];
const TS_FILE = /\.(ts|tsx|mts|cts)$/;

/** Files that must be type-checked, given repo-relative paths. */
export function requiredFiles(paths: readonly string[]): string[] {
  return paths
    .filter((p) => TS_FILE.test(p))
    .filter((p) => !p.split('/').includes('node_modules'))
    .filter((p) => !EXCLUDED.some((prefix) => p.startsWith(prefix)))
    .toSorted();
}

/** Required files that no project lists. */
export function uncovered(required: readonly string[], covered: ReadonlySet<string>): string[] {
  return required.filter((p) => !covered.has(p));
}

function main(rootArg: string): number {
  // tsc prints real paths; resolve symlinks (macOS /var -> /private/var) first.
  const root = realpathSync(rootArg);
  const tsc = resolve(import.meta.dirname, '../node_modules/.bin/tsc');
  const toRepoPath = (file: string): string => relative(root, file).split(sep).join('/');

  const projects: string[] = [];
  const queue = [join(root, 'tsconfig.json')];
  while (queue.length > 0) {
    const project = queue.shift() ?? '';
    if (projects.includes(project)) continue;
    projects.push(project);
    const config = JSON.parse(
      execFileSync(tsc, ['-p', project, '--showConfig'], { cwd: root, encoding: 'utf8' }),
    ) as { references?: { path: string }[] };
    for (const ref of config.references ?? []) {
      const target = resolve(dirname(project), ref.path);
      const isDir = existsSync(target) && statSync(target).isDirectory();
      queue.push(isDir ? join(target, 'tsconfig.json') : target);
    }
  }

  const covered = new Set<string>();
  for (const project of projects) {
    const files = execFileSync(tsc, ['-p', project, '--listFilesOnly'], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
    for (const line of files.split('\n')) {
      if (line.trim() !== '') covered.add(toRepoPath(line.trim()));
    }
  }

  const listed = execFileSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
    { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  )
    .split('\0')
    .filter((p) => p !== '' && existsSync(join(root, p)));
  const required = requiredFiles(listed);
  const missing = uncovered(required, covered);
  if (missing.length > 0) {
    console.error('ts-coverage: not in any tsconfig project reachable from tsconfig.json:');
    for (const file of missing) console.error(`  ${file}`);
    console.error(
      'Add the directory to a project include, or give the package a tsconfig.json and reference it from the root tsconfig.json.',
    );
    return 1;
  }
  console.log(
    `ts-coverage: ${required.length} files covered by ${projects.length} tsconfig projects`,
  );
  return 0;
}

if (import.meta.main) {
  process.exit(main(resolve(process.argv[2] ?? join(import.meta.dirname, '..'))));
}
