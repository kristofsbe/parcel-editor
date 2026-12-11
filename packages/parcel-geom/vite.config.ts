import { defineConfig } from 'vite-plus';

export default defineConfig({
  test: {
    name: 'unit:parcel-geom',
    include: ['test/**/*.test.ts'],
    setupFiles: ['test/setup.ts'],
    testTimeout: 900_000,
  },
});
