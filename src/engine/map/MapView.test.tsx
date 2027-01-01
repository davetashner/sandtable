import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { StrictMode, createRef } from 'react';
import { easeInOut, easeOut, MOTION } from '../../styles/motion.js';

type FakePadding = { top: number; right: number; bottom: number; left: number };

// jsdom has no WebGL: stub maplibre, keep the rest real.
const maps: FakeMap[] = [];
class FakeMap {
  handlers = new Map<string, (() => void)[]>();
  layers: { id: string; type: string }[] = [];
  sources = new Map<string, unknown>();
  controls: unknown[] = [];
  padding: FakePadding = { top: 0, right: 0, bottom: 0, left: 0 };
  center: [number, number] = [0, 0];
  zoom = 0;
  moving = false;
  flyTo = vi.fn(
    (opts?: {
      center?: [number, number];
      zoom?: number;
      padding?: Partial<FakePadding>;
      duration?: number;
    }) => {
      if (opts?.center) this.center = opts.center;
      if (opts?.zoom !== undefined) this.zoom = opts.zoom;
      if (opts?.padding) this.padding = { ...this.padding, ...opts.padding };
      this.moving = (opts?.duration ?? 1) > 0;
    },
  );
  easeTo = vi.fn(
    (opts?: {
      center?: [number, number];
      zoom?: number;
      padding?: Partial<FakePadding>;
      duration?: number;
    }) => {
      if (opts?.center) this.center = opts.center;
      if (opts?.zoom !== undefined) this.zoom = opts.zoom;
      if (opts?.padding) this.padding = { ...this.padding, ...opts.padding };
      this.moving = (opts?.duration ?? 1) > 0;
    },
  );
  jumpTo = vi.fn(
    (opts?: { center?: [number, number]; zoom?: number; padding?: Partial<FakePadding> }) => {
      if (opts?.center) this.center = opts.center;
      if (opts?.zoom !== undefined) this.zoom = opts.zoom;
      if (opts?.padding) this.padding = { ...this.padding, ...opts.padding };
      this.moving = false;
    },
  );
  fitBounds = vi.fn((_bounds?: unknown, opts?: { duration?: number }) => {
    this.moving = (opts?.duration ?? 1) > 0;
  });
  setPadding = vi.fn((p: Partial<FakePadding>) => {
    this.padding = { ...this.padding, ...p };
    this.moving = false;
  });
  getPadding = vi.fn(() => ({ ...this.padding }));
  isMoving = vi.fn(() => this.moving);
  setTerrain = vi.fn();
  setStyle = vi.fn();
  remove = vi.fn();
  constructor(public opts: Record<string, unknown>) {
    if (Array.isArray(opts['center'])) this.center = opts['center'] as [number, number];
    if (typeof opts['zoom'] === 'number') this.zoom = opts['zoom'];
    maps.push(this);
  }
  canvas = document.createElement('canvas');
  addControl(c: unknown) {
    this.controls.push(c);
  }
  getCanvas() {
    return this.canvas;
  }
  standing = new Map<string, ((e?: unknown) => void)[]>();
  once(ev: string, fn: () => void) {
    this.handlers.set(ev, [...(this.handlers.get(ev) ?? []), fn]);
  }
  /** `on(event, fn)`, or `on(event, layerIds, fn)` for what is under the pointer. */
  on(ev: string, a: unknown, b?: (e?: unknown) => void) {
    const fn = b ?? (a as (e?: unknown) => void);
    this.standing.set(ev, [...(this.standing.get(ev) ?? []), fn]);
  }
  fire(ev: string, e?: unknown) {
    if (ev === 'moveend') this.moving = false;
    for (const fn of this.handlers.get(ev) ?? []) fn();
    this.handlers.delete(ev);
    for (const fn of this.standing.get(ev) ?? []) fn(e);
  }
  getSource(id: string) {
    return this.sources.get(id);
  }
  addSource(id: string, src: unknown) {
    const stored = src as { data?: unknown; setData?: (d: unknown) => void };
    stored.setData = (d: unknown) => {
      stored.data = d;
    };
    this.sources.set(id, stored);
  }
  removeSource(id: string) {
    this.sources.delete(id);
  }
  getLayer(id: string) {
    return this.layers.find((l) => l.id === id);
  }
  addLayer(l: { id: string; type: string }) {
    this.layers.push(l);
  }
  removeLayer(id: string) {
    this.layers = this.layers.filter((l) => l.id !== id);
  }
  images = new Map<string, unknown>();
  hasImage(id: string) {
    return this.images.has(id);
  }
  addImage(id: string, image: unknown) {
    this.images.set(id, image);
  }
  setPaintProperty = vi.fn();
  setFeatureState = vi.fn();
  /** What a new style does to everything mounted on the old one. */
  wipe() {
    this.layers = [];
    this.sources.clear();
    this.images.clear();
  }
  getStyle() {
    return {
      layers: [
        { id: 'water', type: 'fill' },
        { id: 'places', type: 'symbol' },
      ],
    };
  }
}
vi.mock('maplibre-gl', () => ({
  Map: FakeMap,
  NavigationControl: class {},
  ScaleControl: class {},
  addProtocol: vi.fn(),
  setWorkerUrl: vi.fn(),
}));
vi.mock('maplibre-gl/dist/maplibre-gl.css', () => ({}));
vi.mock('maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url', () => ({
  default: '/app/maplibre-gl-worker-bundled.js',
}));
vi.mock('pmtiles', () => ({
  Protocol: class {
    tile = vi.fn();
  },
}));

import { circles, recede, type PackLayer } from '../layers/pack-layers.js';
import {
  DEFAULT_TERRAIN_EXAGGERATION,
  HILLSHADE_LAYER_ID,
  HILLSHADE_SOURCE,
  TERRAIN_SOURCE,
  resetTerrainProbeCache,
  setTerrainArchiveStatusOverridesForTest,
} from './terrain.js';
import type { MapHandle as Handle } from './MapView.js';

const { MapView } = await import('./MapView.js');
const { addProtocol, setWorkerUrl } = await import('maplibre-gl');

const EMPTY_STYLE = () => ({ version: 8 as const, sources: {}, layers: [] });

