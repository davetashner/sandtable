/**
 * What a tick of the clock costs (sand-vys.3).
 *
 * The app is one tree under one clock, so a single component near the root
 * that subscribes to `now` re-renders everything on every animation frame.
 * These count renders at the places that would show it.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { MapSurfaceProps } from './ui/MapSurface.js';

const map = vi.fn<(props: MapSurfaceProps) => void>();
vi.mock('./ui/MapSurface.js', () => ({
  default: (props: MapSurfaceProps) => {
    map(props);
    return <div data-testid="map" />;
  },
}));
const markdown = vi.fn<(source: string) => void>();
vi.mock('react-markdown', async (original) => ({
  ...(await original<object>()),
  default: ({ children }: { children: string }) => {
    markdown(children);
    return <div>{children}</div>;
  },
}));
// Two that take no changing props: they render when their parent does.
const shell = vi.fn();
vi.mock('./ui/CopyLink.js', () => ({
  CopyLink: () => {
    shell();
    return null;
  },
}));
const dossier = vi.fn();
vi.mock('./ui/MeanwhileFilter.js', () => ({
  MeanwhileFilter: () => {
    dossier();
    return null;
  },
}));

const { App } = await import('./App.tsx');
const { loadCardViews } = await import('./features/dossier/dossier-card-loader.js');
// Fetched when idle in the app; here already, so a card opens in the render that asks.
await loadCardViews();

const scrub = (t: number) =>
  fireEvent.change(screen.getByRole('slider', { name: /^Time — / }), {
    target: { value: String(t) },
  });

/**
 * In the DOM, not merely called: React renders a lazy component before it
 * reveals the boundary, and renders it again if an update lands in between.
 */
const mapOnScreen = () => screen.findByTestId('map', {}, { timeout: 8000 });

beforeEach(() => window.history.replaceState(null, '', '/?t=1914-08-10T00:00:00Z'));

it('re-renders neither shell, dossier, Markdown nor map section inside one beat', async () => {
  render(<App />);
  await mapOnScreen();
  expect(screen.getByRole('heading', { level: 2, name: /Liège holds/ })).toBeInTheDocument();
  const spies = [map, markdown, shell, dossier];
  for (const s of spies) s.mockClear();

  for (let m = 1; m <= 30; m++) scrub(Date.UTC(1914, 7, 10, 0, m * 2));
  expect(screen.getByText(/10 August 1914, 01:00/)).toBeInTheDocument(); // the clock did move
  expect(spies.map((s) => s.mock.calls.length)).toEqual([0, 0, 0, 0]);

  // …and the next beat still arrives.
  scrub(Date.UTC(1914, 8, 6));
  expect(markdown).toHaveBeenCalled();
  expect(screen.queryByRole('heading', { level: 2, name: /Liège holds/ })).toBeNull();
}, 20_000);

it('keeps a running tour’s ticks inside the tour', async () => {
  window.history.replaceState(null, '', '/?t=1914-08-10T00:00:00Z');
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: /Play the story/ }));
  await waitFor(() => expect(window.location.search).toContain('tour='));
  shell.mockClear();
  const before = screen.getByRole<HTMLInputElement>('slider', { name: /^Time — / }).value;
  scrub(Number(before) + 60_000);
  scrub(Number(before) + 120_000);
  expect(shell).not.toHaveBeenCalled();
}, 20_000);

it('hands the map the same callbacks when the view around it changes', async () => {
  render(<App />);
  await mapOnScreen();
  const first = map.mock.lastCall![0];
  map.mockClear();
  fireEvent.click(screen.getByRole('button', { name: /Commanders|commander/ }));
  expect(map).toHaveBeenCalled();
  const next = map.mock.lastCall![0];
  expect(next.showCommanders).toBe(!first.showCommanders);
  for (const key of [
    'labelPerson',
    'portrait',
    'onSelectCommander',
    'onSelectFormation',
    'onSelectTally',
    'movement',
    'tallies',
    'places',
  ] as const)
    expect(next[key], key).toBe(first[key]);
}, 20_000);
