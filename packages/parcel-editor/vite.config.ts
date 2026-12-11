import tailwindcss from '@tailwindcss/vite';
import { defaultClientConditions, defineConfig, type PluginOption } from 'vite-plus';
import { playwright } from 'vite-plus/test/browser-playwright';

export default defineConfig({
  // Tailwind 4 compiles src/styles.css (prefix `pe`, no preflight). Its types
  // come from the `vite` package; Vite+ runs the same plugin API.
  plugins: [tailwindcss() as unknown as PluginOption],
  // Resolve @kristofsbe/parcel-geom to its TypeScript source; see ADR-005.
  resolve: { conditions: ['@kristofsbe/source', ...defaultClientConditions] },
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
      'axe-core',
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
      viewport: { width: 1000, height: 900 },
    },
  },
});
