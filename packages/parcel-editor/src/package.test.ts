import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, test } from 'vite-plus/test';
import { parcel, rect, stateWith } from './state/test/fixtures.ts';
import { toValue } from './state/value.ts';

// The tarball as a host installs it: build like the release does, `pnpm pack`,
// unpack into a temporary consumer and use it from plain Node and plain tsc,
// outside Vite. The consumer's node_modules links only the declared
// dependencies and peers (from this package's install), so an undeclared
// import fails. It must not sit inside a node_modules directory: tsc skips
// the side-effect import check there.
const pkg = join(dirname(fileURLToPath(import.meta.url)), '..');
const repo = join(pkg, '..', '..');
let consumer = '';
let installed = '';

beforeAll(() => {
  consumer = mkdtempSync(join(tmpdir(), 'pe-consumer-'));
  installed = join(consumer, 'node_modules', '@kristofsbe', 'parcel-editor');
  mkdirSync(installed, { recursive: true });
  execFileSync('pnpm', ['run', 'build'], { cwd: pkg, stdio: 'pipe' });
  execFileSync('pnpm', ['pack', '--pack-destination', consumer], { cwd: pkg, stdio: 'pipe' });
  const tarball = readdirSync(consumer).find((f) => f.endsWith('.tgz'));
  if (tarball === undefined) throw new Error('pnpm pack wrote no tarball');
  execFileSync('tar', ['-xzf', join(consumer, tarball), '-C', installed, '--strip-components=1']);
  const manifest = JSON.parse(readFileSync(join(installed, 'package.json'), 'utf8')) as {
    dependencies: Record<string, string>;
    peerDependencies: Record<string, string>;
  };
  const linked = [
    ...Object.keys(manifest.dependencies),
    ...Object.keys(manifest.peerDependencies),
    '@types/react',
  ];
  for (const name of linked) {
    const target = join(consumer, 'node_modules', name);
    mkdirSync(dirname(target), { recursive: true });
    symlinkSync(realpathSync(join(pkg, 'node_modules', name)), target, 'dir');
  }
});

afterAll(() => {
  if (consumer !== '') rmSync(consumer, { recursive: true, force: true });
});

describe('packed tarball', () => {
  test('ships the README, the bundle, its types and the stylesheet with types', () => {
    for (const file of [
      'README.md',
      'dist/index.js',
      'dist/index.d.ts',
      'dist/styles.css',
      'dist/styles.css.d.ts',
    ]) {
      expect(existsSync(join(installed, file)), file).toBe(true);
    }
  });

  // SSR frameworks import the package in Node even when they render the editor
  // only on the client. In 0.2.0 this threw `self is not defined`.
  test('imports in plain Node and renders to a string on the server', () => {
    const script = `
const { ParcelEditor } = await import('@kristofsbe/parcel-editor');
const { renderToString } = await import('react-dom/server');
const { createElement } = await import('react');
const value = JSON.parse(process.env.PE_VALUE);
const html = renderToString(createElement(ParcelEditor, { value, label: 'Server editor' }));
process.stdout.write(JSON.stringify({ html, hasSelf: typeof self !== 'undefined' }));
`;
    const value = toValue(stateWith(parcel('a', rect(0, 0, 50, 40), 'North field')));
    const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
      cwd: consumer,
      encoding: 'utf8',
      env: { ...process.env, PE_VALUE: JSON.stringify(value) },
    });
    const { html, hasSelf } = JSON.parse(out) as { html: string; hasSelf: boolean };
    expect(hasSelf).toBe(false);
    expect(html).toContain('aria-label="Server editor"');
    expect(html).toContain('North field');
    // The map container renders empty: the map is created in an effect.
    expect(html).toMatch(/<div data-mode="static" data-ready="false" style="[^"]*"><\/div>/);
    expect(html).not.toContain('<canvas');
  });

  test('the stylesheet import and CutLine commands type-check without bundler CSS types', () => {
    writeFileSync(
      join(consumer, 'main.tsx'),
      [
        "import '@kristofsbe/parcel-editor/styles.css';",
        "import { createEditorState, ParcelEditor, reduce, type Command, type Draft, type ParcelEditorValueInput } from '@kristofsbe/parcel-editor';",
        "const value: ParcelEditorValueInput = { type: 'FeatureCollection', features: [] };",
        'export const editor = <ParcelEditor value={value} />;',
        'const cmds: Command[] = [',
        "  { type: 'cut', line: [[650_000_000, 670_000_000], [650_010_000, 670_005_000], [650_020_000, 670_000_000]] },",
        "  { type: 'placeCutPoint', point: [650_000_000, 670_000_000] },",
        "  { type: 'setCutPointCoordinate', index: 0, point: [650_001_000, 670_000_000] },",
        "  { type: 'insertCutPoint', index: 0 },",
        "  { type: 'removeCutPoint', index: 0 },",
        "  { type: 'removeLastCutPoint' },",
        "  { type: 'finishCutLine' },",
        "  { type: 'cancelCutLine' },",
        "  { type: 'setPlanLinePoint', lineIndex: 0, index: 0, point: [650_000_000, 670_000_000] },",
        "  { type: 'insertPlanLinePoint', lineIndex: 0, index: 0 },",
        "  { type: 'removePlanLinePoint', lineIndex: 0, index: 0 },",
        '];',
        'export const draft: Draft = reduce(createEditorState(), cmds[0]!).state.draft;',
        '',
      ].join('\n'),
    );
    writeFileSync(
      join(consumer, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          target: 'es2024',
          lib: ['es2024', 'dom'],
          module: 'preserve',
          moduleResolution: 'bundler',
          jsx: 'react-jsx',
          strict: true,
          noUncheckedSideEffectImports: true,
          skipLibCheck: true,
          types: [],
          noEmit: true,
        },
        files: ['main.tsx'],
      }),
    );
    const tsc = join(repo, 'node_modules', '.bin', 'tsc');
    const run = (): string => {
      try {
        return execFileSync(tsc, ['-p', consumer], { cwd: consumer, encoding: 'utf8' });
      } catch (error) {
        return String((error as { stdout?: unknown }).stdout ?? error);
      }
    };
    expect(run()).toBe('');
    // Without the declaration the same import fails (TS2882), so the check bites.
    rmSync(join(installed, 'dist', 'styles.css.d.ts'));
    expect(run()).toContain('TS2882');
  });
});
