/** The map's side of a narration's cues (sand-4ft.5): flights, rings, and the button. */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useImperativeHandle, type ReactNode, type Ref } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { ClockProvider } from '../engine/ClockContext.js';
import type { PackLayer } from '../engine/layers/pack-layers.js';
import { NarrationContext, createNarrationChannel } from '../engine/narration-context.js';
import type { Branch, MapAnnotation, Place } from '../packs/schema/index.js';

let drawn: readonly PackLayer[] = [];
let userMoves: () => void;
const flyTo = vi.fn();
const focus = vi.fn();
vi.mock('../engine/map/MapView.js', () => ({
  MapView: ({
    layers,
    onUserMove,
    ref,
    children,
  }: {
    layers: readonly PackLayer[];
    onUserMove: () => void;
    ref?: Ref<unknown>;
    children?: ReactNode;
  }) => {
    drawn = layers;
    userMoves = onUserMove;
    useImperativeHandle(ref, () => ({
      flyTo,
      fitRegion: vi.fn(),
      getMap: () => ({ getCanvas: () => ({ focus }) }),
    }));
    return <>{children}</>;
  },
}));
const { MapSurface } = await import('./MapSurface.js');

const START = Date.UTC(1941, 11, 7);
const CUES = [
  { atSec: 0, camera: { center: [140, 30] as [number, number], zoom: 5 }, highlight: 'place:x' },
  { atSec: 5, highlight: 'x:event', annotationId: 'x:ring' },
  { atSec: 9, camera: { center: [141, 31] as [number, number], zoom: 6 } },
];
const place = { id: 'place:x', name: 'X', kind: 'city', lngLat: [140, 30] } as unknown as Place;
const ring = {
  id: 'x:ring',
  kind: 'rangeRing',
  label: 'Radar reach',
  center: [140, 30],
  radiusKm: 100,
  to: '1941-12-01T00:00:00Z',
  sources: [],
} as MapAnnotation;

function setup(highlightedEntityId?: string) {
  const channel = createNarrationChannel();
  render(
    <NarrationContext.Provider value={channel}>
      <ClockProvider range={{ start: START, end: START + 86_400_000 }} syncUrl={false}>
        <MapSurface
          camera={{ center: [140, 30], zoom: 4 }}
          borderYear={1941}
          branch={{ id: 'x:history', title: 'History', kind: 'historical' } as unknown as Branch}
          movement={{ routes: [], formations: [], sides: [] }}
          region={[130, 20, 150, 40]}
          places={[place]}
          annotations={[ring]}
          narration="cue:a"
          mapCues={CUES}
          locate={(id) => ({ at: id === 'x:event' ? [139, 29] : undefined, links: undefined })}
          highlightedEntityId={highlightedEntityId}
        />
      </ClockProvider>
    </NarrationContext.Provider>,
  );
  return (time: number) => act(() => channel.set({ reading: true, cue: 'cue:a', time }));
}
const ringed = () =>
  drawn.find((l) => l.id === 'highlight-ring')?.features.map((f) => f.properties['id']);
const resume = () => screen.queryByRole('button', { name: 'Resume map sync' });

beforeEach(() => vi.clearAllMocks());

it('flies to each cue once, rings what it names, and shows its annotation', () => {
  const at = setup();
  expect(flyTo).not.toHaveBeenCalled();
  at(0);
  expect(flyTo).toHaveBeenCalledOnce();
  expect(flyTo.mock.lastCall![0]).toMatchObject({ center: [140, 30], zoom: 5 });
  expect(ringed()).toEqual(['place:x']);
  expect(screen.queryByText('Radar reach')).toBeNull();
  at(5);
  expect(flyTo).toHaveBeenCalledOnce();
  expect(ringed()).toEqual(['x:event']);
  expect(screen.getByText('Radar reach')).toBeInTheDocument();
  at(9);
  expect(flyTo.mock.lastCall![0]).toMatchObject({ center: [141, 31], zoom: 6 });
  expect(ringed()).toBeUndefined();
});

it('stops flying when the reader takes the map, until the button is pressed', () => {
  const at = setup();
  at(0);
  expect(resume()).toBeNull();
  act(() => userMoves());
  at(9);
  expect(flyTo).toHaveBeenCalledOnce();
  fireEvent.click(resume()!);
  expect(flyTo).toHaveBeenCalledTimes(2);
  expect(flyTo.mock.lastCall![0]).toMatchObject({ center: [141, 31] });
  expect(resume()).toBeNull();
  // The button has gone, so the keyboard is put somewhere.
  expect(focus).toHaveBeenCalled();
});

it('leaves the ring on what the reader is pointing at', () => {
  const at = setup('place:x');
  at(5);
  expect(ringed()).toEqual(['place:x']);
});
