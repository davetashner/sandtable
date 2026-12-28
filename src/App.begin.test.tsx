/** The premise in a campaign that has no guided tour (sand-vys.5). */
import { fireEvent, render, screen } from '@testing-library/react';
import { readdirSync, readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import type * as Seed from './packs/seed.js';
import type { MapSurfaceProps } from './ui/MapSurface.js';

let map: MapSurfaceProps;
vi.mock('./ui/MapSurface.js', () => ({
  default: (props: MapSurfaceProps) => {
    map = props;
    return <div data-testid="map" />;
  },
}));
vi.mock('./packs/seed.js', async (original) => {
  const real = await original<typeof Seed>();
  return { ...real, seed: { ...real.seed, tours: [] } };
});

const { App } = await import('./App.tsx');
const { loadCardViews } = await import('./features/dossier/dossier-card-loader.js');
// Fetched when idle in the app; here already, so a card opens in the render that asks.
await loadCardViews();
const { seed } = await import('./packs/seed.js');

it('begins at the first chapter, on the map and in the dossier', async () => {
  window.sessionStorage.clear();
  window.history.replaceState(null, '', '/');
  render(<App />);
  await screen.findByTestId('map', {}, { timeout: 8000 });
  const begin = screen.getByRole('button', { name: /^Begin the campaign/ });
  expect(begin).toHaveFocus();
  fireEvent.click(begin);
  expect(screen.queryByRole('dialog')).toBeNull();
  const first = seed.beats.find((b) => !b.focus && (!b.branch || b.branch === '1914:historical'))!;
  expect(screen.getByRole('heading', { level: 2, name: first.title })).toBeInTheDocument();
  expect(map.frame!.key).toContain(first.id);
});

it('has a premise to show in every era', () => {
  for (const era of readdirSync('content/eras')) {
    const pack = JSON.parse(readFileSync(`content/eras/${era}/pack.json`, 'utf8')) as {
      opening?: { headline: string[] };
    };
    expect(pack.opening?.headline.length, era).toBeGreaterThan(0);
  }
});