describe('<MapView>', () => {
  beforeEach(() => {
    maps.length = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          type: 'FeatureCollection',
          attribution: 'test',
          features: [{ type: 'Feature', properties: { NAME: 'X', SUBJECTO: 'X' } }],
        }),
      })),
    );
  });

  it('registers the bundled MapLibre worker and leaves the map object alone (sand-2fw)', () => {
    render(
      <MapView
        camera={{ center: [4.2, 49.7], zoom: 6.3 }}
        theme="light"
        styleFor={() => ({ version: 8, sources: {}, layers: [] })}
      />,
    );
    // Production builds must not resolve the worker relative to the bundle
    // (maplibre-gl 6 default), but to the URL Vite emitted for it.
    expect(vi.mocked(setWorkerUrl)).toHaveBeenCalledWith('/app/maplibre-gl-worker-bundled.js');
    // Registers the wrapped PMTiles protocol handler so missing raster DEM tiles
    // settle as errors rather than hanging MapLibre's ImageRequest queue.
    const pmtilesRegistration = vi
      .mocked(addProtocol)
      .mock.calls.find(([scheme]) => scheme === 'pmtiles');
    expect(pmtilesRegistration).toBeDefined();
    expect(typeof pmtilesRegistration?.[1]).toBe('function');
    // No reaching into MapLibre's private camera (sand-vys.12).
    expect('transform' in maps[0]!).toBe(false);
  });

  describe("the pack's own layers (sand-vys.12)", () => {
    const token = (id: string, onSelect?: (d: { id: string }) => void) =>
      circles(
        'movement-tokens',
        [{ id, position: [4, 50] as [number, number] }],
        () => ({ radius: 7, fill: [1, 2, 3, 255] }),
        onSelect,
      );
    const view = (layers: PackLayer[], theme: 'light' | 'dark' = 'light') => (
      <MapView
        camera={{ center: [4.2, 49.7], zoom: 6.3 }}
        theme={theme}
        layers={layers}
        styleFor={EMPTY_STYLE}
      />
    );
    const drawnIds = (map: FakeMap) =>
      (
        map.getSource('pack-movement') as { data: { features: { properties: { id: string } }[] } }
      ).data.features.map((f) => f.properties.id);

    it('waits for the style, then draws, and follows the layers it is handed', () => {
      const { rerender } = render(view([token('a')]));
      const map = maps[0]!;
      expect(map.getSource('pack-movement')).toBeUndefined();
      act(() => map.fire('style.load'));
      expect(drawnIds(map)).toEqual(['a']);
      rerender(view([token('b')]));
      expect(drawnIds(map)).toEqual(['b']);
    });

    it('touches nothing while a new theme loads, and draws again on the new style', () => {
      const { rerender } = render(view([token('a')]));
      const map = maps[0]!;
      act(() => map.fire('style.load'));

      map.setStyle.mockImplementation(() => map.wipe());
      const add = vi.spyOn(map, 'addLayer');
      rerender(view([token('b')], 'dark'));
      expect(map.setStyle).toHaveBeenCalled();
      expect(add).not.toHaveBeenCalled(); // `addLayer` throws on a style still loading

      act(() => map.fire('style.load'));
      expect(drawnIds(map)).toEqual(['b']);
    });

    it('opens what is clicked, with the handler of the moment, and points at what can be', () => {
      const first = vi.fn();
      const second = vi.fn();
      const { rerender } = render(view([token('a', first)]));
      const map = maps[0]!;
      act(() => map.fire('style.load'));
      rerender(view([token('a', second)]));
      map.fire('click', {
        features: [{ layer: { id: 'movement-tokens' }, properties: { id: 'a' } }],
      });
      expect(first).not.toHaveBeenCalled();
      expect(second).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }));

      map.fire('mouseenter');
      expect(map.canvas.style.cursor).toBe('pointer');
      map.fire('mouseleave');
      expect(map.canvas.style.cursor).toBe('');
    });
  });

  describe('the spotlight (sand-4ft.3)', () => {
    const armies = circles(
      'movement-tokens',
      ['a', 'b'].map((id) => ({ id, position: [4, 50] as [number, number] })),
      () => ({ radius: 7 }),
    );
    const view = (lit: 'a' | 'b', theme: 'light' | 'dark' = 'light') => (
      <MapView
        camera={{ center: [4.2, 49.7], zoom: 6.3 }}
        theme={theme}
        layers={recede([armies], (id) => id === lit)}
        styleFor={EMPTY_STYLE}
      />
    );
    /** Every opacity a token has been given, in order. */
    const opacities = (map: FakeMap, id: string) =>
      map.setFeatureState.mock.calls
        .filter(([target]) => target.source === 'pack-movement' && target.id === id)
        .map(([, state]) => state.opacity as number);

    it('crossfades from one subject to the next, and opens a new style at its level', async () => {
      const { rerender } = render(view('a'));
      const map = maps[0]!;
      act(() => map.fire('style.load'));
      expect(opacities(map, 'b')).toEqual([0.35]);
      rerender(view('b'));
      await vi.waitFor(() => expect(opacities(map, 'b').at(-1)).toBe(1));
      expect(opacities(map, 'a').at(-1)).toBe(0.35);
      for (const id of ['a', 'b'])
        expect(opacities(map, id).some((o) => o > 0.35 && o < 1)).toBe(true);

      map.setStyle.mockImplementation(() => map.wipe());
      map.setFeatureState.mockClear();
      rerender(view('b', 'dark'));
      expect(map.setFeatureState).not.toHaveBeenCalled();
      act(() => map.fire('style.load'));
      expect(opacities(map, 'a')).toEqual([0.35]);
    });

    it('passes at once for a reader who asked for less motion', () => {
      vi.stubGlobal('matchMedia', (q: string) => ({
        media: q,
        matches: q.includes('prefers-reduced-motion'),
        addEventListener: () => {},
        removeEventListener: () => {},
      }));
      try {
        const { rerender } = render(view('a'));
        const map = maps[0]!;
        act(() => map.fire('style.load'));
        rerender(view('b'));
        expect(opacities(map, 'a')).toEqual([0.35]);
        expect(opacities(map, 'b')).toEqual([0.35, 1]);
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it('opens the card of a receded token', () => {
      const onSelect = vi.fn();
      const token = circles(
        'movement-tokens',
        [{ id: 'a', position: [4, 50] as [number, number] }],
        () => ({ radius: 7 }),
        onSelect,
      );
      render(
        <MapView
          camera={{ center: [4.2, 49.7], zoom: 6.3 }}
          theme="light"
          layers={[token]}
          styleFor={EMPTY_STYLE}
        />,
      );
      maps[0]!.fire('click', {
        features: [{ layer: { id: 'movement-tokens-receded' }, properties: { id: 'a' } }],
      });
      expect(onSelect).toHaveBeenCalled();
    });
  });

  it('mounts with the camera, loads borders after style load, and exposes the camera API', async () => {
    const ref = createRef<Handle>();
    const onReady = vi.fn();
    render(
      <MapView
        ref={ref}
        camera={{ center: [4.2, 49.7], zoom: 6.3 }}
        borderYear={1914}
        theme="light"
        onReady={onReady}
        styleFor={() => ({ version: 8, sources: {}, layers: [] })}
      />,
    );
    expect(screen.getByRole('region', { name: 'Map' })).toBeInTheDocument();
    const map = maps[0]!;
    expect(map.opts['center']).toEqual([4.2, 49.7]);
    expect(map.opts['zoom']).toBe(6.3);

    await act(async () => {
      map.fire('style.load');
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(onReady).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith('/assets/geo/borders/1914.geojson');
    await vi.waitFor(() => expect(map.getSource('borders')).toBeDefined());
    expect(map.layers.map((l) => l.id).filter((id) => id.startsWith('borders'))).toEqual([
      'borders-fill',
      'borders-line',
      'borders-label',
      // The island rings draw and fade on their own schedule (`sand-neh.34`).
      'borders-island-fill',
      'borders-island-line',
    ]);

    ref.current!.flyTo({ center: [2.35, 48.86], zoom: 9 });
    expect(map.flyTo).toHaveBeenCalledWith(
      expect.objectContaining({
        center: [2.35, 48.86],
        zoom: 9,
        duration: MOTION.duration.camera,
        curve: MOTION.cameraCurve,
        easing: easeInOut,
      }),
    );
    ref.current!.flyTo({ zoom: 5, duration: 0 });
    expect(map.jumpTo).toHaveBeenCalled();
    ref.current!.fitRegion([0, 47, 9, 52]);
    expect(map.fitBounds).toHaveBeenCalledWith(
      [
        [0, 47],
        [9, 52],
      ],
      expect.objectContaining({
        padding: 40,
        duration: MOTION.duration.camera,
        curve: MOTION.cameraCurve,
        easing: easeInOut,
      }),
    );
    ref.current!.fitRegion([0, 47, 9, 52], { duration: 0 });
    expect(map.fitBounds).toHaveBeenLastCalledWith(
      [
        [0, 47],
        [9, 52],
      ],
      expect.not.objectContaining({ curve: expect.anything(), easing: expect.anything() }),
    );
  });

  // sand-lry.22: a Pacific theatre runs east from a bigger number to a smaller
  // one. Handed over as written, the four corners have their minimum at -155
  // and their maximum at 99, and the camera frames the other 254° of the
  // world; unwrapped, the box is an ordinary 106°-wide interval.
  it('unwraps a region that crosses the antimeridian before fitting it', () => {
    const ref = createRef<Handle>();
    render(
      <MapView
        ref={ref}
        camera={{ center: [-175, 30], zoom: 2.6 }}
        styleFor={() => ({ version: 8, sources: {}, layers: [] })}
      />,
    );
    const map = maps.at(-1)!;

    ref.current!.fitRegion([99, -12, -155, 52]);
    expect(map.fitBounds).toHaveBeenCalledWith(
      [
        [99, -12],
        [205, 52],
      ],
      expect.anything(),
    );

    // An assault box a fifth of a degree wide that happens to straddle 180°.
    ref.current!.fitRegion([179.95, 28.1, -179.95, 28.3], { maxZoom: 11 });
    expect(map.fitBounds).toHaveBeenLastCalledWith(
      [
        [179.95, 28.1],
        [180.05, 28.3],
      ],
      expect.objectContaining({ maxZoom: 11 }),
    );

    // A full longitude band does not cross, and is passed straight through.
    ref.current!.fitRegion([-180, -12, 180, 52]);
    expect(map.fitBounds).toHaveBeenLastCalledWith(
      [
        [-180, -12],
        [180, 52],
      ],
      expect.anything(),
    );
  });

  it('says when the reader moves the map, and not when the app does (sand-vys.5)', () => {
    const first = vi.fn();
    const second = vi.fn();
    const view = (onUserMove: () => void) => (
      <MapView
        camera={{ center: [4.2, 49.7], zoom: 6.3 }}
        theme="light"
        onUserMove={onUserMove}
        styleFor={EMPTY_STYLE}
      />
    );
    const { rerender } = render(view(first));
    maps[0]!.fire('movestart', {}); // a flight, or a resize
    expect(first).not.toHaveBeenCalled();
    maps[0]!.fire('movestart', { originalEvent: new Event('touchstart') });
    expect(first).toHaveBeenCalledTimes(1);
    // MapLibre does not say that a wheel caused the move that follows it.
    maps[0]!.fire('wheel', { originalEvent: new Event('wheel') });
    maps[0]!.fire('movestart', {});
    expect(first).toHaveBeenCalledTimes(2);

    // The map outlives the render, so it has to hear the callback of the moment.
    rerender(view(second));
    maps[0]!.fire('movestart', { originalEvent: new Event('mousedown') });
    expect(first).toHaveBeenCalledTimes(2);
    expect(second).toHaveBeenCalledTimes(1);
  });

  // sand-pmz.4: the canvas is the only focusable thing on the map, MapLibre
  // gives it tabindex but no name, and a camera flight is motion like any
  // other.
  describe('the keyboard and the reader who asked for less motion', () => {
    const mount = () => {
      const ref = createRef<Handle>();
      render(
        <MapView
          ref={ref}
          camera={{ center: [4.2, 49.7], zoom: 6.3 }}
          theme="light"
          styleFor={() => ({ version: 8, sources: {}, layers: [] })}
        />,
      );
      return { ref, map: maps[0]! };
    };

    it('names the canvas and says which keys drive it', () => {
      const { map } = mount();
      expect(map.getCanvas().getAttribute('aria-label')).toMatch(/arrow keys.*plus and minus/i);
    });

    it('keeps the global shortcuts off the map', () => {
      mount();
      expect(screen.getByRole('region', { name: 'Map' })).toHaveAttribute('data-owns-keys');
    });

    it('jumps instead of flying under prefers-reduced-motion', () => {
      // jsdom ships no matchMedia at all, which is why the app treats its
      // absence as "no preference"; install one that has the preference.
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        value: (q: string) => ({ matches: q.includes('reduced-motion'), media: q }),
      });
      const { ref, map } = mount();
      ref.current!.flyTo({ center: [2.35, 48.86], zoom: 9 });
      expect(map.flyTo).not.toHaveBeenCalled();
      expect(map.jumpTo).toHaveBeenCalled();
      ref.current!.fitRegion([0, 47, 9, 52]);
      expect(map.fitBounds).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ duration: 0 }),
      );
      expect(map.fitBounds).not.toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ curve: expect.anything() }),
      );
      delete (window as { matchMedia?: unknown }).matchMedia;
    });
  });

  it('is ready with the style even when the basemap never finishes loading', async () => {
    // `load` also waits for the first tiles. When the tile source cannot be
    // read it never fires, and the screen-space label layout that hangs off
    // `onReady` never runs — every pack label falls back to its default slot
    // and the army and place names pile up (sand-1l0.15).
    const onReady = vi.fn();
    render(
      <MapView
        camera={{ center: [4.2, 49.7], zoom: 6.3 }}
        borderYear={1914}
        theme="light"
        onReady={onReady}
        styleFor={() => ({ version: 8, sources: {}, layers: [] })}
      />,
    );
    const map = maps[0]!;
    await act(async () => {
      map.fire('style.load');
      await Promise.resolve();
    });
    expect(onReady).toHaveBeenCalledTimes(1);

    // …and the next style, after a theme change, does not announce again.
    await act(async () => {
      map.fire('style.load');
      await Promise.resolve();
    });
    expect(onReady).toHaveBeenCalledTimes(1);
  });

  describe('an archive that is not in the bucket (sand-lry.18)', () => {
    const warn = () => vi.spyOn(console, 'warn').mockImplementation(() => {});
    const notice = () => screen.queryByText(/basemap for this map is not on the table/i);

    const mount = (tilesUrl: string) =>
      render(
        <MapView
          camera={{ center: [172.98, 1.35], zoom: 12 }}
          theme="light"
          tilesUrl={tilesUrl}
          styleFor={() => ({ version: 8, sources: {}, layers: [] })}
        />,
      );

    it('says so on the map, once, however many tiles fail', () => {
      const spy = warn();
      mount('/assets/tiles/betio-z14.pmtiles');
      const map = maps[0]!;
      expect(notice()).toBeNull();
      act(() => {
        map.fire('error', { sourceId: 'basemap', error: new Error('404') });
        map.fire('error', { sourceId: 'basemap', error: new Error('404') });
        map.fire('error', { sourceId: 'basemap', error: new Error('404') });
      });
      // The failure has a face, and the campaign underneath is still readable:
      // a line laid on the map, not a page over it.
      expect(notice()).toBeInTheDocument();
      expect(screen.getByRole('status')).toBeInTheDocument();
      expect(screen.getByRole('region')).toContainElement(notice());
      // One warning for a developer, not one per range request — registering
      // this listener is also what stops MapLibre logging each of them.
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy.mock.calls[0]).toContain('/assets/tiles/betio-z14.pmtiles');
      spy.mockRestore();
    });

    it('leaves an error from anything else alone', () => {
      const spy = warn();
      mount('/assets/tiles/central-europe-z10.pmtiles');
      act(() => {
        maps[0]!.fire('error', { sourceId: 'borders', error: new Error('nope') });
      });
      expect(notice()).toBeNull();
      spy.mockRestore();
    });

    it('asks again when a zoom-in swaps the archive', () => {
      const spy = warn();
      const { rerender } = mount('/assets/tiles/betio-z14.pmtiles');
      act(() => {
        maps[0]!.fire('error', { sourceId: 'basemap', error: new Error('404') });
      });
      expect(notice()).toBeInTheDocument();
      rerender(
        <MapView
          camera={{ center: [172.98, 1.35], zoom: 12 }}
          theme="light"
          tilesUrl="/assets/tiles/central-europe-z10.pmtiles"
          styleFor={() => ({ version: 8, sources: {}, layers: [] })}
        />,
      );
      // The verdict belonged to the archive, not to the map.
      expect(notice()).toBeNull();
      spy.mockRestore();
    });
  });
});

