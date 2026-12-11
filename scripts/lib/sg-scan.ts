// Runs `ast-grep scan` on an explicit file list from git, so ignore files
// (.gitignore, .ignore, global excludes) can never hide a tracked source file
// from the structure rules. Explicit paths bypass ast-grep's ignore walker.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

export interface SgMatch {
  ruleId: string;
  file: string;
  severity: string;
  message: string;
  range: { start: { line: number; column: number } };
}

const SOURCE = /\.(?:[cm]?[jt]s|[jt]sx)$/;

/** Tracked files (ignored or not) plus untracked files that are not ignored, NUL-delimited. */
export function sourceFiles(cwd: string): string[] {
  const result = spawnSync(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    {
      cwd,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  if (result.error !== undefined) throw result.error;
  if (result.status !== 0)
    throw new Error(`git ls-files exited ${String(result.status)}: ${result.stderr}`);
  return [...new Set(result.stdout.split('\0'))]
    .filter((f) => f !== '' && SOURCE.test(f) && existsSync(join(cwd, f)))
    .toSorted();
}

/** Scans the given files with the sgconfig.yml in `cwd`. Throws on a crash. */
export function scanFiles(cwd: string, files: readonly string[], astGrep: string): SgMatch[] {
  const matches: SgMatch[] = [];
  // Chunk to stay below argument length limits.
  for (let i = 0; i < files.length; i += 500) {
    const chunk = files.slice(i, i + 500);
    const result = spawnSync(astGrep, ['scan', '--json=compact', ...chunk], {
      cwd,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
    if (result.error !== undefined) throw result.error;
    // ast-grep exits 1 when it reports error-level matches; anything else is a crash.
    if (result.status !== 0 && result.status !== 1) {
      throw new Error(`ast-grep scan exited ${String(result.status)}: ${result.stderr}`);
    }
    matches.push(...(JSON.parse(result.stdout) as SgMatch[]));
  }
  return matches;
}

export const defaultAstGrep = (root: string): string => resolve(root, 'node_modules/.bin/ast-grep');
