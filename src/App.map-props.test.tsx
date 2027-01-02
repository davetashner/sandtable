import { render, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { MapSurfaceProps } from './ui/MapSurface.js';
import { haversineKm } from './engine/geo.js';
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

it('hands the map the pack’s annotations, and which zoom-in is open', async () => {
  window.history.replaceState(null, '', '/?t=1914-08-08T00:00:00Z&focus=1914:liege');
  received.mockClear();
  render(<App />);
  await waitFor(() => expect(received).toHaveBeenCalled(), { timeout: 8000 });
  expect(received.mock.lastCall![0].annotations).toBe(seed.pack.annotations);
  expect(received.mock.lastCall![0].focusId).toBe('1914:liege');
});

it('scopes geolocated media passed to the map to the active era and battle zoom-in (sand-4ft.8)', async () => {
  const MONS_ID = 'media:scene/1914-mons-royal-fusiliers/royal-fusiliers-mons-colorized';
  const PARIS_AUTOS_ID =
    'media:scene/1914-paris-requisition-autos/requisition-des-autos-1914-08-05';

  // Campaign view: only 1914-linked geolocated photographs, all published
  window.history.replaceState(null, '', '/?t=1914-09-01T00:00:00Z');
  received.mockClear();
  const first = render(<App />);
  await waitFor(() => expect(received).toHaveBeenCalled(), { timeout: 8000 });
  const campaignGeo = (received.mock.lastCall![0].media ?? []).filter((e) => e.cameraLocation);
  expect(campaignGeo.map((e) => e.id)).toEqual([MONS_ID, PARIS_AUTOS_ID]);
  expect(campaignGeo.every((e) => e.cameraBasis === 'estimated' && e.present)).toBe(true);
  first.unmount();

  // Battle zoom-in (Liège): neither Mons nor Paris mobilization leaks into Liège
  window.history.replaceState(null, '', '/?t=1914-08-08T00:00:00Z&focus=1914:liege');
  received.mockClear();
  const second = render(<App />);
  await waitFor(() => expect(received).toHaveBeenCalled(), { timeout: 8000 });
  const liegeGeo = (received.mock.lastCall![0].media ?? [])
    .filter((e) => e.cameraLocation)
    .map((e) => e.id);
  expect(liegeGeo).toEqual([]);
  second.unmount();

  // Battle zoom-in (Marne): neither Mons nor early-August Paris mobilization leaks into Marne
  window.history.replaceState(null, '', '/?t=1914-09-06T00:00:00Z&focus=1914:marne');
  received.mockClear();
  const third = render(<App />);
  await waitFor(() => expect(received).toHaveBeenCalled(), { timeout: 8000 });
  const marneGeo = (received.mock.lastCall![0].media ?? [])
    .filter((e) => e.cameraLocation)
    .map((e) => e.id);
  expect(marneGeo).toEqual([]);
  third.unmount();

  // Battle zoom-in (Frontiers in the north): Mons Grand-Place sightline pin appears
  window.history.replaceState(null, '', '/?t=1914-08-23T00:00:00Z&focus=1914:frontiers-north');
  received.mockClear();
  render(<App />);
  await waitFor(() => expect(received).toHaveBeenCalled(), { timeout: 8000 });
  const frontiersGeo = (received.mock.lastCall![0].media ?? [])
    .filter((e) => e.cameraLocation)
    .map((e) => e.id);
  expect(frontiersGeo).toEqual([MONS_ID]);
});

it('draws the railhead tether as long as it says', () => {
  const tether = seed.pack.annotations!.find((a) => a.kind === 'tether')!;
  expect(tether.label).toContain('120 km');
  expect(haversineKm(tether.path[0], tether.path[1])).toBeCloseTo(120, 0);
});

it('centres each Liège reach on the fort whose guns they are, until that fort falls', () => {
  const liege = seed.battles.find((b) => b.id === '1914:liege')!;
  const rings = seed.pack.annotations!.filter((a) => a.kind === 'rangeRing');
  expect(rings).toHaveLength(4);
  for (const ring of rings) {
    const id = ring.id.replace('map-reach-', 'liege-fort-');
    const [lng, lat] = liege.routes!.find((r) => r.formation === id)!.waypoints[0]!;
    expect(ring.center).toEqual([lng, lat]);
    expect(ring.to).toBe(liege.formations!.find((f) => f.id === id)!.dissolved);
    expect(ring.radiusKm).toBe(8);
    expect(ring.label).toContain('12 cm guns: 8 km');
  }
});