describe('<MapView> front line (sand-g80.1)', () => {
  const at = (d: string) => Date.parse(`${d}T00:00:00Z`);
  const snapshot = (date: string) => ({
    type: 'Feature',
    id: `front:${date}`,
    properties: { date, at: at(date), label: date, precision: 'medium', sources: [], through: [] },
    geometry: {
      type: 'LineString',
      coordinates: [
        [2.75, 51.13],
        [7.15, 47.5],
      ],
    },
  });
  const SERIES = {
    type: 'FeatureCollection',
    attribution: 'front test',
    features: ['1914-11-25', '1917-04-05', '1918-11-11'].map(snapshot),
  };

  /** Answers the front-line URL with the series and everything else with borders. */
  const stubFetch = () => {
    const fetchMock = vi.fn(async (url: string) => ({
      ok: true,
      json: async () =>
        url.includes('/front/')
          ? SERIES
          : { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {} }] },
    }));
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  };

  const mount = async (props: { frontSeries?: string; frontAt?: number }) => {
    const view = render(
      <MapView camera={{ center: [4, 50], zoom: 6 }} styleFor={EMPTY_STYLE} {...props} />,
    );
    const map = maps.at(-1)!;
    await act(async () => {
      map.fire('style.load');
    });
    return { view, map };
  };

  beforeEach(() => {
    maps.length = 0;
    stubFetch();
  });

  it('draws nothing at all when the pack names no series', async () => {
    const { map } = await mount({ frontAt: at('1917-01-01') });
    expect(vi.mocked(fetch).mock.calls.flat()).not.toContain(
      '/assets/geo/front/western-front.geojson',
    );
    expect(map.layers.filter((l) => l.id.startsWith('front'))).toEqual([]);
  });

  it('fetches the named series and mounts its layers once the style is ready', async () => {
    const { map } = await mount({ frontSeries: 'western-front', frontAt: at('1917-06-01') });
    await vi.waitFor(() => expect(map.getSource('front')).toBeDefined());
    expect(fetch).toHaveBeenCalledWith('/assets/geo/front/western-front.geojson');
    expect(map.layers.filter((l) => l.id.startsWith('front')).map((l) => l.id)).toEqual([
      'front-halo',
      'front-wash-central',
      'front-wash-entente',
      'front-line',
      'front-line-approx',
    ]);
  });

  it('holds the snapshot in force at the clock, not the first or the last', async () => {
    const { map } = await mount({ frontSeries: 'western-front', frontAt: at('1917-06-01') });
    await vi.waitFor(() => expect(map.getSource('front')).toBeDefined());
    const source = map.getSource('front') as { data: { features: { id: string }[] } };
    expect(source.data.features.map((f) => f.id)).toEqual(['front:1917-04-05']);
  });

  it('draws no line before the front was continuous', async () => {
    const { map } = await mount({ frontSeries: 'western-front', frontAt: at('1914-09-06') });
    await vi.waitFor(() => expect(map.getSource('front')).toBeDefined());
    const source = map.getSource('front') as { data: { features: unknown[] } };
    expect(source.data.features).toEqual([]);
  });

  it('moving the clock swaps the snapshot without refetching the series', async () => {
    const { view, map } = await mount({ frontSeries: 'western-front', frontAt: at('1915-01-01') });
    await vi.waitFor(() => expect(map.getSource('front')).toBeDefined());
    const fetches = vi.mocked(fetch).mock.calls.length;

    await act(async () => {
      view.rerender(
        <MapView
          camera={{ center: [4, 50], zoom: 6 }}
          styleFor={EMPTY_STYLE}
          frontSeries="western-front"
          frontAt={at('1918-11-11')}
        />,
      );
    });
    const source = map.getSource('front') as { data: { features: { id: string }[] } };
    expect(source.data.features.map((f) => f.id)).toEqual(['front:1918-11-11']);
    expect(vi.mocked(fetch).mock.calls.length).toBe(fetches);
  });
});

