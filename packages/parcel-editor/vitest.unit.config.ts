import { defaultServerConditions, defineConfig } from 'vite-plus';

// Node tests for the pure state module and the value adapter. The browser
// project (vite.config.ts) stays separate.
export default defineConfig({
  // Node tests run in the SSR environment. Resolve @kristofsbe/parcel-geom to
  // its TypeScript source (no build step); see ADR-005.
  ssr: { resolve: { conditions: ['@kristofsbe/source', ...defaultServerConditions] } },
  test: {
    name: 'unit:parcel-editor',
    environment: 'node',
    include: ['src/**/*.test.ts'],
    exclude: ['**/node_modules/**', 'src/**/*.browser.test.*'],
    setupFiles: ['src/state/test/setup.ts'],
    testTimeout: 900_000,
  },
});
