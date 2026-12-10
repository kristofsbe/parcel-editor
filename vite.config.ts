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
    exclude: ['**/node_modules/**', 'lint/canaries/**', 'proof/out/**'],
  },
});
