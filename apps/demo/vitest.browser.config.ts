import tailwindcss from '@tailwindcss/vite';
import { defaultClientConditions, defineConfig, type PluginOption } from 'vite-plus';
import { playwright } from 'vite-plus/test/browser-playwright';

// Browser tests of the demo pages (real Chromium). The pages run under a
// test router; the TanStack Start and Cloudflare plugins are not needed here.
export default defineConfig({
  // Compiles the editor's stylesheet; the plugin's types come from `vite`.
  plugins: [tailwindcss() as unknown as PluginOption],
  resolve: { conditions: ['@kristofsbe/source', ...defaultClientConditions] },
  optimizeDeps: {
    exclude: ['maplibre-gl'],
    // Pre-bundle up front so Vite does not reload the page mid-run.
    include: [
      'react',
      'react/jsx-dev-runtime',
      'react-dom/client',
      '@tanstack/react-router',
      'terra-draw',
      'terra-draw-maplibre-gl-adapter',
      'axe-core',
    ],
  },
  test: {
    name: 'browser:demo',
    include: ['src/**/*.browser.test.{ts,tsx}'],
    browser: {
      enabled: true,
      headless: true,
      provider: playwright(),
      instances: [{ browser: 'chromium' }],
      viewport: { width: 1100, height: 900 },
    },
  },
});
