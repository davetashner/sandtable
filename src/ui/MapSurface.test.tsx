import { act, render } from '@testing-library/react';
import type { Layer } from '@deck.gl/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClockProvider } from '../engine/ClockContext.js';
import { resetTokenColors } from '../engine/layers/colors.js';
import type { Branch, Camera, PersonTrack, Place, Side, Tally } from '../packs/schema/index.js';

// MapLibre needs WebGL; what is under test is the layers it would be handed.
let drawn: Layer[] = [];
vi.mock('../engine/map/MapView.js', () => ({
  MapView: ({ deckLayers }: { deckLayers: Layer[] }) => {
    drawn = deckLayers;
    return null;
  },
}));

const { MapSurface } = await import('./MapSurface.js');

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
    render(
      <ClockProvider
        range={{ start: START, end: END }}
        initialNow={START + 6 * 3600_000}
        syncUrl={false}
      >
        <MapSurface
          camera={{ center: [140, 30], zoom: 4 } as Camera}
          borderYear={1941}
          branch={{ id: 'x:history', title: 'History', kind: 'historical' } as unknown as Branch}
          movement={{ routes: [route], formations: [formation], sides } as never}
          region={[130, 20, 150, 40]}
          places={[place]}
          tallies={[tally]}
          tracks={[track]}
          sides={sides}
          showCommanders
        />
      </ClockProvider>,
    );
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
});
