import { defineConfig } from 'vite-plus';
import { playwright } from 'vite-plus/test/browser-playwright';

export default defineConfig({
  // MapLibre 6 resolves its worker relative to its own module; keep it out of pre-bundling.
  optimizeDeps: {
    exclude: ['maplibre-gl'],
    // Pre-bundle up front so Vite does not reload the page mid-run.
    include: [
      'react',
      'react/jsx-dev-runtime',
      'react-dom/client',
      'terra-draw',
      'terra-draw-maplibre-gl-adapter',
      '@guidepup/virtual-screen-reader',
    ],
  },
  test: {
    name: 'browser:parcel-editor',
    include: ['src/**/*.browser.test.{ts,tsx}'],
    browser: {
      enabled: true,
      headless: true,
      provider: playwright(),
      instances: [{ browser: 'chromium' }],
      viewport: { width: 800, height: 600 },
    },
  },
});
