import { defineConfig } from 'vite-plus';

export default defineConfig({
  fmt: {
    singleQuote: true,
    ignorePatterns: ['lint/canaries/**', 'lint/rule-tests/__snapshots__/**', 'proof/out/**'],
  },
  lint: {
    ignorePatterns: ['lint/canaries/**', 'proof/out/**'],
    options: {
      typeAware: true,
      typeCheck: true,
    },
  },
  test: {
    // Each package keeps its own test config (setup files, seeds, timeouts).
    projects: [
      'packages/*',
      {
        test: {
          name: 'repo',
          include: ['proof/**/*.test.ts', 'scripts/**/*.test.ts'],
          exclude: ['**/node_modules/**', 'lint/canaries/**', 'proof/out/**'],
        },
      },
    ],
  },
});
