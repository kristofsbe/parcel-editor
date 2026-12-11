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
  // Library build, part 1 (`vp pack`, tsdown): JavaScript and bundled types.
  // parcel-geom is bundled in (it is not on npm); React stays a peer and the
  // map libraries and proj4 stay dependencies. See ADR-006.
  pack: {
    entry: ['src/index.ts'],
    platform: 'browser',
    format: 'esm',
    target: 'es2022',
    // tsconfig.build.json resolves parcel-geom to its dist (built first by the
    // `build` script), so its declarations are bundled as they are.
    tsconfig: 'tsconfig.build.json',
    dts: true,
    clean: true,
    deps: {
      alwaysBundle: ['@kristofsbe/parcel-geom'],
      // Nothing else from node_modules may end up in the bundle.
      onlyBundle: [],
      onlyImport: [
        'react',
        'react-dom',
        'maplibre-gl',
        'terra-draw',
        'terra-draw-maplibre-gl-adapter',
        'proj4',
      ],
      dts: { alwaysBundle: ['@kristofsbe/parcel-geom'] },
    },
  },
  // Library build, part 2 (`vp build`): the component CSS, compiled by Tailwind
  // with MapLibre's CSS included, so hosts need no Tailwind.
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    copyPublicDir: false,
    rolldownOptions: {
      input: { styles: 'src/styles.css' },
      output: { assetFileNames: '[name][extname]' },
    },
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
