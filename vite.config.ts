import { defineConfig } from 'vite-plus';

export default defineConfig({
  fmt: {
    singleQuote: true,
    ignorePatterns: ['lint/canaries/**', 'lint/rule-tests/__snapshots__/**', 'proof/out/**'],
  },
  lint: {
    // spikes/bombadil runs with `vp dlx @antithesishq/bombadil`, which is not a dependency.
    ignorePatterns: ['lint/canaries/**', 'proof/out/**', 'spikes/bombadil/**'],
    options: {
      typeAware: true,
      typeCheck: true,
    },
  },
  test: {
    // Each package keeps its own test config (setup files, seeds, browser mode).
    // Project names start with `unit:` (Node, run by `vp run verify`) or
    // `browser:` (real Chromium, run by `vp run test:browser` and the CI `browser` job).
    projects: [
      'packages/*',
      // Node tests of the editor's state module; packages/parcel-editor/vite.config.ts is its browser project.
      'packages/parcel-editor/vitest.unit.config.ts',
      {
        test: {
          name: 'unit:repo',
          include: ['proof/**/*.test.ts', 'scripts/**/*.test.ts'],
          exclude: [
            '**/node_modules/**',
            'lint/canaries/**',
            'proof/out/**',
            'proof/test-fixtures/**',
          ],
        },
      },
    ],
  },
});