describe('<MapView> front line waits for the style (sand-g80.1)', () => {
  const at = (d: string) => Date.parse(`${d}T00:00:00Z`);
  const SERIES = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: 'front:1914-11-25',
        properties: { date: '1914-11-25', at: at('1914-11-25'), precision: 'medium' },
        geometry: {
          type: 'LineString',
          coordinates: [
            [2.75, 51.13],
            [7.15, 47.5],
          ],
        },
      },
    ],
  };

  beforeEach(() => {
    maps.length = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => SERIES })),
    );
  });

  /** `addLayer` throws on a style still loading — 46 visual-gate scenes died of exactly this. */
  it('does not touch the map until the style is loaded', async () => {
    render(
      <MapView
        camera={{ center: [4, 50], zoom: 6 }}
        styleFor={EMPTY_STYLE}
        frontSeries="western-front"
        frontAt={at('1917-01-01')}
      />,
    );
    const map = maps.at(-1)!;
    await act(async () => {
      await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    });
    expect(map.layers).toEqual([]);
    expect(map.getSource('front')).toBeUndefined();

    await act(async () => map.fire('style.load'));
    expect(map.layers.map((l) => l.id).filter((id) => id.startsWith('front'))).toEqual([
      'front-halo',
      'front-wash-central',
      'front-wash-entente',
      'front-line',
      'front-line-approx',
    ]);
  });
});

describe('<MapView> globe projection and war-room vignette (sand-4ft.1)', () => {
  beforeEach(() => {
    maps.length = 0;
  });

  it('renders a non-interactive war-room vignette overlay and stamps data-projection', () => {
    const { container, rerender } = render(
      <MapView camera={{ center: [4.2, 49.7], zoom: 6.3 }} theme="light" styleFor={EMPTY_STYLE} />,
    );
    const region = screen.getByRole('region', { name: 'Map' });
    expect(region).toHaveAttribute('data-projection', 'mercator');
    const vignette = container.querySelector('.mapview__vignette');
    expect(vignette).toBeInTheDocument();
    expect(vignette).toHaveAttribute('aria-hidden', 'true');

    rerender(
      <MapView
        camera={{ center: [-175, 30], zoom: 2.6 }}
        theme="dark"
        projection="globe"
        styleFor={EMPTY_STYLE}
      />,
    );
    expect(region).toHaveAttribute('data-projection', 'globe');
    expect(region).toHaveAttribute('data-theme', 'dark');
  });

  it('passes native globe projection into the default style and updates when projection switches', () => {
    const { rerender } = render(
      <MapView camera={{ center: [-175, 30], zoom: 2.6 }} theme="dark" projection="globe" />,
    );
    const map = maps[0]!;
    const initialStyle = map.opts['style'] as {
      projection?: { type: string };
      sky?: Record<string, unknown>;
    };
    expect(initialStyle.projection).toEqual({ type: 'globe' });
    expect(initialStyle.sky).toBeDefined();

    rerender(
      <MapView camera={{ center: [-175, 30], zoom: 2.6 }} theme="dark" projection="mercator" />,
    );
    expect(map.setStyle).toHaveBeenCalledTimes(1);
    const nextStyle = map.setStyle.mock.calls[0]![0] as {
      projection?: { type: string };
      sky?: Record<string, unknown>;
    };
    expect(nextStyle.projection).toBeUndefined();
    expect(nextStyle.sky).toBeUndefined();
  });

  it('wires selectable layer clicks and antimeridian bounds unwrapping under the default globe style', () => {
    const ref = createRef<Handle>();
    const onSelect = vi.fn();
    const fleet = circles(
      'movement-tokens',
      [{ id: '1941-pearl-harbor:kido-butai', position: [-158, 23] as [number, number] }],
      () => ({ radius: 7, fill: [1, 2, 3, 255] }),
      onSelect,
    );
    render(
      <MapView
        ref={ref}
        camera={{ center: [-175, 30], zoom: 2.6 }}
        projection="globe"
        layers={[fleet]}
      />,
    );
    const map = maps[0]!;
    const style = map.opts['style'] as {
      projection?: { type: string };
      layers: { id: string }[];
    };
    expect(style.projection).toEqual({ type: 'globe' });
    expect(style.layers.some((l) => l.id === 'graticule')).toBe(true);
    act(() => map.fire('style.load'));

    // Unit-level callback wiring; live WebGL hit-testing and Pacific framing are
    // verified against the real MapLibre globe in scripts/lib/visual-scenes.mjs.
    map.fire('click', {
      features: [
        { layer: { id: 'movement-tokens' }, properties: { id: '1941-pearl-harbor:kido-butai' } },
      ],
    });
    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({ id: '1941-pearl-harbor:kido-butai' }),
    );

    ref.current!.fitRegion([99, -12, -155, 52]);
    expect(map.fitBounds).toHaveBeenCalledWith(
      [
        [99, -12],
        [205, 52],
      ],
      expect.anything(),
    );
  });
});

