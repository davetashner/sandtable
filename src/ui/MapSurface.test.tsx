import { act, fireEvent, render, screen } from '@testing-library/react';
import { useImperativeHandle, type ReactNode, type Ref } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClockProvider } from '../engine/ClockContext.js';
import { resetTokenColors } from '../engine/layers/colors.js';
import type { PackLayer } from '../engine/layers/pack-layers.js';
import { MOTION, REDUCED_MOTION_QUERY } from '../styles/motion.js';
import type { MediaIndexEntry } from '../packs/media-index.js';
import type {
  Branch,
  Camera,
  MapAnnotation,
  PersonTrack,
  Place,
  Side,
  Tally,
} from '../packs/schema/index.js';

// MapLibre needs WebGL; what is under test is the layers it would be handed.
let drawn: readonly PackLayer[] = [];
let lastViewProps: {
  projection?: 'mercator' | 'globe' | undefined;
  styleFor?: ((theme: 'light' | 'dark', tilesUrl?: string) => unknown) | undefined;
  bottomPadding?: number | undefined;
  animatePadding?: boolean | undefined;
  onReady?:
    | ((h: { flyTo: typeof flyTo; fitRegion: typeof fitRegion; getMap: () => unknown }) => void)
    | undefined;
} = {};
let mockMap: unknown = null;
const flyTo = vi.fn();
const fitRegion = vi.fn();
vi.mock('../engine/map/MapView.js', () => ({
  MapView: ({
    layers,
    projection,
    styleFor,
    bottomPadding,
    animatePadding,
    onReady,
    ref,
    children,
  }: {
    layers: readonly PackLayer[];
    projection?: 'mercator' | 'globe' | undefined;
    styleFor?: ((theme: 'light' | 'dark', tilesUrl?: string) => unknown) | undefined;
    bottomPadding?: number | undefined;
    animatePadding?: boolean | undefined;
    onReady?:
      | ((h: { flyTo: typeof flyTo; fitRegion: typeof fitRegion; getMap: () => unknown }) => void)
      | undefined;
    ref?: Ref<unknown>;
    children?: ReactNode;
  }) => {
    drawn = layers;
    lastViewProps = { projection, styleFor, bottomPadding, animatePadding, onReady };
    useImperativeHandle(ref, () => ({ flyTo, fitRegion, getMap: () => mockMap }));
    return <>{children}</>;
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

/** What a layer's first feature carries. */
const first = (id: string, property: string) =>
  drawn.find((l) => l.id === id)!.features[0]!.properties[property];

const painted = () => ({
  place: first('places-dots', 'fill'),
  tally: first('tally-markers', 'stroke'),
  token: first('movement-tokens', 'fill'),
  commander: first('commander-rings', 'stroke'),
});

describe('<MapSurface>', () => {
  beforeEach(() => {
    resetTokenColors();
    mockMap = null;
  });
  afterEach(() => {
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.removeAttribute('style');
    resetTokenColors();
  });

  it('repaints all four layer families when the theme changes, with the clock paused', async () => {
    paint('light', '#9a2e22', '#241f16', '#9a2e23');
    render(surface());
    expect(painted()).toEqual({
      place: 'rgba(36, 31, 22, 1)',
      tally: 'rgba(154, 46, 35, 1)',
      token: 'rgba(154, 46, 34, 1)',
      commander: 'rgba(154, 46, 34, 1)',
    });

    await act(async () => {
      paint('dark', '#d45b3f', '#e9e1cb', '#e0765e');
      await Promise.resolve(); // MutationObserver reports on a microtask
    });
    expect(painted()).toEqual({
      place: 'rgba(233, 225, 203, 1)',
      tally: 'rgba(224, 118, 94, 1)',
      token: 'rgba(212, 91, 63, 1)',
      commander: 'rgba(212, 91, 63, 1)',
    });
  });

  it('emphasises and rings the formation it is told to, and lets go of it', () => {
    const radius = () => (first('movement-tokens', 'radius') as number) + 0.75; // half the stroke
    const ring = () => drawn.find((l) => l.id === 'highlight-ring');
    const { rerender } = render(surface());
    const plain = radius();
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

  it('draws an annotation in its zoom-in only, in the theme’s colours, and says it (sand-4ft.4)', async () => {
    paint('light', '#9a2e22', '#241f16', '#9a2e23');
    const annotation: MapAnnotation = {
      id: 'x:map-reach',
      kind: 'rangeRing',
      label: 'Radar reach',
      center: [140, 30],
      radiusKm: 100,
      side: 'jp',
      focus: 'x:battle',
      sources: [],
    };
    const { rerender } = render(surface({ annotations: [annotation] }));
    expect(drawn.some((l) => l.id === 'annotation-lines')).toBe(false);
    expect(screen.queryByText('Radar reach')).toBeNull();

    rerender(surface({ annotations: [annotation], focusId: 'x:battle' }));
    expect(first('annotation-lines', 'color')).toBe('rgba(154, 46, 34, 1)');
    expect(screen.getByText('Radar reach')).toBeInTheDocument();

    await act(async () => {
      paint('dark', '#d45b3f', '#e9e1cb', '#e0765e');
      await Promise.resolve();
    });
    expect(first('annotation-lines', 'color')).toBe('rgba(212, 91, 63, 1)');
  });

  describe('the spotlight (sand-4ft.3)', () => {
    /** The ids stepped back, over every layer. */
    const back = () =>
      new Set(
        drawn.flatMap((l) =>
          l.features.filter((f) => f.properties['receded']).map((f) => f.properties['id']),
        ),
      );
    const beatLinks = { formations: ['x:fleet'] };

    it('keeps what the beat links to and steps the rest back', () => {
      render(surface({ beatLinks }));
      expect(back()).toEqual(new Set(['place:x', 'x:tally/e', 'x:track']));
    });

    it('goes to what is highlighted instead, and back to the beat after', () => {
      const { rerender } = render(surface({ beatLinks }));
      rerender(surface({ beatLinks, highlightedEntityId: 'place:x' }));
      expect(back()).toEqual(new Set(['x:fleet', 'x:tally/e', 'x:track']));
      // A card the map draws nothing for leaves the beat in the light.
      rerender(surface({ beatLinks, highlightedEntityId: 'x:tech-railways' }));
      expect(back()).toEqual(new Set(['place:x', 'x:tally/e', 'x:track']));
    });

    it('lights what a battle is about along with the battle', () => {
      const battle = { highlightedEntityId: 'x:battle', highlightedAt: [140, 30] as const };
      render(surface({ ...battle, highlightedLinks: { people: ['person:x'] } }));
      expect(back()).toEqual(new Set(['place:x', 'x:tally/e', 'x:fleet']));
    });

    it('dims nothing when nothing in focus is on the map', () => {
      render(surface({ beatLinks: { people: ['person:elsewhere'], places: [] } }));
      expect(back().size).toBe(0);
    });

    it('is cleared by its switch', () => {
      render(surface({ beatLinks }));
      const button = screen.getByRole('button', { name: 'Spotlight' });
      expect(button).toHaveAttribute('aria-pressed', 'true');
      fireEvent.click(button);
      expect(button).toHaveAttribute('aria-pressed', 'false');
      expect(back().size).toBe(0);
      fireEvent.click(button);
      expect(back().size).toBeGreaterThan(0);
    });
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

  it('forwards globe projection to MapView and builds a globe style with graticule (sand-4ft.1)', () => {
    render(surface({ projection: 'globe' }));
    expect(lastViewProps.projection).toBe('globe');
    const style = lastViewProps.styleFor!('dark') as {
      projection?: { type: string };
      sources: Record<string, unknown>;
    };
    expect(style.projection).toEqual({ type: 'globe' });
    expect(style.sources['graticule']).toBeDefined();

    render(surface());
    expect(lastViewProps.projection).toBeUndefined();
    const mercator = lastViewProps.styleFor!('light') as { projection?: { type: string } };
    expect(mercator.projection).toBeUndefined();
  });

  it('forwards bottomPadding and animatePadding to MapView (sand-vys.19)', () => {
    render(surface({ bottomPadding: 150, animatePadding: true }));
    expect(lastViewProps.bottomPadding).toBe(150);
    expect(lastViewProps.animatePadding).toBe(true);
  });

  it('hides back-hemisphere place labels during globe label layout so they cannot collide with visible places', async () => {
    const honolulu = {
      id: 'place:honolulu',
      name: 'Honolulu',
      kind: 'city',
      lngLat: [-157.86, 21.31],
    } as unknown as Place;
    const london = {
      id: 'place:london',
      name: 'London',
      kind: 'city',
      lngLat: [-0.12, 51.5],
    } as unknown as Place;
    // Both project to the same screen pixel on a naive projection — globe
    // hemisphere filtering must exclude back-side London so Honolulu keeps its
    // label and slot cleanly.
    mockMap = {
      project: () => ({ x: 500, y: 300 }),
      getCenter: () => ({ lng: -175, lat: 30 }),
      getProjection: () => ({ type: 'globe' }),
      on: vi.fn(),
    };
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0);
      return 1;
    });
    try {
      render(
        surface({
          projection: 'globe',
          places: [honolulu, london],
          tallies: [],
          tracks: [],
          movement: { routes: [], formations: [], sides } as never,
        }),
      );
      await act(async () => {
        lastViewProps.onReady!({ flyTo, fitRegion, getMap: () => mockMap });
      });
      const labels = drawn
        .find((l) => l.id === 'places-labels')!
        .features.map((f) => f.properties['text']);
      expect(labels).toContain('Honolulu');
      expect(labels).not.toContain('London');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('pulses a highlighted entity for MOTION.pulseCount cycles and skips the pulse under reduced motion (sand-neh.4)', () => {
    const place = {
      id: 'place:honolulu',
      name: 'Honolulu',
      kind: 'city',
      lngLat: [-157.86, 21.31],
    } as unknown as Place;
    const frames: FrameRequestCallback[] = [];
    let reduced = false;
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    vi.stubGlobal('matchMedia', (q: string) => ({
      matches: q === REDUCED_MOTION_QUERY && reduced,
      media: q,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    const hasPulse = () => drawn.some((l) => l.id === 'highlight-pulse');
    try {
      const { unmount } = render(
        surface({ places: [place], highlightedEntityId: 'place:honolulu' }),
      );
      act(() => {
        frames.shift()!(0);
      });
      expect(hasPulse()).toBe(true);
      act(() => {
        frames.shift()!(MOTION.duration.pulse * 0.5);
      });
      expect(hasPulse()).toBe(true);
      act(() => {
        frames.shift()!(MOTION.duration.pulse * MOTION.pulseCount);
      });
      expect(hasPulse()).toBe(false);
      expect(frames).toHaveLength(0);
      unmount();

      reduced = true;
      render(surface({ places: [place], highlightedEntityId: 'place:honolulu' }));
      expect(frames).toHaveLength(0);
      expect(hasPulse()).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('draws geolocated archival photo sightline pins and opens MediaLightbox on click (sand-4ft.8)', () => {
    const photo: MediaIndexEntry = {
      id: 'media:scene/1914-mons-royal-fusiliers/royal-fusiliers-mons-colorized',
      dir: 'scenes/1914-mons-royal-fusiliers',
      original: {
        src: 'scenes/1914-mons-royal-fusiliers/royal-fusiliers-mons-colorized.png',
        width: 1609,
        height: 977,
        type: 'image/png',
      },
      variants: [
        {
          src: 'scenes/1914-mons-royal-fusiliers/.derived/royal-fusiliers-mons-colorized.w1024.webp',
          width: 1024,
          height: 622,
          type: 'image/webp',
        },
      ],
      width: 1609,
      height: 977,
      caption: 'A Company, 4th Battalion, Royal Fusiliers resting in the Grand-Place at Mons.',
      credit: 'Imperial War Museums Q 70071; public domain.',
      licence: 'public domain',
      colorized: true,
      present: true,
      cameraLocation: [3.9524, 50.4544],
      cameraBearing: 3,
      cameraBasis: 'estimated',
    };

    const { rerender } = render(surface({ media: [photo] }));
    expect(drawn.some((l) => l.id === 'media-sightlines')).toBe(true);
    expect(drawn.some((l) => l.id === 'media-pin-approx')).toBe(true);
    const pinLayer = drawn.find((l) => l.id === 'media-pins');
    expect(pinLayer?.features).toHaveLength(1);
    expect(document.querySelector('dialog.lightbox')).toBeNull();

    // Clicking the pin opens MediaLightbox with the archival photo and its provenance note
    act(() => {
      pinLayer?.onSelect?.(photo.id);
    });
    const dialog = document.querySelector('dialog.lightbox');
    expect(dialog).toBeInTheDocument();
    expect(dialog).toHaveAttribute('open');
    expect(screen.getByRole('img', { name: photo.caption })).toBeInTheDocument();
    expect(dialog?.textContent).toContain('Map viewpoint estimated from visible landmarks (≈ 3°)');

    // Switching away to a context without this photo drops pins and closes the lightbox
    rerender(surface({ media: [] }));
    expect(drawn.some((l) => l.id === 'media-pins')).toBe(false);
    expect(drawn.some((l) => l.id === 'media-sightlines')).toBe(false);
    expect(dialog).not.toHaveAttribute('open');

    // Re-opening and closing manually dismisses cleanly too
    rerender(surface({ media: [photo] }));
    act(() => {
      drawn.find((l) => l.id === 'media-pins')?.onSelect?.(photo.id);
    });
    expect(dialog).toHaveAttribute('open');
    fireEvent.click(screen.getByRole('button', { name: /Close/ }));
    expect(dialog).not.toHaveAttribute('open');
  });

  it('exposes campaign-view geolocated photo pins in the accessible map roster without focusRegion (sand-4ft.8)', () => {
    const photo: MediaIndexEntry = {
      id: 'media:scene/1914-paris-requisition-autos/requisition-des-autos-1914-08-05',
      dir: 'scenes/1914-paris-requisition-autos',
      original: {
        src: 'scenes/1914-paris-requisition-autos/requisition-des-autos-1914-08-05.jpg',
        width: 2762,
        height: 2000,
        type: 'image/jpeg',
      },
      variants: [
        {
          src: 'scenes/1914-paris-requisition-autos/.derived/requisition-des-autos-1914-08-05.w1024.webp',
          width: 1024,
          height: 741,
          type: 'image/webp',
        },
      ],
      width: 2762,
      height: 2000,
      caption: 'Motor cars requisitioned on the Esplanade des Invalides, Paris, 5 August 1914.',
      credit: 'Agence Rol, Paris, 5 August 1914; BnF Rol 41698.',
      licence: 'public domain',
      colorized: false,
      present: true,
      cameraLocation: [2.3119, 48.8606],
      cameraBearing: 170,
      cameraBasis: 'estimated',
    };

    // Campaign view (no focusRegion): clickable map pin layers are rendered, so
    // keyboard users must be able to reach the photo through the map roster.
    const { rerender } = render(surface({ media: [photo] }));
    expect(drawn.some((l) => l.id === 'media-pins')).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: /What is on the map/ }));
    const photoButton = screen.getByRole('button', {
      name: /Archival photo Motor cars requisitioned on the Esplanade des Invalides.*Estimated viewpoint · ≈ 170°/,
    });
    expect(photoButton).toBeInTheDocument();

    // Activating the roster entry opens MediaLightbox with the self-hosted photograph
    fireEvent.click(photoButton);
    const dialog = document.querySelector('dialog.lightbox');
    expect(dialog).toHaveAttribute('open');
    expect(dialog?.querySelector('img')?.getAttribute('src')).toBe(
      '/assets/media/scenes/1914-paris-requisition-autos/.derived/requisition-des-autos-1914-08-05.w1024.webp',
    );
    expect(screen.getByRole('img', { name: photo.caption })).toBeInTheDocument();
    expect(dialog?.textContent).not.toContain('Picture not in this build');

    // When no geolocated photos are rendered, none appear in the roster
    rerender(surface({ media: [] }));
    expect(screen.queryByRole('button', { name: /Archival photo/ })).toBeNull();
  });

  it('draws 3D matte-brass miniatures for Pearl Harbor and Liège flagship packs (sand-4ft.8)', () => {
    const { rerender } = render(surface({ packId: '1941-pearl-harbor' }));
    const pearl = drawn.find((l) => l.id === 'miniature-extrusions');
    expect(pearl).toBeDefined();
    expect(pearl!.features.some((f) => f.properties['id'] === 'uss-arizona#hull')).toBe(true);

    rerender(surface({ packId: '1914-schlieffen-marne' }));
    const liege = drawn.find((l) => l.id === 'miniature-extrusions');
    expect(liege).toBeDefined();
    expect(liege!.features).toHaveLength(36);
    expect(liege!.features.some((f) => f.properties['id'] === 'fort-loncin#glacis')).toBe(true);

    rerender(surface({ packId: '1917-russian-revolution' }));
    expect(drawn.some((l) => l.id === 'miniature-extrusions')).toBe(false);
  });
});
