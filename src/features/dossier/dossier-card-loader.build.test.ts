/**
 * The loader as Vite ships it. Its preload wrapper exists only in a build, and
 * that is where a card's stylesheet can fail: `CardSlot.test.tsx` runs the
 * source, where there is no stylesheet to lose.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build, type Plugin } from 'vite';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import type { CardViews } from './dossier-card-loader.js';

const STUBS: Record<string, string> = {
  react:
    'export const useEffect = () => {}; export const useSyncExternalStore = (_, get) => get();',
  './DossierCard.js': 'import "card-stub.css"; export const DossierCard = () => "the card";',
  'card-stub.css': '.card { color: red }',
};
const stubs: Plugin = {
  name: 'stubs',
  enforce: 'pre',
  resolveId: (id) => (id in STUBS ? `\0${id}` : undefined),
  load: (id) => STUBS[id.slice(1)],
};

let out: string;
beforeAll(async () => {
  // Under `node_modules` Vitest hands the import to Node, as it does a package.
  out = mkdtempSync(resolve('node_modules/.card-loader-'));
  await build({
    configFile: false,
    publicDir: false,
    logLevel: 'silent',
    plugins: [stubs],
    build: {
      outDir: out,
      emptyOutDir: true,
      target: 'es2022',
      rollupOptions: {
        input: resolve('src/features/dossier/dossier-card-loader.ts'),
        preserveEntrySignatures: 'strict',
        output: { entryFileNames: 'loader.mjs', chunkFileNames: '[name].mjs' },
      },
    },
  });
});
afterAll(() => rmSync(out, { recursive: true, force: true }));

it('offers a retry when a stylesheet fails, and fetches the stylesheet again', async () => {
  const loader = (await import(/* @vite-ignore */ pathToFileURL(join(out, 'loader.mjs')).href)) as {
    loadCardViews(): Promise<void>;
    useCardViews(wanted: boolean): CardViews;
  };
  const status = () => loader.useCardViews(true).status;
  const sheet = () => document.querySelector('link[rel="stylesheet"]');

  const first = loader.loadCardViews();
  const lost = await vi.waitUntil(sheet);
  // Built for the web and run from disk, so its address is not the page's.
  lost.setAttribute('href', '/card.css');
  lost.dispatchEvent(new Event('error'));
  await expect(first).resolves.toBeUndefined();
  expect(status()).toBe('failed');

  /** Presses "Try again", and answers the new request for the stylesheet. */
  const retry = async (answer: 'load' | 'error') => {
    const before = sheet();
    const attempt = loader.loadCardViews();
    expect(status()).toBe('loading');
    const again = await vi.waitUntil(sheet);
    expect(again).not.toBe(before);
    again.dispatchEvent(new Event(answer));
    await attempt;
  };
  await retry('error'); // still offline: no card without its styles
  expect(status()).toBe('failed');
  await retry('load');
  expect(status()).toBe('ready');
});