describe('<MapView> self-hosted 3D terrain & shaded relief (sand-4ft.7)', () => {
  const makeHeader = (tileType: number, addressedTiles: number) => {
    const buf = new Uint8Array(127);
    for (let i = 0; i < 7; i++) buf[i] = 'PMTiles'.charCodeAt(i);
    buf[7] = 3;
    const view = new DataView(buf.buffer);
    view.setUint32(72, addressedTiles, true);
    buf[99] = tileType;
    return buf.buffer;
  };

  beforeEach(() => {
    maps.length = 0;
    resetTerrainProbeCache();
  });

  it('makes zero DEM requests and mounts nothing when terrainTilesUrl is omitted', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const onTerrainAvailable = vi.fn();
    render(
      <MapView
        camera={{ center: [4.2, 49.7], zoom: 6.3 }}
        theme="light"
        styleFor={EMPTY_STYLE}
        onTerrainAvailable={onTerrainAvailable}
      />,
    );
    const map = maps[0]!;
    act(() => map.fire('style.load'));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(map.getSource(HILLSHADE_SOURCE)).toBeUndefined();
    expect(map.getSource(TERRAIN_SOURCE)).toBeUndefined();
    expect(map.getLayer(HILLSHADE_LAYER_ID)).toBeUndefined();
    expect(screen.getByRole('region', { name: 'Map' })).not.toHaveAttribute('data-terrain');
    expect(onTerrainAvailable).toHaveBeenCalledWith(false);
  });

  it('gates planned manifest archives before fetching so zero requests or console errors occur', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const onTerrainAvailable = vi.fn();

    render(
      <MapView
        camera={{ center: [-157.96, 21.42], zoom: 10 }}
        theme="light"
        terrainTilesUrl="/assets/tiles/oahu-dem-z12.pmtiles"
        terrain3d
        onTerrainAvailable={onTerrainAvailable}
        styleFor={EMPTY_STYLE}
      />,
    );
    const map = maps[0]!;
    act(() => map.fire('style.load'));
    await act(async () => {
      await Promise.resolve();
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(onTerrainAvailable).toHaveBeenLastCalledWith(false);
    expect(map.getSource(HILLSHADE_SOURCE)).toBeUndefined();
    expect(map.getSource(TERRAIN_SOURCE)).toBeUndefined();
    expect(map.getLayer(HILLSHADE_LAYER_ID)).toBeUndefined();
    expect(screen.getByRole('region', { name: 'Map' })).not.toHaveAttribute('data-terrain');
    expect(warnSpy).not.toHaveBeenCalled();
    expect(errSpy).not.toHaveBeenCalled();
    warnSpy.mockRestore();
    errSpy.mockRestore();
  });

  it('degrades cleanly with zero console errors when an uploaded archive is stubbed offline or missing', async () => {
    setTerrainArchiveStatusOverridesForTest({
      'stub-dem': 'uploaded',
      'missing-dem': 'uploaded',
    });
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const onTerrainAvailable = vi.fn();
    const stubMvtHeader = makeHeader(1, 0); // exact offline visual:check stub shape
    const fetchMock = vi.fn(async (url: string) =>
      url.includes('stub')
        ? { ok: true, arrayBuffer: async () => stubMvtHeader }
        : { ok: false, status: 404 },
    );
    vi.stubGlobal('fetch', fetchMock);

    const { rerender } = render(
      <MapView
        camera={{ center: [-157.96, 21.42], zoom: 10 }}
        theme="light"
        terrainTilesUrl="/assets/tiles/stub-dem.pmtiles"
        terrain3d
        onTerrainAvailable={onTerrainAvailable}
        styleFor={EMPTY_STYLE}
      />,
    );
    const map = maps[0]!;
    act(() => map.fire('style.load'));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await act(async () => {
      await Promise.resolve();
    });
    expect(onTerrainAvailable).toHaveBeenLastCalledWith(false);
    expect(map.getSource(HILLSHADE_SOURCE)).toBeUndefined();
    expect(map.getSource(TERRAIN_SOURCE)).toBeUndefined();
    expect(map.getLayer(HILLSHADE_LAYER_ID)).toBeUndefined();
    expect(screen.getByRole('region', { name: 'Map' })).not.toHaveAttribute('data-terrain');

    onTerrainAvailable.mockClear();
    rerender(
      <MapView
        camera={{ center: [-157.96, 21.42], zoom: 10 }}
        theme="light"
        terrainTilesUrl="/assets/tiles/missing-dem.pmtiles"
        terrain3d
        onTerrainAvailable={onTerrainAvailable}
        styleFor={EMPTY_STYLE}
      />,
    );
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await act(async () => {
      await Promise.resolve();
    });
    expect(onTerrainAvailable).toHaveBeenLastCalledWith(false);
    expect(map.getSource(TERRAIN_SOURCE)).toBeUndefined();
    expect(warnSpy).not.toHaveBeenCalled();
    expect(errSpy).not.toHaveBeenCalled();
    warnSpy.mockRestore();
    errSpy.mockRestore();
  });

  it('mounts DEM hillshade + 3D terrain when reachable, toggles 2D/3D, and drops cleanly on source error', async () => {
    setTerrainArchiveStatusOverridesForTest({
      'oahu-dem-z12': 'uploaded',
      'liege-meuse-dem-z12': 'uploaded',
    });
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const onTerrainAvailable = vi.fn();
    const pngDemHeader = makeHeader(2, 64);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, arrayBuffer: async () => pngDemHeader })),
    );

    const { rerender } = render(
      <MapView
        camera={{ center: [-157.96, 21.42], zoom: 10 }}
        theme="light"
        terrainTilesUrl="/assets/tiles/oahu-dem-z12.pmtiles"
        terrain3d
        onTerrainAvailable={onTerrainAvailable}
        styleFor={EMPTY_STYLE}
      />,
    );
    const map = maps[0]!;
    act(() => map.fire('style.load'));

    await vi.waitFor(() => expect(onTerrainAvailable).toHaveBeenCalledWith(true));
    await vi.waitFor(() => expect(map.getSource(TERRAIN_SOURCE)).toBeDefined());
    expect(map.getSource(HILLSHADE_SOURCE)).toBeDefined();
    expect(map.getLayer(HILLSHADE_LAYER_ID)).toBeDefined();
    expect(map.setTerrain).toHaveBeenLastCalledWith({
      source: TERRAIN_SOURCE,
      exaggeration: DEFAULT_TERRAIN_EXAGGERATION,
    });
    expect(screen.getByRole('region', { name: 'Map' })).toHaveAttribute('data-terrain', '3d');

    // Switch to 2D: clears 3D mesh and removes 3D DEM source while keeping hillshade mounted
    rerender(
      <MapView
        camera={{ center: [-157.96, 21.42], zoom: 10 }}
        theme="light"
        terrainTilesUrl="/assets/tiles/oahu-dem-z12.pmtiles"
        terrain3d={false}
        onTerrainAvailable={onTerrainAvailable}
        styleFor={EMPTY_STYLE}
      />,
    );
    expect(map.setTerrain).toHaveBeenLastCalledWith(null);
    expect(map.getSource(TERRAIN_SOURCE)).toBeUndefined();
    expect(map.getSource(HILLSHADE_SOURCE)).toBeDefined();
    expect(map.getLayer(HILLSHADE_LAYER_ID)).toBeDefined();
    expect(screen.getByRole('region', { name: 'Map' })).toHaveAttribute('data-terrain', '2d');

    // Runtime DEM source error on either 3D terrain or hillshade degrades cleanly with zero warnings
    rerender(
      <MapView
        camera={{ center: [-157.96, 21.42], zoom: 10 }}
        theme="light"
        terrainTilesUrl="/assets/tiles/oahu-dem-z12.pmtiles"
        terrain3d
        onTerrainAvailable={onTerrainAvailable}
        styleFor={EMPTY_STYLE}
      />,
    );
    expect(map.getSource(TERRAIN_SOURCE)).toBeDefined();
    expect(map.getSource(HILLSHADE_SOURCE)).toBeDefined();

    act(() => {
      map.fire('error', { sourceId: TERRAIN_SOURCE, error: new Error('3d tile decode') });
    });
    expect(map.getSource(HILLSHADE_SOURCE)).toBeUndefined();
    expect(map.getSource(TERRAIN_SOURCE)).toBeUndefined();
    expect(map.getLayer(HILLSHADE_LAYER_ID)).toBeUndefined();
    expect(onTerrainAvailable).toHaveBeenLastCalledWith(false);
    expect(screen.queryByText(/basemap for this map is not on the table/i)).toBeNull();

    // Switch to another reachable archive and confirm hillshade source error also degrades cleanly
    rerender(
      <MapView
        camera={{ center: [5.57, 50.63], zoom: 10 }}
        theme="light"
        terrainTilesUrl="/assets/tiles/liege-meuse-dem-z12.pmtiles"
        terrain3d
        onTerrainAvailable={onTerrainAvailable}
        styleFor={EMPTY_STYLE}
      />,
    );
    await vi.waitFor(() => expect(map.getSource(HILLSHADE_SOURCE)).toBeDefined());
    expect(map.getSource(TERRAIN_SOURCE)).toBeDefined();

    act(() => {
      map.fire('error', { sourceId: HILLSHADE_SOURCE, error: new Error('hillshade tile decode') });
    });
    expect(map.getSource(HILLSHADE_SOURCE)).toBeUndefined();
    expect(map.getSource(TERRAIN_SOURCE)).toBeUndefined();
    expect(map.getLayer(HILLSHADE_LAYER_ID)).toBeUndefined();
    expect(onTerrainAvailable).toHaveBeenLastCalledWith(false);
    expect(screen.queryByText(/basemap for this map is not on the table/i)).toBeNull();
    expect(warnSpy).not.toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  it('forwards pitch to fitRegion and uses easeTo for pitch-only transitions', () => {
    const ref = createRef<Handle>();
    render(
      <MapView
        ref={ref}
        camera={{ center: [5.57, 50.63], zoom: 10 }}
        theme="light"
        styleFor={EMPTY_STYLE}
      />,
    );
    const map = maps[0]!;
    ref.current!.fitRegion([5.25, 50.45, 5.95, 50.85], { padding: 48, maxZoom: 11, pitch: 40 });
    expect(map.fitBounds).toHaveBeenCalledWith(
      [
        [5.25, 50.45],
        [5.95, 50.85],
      ],
      expect.objectContaining({ padding: 48, maxZoom: 11, pitch: 40 }),
    );

    ref.current!.flyTo({ pitch: 40, duration: 600 });
    expect(map.easeTo).toHaveBeenCalledWith(
      expect.objectContaining({
        pitch: 40,
        duration: 600,
        easing: easeInOut,
        essential: true,
      }),
    );
    expect(map.flyTo).not.toHaveBeenCalled();
  });

  it('survives React StrictMode double-mount without aborting or poisoning the terrain probe', async () => {
    setTerrainArchiveStatusOverridesForTest({ 'oahu-dem-z12': 'uploaded' });
    const onTerrainAvailable = vi.fn();
    const pngDemHeader = makeHeader(2, 64);
    let resolveFetch!: (value: { ok: true; arrayBuffer: () => Promise<ArrayBuffer> }) => void;
    const fetchMock = vi.fn(
      () =>
        new Promise<{ ok: true; arrayBuffer: () => Promise<ArrayBuffer> }>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    render(
      <StrictMode>
        <MapView
          camera={{ center: [-157.96, 21.42], zoom: 10 }}
          theme="light"
          terrainTilesUrl="/assets/tiles/oahu-dem-z12.pmtiles"
          terrain3d
          onTerrainAvailable={onTerrainAvailable}
          styleFor={EMPTY_STYLE}
        />
      </StrictMode>,
    );

    const activeMap = maps.at(-1)!;
    act(() => activeMap.fire('style.load'));

    // StrictMode ran effect -> cleanup (abort) -> effect synchronously; only one
    // shared probe fetch should be in flight and not cancelled.
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveFetch({ ok: true, arrayBuffer: async () => pngDemHeader });
      await Promise.resolve();
    });

    await vi.waitFor(() => expect(onTerrainAvailable).toHaveBeenCalledWith(true));
    await vi.waitFor(() => expect(activeMap.getSource(TERRAIN_SOURCE)).toBeDefined());
    expect(activeMap.getSource(HILLSHADE_SOURCE)).toBeDefined();
    expect(activeMap.getLayer(HILLSHADE_LAYER_ID)).toBeDefined();
    expect(activeMap.setTerrain).toHaveBeenLastCalledWith({
      source: TERRAIN_SOURCE,
      exaggeration: DEFAULT_TERRAIN_EXAGGERATION,
    });
    expect(screen.getByRole('region', { name: 'Map' })).toHaveAttribute('data-terrain', '3d');
  });

  it('unmounts stale terrain and resets availability immediately while probing a replacement DEM archive', async () => {
    setTerrainArchiveStatusOverridesForTest({
      'oahu-dem-z12': 'uploaded',
      'missing-battle-dem': 'uploaded',
      'liege-meuse-dem-z12': 'uploaded',
    });
    const onTerrainAvailable = vi.fn();
    const pngDemHeader = makeHeader(2, 64);
    let resolveSecond!: (value: {
      ok: boolean;
      status?: number;
      arrayBuffer?: () => Promise<ArrayBuffer>;
    }) => void;
    let resolveThird!: (value: {
      ok: boolean;
      status?: number;
      arrayBuffer?: () => Promise<ArrayBuffer>;
    }) => void;
    const fetchMock = vi.fn((url: string) => {
      if (url.includes('oahu-dem-z12')) {
        return Promise.resolve({ ok: true, arrayBuffer: async () => pngDemHeader });
      }
      if (url.includes('missing-battle-dem')) {
        return new Promise((resolve) => {
          resolveSecond = resolve;
        });
      }
      return new Promise((resolve) => {
        resolveThird = resolve;
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const { rerender } = render(
      <MapView
        camera={{ center: [-157.96, 21.42], zoom: 10 }}
        theme="light"
        terrainTilesUrl="/assets/tiles/oahu-dem-z12.pmtiles"
        terrain3d
        onTerrainAvailable={onTerrainAvailable}
        styleFor={EMPTY_STYLE}
      />,
    );
    const map = maps[0]!;
    act(() => map.fire('style.load'));

    await vi.waitFor(() => expect(onTerrainAvailable).toHaveBeenCalledWith(true));
    await vi.waitFor(() => expect(map.getSource(TERRAIN_SOURCE)).toBeDefined());
    expect(screen.getByRole('region', { name: 'Map' })).toHaveAttribute('data-terrain', '3d');

    // Switch to a second named archive whose probe is still pending
    onTerrainAvailable.mockClear();
    rerender(
      <MapView
        camera={{ center: [5.57, 50.63], zoom: 10 }}
        theme="light"
        terrainTilesUrl="/assets/tiles/missing-battle-dem.pmtiles"
        terrain3d
        onTerrainAvailable={onTerrainAvailable}
        styleFor={EMPTY_STYLE}
      />,
    );

    // Previous battle's DEM, hillshade, 3D terrain, and availability must clear immediately
    expect(map.getSource(HILLSHADE_SOURCE)).toBeUndefined();
    expect(map.getSource(TERRAIN_SOURCE)).toBeUndefined();
    expect(map.getLayer(HILLSHADE_LAYER_ID)).toBeUndefined();
    expect(map.setTerrain).toHaveBeenLastCalledWith(null);
    expect(screen.getByRole('region', { name: 'Map' })).not.toHaveAttribute('data-terrain');
    expect(onTerrainAvailable).toHaveBeenCalledWith(false);

    // Second archive resolves 404 -> remains unmounted and unavailable
    await act(async () => {
      resolveSecond({ ok: false, status: 404 });
      await Promise.resolve();
    });
    expect(map.getSource(HILLSHADE_SOURCE)).toBeUndefined();
    expect(map.getSource(TERRAIN_SOURCE)).toBeUndefined();
    expect(onTerrainAvailable).toHaveBeenLastCalledWith(false);
    expect(screen.getByRole('region', { name: 'Map' })).not.toHaveAttribute('data-terrain');

    // Switch to a third reachable archive -> mounts once its own probe resolves
    rerender(
      <MapView
        camera={{ center: [5.57, 50.63], zoom: 10 }}
        theme="light"
        terrainTilesUrl="/assets/tiles/liege-meuse-dem-z12.pmtiles"
        terrain3d
        onTerrainAvailable={onTerrainAvailable}
        styleFor={EMPTY_STYLE}
      />,
    );
    expect(map.getSource(HILLSHADE_SOURCE)).toBeUndefined();
    expect(map.getSource(TERRAIN_SOURCE)).toBeUndefined();

    await act(async () => {
      resolveThird({ ok: true, arrayBuffer: async () => pngDemHeader });
      await Promise.resolve();
    });
    await vi.waitFor(() => expect(onTerrainAvailable).toHaveBeenLastCalledWith(true));
    await vi.waitFor(() =>
      expect(map.getSource(TERRAIN_SOURCE)).toEqual(
        expect.objectContaining({ url: 'pmtiles:///assets/tiles/liege-meuse-dem-z12.pmtiles' }),
      ),
    );
    expect(map.getSource(HILLSHADE_SOURCE)).toEqual(
      expect.objectContaining({ url: 'pmtiles:///assets/tiles/liege-meuse-dem-z12.pmtiles' }),
    );
    expect(screen.getByRole('region', { name: 'Map' })).toHaveAttribute('data-terrain', '3d');
  });
});

describe('<MapView> bottom padding (sand-vys.19)', () => {
  beforeEach(() => {
    maps.length = 0;
  });

  it('applies initial bottomPadding on mount and forwards it to flyTo and fitRegion', () => {
    const ref = createRef<Handle>();
    render(
      <MapView
        ref={ref}
        camera={{ center: [30.311, 59.92], zoom: 10.7 }}
        bottomPadding={150}
        styleFor={EMPTY_STYLE}
      />,
    );
    const map = maps[0]!;
    expect(map.setPadding).toHaveBeenCalledWith({ top: 0, right: 0, bottom: 150, left: 0 });

    ref.current!.flyTo({ center: [30.311, 59.92], zoom: 10.7 });
    expect(map.flyTo).toHaveBeenCalledWith(
      expect.objectContaining({
        center: [30.311, 59.92],
        zoom: 10.7,
        padding: { top: 0, right: 0, bottom: 150, left: 0 },
      }),
    );

    map.setPadding.mockClear();
    ref.current!.fitRegion([30.2, 59.85, 30.45, 60.0], { padding: 48, maxZoom: 11 });
    // Already synced to 150, so fitRegion preserves it without an extra jump.
    expect(map.setPadding).not.toHaveBeenCalled();
    expect(map.fitBounds).toHaveBeenCalledWith(
      [
        [30.2, 59.85],
        [30.45, 60.0],
      ],
      expect.objectContaining({ padding: 48, maxZoom: 11 }),
    );
  });

  it('eases padding on detent changes and snaps when animatePadding is false or reduced motion is set', () => {
    const { rerender } = render(
      <MapView camera={{ center: [4, 50], zoom: 6 }} bottomPadding={0} styleFor={EMPTY_STYLE} />,
    );
    const map = maps[0]!;
    expect(map.setPadding).not.toHaveBeenCalled();

    rerender(
      <MapView
        camera={{ center: [4, 50], zoom: 6 }}
        bottomPadding={150}
        animatePadding
        styleFor={EMPTY_STYLE}
      />,
    );
    expect(map.easeTo).toHaveBeenCalledWith(
      expect.objectContaining({
        padding: { top: 0, right: 0, bottom: 150, left: 0 },
        duration: MOTION.duration.base,
        easing: easeOut,
        essential: true,
      }),
    );

    // Snaps immediately on breakpoint resize (`animatePadding={false}`).
    rerender(
      <MapView
        camera={{ center: [4, 50], zoom: 6 }}
        bottomPadding={0}
        animatePadding={false}
        styleFor={EMPTY_STYLE}
      />,
    );
    expect(map.jumpTo).toHaveBeenCalledWith({ padding: { top: 0, right: 0, bottom: 0, left: 0 } });
  });

  it('re-issues an in-flight flyTo or fitRegion with the new padding instead of aborting it', () => {
    const ref = createRef<Handle>();
    const { rerender } = render(
      <MapView
        ref={ref}
        camera={{ center: [4, 50], zoom: 6 }}
        bottomPadding={0}
        styleFor={EMPTY_STYLE}
      />,
    );
    const map = maps[0]!;

    // Tour step starts flying while sheet is still raising from peek -> half.
    ref.current!.flyTo({ center: [30.311, 59.92], zoom: 10.7 });
    expect(map.isMoving()).toBe(true);
    map.easeTo.mockClear();

    rerender(
      <MapView
        ref={ref}
        camera={{ center: [4, 50], zoom: 6 }}
        bottomPadding={150}
        animatePadding
        styleFor={EMPTY_STYLE}
      />,
    );
    expect(map.easeTo).not.toHaveBeenCalled();
    expect(map.flyTo).toHaveBeenLastCalledWith(
      expect.objectContaining({
        center: [30.311, 59.92],
        zoom: 10.7,
        padding: { top: 0, right: 0, bottom: 150, left: 0 },
      }),
    );

    // Once the flight finishes, a subsequent detent change eases padding normally.
    act(() => map.fire('moveend'));
    rerender(
      <MapView
        ref={ref}
        camera={{ center: [4, 50], zoom: 6 }}
        bottomPadding={0}
        animatePadding
        styleFor={EMPTY_STYLE}
      />,
    );
    expect(map.easeTo).toHaveBeenCalledWith(
      expect.objectContaining({ padding: { top: 0, right: 0, bottom: 0, left: 0 } }),
    );

    // Same for an in-flight fitRegion: syncs setPadding and re-fits bounds.
    ref.current!.fitRegion([30.2, 59.85, 30.45, 60.0], { padding: 48, maxZoom: 11 });
    map.easeTo.mockClear();
    map.setPadding.mockClear();
    rerender(
      <MapView
        ref={ref}
        camera={{ center: [4, 50], zoom: 6 }}
        bottomPadding={148}
        animatePadding
        styleFor={EMPTY_STYLE}
      />,
    );
    expect(map.easeTo).not.toHaveBeenCalled();
    expect(map.setPadding).toHaveBeenCalledWith({ top: 0, right: 0, bottom: 148, left: 0 });
    expect(map.fitBounds).toHaveBeenLastCalledWith(
      [
        [30.2, 59.85],
        [30.45, 60.0],
      ],
      expect.objectContaining({ padding: 48, maxZoom: 11 }),
    );
  });

  it('does not replay a flight after the reader takes hold of the map', () => {
    const ref = createRef<Handle>();
    const { rerender } = render(
      <MapView
        ref={ref}
        camera={{ center: [4, 50], zoom: 6 }}
        bottomPadding={0}
        styleFor={EMPTY_STYLE}
      />,
    );
    const map = maps[0]!;
    ref.current!.flyTo({ center: [30.311, 59.92], zoom: 10.7 });
    map.flyTo.mockClear();
    // Reader drags the map mid-flight.
    map.fire('movestart', { originalEvent: new Event('touchstart') });

    rerender(
      <MapView
        ref={ref}
        camera={{ center: [4, 50], zoom: 6 }}
        bottomPadding={150}
        animatePadding
        styleFor={EMPTY_STYLE}
      />,
    );
    expect(map.flyTo).not.toHaveBeenCalled();
    expect(map.easeTo).toHaveBeenCalledWith(
      expect.objectContaining({ padding: { top: 0, right: 0, bottom: 150, left: 0 } }),
    );
  });

  it('reconciles intermediate padding after a drag interrupts flyTo without replaying the target or overriding center and zoom', async () => {
    const ref = createRef<Handle>();
    render(
      <MapView
        ref={ref}
        camera={{ center: [4, 50], zoom: 6 }}
        bottomPadding={150}
        animatePadding
        styleFor={EMPTY_STYLE}
      />,
    );
    const map = maps[0]!;
    // Simulate a flight interpolating padding from 0 -> 150.
    map.padding = { top: 0, right: 0, bottom: 0, left: 0 };
    ref.current!.flyTo({ center: [30.311, 59.92], zoom: 10.7 });
    // MapLibre has interpolated padding partway when the reader grabs the map.
    map.padding = { top: 0, right: 0, bottom: 75, left: 0 };
    map.flyTo.mockClear();
    map.easeTo.mockClear();
    map.jumpTo.mockClear();

    // Real MapLibre stops the flight on pointerdown (firing moveend) before
    // drag movement begins — reconciliation must wait until the drag finishes.
    map.fire('mousedown');
    map.fire('moveend');
    await Promise.resolve();
    expect(map.easeTo).not.toHaveBeenCalled();
    expect(map.jumpTo).not.toHaveBeenCalled();

    // Reader drags to their own center and zoom, then releases.
    map.moving = true;
    map.center = [12.4, 51.3];
    map.zoom = 8.2;
    map.fire('movestart', { originalEvent: new Event('mousedown') });
    map.fire('mouseup');
    map.fire('moveend');
    await Promise.resolve();

    expect(map.flyTo).not.toHaveBeenCalled();
    expect(map.easeTo).toHaveBeenCalledTimes(1);
    expect(map.easeTo).toHaveBeenCalledWith({
      padding: { top: 0, right: 0, bottom: 150, left: 0 },
      duration: MOTION.duration.base,
      easing: easeOut,
      essential: true,
    });
    expect(map.getPadding()).toEqual({ top: 0, right: 0, bottom: 150, left: 0 });
    expect(map.center).toEqual([12.4, 51.3]);
    expect(map.zoom).toBe(8.2);
  });

  it('reconciles intermediate padding after a wheel gesture interrupts easeTo in either direction', async () => {
    const { rerender } = render(
      <MapView
        camera={{ center: [4, 50], zoom: 6 }}
        bottomPadding={0}
        animatePadding
        styleFor={EMPTY_STYLE}
      />,
    );
    const map = maps[0]!;

    // Sheet raises 0 -> 150 via easeTo; wheel interrupts halfway at bottom=64.
    rerender(
      <MapView
        camera={{ center: [4, 50], zoom: 6 }}
        bottomPadding={150}
        animatePadding
        styleFor={EMPTY_STYLE}
      />,
    );
    map.padding = { top: 0, right: 0, bottom: 64, left: 0 };
    map.easeTo.mockClear();

    map.fire('wheel', { originalEvent: new Event('wheel') });
    map.moving = true;
    map.center = [5.1, 49.8];
    map.zoom = 7.4;
    map.fire('movestart', {});
    map.fire('moveend');
    await Promise.resolve();

    expect(map.easeTo).toHaveBeenCalledTimes(1);
    expect(map.easeTo).toHaveBeenCalledWith({
      padding: { top: 0, right: 0, bottom: 150, left: 0 },
      duration: MOTION.duration.base,
      easing: easeOut,
      essential: true,
    });
    expect(map.getPadding()).toEqual({ top: 0, right: 0, bottom: 150, left: 0 });
    expect(map.center).toEqual([5.1, 49.8]);
    expect(map.zoom).toBe(7.4);

    // Sheet lowers 150 -> 0 via easeTo; wheel interrupts halfway at bottom=80.
    act(() => map.fire('moveend'));
    rerender(
      <MapView
        camera={{ center: [4, 50], zoom: 6 }}
        bottomPadding={0}
        animatePadding
        styleFor={EMPTY_STYLE}
      />,
    );
    map.padding = { top: 0, right: 0, bottom: 80, left: 0 };
    map.easeTo.mockClear();

    map.fire('wheel', { originalEvent: new Event('wheel') });
    map.moving = true;
    map.center = [5.5, 49.9];
    map.zoom = 8.1;
    map.fire('movestart', {});
    map.fire('moveend');
    await Promise.resolve();

    expect(map.easeTo).toHaveBeenCalledTimes(1);
    expect(map.easeTo).toHaveBeenCalledWith({
      padding: { top: 0, right: 0, bottom: 0, left: 0 },
      duration: MOTION.duration.base,
      easing: easeOut,
      essential: true,
    });
    expect(map.getPadding()).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
    expect(map.center).toEqual([5.5, 49.9]);
    expect(map.zoom).toBe(8.1);
  });

  it('snaps intermediate padding with jumpTo when animatePadding is false', async () => {
    const ref = createRef<Handle>();
    render(
      <MapView
        ref={ref}
        camera={{ center: [4, 50], zoom: 6 }}
        bottomPadding={150}
        animatePadding={false}
        styleFor={EMPTY_STYLE}
      />,
    );
    const map = maps[0]!;
    ref.current!.flyTo({ center: [30.311, 59.92], zoom: 10.7 });
    map.padding = { top: 0, right: 0, bottom: 50, left: 0 };
    map.center = [9.2, 50.1];
    map.zoom = 7.9;
    map.flyTo.mockClear();
    map.easeTo.mockClear();
    map.jumpTo.mockClear();

    map.fire('movestart', { originalEvent: new Event('touchstart') });
    map.fire('moveend');
    await Promise.resolve();

    expect(map.flyTo).not.toHaveBeenCalled();
    expect(map.easeTo).not.toHaveBeenCalled();
    expect(map.jumpTo).toHaveBeenCalledWith({
      padding: { top: 0, right: 0, bottom: 150, left: 0 },
    });
    expect(map.getPadding()).toEqual({ top: 0, right: 0, bottom: 150, left: 0 });
    expect(map.center).toEqual([9.2, 50.1]);
    expect(map.zoom).toBe(7.9);
  });
});
