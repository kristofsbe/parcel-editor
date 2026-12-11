import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, test } from 'vite-plus/test';
import { listFiles, tarFiles } from './tar.ts';

const root = resolve(import.meta.dirname, '../..');

describe('tarFiles', () => {
  test('is byte-identical across runs and extracts with the system tar', () => {
    const files = listFiles(root, 'fixtures');
    expect(files.length).toBeGreaterThan(0);
    const a = tarFiles(root, files);
    expect(tarFiles(root, files).equals(a)).toBe(true);

    const dir = mkdtempSync(join(tmpdir(), 'tar-test-'));
    writeFileSync(join(dir, 'f.tar'), a);
    const listed = execFileSync('tar', ['-tf', 'f.tar'], { cwd: dir, encoding: 'utf8' })
      .trim()
      .split('\n');
    expect(listed).toEqual(files);
    execFileSync('tar', ['-xf', 'f.tar'], { cwd: dir });
    for (const f of files) {
      expect(readFileSync(join(dir, f)).equals(readFileSync(join(root, f)))).toBe(true);
    }
  });
});
