import { defaultServerConditions, defineConfig } from 'vite-plus';

// Node tests of the demo's store and helpers. The app build lives in
// vite.config.ts; the browser tests in vitest.browser.config.ts.
export default defineConfig({
  // Node tests run in the SSR environment; resolve the workspace packages to
  // their TypeScript source (ADR-005).
  ssr: { resolve: { conditions: ['@kristofsbe/source', ...defaultServerConditions] } },
  test: {
    name: 'unit:demo',
    environment: 'node',
    include: ['src/**/*.test.ts'],
    exclude: ['**/node_modules/**', 'src/**/*.browser.test.*'],
  },
});
