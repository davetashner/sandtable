/**
 * The map surface: MapLibre GL with the PMTiles protocol, the themed basemap
 * style, the historical-borders layer for a year, and a deck.gl overlay
 * (interleaved) ready for data layers (sand-a55.11). Exposes a small camera
 * API through `onReady` / the returned handle for tours and zoom-ins.
 *
 * Era-agnostic: it is given a camera, a border year and (later) deck layers.
 */
import { MapboxOverlay } from '@deck.gl/mapbox';
import type { Layer as DeckLayer } from '@deck.gl/core';
import {
  addProtocol,
  Map as MapLibreMap,
  NavigationControl,
  ScaleControl,
  setWorkerUrl,
  type LngLatBoundsLike,
  type StyleSpecification,
} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
// MapLibre 6 resolves its worker as `new URL('./maplibre-gl-worker.mjs',
// import.meta.url)` at runtime, which only works while import.meta.url points
// into node_modules (dev). In a Vite build that URL becomes /app/maplibre-gl-
// worker.mjs, which is never emitted — so no worker, no tiles (sand-2fw).
// `?worker&url` makes Vite bundle the worker (with maplibre-gl-shared) and
// hand us its real URL to register before the first map is created.
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { Protocol } from 'pmtiles';
import {
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from 'react';
import type { BBox, Camera } from '../../packs/schema/index.js';
import { unwrapEast } from '../geo.js';
import { OWNS_KEYS } from '../shortcuts.js';
import { bordersMeaningful, fetchBorders, mountBorders, showBorders } from './borders.js';
import { fetchFront, mountFront, unmountFront, type FrontGeoJSON } from './front.js';
import { BASEMAP_SOURCE, buildStyle, type MapTheme } from './style.js';
import { useMapTheme } from './useMapTheme.js';
import './map.css';
import { mark } from '../perf.js';

/**
 * A camera flight is motion, and the reader who asked for less of it means
 * this as much as a CSS transition (sand-pmz.4). The global reduced-motion
 * reset in `global.css` cannot reach a WebGL camera, so the handle checks for
 * itself and jumps instead of flying. Read at call time, not at mount, so the
 * setting takes effect the moment it is changed.
 */
const reducedMotion = () =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** What a focused map canvas is called, and what its keys do. */
const CANVAS_LABEL = 'Map — pan with the arrow keys, zoom with plus and minus';

let maplibreConfigured = false;
/** One-time MapLibre globals: the bundled worker URL and the PMTiles protocol. */
function ensureMapLibreConfigured() {
  if (maplibreConfigured) return;
  setWorkerUrl(maplibreWorkerUrl);
  const protocol = new Protocol();
  addProtocol('pmtiles', protocol.tile);
  maplibreConfigured = true;
}

/**
 * deck.gl 9.3's `MapboxOverlay` (interleaved) reads the undocumented
 * `map.transform` to derive the near/far planes each frame; maplibre-gl 6
 * moved the camera state to `map._camera.transform`, so without this bridge
 * the overlay throws on every render — no deck layers, and the map's `load`
 * event never fires (so borders never load either). Remove once
 * @deck.gl/mapbox supports maplibre-gl 6 (sand-2fw follow-up).
 */
function bridgeTransformForDeck(map: MapLibreMap) {
  if ('transform' in map) return;
  Object.defineProperty(map, 'transform', {
    configurable: true,
    get: () => (map as unknown as { _camera?: { transform?: unknown } })._camera?.transform,
  });
}

export interface CameraTarget {
  center?: [number, number];
  zoom?: number;
  bearing?: number;
  pitch?: number;
  /** ms; 0 jumps. */
  duration?: number;
}

/** What tours, zoom-ins and the dossier get to drive. */
export interface MapHandle {
  flyTo(target: CameraTarget): void;
  fitRegion(region: BBox, opts?: { padding?: number; duration?: number; maxZoom?: number }): void;
  getMap(): MapLibreMap | null;
  setDeckLayers(layers: DeckLayer[]): void;
}

/**
 * How much of the map is covered by something laid over it, per edge, in CSS
 * pixels (`sand-neh.29`). The camera treats what is left as the whole map, so
 * the action a step is about lands where the reader can actually see it —
 * with the tour's lower third bottom-left, that is up and to the right.
 */
export interface MapInset {
  top?: number;
  right?: number;
  bottom?: number;
  left?: number;
}

export interface MapViewProps {
  /** Opening camera. */
  camera: Camera;
  /**
   * Edges the camera should keep clear because an overlay sits there. Applied
   * to every camera move — the opening fit, a zoom-in, and a tour's own
   * `flyTo` — so the framing does not change character when a panel appears.
   */
  inset?: MapInset | undefined;
  /** Which content/shared/geo/borders/<year>.geojson to draw; omit for none. */
  borderYear?: number;
  /**
   * How wide the focused region is, in degrees of longitude, or undefined at
   * campaign scale. Decides whether the historical borders are evidence for
   * what is on screen (`sand-neh.32`, `bordersMeaningful`).
   */
  focusSpanDeg?: number | undefined;
  /**
   * Which shared front-line series to draw (`pack.frontLine`, e.g.
   * `western-front`); omit for none.
   */
  frontSeries?: string | undefined;
  /**
   * Where the clock is (epoch ms). The snapshot in force at that instant is
   * the one drawn (sand-g80.1). Nothing is drawn before the first snapshot,
   * because before that there was no continuous front to draw.
   */
  frontAt?: number | undefined;
  /** Light/dark; defaults to the document setting and follows it. */
  theme?: MapTheme;
  /**
   * `pmtiles://` or plain URL of the archive; defaults to the assets-bucket
   * extract. `src/engine/map/tiles.ts` builds it from the archive a pack names.
   */
  tilesUrl?: string;
  /** deck.gl layers rendered interleaved with the basemap. */
  deckLayers?: DeckLayer[];
  /** Called once the style has loaded. */
  onReady?: (handle: MapHandle) => void;
  /** Imperative handle for tours and zoom-ins. */
  ref?: Ref<MapHandle>;
  /** Accessible label for the region. */
  label?: string;
  /** Build the style (tests inject a stub). */
  styleFor?: (theme: MapTheme, tilesUrl?: string) => StyleSpecification;
  /**
   * Rendered inside the map's region, over the canvas. The map surface's
   * keyboard roster is the only thing here (sand-pmz.11); it belongs inside
   * the region so a screen reader meets it as part of the map, and inside the
   * `data-owns-keys` boundary so the arrows it takes are its own.
   */
  children?: ReactNode;
}

export function MapView({
  camera,
  inset,
  borderYear,
  focusSpanDeg,
  frontSeries,
  frontAt,
  theme,
  tilesUrl,
  deckLayers,
  onReady,
  ref,
  label = 'Map',
  styleFor,
  children,
}: MapViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const overlayRef = useRef<MapboxOverlay | null>(null);
  // Follows the OS / document theme unless a theme prop pins it.
  const systemTheme = useMapTheme();
  const [ready, setReady] = useState(false);
  /**
   * The archive the pack named could not be read (`sand-lry.18`). Every era's
   * extract is uploaded by hand (`sand-lry.17`), so a pack can legitimately
   * name one that is not in the bucket yet, and the failure has to be legible:
   * the borders, the places and the movement still draw, and the map says why
   * the ground under them is empty rather than leaving a blank field and a
   * console full of range requests that 404.
   */
  const [basemapMissing, setBasemapMissing] = useState(false);
  const activeTheme = theme ?? systemTheme;

  // The handle outlives any one render — `onReady` gives it away once, at
  // mount — so it reads the inset from here at call time. A layout effect, so
  // that it is current before any effect of the parent's moves the camera.
  const insetRef = useRef(inset);
  useLayoutEffect(() => {
    insetRef.current = inset;
  }, [inset]);

  const handle = useMemo<MapHandle>(() => {
    /**
     * The inset as MapLibre's `padding`, with a floor on every edge so a fit is
     * never flush to the frame. MapLibre applies `padding` to the *camera*, not
     * to the canvas: it shrinks the box the target has to land inside, which is
     * exactly what is wanted — the geography moves away from the covered corner
     * instead of the panel being drawn over whatever happened to be there.
     */
    const cameraPadding = (base: number) => ({
      top: base + (insetRef.current?.top ?? 0),
      right: base + (insetRef.current?.right ?? 0),
      bottom: base + (insetRef.current?.bottom ?? 0),
      left: base + (insetRef.current?.left ?? 0),
    });

    return {
      flyTo(t) {
        const map = mapRef.current;
        if (!map) return;
        const opts = {
          ...(t.center ? { center: t.center } : {}),
          ...(t.zoom !== undefined ? { zoom: t.zoom } : {}),
          ...(t.bearing !== undefined ? { bearing: t.bearing } : {}),
          ...(t.pitch !== undefined ? { pitch: t.pitch } : {}),
          padding: cameraPadding(0),
          essential: true,
        };
        if (t.duration === 0 || reducedMotion()) map.jumpTo(opts);
        else map.flyTo({ ...opts, duration: t.duration ?? 1400, curve: 1.3 });
      },
      fitRegion(region, o = {}) {
        const map = mapRef.current;
        if (!map) return;
        // A region may cross the antimeridian, and then its west edge is the
        // larger number (`sand-lry.22`). Unwrapping the east edge past +180
        // makes the box an ordinary interval, which is the form that fits the
        // theatre rather than the other 306° of the world. MapLibre's
        // `cameraForBounds` would do the same thing itself — it calls
        // `LngLatBounds.adjustAntiMeridian()` first — but the wrap is a property
        // of our content, so it is stated here where it can be tested and where
        // a reader of `fitRegion` can see that a Pacific box is expected.
        const bounds: LngLatBoundsLike = [
          [region[0], region[1]],
          [unwrapEast(region), region[3]],
        ];
        map.fitBounds(bounds, {
          padding: cameraPadding(o.padding ?? 40),
          duration: reducedMotion() ? 0 : (o.duration ?? 1400),
          maxZoom: o.maxZoom ?? 12,
          essential: true,
        });
      },
      getMap: () => mapRef.current,
      setDeckLayers(layers) {
        overlayRef.current?.setProps({ layers });
      },
    };
  }, []);
  useImperativeHandle(ref, () => handle, [handle]);

  // Mount the map once.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    ensureMapLibreConfigured();
    const style = (styleFor ?? ((t, u) => buildStyle({ theme: t, ...(u ? { tilesUrl: u } : {}) })))(
      activeTheme,
      tilesUrl,
    );
    const map = new MapLibreMap({
      container,
      style,
      center: camera.center,
      zoom: camera.zoom,
      bearing: camera.bearing ?? 0,
      pitch: camera.pitch ?? 0,
      attributionControl: { compact: true },
      maxPitch: 60,
      dragRotate: false,
      touchPitch: false,
    });
    map.addControl(new NavigationControl({ showCompass: false }), 'top-right');
    // MapLibre gives the canvas `tabindex="0"` and the pan/zoom keys but no
    // name, so it reached the keyboard as an unlabelled stop that appeared to
    // do nothing. The region around it carries the date; this says what the
    // thing under the keyboard is and which keys drive it (sand-pmz.4).
    map.getCanvas().setAttribute('aria-label', CANVAS_LABEL);
    map.addControl(new ScaleControl({ maxWidth: 120, unit: 'metric' }), 'bottom-left');
    bridgeTransformForDeck(map);
    const overlay = new MapboxOverlay({ interleaved: true, layers: deckLayers ?? [] });
    map.addControl(overlay);
    mapRef.current = map;
    overlayRef.current = overlay;
    // `load` waits for the first tiles as well as the style. When the basemap
    // source cannot be read — offline, a blocked tile host, a bad range
    // request — it never fires, and with it the screen-space label layout
    // never runs: every deck label falls back to its default slot and the
    // army and place names pile up on each other (sand-1l0.15). The style
    // alone is enough for what `onReady` is for — `map.project` and the
    // interleaved overlay are both live by then — so take whichever comes
    // first.
    let announced = false;
    const announce = () => {
      if (announced) return;
      announced = true;
      mark('sandtable:map-ready');
      setReady(true);
      onReady?.(handle);
    };
    map.once('load', announce);
    map.once('styledata', announce);
    // MapLibre reports a source it cannot read through `error`, once per
    // failed request — the archive's header first, then every tile the camera
    // asks for. Registering a listener is also what stops MapLibre logging
    // each of them itself, so the flood becomes one warning and one line on
    // the map. Errors from anything else (a deck layer, a sprite) keep their
    // old behaviour of being logged and otherwise ignored.
    let warned = false;
    map.on('error', (e) => {
      // `sourceId` rides along on anything a source fires (MapLibre attaches
      // it when the style adopts the source); it is not on the event's type.
      const sourceId = (e as { sourceId?: string }).sourceId;
      if (sourceId !== BASEMAP_SOURCE) {
        console.warn('[map]', e.error);
        return;
      }
      setBasemapMissing(true);
      if (warned) return;
      warned = true;
      console.warn('[map] basemap unavailable:', tilesUrl ?? '(default archive)', e.error);
    });
    return () => {
      mapRef.current = null;
      overlayRef.current = null;
      map.remove();
    };
    // Mount once; camera/theme/borders changes are handled by the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Theme switch → new style, then re-add borders.
  const firstStyle = useRef(true);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || firstStyle.current) {
      firstStyle.current = false;
      return;
    }
    const style = (styleFor ?? ((t, u) => buildStyle({ theme: t, ...(u ? { tilesUrl: u } : {}) })))(
      activeTheme,
      tilesUrl,
    );
    map.setStyle(style, { diff: false });
    setReady(false);
    // A zoom-in may swap the archive as well as the theme (a battle's own
    // `tiles`), so the verdict on the old one does not carry over: ask again.
    setBasemapMissing(false);
    map.once('styledata', () => setReady(true));
  }, [activeTheme, tilesUrl, styleFor]);

  // Borders for the year, (re)added whenever the style is ready.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !borderYear) return;
    let cancelled = false;
    fetchBorders(borderYear)
      .then((geo) => {
        if (cancelled || !mapRef.current) return;
        mountBorders(mapRef.current, geo, activeTheme);
        showBorders(mapRef.current, bordersMeaningful(focusSpanDeg));
      })
      .catch((e: unknown) => console.warn('[map] borders', e));
    return () => {
      cancelled = true;
    };
    // `focusSpanDeg` is deliberately not a dependency: re-fetching the world
    // because the reader opened a zoom-in would be absurd. The effect below
    // toggles what is already mounted.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, borderYear, activeTheme]);

  // Borders on or off for the scale on screen, without a re-fetch.
  useEffect(() => {
    if (!mapRef.current || !ready) return;
    showBorders(mapRef.current, bordersMeaningful(focusSpanDeg));
  }, [ready, focusSpanDeg, borderYear, activeTheme]);

  // The front-line series: fetched once, then the clock picks a snapshot out of
  // it. Two effects, because the fetch must not repeat every time `frontAt`
  // moves — a reader scrubbing the timeline would otherwise refetch on
  // every frame.
  const frontRef = useRef<FrontGeoJSON | null>(null);
  /** The series being fetched, so StrictMode's double effect fetches once. */
  const frontFetching = useRef<string | null>(null);
  const [frontLoaded, setFrontLoaded] = useState(0);
  const wantsFront = frontSeries !== undefined && frontAt !== undefined;
  useEffect(() => {
    if (!frontSeries || frontRef.current || frontFetching.current === frontSeries) return;
    frontFetching.current = frontSeries;
    let cancelled = false;
    fetchFront(frontSeries)
      .then((geo) => {
        if (cancelled) return;
        frontRef.current = geo;
        setFrontLoaded((n) => n + 1);
      })
      .catch((e: unknown) => {
        frontFetching.current = null;
        console.warn('[map] front line', e);
      });
    return () => {
      cancelled = true;
    };
  }, [frontSeries]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    let cancelled = false;

    const apply = () => {
      const m = mapRef.current;
      const geo = frontRef.current;
      if (cancelled || !m) return;
      if (!geo || !wantsFront || frontAt === undefined) unmountFront(m);
      else mountFront(m, geo, frontAt, activeTheme);
    };

    // `ready` goes true on the first `styledata`, which fires well before the
    // style has finished loading — and `addLayer` throws "Style is not done
    // loading" until it has. The borders effect never trips over this only
    // because it runs inside a fetch's `.then`, by which time the style is up;
    // this one can run synchronously off a series that is already in hand, so
    // it has to ask.
    if (map.isStyleLoaded()) apply();
    else map.once('idle', apply);

    return () => {
      cancelled = true;
    };
  }, [ready, wantsFront, frontAt, frontLoaded, activeTheme]);

  // deck.gl layers.
  useEffect(() => {
    overlayRef.current?.setProps({ layers: deckLayers ?? [] });
  }, [deckLayers]);

  return (
    <div
      className="mapview"
      role="region"
      aria-label={label}
      // MapLibre's canvas is a focusable control: the arrows pan it and +/-
      // zoom it. Saying so here keeps the timeline's and the tour's global
      // shortcuts off the map, which is what makes those keys reach it at all
      // (src/engine/shortcuts.ts, sand-pmz.4).
      {...{ [OWNS_KEYS]: '' }}
      data-theme={activeTheme}
    >
      {/* What the reader is looking at, when what they are looking at is not
          the ground: the archive this map wants is not in the bucket yet
          (sand-lry.17). Said once, over the terrain, and never in the way of
          it — the campaign underneath is still readable, which is the whole
          reason this is a line and not a failure page. */}
      {basemapMissing && (
        <p className="mapview__notice" role="status">
          <span className="mapview__notice-label">No terrain</span>
          <span>
            The basemap for this map is not on the table yet. Borders, places and movement are drawn
            without it.
          </span>
        </p>
      )}
      {/* Before the canvas, not after it: this is the map's table of
          contents, and a reader who has just arrived at the region should
          meet it before the thing it describes (sand-pmz.11). */}
      {children}
      {/* MapLibre owns this element and fills it with its own children; ours
          are siblings of it, not of the canvas. */}
      <div ref={containerRef} className="mapview__canvas" />
    </div>
  );
}
