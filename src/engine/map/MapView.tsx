/**
 * The map surface: MapLibre GL with the PMTiles protocol, the themed basemap
 * style, the historical-borders layer for a year, and the pack's own layers on
 * top (`layers/pack-layers.ts`). Exposes a small camera API through `onReady` /
 * the returned handle for tours and zoom-ins.
 *
 * Era-agnostic: it is given a camera, a border year and layers to draw.
 */
import {
  addProtocol,
  Map as MapLibreMap,
  NavigationControl,
  ScaleControl,
  setWorkerUrl,
  type LngLatBoundsLike,
  type PaddingOptions,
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
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from 'react';
import { easeInOut, easeOut, MOTION, motionDuration } from '../../styles/motion.js';
import type { BBox, Camera, MapProjection } from '../../packs/schema/index.js';
import { unwrapEast } from '../geo.js';
import {
  packLayerId,
  SELECTABLE_LAYERS,
  SPOTLIGHT_MS,
  type PackLayer,
} from '../layers/pack-layers.js';
import { createSpotlightFade, type SpotlightFade } from '../layers/spotlight-fade.js';
import { OWNS_KEYS } from '../shortcuts.js';
import { bordersMeaningful, fetchBorders, mountBorders, showBorders } from './borders.js';
import { fetchFront, mountFront, unmountFront, type FrontGeoJSON } from './front.js';
import { GLYPH_PROTOCOL, loadGlyphs, transformRequest } from './glyphs.js';
import { BASEMAP_SOURCE, buildStyle, type MapTheme } from './style.js';
import {
  createPmtilesProtocolHandler,
  isTerrainSourceId,
  mountTerrain,
  probeTerrainArchive,
  unmountTerrain,
} from './terrain.js';
import { useMapTheme } from './useMapTheme.js';
import './map.css';
import { mark } from '../perf.js';

/** What a focused map canvas is called, and what its keys do. */
const CANVAS_LABEL = 'Map — pan with the arrow keys, zoom with plus and minus';

let maplibreConfigured = false;
/** One-time MapLibre globals: the bundled worker URL and the two protocols. */
function ensureMapLibreConfigured() {
  if (maplibreConfigured) return;
  setWorkerUrl(maplibreWorkerUrl);
  const protocol = new Protocol();
  addProtocol('pmtiles', createPmtilesProtocolHandler(protocol));
  addProtocol(GLYPH_PROTOCOL, loadGlyphs);
  maplibreConfigured = true;
}

export interface CameraTarget {
  center?: [number, number];
  zoom?: number;
  bearing?: number | undefined;
  pitch?: number | undefined;
  /** ms; 0 jumps. */
  duration?: number;
}

/** What tours, zoom-ins and the dossier get to drive. */
export interface MapHandle {
  flyTo(target: CameraTarget): void;
  fitRegion(
    region: BBox,
    opts?: { padding?: number; duration?: number; maxZoom?: number; pitch?: number },
  ): void;
  getMap(): MapLibreMap | null;
}

export interface MapViewProps {
  /** Opening camera. */
  camera: Camera;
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
  /**
   * Optional `pmtiles://` or plain URL of a self-hosted DEM PMTiles archive
   * (`sand-4ft.7`). Probed before mounting so missing or offline-stubbed
   * archives degrade cleanly with zero console errors.
   */
  terrainTilesUrl?: string | undefined;
  /** Enable MapLibre 3D terrain extrusion when `terrainTilesUrl` is reachable. */
  terrain3d?: boolean | undefined;
  /** Vertical exaggeration for 3D terrain (default `1.3`). */
  terrainExaggeration?: number | undefined;
  /** Called whenever reachability of `terrainTilesUrl` changes. */
  onTerrainAvailable?: ((available: boolean) => void) | undefined;
  /** Native MapLibre projection (`globe` for wide theatres; default `mercator`). */
  projection?: MapProjection | undefined;
  /**
   * The pack's own layers at this instant, drawn over the basemap. A feature
   * that becomes or stops being `receded` fades there and back (sand-4ft.3).
   */
  layers?: readonly PackLayer[];
  /** Called once, when the style has loaded and the map can project. */
  onReady?: (handle: MapHandle) => void;
  /**
   * Called when the reader starts to pan or zoom the map themselves, by
   * pointer, wheel, keyboard or the zoom buttons (sand-vys.5). Never for a
   * camera move the app made.
   */
  onUserMove?: (() => void) | undefined;
  /** Imperative handle for tours and zoom-ins. */
  ref?: Ref<MapHandle>;
  /** Accessible label for the region. */
  label?: string;
  /** Build the style (tests inject a stub). */
  styleFor?: (theme: MapTheme, tilesUrl?: string) => StyleSpecification;
  /**
   * Pixels at the bottom of the canvas covered by an overlapping control —
   * on phones, the bottom sheet (`sand-vys.19`). Shifts MapLibre's camera
   * centre and bounds framing into the uncovered upper region.
   */
  bottomPadding?: number | undefined;
  /** Animate bottom-padding shifts (default true; false snaps on viewport resize). */
  animatePadding?: boolean | undefined;
  /**
   * Rendered inside the map's region, over the canvas. The map surface's
   * keyboard roster is the only thing here (sand-pmz.11); it belongs inside
   * the region so a screen reader meets it as part of the map, and inside the
   * `data-owns-keys` boundary so the arrows it takes are its own.
   */
  children?: ReactNode;
}

/** An identity of its own, so a map with no layers does not see new ones every render. */
const NO_LAYERS: readonly PackLayer[] = [];

const edgePadding = (bottom: number): PaddingOptions => ({ top: 0, right: 0, bottom, left: 0 });

const paddingMatches = (actual: PaddingOptions | undefined, desiredBottom: number) =>
  actual !== undefined &&
  Math.abs((actual.bottom ?? 0) - desiredBottom) < 0.5 &&
  Math.abs(actual.top ?? 0) < 0.5 &&
  Math.abs(actual.right ?? 0) < 0.5 &&
  Math.abs(actual.left ?? 0) < 0.5;

const hasActiveTouches = (e: Event | undefined) =>
  e !== undefined &&
  'touches' in e &&
  ((e as { touches?: { length: number } }).touches?.length ?? 0) > 0;

type PendingCamera =
  | { kind: 'flyTo'; target: CameraTarget }
  | {
      kind: 'fitRegion';
      region: BBox;
      opts: { padding?: number; duration?: number; maxZoom?: number; pitch?: number };
    };

export function MapView({
  camera,
  borderYear,
  focusSpanDeg,
  frontSeries,
  frontAt,
  theme,
  tilesUrl,
  terrainTilesUrl,
  terrain3d = false,
  terrainExaggeration,
  onTerrainAvailable,
  projection,
  layers = NO_LAYERS,
  onReady,
  onUserMove,
  ref,
  label = 'Map',
  styleFor,
  bottomPadding,
  animatePadding = true,
  children,
}: MapViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  // Follows the OS / document theme unless a theme prop pins it.
  const systemTheme = useMapTheme();
  /**
   * How many styles have finished loading; 0 until the first. A theme or an
   * archive change is a new style with none of our sources in it, so everything
   * mounted on top of one is an effect that depends on this.
   */
  const [styleEpoch, setStyleEpoch] = useState(0);
  /**
   * Whether the style on the map right now is one of those. `addLayer` throws
   * on a style still loading, and the render that asks for a new style still
   * has the old epoch in hand. Not `map.isStyleLoaded()`, which is also false
   * while any source is re-tiling — on a playing clock, always.
   */
  const styleUp = useRef(false);
  /** Draws the pack's layers on the style that is up; a new style gets a new one. */
  const fadeRef = useRef<SpotlightFade | null>(null);
  /**
   * The archive the pack named could not be read (`sand-lry.18`). Every era's
   * extract is uploaded by hand (`sand-lry.17`), so a pack can legitimately
   * name one that is not in the bucket yet, and the failure has to be legible:
   * the borders, the places and the movement still draw, and the map says why
   * the ground under them is empty rather than leaving a blank field and a
   * console full of range requests that 404.
   */
  const [basemapMissing, setBasemapMissing] = useState(false);
  /** The terrain URL currently confirmed reachable as a non-empty raster DEM archive. */
  const [reachableTerrainUrl, setReachableTerrainUrl] = useState<string | undefined>(undefined);
  /** Only active when the confirmed archive matches the currently requested `terrainTilesUrl`. */
  const activeTerrainUrl =
    terrainTilesUrl && reachableTerrainUrl === terrainTilesUrl ? reachableTerrainUrl : undefined;
  const activeTheme = theme ?? systemTheme;

  // The map is mounted once and outlives any one render, so its listener reads
  // the callback of the moment from here.
  const bottomInset = Math.max(0, Math.round(bottomPadding ?? 0));
  const userMoveRef = useRef(onUserMove);
  const layersRef = useRef(layers);
  const terrainAvailableRef = useRef(onTerrainAvailable);
  const paddingRef = useRef(bottomInset);
  const animatePaddingRef = useRef(animatePadding);
  const appliedPaddingRef = useRef(0);
  const inFlightRef = useRef<PendingCamera | null>(null);
  const navGenRef = useRef(0);
  const suppressReconcileRef = useRef(false);
  const pointerDownRef = useRef(false);
  useLayoutEffect(() => {
    userMoveRef.current = onUserMove;
    layersRef.current = layers;
    terrainAvailableRef.current = onTerrainAvailable;
    paddingRef.current = bottomInset;
    animatePaddingRef.current = animatePadding;
  }, [onUserMove, layers, onTerrainAvailable, bottomInset, animatePadding]);

  const runCameraCall = useCallback((fn: () => void) => {
    suppressReconcileRef.current = true;
    try {
      fn();
    } finally {
      suppressReconcileRef.current = false;
    }
  }, []);

  const applyPaddingOnly = useCallback(
    (map: MapLibreMap, bottom: number) => {
      appliedPaddingRef.current = bottom;
      const pad = edgePadding(bottom);
      const duration = animatePaddingRef.current ? motionDuration(MOTION.duration.base) : 0;
      runCameraCall(() => {
        if (duration === 0) map.jumpTo({ padding: pad });
        else map.easeTo({ padding: pad, duration, easing: easeOut, essential: true });
      });
    },
    [runCameraCall],
  );

  const handle = useMemo<MapHandle>(() => {
    return {
      flyTo(t) {
        const map = mapRef.current;
        if (!map) return;
        const gen = ++navGenRef.current;
        inFlightRef.current = null;
        const bottom = paddingRef.current;
        const currentBottom = map.getPadding?.()?.bottom ?? appliedPaddingRef.current;
        const includePadding = bottom > 0 || currentBottom > 0;
        const opts = {
          ...(t.center ? { center: t.center } : {}),
          ...(t.zoom !== undefined ? { zoom: t.zoom } : {}),
          ...(t.bearing !== undefined ? { bearing: t.bearing } : {}),
          ...(t.pitch !== undefined ? { pitch: t.pitch } : {}),
          ...(includePadding ? { padding: edgePadding(bottom) } : {}),
          essential: true,
        };
        appliedPaddingRef.current = bottom;
        // A pitch-only change stays where it is, so it eases on the same curve
        // rather than taking the zoom arc a flight would.
        const pitchOnly = t.center === undefined && t.zoom === undefined;
        const duration = motionDuration(t.duration ?? MOTION.duration.camera);
        runCameraCall(() => {
          if (duration === 0) map.jumpTo(opts);
          else if (pitchOnly) map.easeTo({ ...opts, duration, easing: easeInOut });
          else map.flyTo({ ...opts, duration, curve: MOTION.cameraCurve, easing: easeInOut });
        });
        if (duration > 0) {
          inFlightRef.current = { kind: 'flyTo', target: t };
          map.once('moveend', () => {
            if (navGenRef.current === gen) inFlightRef.current = null;
          });
        }
      },
      fitRegion(region, o = {}) {
        const map = mapRef.current;
        if (!map) return;
        const gen = ++navGenRef.current;
        inFlightRef.current = null;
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
        const bottom = paddingRef.current;
        const currentBottom = map.getPadding?.()?.bottom ?? appliedPaddingRef.current;
        const duration = motionDuration(o.duration ?? MOTION.duration.camera);
        runCameraCall(() => {
          if ((bottom > 0 || currentBottom > 0) && currentBottom !== bottom) {
            map.setPadding?.(edgePadding(bottom));
          }
          appliedPaddingRef.current = bottom;
          map.fitBounds(bounds, {
            padding: o.padding ?? 40,
            duration,
            ...(duration > 0 ? { curve: MOTION.cameraCurve, easing: easeInOut } : {}),
            maxZoom: o.maxZoom ?? 12,
            ...(o.pitch !== undefined ? { pitch: o.pitch } : {}),
            essential: true,
          });
        });
        if (duration > 0) {
          inFlightRef.current = { kind: 'fitRegion', region, opts: o };
          map.once('moveend', () => {
            if (navGenRef.current === gen) inFlightRef.current = null;
          });
        }
      },
      getMap: () => mapRef.current,
    };
  }, [runCameraCall]);
  useImperativeHandle(ref, () => handle, [handle]);

  // Mount the map once.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    ensureMapLibreConfigured();
    const style = (
      styleFor ??
      ((t, u) =>
        buildStyle({
          theme: t,
          ...(u ? { tilesUrl: u } : {}),
          ...(projection ? { projection } : {}),
        }))
    )(activeTheme, tilesUrl);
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
      transformRequest,
    });
    map.addControl(new NavigationControl({ showCompass: false }), 'top-right');
    // MapLibre gives the canvas `tabindex="0"` and the pan/zoom keys but no
    // name, so it reached the keyboard as an unlabelled stop that appeared to
    // do nothing. The region around it carries the date; this says what the
    // thing under the keyboard is and which keys drive it (sand-pmz.4).
    map.getCanvas().setAttribute('aria-label', CANVAS_LABEL);
    map.addControl(new ScaleControl({ maxWidth: 120, unit: 'metric' }), 'bottom-left');
    const initialBottom = paddingRef.current;
    if (initialBottom > 0) {
      map.setPadding?.(edgePadding(initialBottom));
      appliedPaddingRef.current = initialBottom;
    }
    mapRef.current = map;
    if (typeof window !== 'undefined' && window.__sandtableProbe === true) {
      window.__sandtableMapInstance = map;
    }
    // MapLibre interpolates padding during flyTo and easeTo. If a drag, wheel,
    // or tap interrupts either animation mid-flight, the camera can retain
    // intermediate padding after the movement settles (`sand-vys.19`). Deferring
    // reconciliation by a microtask lets MapLibre finish starting any follow-on
    // gesture or inertia before checking `isMoving()`, so we restore the inset
    // without killing active handlers, replaying a cancelled flight, or
    // overriding the reader's center and zoom.
    let reconcileQueued = false;
    const reconcilePadding = () => {
      reconcileQueued = false;
      if (mapRef.current !== map) return;
      if (suppressReconcileRef.current || pointerDownRef.current) return;
      if (typeof map.isMoving === 'function' && map.isMoving()) return;
      if (typeof map.getPadding !== 'function') return;
      const desired = paddingRef.current;
      if (paddingMatches(map.getPadding(), desired)) return;
      applyPaddingOnly(map, desired);
    };
    const scheduleReconcile = () => {
      if (reconcileQueued || suppressReconcileRef.current) return;
      reconcileQueued = true;
      queueMicrotask(reconcilePadding);
    };
    const onPointerDown = () => {
      pointerDownRef.current = true;
    };
    const onPointerRelease = (e?: Event | { originalEvent?: Event }) => {
      const domEvent = e && 'originalEvent' in e ? e.originalEvent : (e as Event | undefined);
      if (hasActiveTouches(domEvent)) return;
      pointerDownRef.current = false;
      scheduleReconcile();
    };
    map.on('mousedown', onPointerDown);
    map.on('touchstart', onPointerDown);
    map.on('mouseup', onPointerRelease);
    map.on('touchend', onPointerRelease);
    map.on('touchcancel', onPointerRelease);
    map.on('moveend', scheduleReconcile);
    if (typeof window !== 'undefined') {
      window.addEventListener('mouseup', onPointerRelease, true);
      window.addEventListener('touchend', onPointerRelease, true);
      window.addEventListener('touchcancel', onPointerRelease, true);
      window.addEventListener('blur', onPointerRelease);
    }
    // MapLibre puts the event that caused a move on `movestart`, and a move the
    // app asked for has none.
    map.on('movestart', (e) => {
      if ((e as { originalEvent?: unknown }).originalEvent) {
        ++navGenRef.current;
        inFlightRef.current = null;
        userMoveRef.current?.();
      }
    });
    // Except a wheel's, whose `movestart` comes a frame later and without it.
    map.on('wheel', () => {
      ++navGenRef.current;
      inFlightRef.current = null;
      userMoveRef.current?.();
    });
    // What a click on a token, a portrait or a strength marker opens. MapLibre
    // hands over what is under the pointer, topmost first.
    map.on('click', SELECTABLE_LAYERS, (e) => {
      const hit = e.features?.[0];
      if (!hit) return;
      layersRef.current
        .find((l) => l.id === packLayerId(hit.layer.id))
        ?.onSelect?.(String(hit.properties['id']));
    });
    map.on('mouseenter', SELECTABLE_LAYERS, () => {
      map.getCanvas().style.cursor = 'pointer';
    });
    map.on('mouseleave', SELECTABLE_LAYERS, () => {
      map.getCanvas().style.cursor = '';
    });
    // Not `load`, which waits for the first tiles as well. When the basemap
    // source cannot be read — offline, a blocked tile host, a bad range
    // request — it never fires, and the campaign would never be drawn over the
    // empty ground nor its labels laid out (sand-1l0.15). The style alone is
    // enough: `map.project` works and layers can be added.
    let announced = false;
    map.on('style.load', () => {
      styleUp.current = true;
      setStyleEpoch((n) => n + 1);
      if (announced) return;
      announced = true;
      mark('sandtable:map-ready');
      onReady?.(handle);
    });
    // MapLibre reports a source it cannot read through `error`, once per
    // failed request — the archive's header first, then every tile the camera
    // asks for. Registering a listener is also what stops MapLibre logging
    // each of them itself, so the flood becomes one warning and one line on
    // the map. Errors from anything else (the borders, a sprite) keep their
    // old behaviour of being logged and otherwise ignored.
    let warned = false;
    map.on('error', (e) => {
      // `sourceId` rides along on anything a source fires (MapLibre attaches
      // it when the style adopts the source); it is not on the event's type.
      const sourceId = (e as { sourceId?: string }).sourceId;
      if (isTerrainSourceId(sourceId)) {
        // Optional DEM archive failed at runtime: drop back cleanly to flat 2D
        // with zero console noise and without showing the missing-basemap notice.
        unmountTerrain(map);
        setReachableTerrainUrl(undefined);
        terrainAvailableRef.current?.(false);
        return;
      }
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
      styleUp.current = false;
      inFlightRef.current = null;
      appliedPaddingRef.current = 0;
      pointerDownRef.current = false;
      if (typeof window !== 'undefined') {
        window.removeEventListener('mouseup', onPointerRelease, true);
        window.removeEventListener('touchend', onPointerRelease, true);
        window.removeEventListener('touchcancel', onPointerRelease, true);
        window.removeEventListener('blur', onPointerRelease);
      }
      fadeRef.current?.stop();
      fadeRef.current = null;
      if (typeof window !== 'undefined' && window.__sandtableMapInstance === map) {
        delete window.__sandtableMapInstance;
      }
      map.remove();
    };
    // Mount once; camera/theme/borders changes are handled by the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Shift MapLibre's camera padding when the phone bottom sheet raises or
  // lowers (`sand-vys.19`). If a camera flight is already in progress (e.g. a
  // tour step opening a card and flying in adjacent renders), re-issue it with
  // the new padding rather than aborting it mid-air via `easeTo`.
  const prevBottomInsetRef = useRef(bottomInset);
  useEffect(() => {
    const prev = prevBottomInsetRef.current;
    prevBottomInsetRef.current = bottomInset;
    if (prev === bottomInset) return;
    const map = mapRef.current;
    if (!map) return;

    const active = inFlightRef.current;
    if (active && typeof map.isMoving === 'function' && map.isMoving()) {
      if (active.kind === 'flyTo') handle.flyTo(active.target);
      else handle.fitRegion(active.region, active.opts);
      return;
    }

    applyPaddingOnly(map, bottomInset);
  }, [bottomInset, handle, applyPaddingOnly]);

  // Theme switch → new style, and `style.load` puts everything back on it.
  const firstStyle = useRef(true);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || firstStyle.current) {
      firstStyle.current = false;
      return;
    }
    const style = (
      styleFor ??
      ((t, u) =>
        buildStyle({
          theme: t,
          ...(u ? { tilesUrl: u } : {}),
          ...(projection ? { projection } : {}),
        }))
    )(activeTheme, tilesUrl);
    styleUp.current = false;
    fadeRef.current?.stop();
    fadeRef.current = null;
    map.setStyle(style, { diff: false });
    // A zoom-in may swap the archive as well as the theme (a battle's own
    // `tiles`), so the verdict on the old one does not carry over: ask again.
    setBasemapMissing(false);
  }, [activeTheme, tilesUrl, projection, styleFor]);

  // Optional self-hosted DEM terrain: probe the 127-byte PMTiles header first
  // so missing or offline-stubbed archives never mount a broken raster-dem
  // source or log console errors (`sand-4ft.7`). Changing between named DEM
  // archives immediately clears availability and unmounts stale terrain while
  // the new probe is pending.
  useEffect(() => {
    if (!terrainTilesUrl) {
      setReachableTerrainUrl(undefined);
      terrainAvailableRef.current?.(false);
      return;
    }
    setReachableTerrainUrl((prev) => (prev === terrainTilesUrl ? prev : undefined));
    terrainAvailableRef.current?.(false);
    let cancelled = false;
    const controller = new AbortController();
    probeTerrainArchive(terrainTilesUrl, controller.signal).then((ok) => {
      if (cancelled) return;
      setReachableTerrainUrl(ok ? terrainTilesUrl : undefined);
      terrainAvailableRef.current?.(ok);
    });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [terrainTilesUrl]);

  // Mount or update DEM hillshade + optional 3D terrain on every loaded style.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleUp.current) return;
    if (!activeTerrainUrl) {
      unmountTerrain(map);
      return;
    }
    mountTerrain(map, activeTerrainUrl, activeTheme, {
      terrain3d,
      ...(terrainExaggeration !== undefined ? { exaggeration: terrainExaggeration } : {}),
    });
  }, [styleEpoch, activeTerrainUrl, activeTheme, terrain3d, terrainExaggeration]);

  // Borders for the year, (re)added to every style that loads.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleUp.current || !borderYear) return;
    let cancelled = false;
    fetchBorders(borderYear)
      .then((geo) => {
        if (cancelled || !mapRef.current || !styleUp.current) return;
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
  }, [styleEpoch, borderYear, activeTheme]);

  // Borders on or off for the scale on screen, without a re-fetch.
  useEffect(() => {
    if (!mapRef.current || !styleUp.current) return;
    showBorders(mapRef.current, bordersMeaningful(focusSpanDeg));
  }, [styleEpoch, focusSpanDeg, borderYear, activeTheme]);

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
    if (!map || !styleUp.current) return;
    const geo = frontRef.current;
    if (!geo || !wantsFront || frontAt === undefined) unmountFront(map);
    else mountFront(map, geo, frontAt, activeTheme);
  }, [styleEpoch, wantsFront, frontAt, frontLoaded, activeTheme]);

  // The pack's own layers. A new style opens with the spotlight already where
  // it should be; only a change the reader can see is a transition.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleUp.current) return;
    fadeRef.current ??= createSpotlightFade(map);
    fadeRef.current.draw(layers, motionDuration(SPOTLIGHT_MS));
  }, [styleEpoch, layers]);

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
      data-projection={projection ?? 'mercator'}
      data-terrain={activeTerrainUrl ? (terrain3d ? '3d' : '2d') : undefined}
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
      <div className="mapview__vignette" aria-hidden="true" />
    </div>
  );
}
