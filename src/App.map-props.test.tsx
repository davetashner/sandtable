import { render, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { MapSurfaceProps } from './ui/MapSurface.js';
import { seed } from './packs/seed.js';

const received = vi.fn<(props: MapSurfaceProps) => void>();
vi.mock('./ui/MapSurface.js', () => ({
  default: (props: MapSurfaceProps) => {
    received(props);
    return null;
  },
}));

const { App } = await import('./App.tsx');
const { loadCardViews } = await import('./features/dossier/dossier-card-loader.js');
// Fetched when idle in the app; here already, so a card opens in the render that asks.
await loadCardViews();

it('hands the map the pack’s sides, which colour the commanders and name the roster', async () => {
  window.history.replaceState(null, '', '/?t=1914-09-01T00:00:00Z');
  render(<App />);
  await waitFor(() => expect(received).toHaveBeenCalled(), { timeout: 8000 });
  expect(seed.pack.sides.length).toBeGreaterThan(0);
  expect(received.mock.lastCall![0].sides).toBe(seed.pack.sides);
});
