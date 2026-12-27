import { act, render } from '@testing-library/react';
import type { Layer } from '@deck.gl/core';
import { useImperativeHandle, type Ref } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClockProvider } from '../engine/ClockContext.js';
import { resetTokenColors } from '../engine/layers/colors.js';
import type { Branch, Camera, PersonTrack, Place, Side, Tally } from '../packs/schema/index.js';

// MapLibre needs WebGL; what is under test is the layers it would be handed.
let drawn: Layer[] = [];
const flyTo = vi.fn();
const fitRegion = vi.fn();
vi.mock('../engine/map/MapView.js', () => ({
  MapView: ({ deckLayers, ref }: { deckLayers: Layer[]; ref?: Ref<unknown> }) => {
    drawn = deckLayers;
    useImperativeHandle(ref, () => ({ flyTo, fitRegion, getMap: () => null }));
    return null;
  },
}));

const { MapSurface } = await import('./MapSurface.js');
type Props = Partial<Parameters<typeof MapSurface>[0]>;

const START = Date.UTC(1941, 11, 7);
const END = Date.UTC(1941, 11, 8);
const sides: Side[] = [
  { id: 'jp', name: 'Empire of Japan', alliance: 'The Axis' },
  { id: 'us', name: 'United States of America', alliance: 'The Allies' },
];
const track = {
  id: 'x:track',
  person: 'person:x',
  kind: 'hq',
  side: 'jp',
  confidence: 'high',
  waypoints: [
    [140, 30, '1941-12-07T00:00:00Z'],
    [141, 30, '1941-12-08T00:00:00Z'],
  ],
} as unknown as PersonTrack;
const place = { id: 'place:x', name: 'X', kind: 'city', lngLat: [140, 30] } as unknown as Place;
const tally = {
  id: 'x:tally',
  unit: 'ships',
  entries: [{ id: 'e', at: '1941-12-07T00:00:00Z', delta: -1, label: 'lost', lngLat: [140, 30] }],
} as unknown as Tally;
const formation = { id: 'x:fleet', name: 'Fleet', kind: 'fleet', side: 'jp' };
const route = {
  id: 'x:route',
  formation: 'x:fleet',
  mode: 'march',
  confidence: 'high',
  waypoints: track.waypoints,
};

const MOVEMENT = { routes: [route], formations: [formation], sides } as never;
const REGION: [number, number, number, number] = [130, 20, 150, 40];

const surface = (props: Props = {}) => (
  <ClockProvider
    range={{ start: START, end: END }}
    initialNow={START + 6 * 3600_000}
    syncUrl={false}
  >
    <MapSurface
      camera={{ center: [140, 30], zoom: 4 } as Camera}
      borderYear={1941}
      branch={{ id: 'x:history', title: 'History', kind: 'historical' } as unknown as Branch}
      movement={MOVEMENT}
      region={REGION}
      places={[place]}
      tallies={[tally]}
      tracks={[track]}
      sides={sides}
      showCommanders
      {...props}
    />
  </ClockProvider>
);

/** One theme's worth of tokens, as tokens.css would supply them. */
function paint(theme: 'light' | 'dark', army: string, ink: string, red: string) {
  const root = document.documentElement;
  root.style.setProperty('--army-1', army);
  root.style.setProperty('--ink', ink);
  root.style.setProperty('--accent-red', red);
  root.setAttribute('data-theme', theme);
}

/** The colour a layer gives its first datum, whether by accessor or constant. */
function colorOf(id: string, accessor: string): unknown {
  const props = drawn.find((l) => l.id === id)!.props as unknown as Record<string, unknown>;
  const value = props[accessor];
  return typeof value === 'function'
    ? (value as (d: unknown) => unknown)((props['data'] as unknown[])[0])
    : value;
}

const painted = () => ({
  place: colorOf('places-dots', 'getFillColor'),
  tally: colorOf('tally-markers', 'getLineColor'),
  token: colorOf('movement-tokens', 'getFillColor'),
  commander: colorOf('commander-rings', 'getLineColor'),
});

describe('<MapSurface>', () => {
  beforeEach(() => resetTokenColors());
  afterEach(() => {
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.removeAttribute('style');
    resetTokenColors();
  });

  it('repaints all four layer families when the theme changes, with the clock paused', async () => {
    paint('light', '#9a2e22', '#241f16', '#9a2e23');
    render(surface());
    expect(painted()).toEqual({
      place: [36, 31, 22, 255],
      tally: [154, 46, 35, 255],
      token: [154, 46, 34, 255],
      commander: [154, 46, 34, 255],
    });

    await act(async () => {
      paint('dark', '#d45b3f', '#e9e1cb', '#e0765e');
      await Promise.resolve(); // MutationObserver reports on a microtask
    });
    expect(painted()).toEqual({
      place: [233, 225, 203, 255],
      tally: [224, 118, 94, 255],
      token: [212, 91, 63, 255],
      commander: [212, 91, 63, 255],
    });
  });

  it('emphasises and rings the formation it is told to, and lets go of it', () => {
    const radius = () => colorOf('movement-tokens', 'getRadius');
    const ring = () => drawn.find((l) => l.id === 'highlight-ring');
    const { rerender } = render(surface());
    const plain = radius() as number;
    expect(ring()).toBeUndefined();
    rerender(surface({ highlightedEntityId: 'x:fleet' }));
    expect(radius()).toBeCloseTo(plain * 1.3);
    expect(ring()).toBeDefined();
    expect(drawn.at(-1)!.id).toBe('highlight-ring'); // over everything else
    rerender(surface({ highlightedEntityId: 'person:x' }));
    expect(radius()).toBe(plain);
    expect(ring()).toBeDefined();
    rerender(surface());
    expect(ring()).toBeUndefined();
  });

  it('moves to each frame once, and not back to it when the zoom-in is left', () => {
    const frame = { key: 'a#1', region: [132, 22, 138, 28] as [number, number, number, number] };
    const { rerender } = render(surface());
    fitRegion.mockClear();
    rerender(surface({ frame }));
    expect(fitRegion).toHaveBeenCalledTimes(1);
    expect(fitRegion.mock.lastCall![0]).toEqual(frame.region);

    rerender(surface({ frame, focusRegion: [139, 29, 141, 31] }));
    rerender(surface({ frame }));
    expect(fitRegion.mock.lastCall![0]).toEqual(REGION);

    rerender(surface({ frame: { key: 'b#2', camera: { center: [140, 30], zoom: 7 } } }));
    expect(flyTo).toHaveBeenCalledWith({ center: [140, 30], zoom: 7 });
  });
});
