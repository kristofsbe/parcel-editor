// Production structure scan: every tracked or new source file, regardless of
// ignore files. Fails on any match (warnings included) and on an empty file list.
//
// Run: node scripts/ast-grep-scan.ts
import { resolve } from 'node:path';
import { defaultAstGrep, scanFiles, sourceFiles } from './lib/sg-scan.ts';

const root = resolve(import.meta.dirname, '..');
// Known-bad canary sources are scanned by scripts/lint-canaries.ts in a scratch tree.
const files = sourceFiles(root).filter((f) => !f.startsWith('lint/canaries/'));
if (files.length === 0) {
  console.error('ast-grep-scan: no source files found');
  process.exit(1);
}
const matches = scanFiles(root, files, defaultAstGrep(root));
for (const m of matches) {
  console.error(
    `${m.severity}[${m.ruleId}] ${m.file}:${m.range.start.line + 1}:${m.range.start.column + 1} ${m.message}`,
  );
}
if (matches.length > 0) process.exit(1);
console.log(`ast-grep-scan: ${files.length} files, no matches`);
