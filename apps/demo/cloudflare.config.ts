// Cloudflare Worker config, read by `@cloudflare/vite-plugin` (build and
// preview) and by the `cf` CLI. Deploys are run by hand; see README.md.
import { defineConfig } from 'cf/config';
import * as entrypoint from '@tanstack/react-start/server-entry' with { type: 'cf-worker' };

export default defineConfig({
  worker: {
    name: 'parcel-editor',
    compatibilityDate: '2026-12-01',
    entrypoint,
    domains: ['parcel-editor.kristofs.be'],
  },
});
