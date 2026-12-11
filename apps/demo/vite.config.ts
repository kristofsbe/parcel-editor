import { cloudflare } from '@cloudflare/vite-plugin';
import tailwindcss from '@tailwindcss/vite';
import { tanstackStart } from '@tanstack/react-start/plugin/vite';
import viteReact from '@vitejs/plugin-react';
import { defaultClientConditions, defaultServerConditions, defineConfig } from 'vite';

// Resolve the workspace packages to their TypeScript source, so dev and build
// need no package build first (ADR-005).
const source = '@kristofsbe/source';

export default defineConfig({
  resolve: { conditions: [source, ...defaultClientConditions] },
  environments: {
    ssr: { resolve: { conditions: [source, 'workerd', 'worker', ...defaultServerConditions] } },
  },
  // MapLibre 6 resolves its worker relative to its own module; keep it out of pre-bundling.
  optimizeDeps: { exclude: ['maplibre-gl'] },
  plugins: [
    tailwindcss(),
    // TanStack Start must come before the React plugin.
    tanstackStart(),
    viteReact(),
    cloudflare({ viteEnvironment: { name: 'ssr' } }),
  ],
});
