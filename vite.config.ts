import { existsSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { schemaDescriptionsPlugin } from './scripts/lib/schema-descriptions.js';
import { packBundlePlugin } from './scripts/lib/vite-plugin-pack.js';

/**
 * `/assets/*` is the assets bucket (tiles, borders, media) on every
 * deployment — production and PR previews — mounted on the same CloudFront
 * distribution as the app (ADR 0004, infra/lib/hosting-stack.ts). Vite's own
 * hashed bundles therefore go to `app/` instead of the default `assets/`.
 *
 * In development, `/assets/*` is proxied to production unless a local staging
 * copy exists under `public/assets/` (git-ignored), so nothing large needs
 * downloading to run the app.
 */
const ASSETS_ORIGIN = 'https://sandtable.davetashner.com';
const assetsProxy = {
  '/assets': {
    target: ASSETS_ORIGIN,
    changeOrigin: true,
    bypass: (req: { url?: string }) =>
      req.url && existsSync(join('public', req.url.split('?')[0])) ? req.url : undefined,
  },
};

// https://vite.dev/config/ — test options are Vitest's (vitest/config extends Vite's defineConfig)
export default defineConfig({
  // The content bundle is fetched, not imported: it is emitted to `dist/pack/`
  // and served from the app's own origin, which is why it is not under
  // `/assets/` — that is the bucket, and the visual gate answers it from
  // inside the browser (ADR 0011, ADR 0018).
  plugins: [react(), packBundlePlugin(), schemaDescriptionsPlugin()],
  build: {
    target: 'es2022',
    sourcemap: true,
    assetsDir: 'app',
    // `/` is two pages behind one entry (ADR 0024): a URL that names a view
    // gets the campaign, one that names none gets the atlas, and each is
    // reached by a dynamic import from `src/main.tsx`. That makes `index.html`
    // no longer a description of what either reader downloads, so the budget
    // reads the manifest instead and walks each cold load from its own entry
    // (`scripts/lib/bundle-size.mjs`, ADR 0016). It is not deployed —
    // `scripts/deploy-static.sh` excludes it.
    manifest: true,
    // Three entries: the app, the component gallery (sand-neh.3), and the
    // atlas of eras (sand-shn.1). Each of the latter two is a page of its own
    // so none of it can reach the app bundle, and so every deployment —
    // production and PR previews — has a gallery at /gallery.html for design
    // review and an atlas at /atlas.html to pick a campaign from.
    rollupOptions: {
      input: { main: 'index.html', gallery: 'gallery.html', atlas: 'atlas.html' },
    },
    // The map chunk (maplibre-gl, lazy-loaded by App) is large by
    // nature and this only silences the generic warning about it. The number
    // that is actually held is in `scripts/bundle-budget.json`, checked by
    // `npm run bundle:budget` in CI, and it distinguishes the bytes a reader
    // downloads before first paint from the ones the map fetches later
    // (ADR 0016).
    chunkSizeWarningLimit: 1800,
  },
  // MapLibre's worker is an ES module (it imports maplibre-gl-shared); see
  // src/engine/map/MapView.tsx for why it is bundled explicitly.
  worker: { format: 'es' },
  server: { proxy: assetsProxy },
  // `vite preview` serves a production build; proxy the same way so the map
  // can be checked locally exactly as deployed.
  preview: { proxy: assetsProxy },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    // `.mjs` as well as `.ts`: the build-measurement scripts are plain ESM
    // (they run without tsx, in CI, before anything is compiled) and a test
    // for one of them is written in the same language it is.
    include: ['src/**/*.test.{ts,tsx}', 'scripts/**/*.test.{ts,mjs}'],
    css: false,
    // Vitest defaults to one worker per core less one. On a many-core machine
    // that is dozens of jsdom environments contending for the same memory, and
    // the App tests time out: on 30 cores the default failed 7 tests in 76s, 10
    // workers failed 2 in 63s, and 6 passed all of them in 59s. Smaller
    // machines, CI's runner among them, keep Vitest's own default.
    maxWorkers: Math.max(1, Math.min(6, availableParallelism() - 1)),
    // The App tests wait up to 8s for the lazy map (`findByRole`); the default
    // 5s test timeout would end the test before that wait could finish.
    testTimeout: 15_000,
  },
});
