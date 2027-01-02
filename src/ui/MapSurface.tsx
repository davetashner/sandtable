/**
 * The map surface: MapView + the data layers that ride on it. Loaded lazily
 * by the App so MapLibre stays out of the shell bundle. When a
 * focus region is set (zoom-in), the camera fits it; when cleared, it fits
 * the campaign region again.
 *
 * `MapSurface` itself is the assembly: gather the data, build the layer
 * families from it, render. Every rule it used to hold inline is a hook below
 * it, named for the rule it owns — the screen projection the labels are laid
 * out in, the commander portraits, the order the label passes take, the
 * basemap's deference to the pack's own labels, the keyboard's copy of the
 * map, and what the camera is looking at.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { APPROX_MARK } from '../engine/confidence.js';
import { useClock, useViewState, useViewStateControls } from '../engine/ClockContext.js';
import {
  annotationsAt,
  buildAnnotationLayers,
  placeAnnotationLabels,
  type AnnotationLabel,
} from '../engine/layers/annotations.js';
import { HISTORY_LAYER } from '../engine/layers/history.js';
import { buildMeasureLayers } from '../engine/layers/measure.js';
import { buildMediaPinLayers, mediaPins, type MediaPinDatum } from '../engine/layers/media-pins.js';
import { buildMiniatureLayers } from '../engine/layers/miniatures.js';
import { buildHighlightLayers, highlightMarks } from '../engine/layers/highlight.js';
import {
  SOLAR_LAYER,
  buildTerminatorLayers,
  defaultSolarTerminator,
} from '../engine/layers/terminator.js';
import {
  SPOTLIGHT_LAYER,
  anyDrawn,
  isLit,
  spotlightIds,
  type SpotlightLinks,
} from '../engine/layers/spotlight.js';
import { layerOn } from '../engine/url-state.js';
import { useReducedMotion } from '../engine/useMediaQuery.js';
import { easeOut, MOTION } from '../styles/motion.js';
import {
  DEFAULT_PLACE_KINDS,
  buildPlacesLayers,
  occupiedBoxes,
  placeLabelCandidates,
  placeLabels,
  type Box,
  type LabelPlacement,
} from '../engine/layers/places.js';
import { projectOnMap } from '../engine/map/graticule.js';
import { buildStyle, type MapTheme } from '../engine/map/style.js';
import { BATTLE_PITCH_DEG, TERRAIN_LAYER } from '../engine/map/terrain.js';
import { useMapChoreography, type ChoreographyInput } from '../engine/map/choreography.js';
import { useMapTheme } from '../engine/map/useMapTheme.js';
import { terrainTilesUrlFor, tilesUrlFor } from '../engine/map/tiles.js';
import { useMovementLayers, type MovementSource } from '../engine/layers/useMovementLayers.js';
import { buildTallyLayers, tallyLabelCandidates, tallyMarkers } from '../engine/layers/tallies.js';
import {
  buildCommanderLayers,
  commanderLabelCandidates,
  commandersAt,
  type CommanderDatum,
} from '../engine/layers/commanders.js';
import {
  createPortraitIcons,
  type PortraitIcons,
  type PortraitSource,
} from '../engine/layers/portrait-icons.js';
import { MapView, type CameraTarget, type MapHandle } from '../engine/map/MapView.js';
import { labelNow } from '../engine/ticks.js';
import { publishMapProbe } from '../engine/map-probe.js';
import { lngSpan } from '../engine/geo.js';
import { DividersCard } from './DividersCard.js';
import { HistoryKey } from './HistoryKey.js';
import { MapObjects } from './MapObjects.js';
import type { MediaShowing } from './MediaCredit.js';
import { MediaLightbox } from './MediaLightbox.js';
import { buildMapRoster } from './map-roster.js';
import { DIVIDERS_KEY, useDividers } from './useDividers.js';
import type { TokenDatum } from '../engine/layers/movement-layers.js';
import { recede, type PackLayer } from '../engine/layers/pack-layers.js';
import type { MediaIndexEntry } from '../packs/media-index.js';
import type {
  BBox,
  Branch,
  Camera,
  MapAnnotation,
  MapProjection,
  PersonTrack,
  Place,
  Side,
  Tally,
} from '../packs/schema/index.js';

export interface MapSurfaceProps extends ChoreographyInput {
  /** Era directory slug (`1941-pearl-harbor`, `1914-schlieffen-marne`), for flagship miniatures. */
  packId?: string | undefined;
  camera: Camera;
  borderYear: number;
  /** Shared front-line series to draw under the clock (`pack.frontLine`). */
  frontSeries?: string | undefined;
  /** Whether live astronomical day/night shading starts enabled (`pack.solarTerminator`). */
  solarTerminator?: boolean | undefined;
  /** Campaign duration in ms; short/hour-scale packs auto-enable solar shading when unset. */
  campaignSpanMs?: number | undefined;
  branch: Branch;
  movement: MovementSource;
  /** Campaign extent, fitted when leaving a zoom-in. */
  region: BBox;
  /** Basemap archive the pack names (`pack.tiles`); omit for the default. */
  tiles?: string | undefined;
  /** Optional self-hosted DEM archive the pack names (`pack.terrainTiles`, sand-4ft.7). */
  terrainTiles?: string | undefined;
  /** Map projection (`pack.projection`); omit for mercator. */
  projection?: MapProjection | undefined;
  /** Battle extent while zoomed in. */
  focusRegion?: BBox | undefined;
  /**
   * The zoom-in's own archive (`battle.tiles`), for an assault at a scale the
   * campaign's archive does not reach — Betio at z14 is not inside
   * `central-pacific-z10` (ADR 0002). Omit to stay on the pack's.
   */
  focusTiles?: string | undefined;
  /** Optional battle-scale DEM archive (`battle.terrainTiles`, sand-4ft.7). */
  focusTerrainTiles?: string | undefined;
  /** Which zoom-in that is, for the annotations that belong to one. */
  focusId?: string | undefined;
  /** Gaps, lines of attack, ranges and supply lines (`pack.annotations`, sand-4ft.4). */
  annotations?: MapAnnotation[] | undefined;
  /** Archival photographs for geolocated sightline pins (`sand-4ft.8`). */
  media?: readonly MediaIndexEntry[] | undefined;
  /** Cities and fortresses to label. */
  places?: Place[];
  /** Strength ledgers whose positioned entries appear as markers (sand-1l0.19). */
  tallies?: Tally[];
  /** Where the commanders were, as portrait tokens (sand-1l0.27). */
  tracks?: PersonTrack[];
  /** Sides, for the ring colour on a commander token. */
  sides?: Side[];
  /** On by default since sand-neh.30; the switch in the header turns them off. */
  showCommanders?: boolean;
  /** person id → display name, for the commander labels. */
  labelPerson?: ((personId: string) => string | undefined) | undefined;
  /** person id → the portrait to crop into a token. */
  portrait?: ((personId: string) => PortraitSource | undefined) | undefined;
  onSelectCommander?: ((personId: string) => void) | undefined;
  /** Clicking an army token opens that formation's card (sand-y0u.29). */
  onSelectFormation?: ((formationId: string) => void) | undefined;
  /**
   * A camera a guided tour asks for (sand-1l0.14). Applied whenever `key`
   * changes, after the region fit, so a tour step can frame something closer
   * than the campaign or battle extent.
   */
  cameraTarget?: (CameraTarget & { key: string }) | undefined;
  /**
   * Where the chapter the reader has just stepped to is happening (sand-vys.5):
   * its own camera, or a box around its places. Moved to once per `key`.
   */
  frame?: MapFrame | undefined;
  /**
   * What the reader is pointing at in the dossier, or has open there
   * (sand-vys.5): a formation, a person or a place, ringed wherever the map has
   * drawn it.
   */
  highlightedEntityId?: string | undefined;
  /** Where that is, when it is something the map draws no token for. */
  highlightedAt?: readonly [number, number] | undefined;
  /** What that is about, when it is a battle or an event: these stay lit with it (sand-4ft.3). */
  highlightedLinks?: SpotlightLinks | undefined;
  /** What the beat on screen links to: lit while nothing is highlighted. */
  beatLinks?: SpotlightLinks | undefined;
  /** Where a cue's entity is and what it is about, as for the highlight above. */
  locate?:
    | ((id: string) => {
        at: readonly [number, number] | undefined;
        links: SpotlightLinks | undefined;
      })
    | undefined;
  onSelectTally?: ((tallyId: string) => void) | undefined;
  /** Bottom pixels covered by the phone sheet; pads camera framing above it (sand-vys.19). */
  bottomPadding?: number | undefined;
  /** Animate bottom-padding shifts (true on detent changes, false on resize/unmount). */
  animatePadding?: boolean | undefined;
}

/** Something to look at: a camera an author chose, or a box to fit. */
export type Framing = { camera: Camera } | { region: BBox };
export type MapFrame = Framing & { key: string };

/** One pulse of the highlight, and how many it makes before it holds still (`src/styles/motion.ts`). */
const PULSE_MS = MOTION.duration.pulse;
const PULSES = MOTION.pulseCount;

/** Screen projection, or nothing while the map has not been drawn yet. */
type Project = (lngLat: [number, number]) => [number, number] | null;
/** The map's size in the same pixels, or nothing before it has one. */
type ViewSize = () => { width: number; height: number } | undefined;
/** What one label pass decided: candidate id → where its text goes. */
type Placement = Map<string, LabelPlacement>;

// Defaults with an identity of their own: a literal `[]` in the signature is a
// new array on every render, and every memo below would see a change.
const NO_PLACES: Place[] = [];
const NO_TALLIES: Tally[] = [];
const NO_TRACKS: PersonTrack[] = [];
const NO_SIDES: Side[] = [];
const NO_ANNOTATIONS: MapAnnotation[] = [];
const NO_MEDIA: readonly MediaIndexEntry[] = [];

export function MapSurface({
  packId,
  camera,
  borderYear,
  frontSeries,
  solarTerminator,
  campaignSpanMs,
  branch,
  movement,
  region,
  tiles,
  terrainTiles,
  projection,
  focusRegion,
  focusTiles,
  focusTerrainTiles,
  focusId,
  annotations = NO_ANNOTATIONS,
  media = NO_MEDIA,
  places = NO_PLACES,
  tallies = NO_TALLIES,
  tracks = NO_TRACKS,
  sides = NO_SIDES,
  showCommanders = false,
  labelPerson,
  portrait,
  onSelectCommander,
  onSelectFormation,
  onSelectTally,
  cameraTarget,
  frame,
  onUserMove,
  highlightedEntityId: pointedAt,
  highlightedAt: pointedAtPosition,
  highlightedLinks: pointedAtLinks,
  beatLinks,
  narration,
  mapCues,
  following,
  onFollow,
  locate,
  bottomPadding,
  animatePadding,
}: MapSurfaceProps) {
  const spoken = useMapChoreography({ narration, mapCues, following, onFollow, onUserMove });
  // The reader's own pointing, or the card they have open, comes before the voice's.
  const highlightedEntityId = pointedAt ?? spoken.highlight;
  const located = useMemo(
    () => (spoken.highlight ? locate?.(spoken.highlight) : undefined),
    [locate, spoken.highlight],
  );
  const highlightedAt = pointedAt ? pointedAtPosition : located?.at;
  const highlightedLinks = pointedAt ? pointedAtLinks : located?.links;
  const { now, range } = useClock();
  const label = labelNow(now, range);
  // Every layer below reads its colours from the tokens as it is built, so the
  // theme is an input to all four families even though none of them names it.
  const theme = useMapTheme();
  const solarDefault = defaultSolarTerminator(
    solarTerminator,
    campaignSpanMs ?? range.end - range.start,
  );
  const [showSolar, toggleSolar] = useLayerSwitch(SOLAR_LAYER, solarDefault);
  const [spotlightOn, toggleSpotlight] = useLayerSwitch(SPOTLIGHT_LAYER, true);
  const [compareOn, toggleCompare] = useLayerSwitch(HISTORY_LAYER, false);
  const [terrain3d, toggleTerrain3d] = useLayerSwitch(TERRAIN_LAYER, true);
  const [terrainAvailability, setTerrainAvailability] = useState<{
    url: string | undefined;
    available: boolean;
  }>({ url: undefined, available: false });
  const reducedMotion = useReducedMotion();
  const terrainTilesUrl = useMemo(
    () => terrainTilesUrlFor(focusRegion ? (focusTerrainTiles ?? terrainTiles) : terrainTiles),
    [focusRegion, focusTerrainTiles, terrainTiles],
  );
  const handleTerrainAvailable = useCallback(
    (available: boolean) => {
      setTerrainAvailability({ url: terrainTilesUrl, available });
    },
    [terrainTilesUrl],
  );
  const terrainReady =
    Boolean(terrainTilesUrl) &&
    terrainAvailability.available &&
    terrainAvailability.url === terrainTilesUrl;
  const battlePitch = terrainReady && terrain3d && !reducedMotion ? BATTLE_PITCH_DEG : 0;
  const targetPitch = focusRegion ? battlePitch : 0;
  const hypothetical = branch.kind === 'counterfactual';
  const solarLayers = useMemo(
    () => (showSolar ? buildTerminatorLayers(now, theme) : []),
    [showSolar, now, theme],
  );
  const handle = useRef<MapHandle | null>(null);
  const { project, viewSize, viewTick, follow } = useScreenProjection(handle, projection);
  const {
    layers: movementLayers,
    tokens,
    labelBoxes,
    ghosts,
  } = useMovementLayers(movement, branch, {
    project: viewTick > 0 ? project : undefined,
    placementKey: viewTick,
    theme,
    // Only a formation's own id: any other would rebuild the scene for nothing.
    highlight: movement.formations.find((f) => f.id === highlightedEntityId)?.id,
    onSelect: onSelectFormation,
    compare: compareOn,
  });
  const dividers = useDividers(handle);
  const measureLayers = useMemo(
    () => buildMeasureLayers(dividers.points),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- theme: see above
    [dividers.points, theme],
  );
  const { commanders, drawCommanders } = useCommanderTokens({
    tracks,
    sides,
    showCommanders,
    labelPerson,
    portrait,
    theme,
    onSelect: onSelectCommander,
  });
  const active = useMemo(
    () =>
      annotationsAt(annotations, {
        now,
        branch: branch.id,
        focus: focusId,
        named: spoken.annotationId,
      }),
    [annotations, now, branch.id, focusId, spoken.annotationId],
  );
  const placed = useLabelPasses({
    commanders,
    tallies,
    annotations: active,
    places,
    under: labelBoxes,
    project,
    viewSize,
    viewTick,
  });

  // The layer families. What is drawn over what is settled in
  // `pack-layers.ts`; here each is independent of the others — only the
  // placements above are ordered.
  const placeLayers = useMemo(
    () => buildPlacesLayers({ places, placement: placed.places }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- theme: see above
    [places, placed.places, theme],
  );
  const annotationLayers = useMemo(
    () => buildAnnotationLayers({ active, sides, placed: placed.annotations }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- theme: see above
    [active, sides, placed.annotations, theme],
  );
  const tallyLayers = useMemo(
    () =>
      buildTallyLayers({
        tallies,
        now,
        placement: placed.tallies,
        ...(onSelectTally ? { onSelect: onSelectTally } : {}),
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- theme: see above
    [tallies, now, placed.tallies, onSelectTally, theme],
  );
  const commanderLayers = useMemo(
    () => drawCommanders(placed.commanders),
    [drawCommanders, placed.commanders],
  );
  const miniatureLayers = useMemo(
    () => buildMiniatureLayers({ packId, focusId, theme }),
    [packId, focusId, theme],
  );
  const [openMediaId, setOpenMediaId] = useState<string | null>(null);
  const [lastMedia, setLastMedia] = useState<MediaIndexEntry | undefined>(undefined);
  const [mediaShowing, setMediaShowing] = useState<MediaShowing>('colorized');
  const handleSelectMedia = useCallback(
    (mediaId: string) => {
      const found = media.find((m) => m.id === mediaId);
      if (!found) return;
      setLastMedia(found);
      setMediaShowing('colorized');
      setOpenMediaId(mediaId);
    },
    [media],
  );
  const handleCloseMedia = useCallback(() => setOpenMediaId(null), []);
  const photos = useMemo(() => mediaPins(media), [media]);
  const mediaPinLayers = useMemo(
    () => buildMediaPinLayers({ entries: media, onSelect: handleSelectMedia }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- theme: see above
    [media, handleSelectMedia, theme],
  );
  const marks = useMemo(
    () =>
      highlightMarks({
        entityId: highlightedEntityId,
        at: highlightedAt,
        tokens,
        commanders,
        formations: movement.formations,
        places,
      }),
    [highlightedEntityId, highlightedAt, tokens, commanders, movement.formations, places],
  );
  const pulse = usePulse(marks.length > 0 ? highlightedEntityId : undefined);
  const highlightLayers = useMemo(
    () => buildHighlightLayers(marks, pulse),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- theme: see above
    [marks, pulse, theme],
  );
  const drawn = useMemo(
    () => [
      ...solarLayers,
      ...annotationLayers,
      ...miniatureLayers,
      ...placeLayers,
      ...tallyLayers,
      ...movementLayers,
      ...commanderLayers,
      ...mediaPinLayers,
      ...highlightLayers,
      ...measureLayers,
    ],
    [
      solarLayers,
      annotationLayers,
      miniatureLayers,
      placeLayers,
      tallyLayers,
      movementLayers,
      commanderLayers,
      mediaPinLayers,
      highlightLayers,
      measureLayers,
    ],
  );
  const lit = useSpotlight(drawn, {
    on: spotlightOn,
    entityId: highlightedEntityId,
    ringed: marks.length > 0,
    entityLinks: highlightedLinks,
    beatLinks,
    formations: movement.formations,
    tracks,
  });
  // A press on an army with the dividers out measures from it, and opens nothing.
  const layers = useMemo(
    () => (dividers.on ? lit.map((l) => ({ ...l, onSelect: undefined })) : lit),
    [dividers.on, lit],
  );

  // What the map drew, for the visual gate to read (`sand-pmz.9.2`). A no-op
  // unless the harness set `window.__sandtableProbe` before the document
  // existed, which no page load a reader can perform will have done.
  useEffect(() => {
    publishMapProbe({ layers, region, focusRegion });
  }, [layers, region, focusRegion]);

  // Expose the live screen projection to the visual gate (`sand-4ft.1`) so the
  // globe horizon audit compares the application's actual `projectOnMap` result
  // against MapLibre's live transform. Strictly inert unless `__sandtableProbe`
  // is enabled before boot.
  useEffect(() => {
    if (typeof window === 'undefined' || window.__sandtableProbe !== true) return;
    window.__sandtableMapProject = project;
    return () => {
      if (window.__sandtableMapProject === project) delete window.__sandtableMapProject;
    };
  }, [project]);

  const { tilesUrl, styleFor } = useBasemapStyle({
    places,
    tiles,
    focusTiles,
    focusRegion,
    projection,
  });
  const objects = useMapRoster({
    tokens,
    commanders,
    tallies,
    photos,
    places,
    sides,
    onSelectFormation,
    onSelectCommander,
    onSelectTally,
    onSelectMedia: handleSelectMedia,
  });
  useMapFraming(handle, {
    region,
    focusRegion,
    cameraTarget,
    frame,
    battlePitch,
  });
  useTerrainPitch(handle, focusRegion, targetPitch, reducedMotion);
  // After the framing, so that a cue wins over a fit in the same commit.
  useCameraTarget(handle, spoken.camera);

  return (
    <>
      <MapView
        ref={handle}
        camera={camera}
        borderYear={borderYear}
        // The historical borders are world-scale data; a zoom-in's own region is
        // what decides whether they are evidence for what is on screen
        // (`sand-neh.32`).
        focusSpanDeg={focusRegion ? lngSpan(focusRegion) : undefined}
        tilesUrl={tilesUrl}
        terrainTilesUrl={terrainTilesUrl}
        terrain3d={terrain3d}
        onTerrainAvailable={handleTerrainAvailable}
        projection={projection}
        frontSeries={frontSeries}
        frontAt={now}
        label={`Map — ${label.date}`}
        styleFor={styleFor}
        layers={layers}
        bottomPadding={bottomPadding}
        animatePadding={animatePadding}
        onUserMove={spoken.onUserMove}
        onReady={(h) => {
          handle.current = h;
          follow(h);
          if (focusRegion) {
            h.fitRegion(focusRegion, {
              padding: 48,
              maxZoom: 11,
              duration: 0,
              pitch: targetPitch,
            });
          }
        }}
      >
        <MapObjects objects={objects} when={label.date} />
        {/* A canvas says nothing to a screen reader, and these open no card. */}
        {active.length > 0 && (
          <div className="visually-hidden">
            <ul aria-label="Marked on the map">
              {active.map((a) => (
                <li key={a.id}>{a.label}</li>
              ))}
            </ul>
          </div>
        )}
        {spoken.onResume && (
          <button
            type="button"
            className="mapview__resume"
            onClick={() => {
              // The button is about to go, and the keyboard with it.
              handle.current?.getMap()?.getCanvas?.().focus({ preventScroll: true });
              spoken.onResume?.();
            }}
            title="The map stays where you put it. Press to let the narration move it again"
          >
            Resume map sync
          </button>
        )}
        <div className="mapview__layer-ctrl" role="group" aria-label="Map layers">
          <button
            type="button"
            className="mapview__layer-btn"
            aria-label="Day and night shading"
            aria-pressed={showSolar}
            onClick={toggleSolar}
            title={showSolar ? 'Hide day/night shading' : 'Show day/night shading'}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeWidth="1.4" />
              <path d="M8 2.5a5.5 5.5 0 0 1 0 11Z" fill="currentColor" />
            </svg>
          </button>
          <button
            type="button"
            className="mapview__layer-btn"
            aria-label="Spotlight"
            aria-pressed={spotlightOn}
            onClick={toggleSpotlight}
            title={
              spotlightOn
                ? 'Clear the spotlight and show everything alike'
                : 'Spotlight what the story is about'
            }
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <circle cx="8" cy="8" r="2.5" fill="currentColor" />
              <circle
                cx="8"
                cy="8"
                r="6"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeDasharray="2.4 2.31"
              />
            </svg>
          </button>
          {hypothetical && (
            <button
              type="button"
              className="mapview__layer-btn"
              aria-label="Compare with history"
              aria-pressed={compareOn}
              onClick={toggleCompare}
              title={compareOn ? 'Hide where history had the armies' : 'Compare with history'}
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <circle cx="10.5" cy="8" r="4" fill="currentColor" />
                <circle
                  cx="5.5"
                  cy="8"
                  r="4"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeDasharray="2.1 2.09"
                />
              </svg>
            </button>
          )}
          {terrainReady && (
            <button
              type="button"
              className="mapview__layer-btn"
              aria-label="3D terrain"
              aria-pressed={terrain3d}
              onClick={toggleTerrain3d}
              title={terrain3d ? 'Switch to 2D shaded relief' : 'Switch to 3D terrain'}
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path
                  d="M1.5 12.5 6 5l3 4.5 2-2.5 3.5 5.5H1.5Z"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
          )}
          <button
            type="button"
            ref={dividers.switchRef}
            className="mapview__layer-btn"
            aria-label="Dividers"
            aria-keyshortcuts={DIVIDERS_KEY}
            aria-pressed={dividers.on}
            onClick={dividers.toggle}
            title={dividers.on ? 'Put the dividers away (Esc)' : 'Measure a distance (M)'}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <circle cx="8" cy="3" r="1.6" stroke="currentColor" strokeWidth="1.4" />
              <path
                d="M7.4 4.6 3.5 14M8.6 4.6l3.9 9.4M5.4 9.6h5.2"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>
        {((hypothetical && compareOn) || dividers.on) && (
          <div className="mapview__cards">
            {hypothetical && compareOn && <HistoryKey ghosts={ghosts} />}
            {dividers.on && (
              <DividersCard
                ref={dividers.cardRef}
                points={dividers.points}
                year={borderYear}
                onClose={dividers.toggle}
              />
            )}
          </div>
        )}
        {dividers.on && <div className="mapview__centre" aria-hidden="true" />}
      </MapView>
      {lastMedia && (
        <MediaLightbox
          entry={lastMedia}
          showing={mediaShowing}
          {...(lastMedia.unaltered?.length ? { onShow: setMediaShowing } : {})}
          note={viewpointNoteFor(lastMedia)}
          open={openMediaId !== null && media.some((m) => m.id === openMediaId)}
          onClose={handleCloseMedia}
        />
      )}
    </>
  );
}

/** Explicit provenance line for a geolocated map pin opened in the lightbox. */
function viewpointNoteFor(entry: MediaIndexEntry): string | undefined {
  if (!entry.cameraLocation) return undefined;
  const bearing = entry.cameraBearing !== undefined ? Math.round(entry.cameraBearing) : undefined;
  if (entry.cameraBasis === 'verified') {
    return bearing !== undefined
      ? `Camera viewpoint documented in archive records (${bearing}°).`
      : 'Camera viewpoint documented in archive records.';
  }
  return bearing !== undefined
    ? `Map viewpoint estimated from visible landmarks (${APPROX_MARK} ${bearing}°); exact camera position and bearing are not recorded in the archive.`
    : 'Map viewpoint estimated from visible landmarks; exact camera position is not recorded in the archive.';
}

/**
 * One of the map's own on/off switches. It lives in the URL's `layers`
 * (ADR 0009), or here when the surface is on a clock that has no URL.
 */
function useLayerSwitch(name: string, byDefault: boolean): [on: boolean, toggle: () => void] {
  const { layers } = useViewState();
  const controls = useViewStateControls();
  const [local, setLocal] = useState<boolean | null>(null);
  const on = controls ? layerOn(layers, name, byDefault) : (local ?? byDefault);
  const toggle = useCallback(() => {
    if (controls) controls.setLayer(name, !on, byDefault);
    else setLocal(!on);
  }, [controls, name, on, byDefault]);
  return [on, toggle];
}

/**
 * The spotlight (sand-4ft.3): the layers with everything outside it marked to
 * step back. The rules for what stays lit are in `spotlight.ts`, and the map
 * does the fading (`spotlight-fade.ts`).
 */
function useSpotlight(
  drawn: PackLayer[],
  o: {
    on: boolean;
    entityId: string | undefined;
    /** The entity has a ring on the map, so it is there even if it has no token. */
    ringed: boolean;
    entityLinks: SpotlightLinks | undefined;
    beatLinks: SpotlightLinks | undefined;
    formations: MovementSource['formations'];
    tracks: PersonTrack[];
  },
): PackLayer[] {
  const { on, entityId, ringed, entityLinks, beatLinks, formations, tracks } = o;
  const entity = useMemo(() => {
    const own = entityId ? [entityId] : [];
    return spotlightIds(
      {
        formations: [...own, ...(entityLinks?.formations ?? [])],
        people: [...own, ...(entityLinks?.people ?? [])],
        places: [...own, ...(entityLinks?.places ?? [])],
      },
      formations,
      tracks,
    );
  }, [entityId, entityLinks, formations, tracks]);
  const beat = useMemo(
    () => spotlightIds(beatLinks, formations, tracks),
    [beatLinks, formations, tracks],
  );
  const lit = useMemo(() => {
    if (!on) return undefined;
    if (ringed || anyDrawn(drawn, entity)) return entity;
    return anyDrawn(drawn, beat) ? beat : undefined;
  }, [on, ringed, drawn, entity, beat]);

  return useMemo(() => (lit ? recede(drawn, (id) => isLit(lit, id)) : drawn), [drawn, lit]);
}

/**
 * How far through a pulse the highlight is, 0 to 1, or undefined once it has
 * settled. A new `key` starts it again; a reader who asked for less motion gets
 * the ring and no pulse.
 */
function usePulse(key: string | undefined): number | undefined {
  const reduced = useReducedMotion();
  const [pulse, setPulse] = useState<number | undefined>(undefined);
  useEffect(() => {
    if (key === undefined || reduced) return;
    let start: number | undefined;
    let raf = requestAnimationFrame(function step(now) {
      start ??= now;
      const t = (now - start) / PULSE_MS;
      if (t >= PULSES) {
        setPulse(undefined);
        return;
      }
      setPulse(easeOut(t % 1));
      raf = requestAnimationFrame(step);
    });
    return () => {
      cancelAnimationFrame(raf);
      setPulse(undefined);
    };
  }, [key, reduced]);
  return pulse;
}

/**
 * The screen space the labels are laid out in (sand-320, sand-4xz).
 *
 * `project` reads the live map when it is called; `viewTick` bumps on every
 * map move so the layout follows the camera, at most once per animation
 * frame. `follow` is what subscribes, once there is a map to subscribe to.
 */
function useScreenProjection(
  handle: RefObject<MapHandle | null>,
  projection?: MapProjection,
): {
  project: Project;
  viewSize: ViewSize;
  viewTick: number;
  follow: (h: MapHandle) => void;
} {
  const [viewTick, setViewTick] = useState(0);
  const project = useCallback<Project>(
    (p) => {
      const map = handle.current?.getMap();
      if (!map) return null;
      return projectOnMap(map, p, projection);
    },
    [handle, projection],
  );
  const viewSize = useCallback<ViewSize>(() => {
    const map = handle.current?.getMap();
    const el = map?.getContainer?.();
    if (!el?.clientWidth) return undefined;
    const bottom = map?.getPadding?.()?.bottom ?? 0;
    return { width: el.clientWidth, height: Math.max(0, el.clientHeight - bottom) };
  }, [handle]);
  const follow = useCallback((h: MapHandle) => {
    const map = h.getMap();
    if (!map) return;
    let raf = 0;
    const bump = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        setViewTick((t) => t + 1);
      });
    };
    map.on('move', bump);
    map.on('resize', bump);
    bump();
  }, []);
  return { project, viewSize, viewTick, follow };
}

/**
 * Where the commanders were, as portrait tokens (sand-1l0.27).
 *
 * Portraits are cropped round on a canvas and cached per person, and they land
 * after the tokens that want them; a redraw when one arrives is what puts it
 * on the map, which is all `iconTick` is for. That tick stays inside this hook
 * — hence `drawCommanders` rather than the pieces to build the layers from:
 * the label pass has to run between the commanders and their layers (it needs
 * to know where the names are), and everything else the layers want is the
 * portrait cache's business rather than the map's.
 */
function useCommanderTokens({
  tracks,
  sides,
  showCommanders,
  labelPerson,
  portrait,
  theme,
  onSelect,
}: {
  tracks: PersonTrack[];
  sides: Side[];
  showCommanders: boolean;
  labelPerson: ((personId: string) => string | undefined) | undefined;
  portrait: ((personId: string) => PortraitSource | undefined) | undefined;
  /** The theme the rings and names are painted in. */
  theme: string;
  onSelect: ((personId: string) => void) | undefined;
}): {
  /** The commanders on the map at this instant — what the roster reads. */
  commanders: CommanderDatum[];
  /** Their layers, once the label pass has said where the names go. */
  drawCommanders: (placement: Placement | undefined) => PackLayer[];
} {
  const { now } = useClock();
  const [iconTick, setIconTick] = useState(0);
  const iconsRef = useRef<PortraitIcons | null>(null);
  iconsRef.current ??= createPortraitIcons(() => setIconTick((n) => n + 1));
  const icons = iconsRef.current;

  const commanders = useMemo(
    () =>
      showCommanders
        ? commandersAt({
            tracks,
            now,
            sides,
            label: (id) => labelPerson?.(id),
            icon: (id) => icons.get(id),
          })
        : [],
    // iconTick is a deliberate extra dependency: same inputs, a new portrait.
    // theme is another: same inputs, new token colours.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [showCommanders, tracks, now, sides, labelPerson, icons, iconTick, theme],
  );
  useEffect(() => {
    if (!portrait) return;
    for (const c of commanders) icons.request(c.person, portrait(c.person));
  }, [commanders, portrait, icons]);

  const drawCommanders = useCallback(
    (placement: Placement | undefined) =>
      commanders.length
        ? buildCommanderLayers({
            tracks,
            now,
            sides,
            label: (id) => labelPerson?.(id),
            icon: (id) => icons.get(id),
            placement,
            ...(onSelect ? { onSelect } : {}),
          })
        : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- theme, as above
    [commanders, tracks, now, sides, labelPerson, icons, iconTick, onSelect, theme],
  );

  return { commanders, drawCommanders };
}

/**
 * Five passes over the labels, in order of who may not be pushed aside: army
 * tokens first (laid out with the movement scene, and arriving here as
 * `under`), then the commanders, then the tally markers that sit on their
 * route, then the annotations,
 * then the towns. Each pass avoids the boxes the passes before it took
 * (sand-320, sand-1l0.15, sand-1l0.27).
 *
 * Until the map has been projected once (`viewTick > 0`) there is no screen
 * space to lay anything out in, so every pass is `undefined` and each layer
 * falls back to its static slot.
 */
function useLabelPasses({
  commanders,
  tallies,
  annotations,
  places,
  under,
  project,
  viewSize,
  viewTick,
}: {
  commanders: CommanderDatum[];
  tallies: Tally[];
  /** The ones on the map at this instant. */
  annotations: MapAnnotation[];
  places: Place[];
  under: Box[];
  project: Project;
  viewSize: ViewSize;
  viewTick: number;
}): {
  commanders: Placement | undefined;
  tallies: Placement | undefined;
  annotations: Map<string, AnnotationLabel> | undefined;
  places: Placement | undefined;
} {
  const { now } = useClock();

  const commanderCandidates = useMemo(() => commanderLabelCandidates(commanders), [commanders]);
  const commanderPlacement = useMemo(
    () => (viewTick > 0 ? placeLabels(commanderCandidates, project, under) : undefined),
    [commanderCandidates, viewTick, project, under],
  );
  const afterCommanders = useMemo(
    () =>
      commanderPlacement
        ? [...under, ...occupiedBoxes(commanderCandidates, commanderPlacement, project)]
        : under,
    [under, commanderCandidates, commanderPlacement, project],
  );

  const tallyCandidates = useMemo(() => tallyLabelCandidates(tallies, now), [tallies, now]);
  const tallyPlacement = useMemo(
    () => (viewTick > 0 ? placeLabels(tallyCandidates, project, afterCommanders) : undefined),
    [tallyCandidates, viewTick, project, afterCommanders],
  );
  const afterTallies = useMemo(
    () =>
      tallyPlacement
        ? [...afterCommanders, ...occupiedBoxes(tallyCandidates, tallyPlacement, project)]
        : afterCommanders,
    [afterCommanders, tallyCandidates, tallyPlacement, project],
  );

  const notes = useMemo(
    () =>
      viewTick > 0
        ? placeAnnotationLabels(annotations, project, afterTallies, viewSize())
        : undefined,
    [annotations, viewTick, project, viewSize, afterTallies],
  );
  const afterNotes = notes?.occupied ?? afterTallies;

  const placeCandidates = useMemo(() => placeLabelCandidates(places), [places]);
  const placePlacement = useMemo(
    () => (viewTick > 0 ? placeLabels(placeCandidates, project, afterNotes) : undefined),
    [placeCandidates, viewTick, project, afterNotes],
  );

  return useMemo(
    () => ({
      commanders: commanderPlacement,
      tallies: tallyPlacement,
      annotations: notes?.labels,
      places: placePlacement,
    }),
    [commanderPlacement, tallyPlacement, notes, placePlacement],
  );
}

/**
 * The basemap: which archive it is drawn from, and how it is styled.
 *
 * The archive is the battle's while a zoom-in with one of its own is open,
 * the pack's otherwise, and the default when neither names one. Changing it
 * restyles the map, which is why it is a URL rather than a name by the time
 * MapView sees it (sand-lry.18).
 *
 * The style's own rule is that the basemap must not label the cities the pack
 * labels itself (sand-3uq), or the reader meets "Paris" twice.
 */
function useBasemapStyle({
  places,
  tiles,
  focusTiles,
  focusRegion,
  projection,
}: {
  places: Place[];
  tiles: string | undefined;
  focusTiles: string | undefined;
  focusRegion: BBox | undefined;
  projection: MapProjection | undefined;
}) {
  const tilesUrl = useMemo(
    () => tilesUrlFor(focusRegion ? (focusTiles ?? tiles) : tiles),
    [focusRegion, focusTiles, tiles],
  );
  const labelledPoints = useMemo(
    () => places.filter((p) => DEFAULT_PLACE_KINDS.includes(p.kind)).map((p) => p.lngLat),
    [places],
  );
  const styleFor = useCallback(
    (theme: MapTheme, url?: string) =>
      buildStyle({
        theme,
        ...(url ? { tilesUrl: url } : {}),
        ...(projection ? { projection } : {}),
        suppressLocalityLabelsNear: labelledPoints,
      }),
    [labelledPoints, projection],
  );
  return { tilesUrl, styleFor };
}

/**
 * The keyboard's copy of the map (sand-pmz.11) — the rules it follows are in
 * `map-roster.ts`. Built from the same data the layers are built from, at the
 * same instant, so the roster cannot claim something the map is not showing.
 */
function useMapRoster({
  tokens,
  commanders,
  tallies,
  photos,
  places,
  sides,
  onSelectFormation,
  onSelectCommander,
  onSelectTally,
  onSelectMedia,
}: {
  tokens: TokenDatum[];
  commanders: CommanderDatum[];
  tallies: Tally[];
  photos?: readonly MediaPinDatum[] | undefined;
  places: Place[];
  sides: Side[];
  onSelectFormation: ((formationId: string) => void) | undefined;
  onSelectCommander: ((personId: string) => void) | undefined;
  onSelectTally: ((tallyId: string) => void) | undefined;
  onSelectMedia?: ((mediaId: string) => void) | undefined;
}) {
  const { now } = useClock();
  const markers = useMemo(() => tallyMarkers(tallies, now), [tallies, now]);
  return useMemo(
    () =>
      buildMapRoster({
        tokens,
        commanders,
        markers,
        photos,
        places,
        sides,
        onSelectFormation,
        onSelectCommander,
        onSelectTally,
        onSelectMedia,
      }),
    [
      tokens,
      commanders,
      markers,
      photos,
      places,
      sides,
      onSelectFormation,
      onSelectCommander,
      onSelectTally,
      onSelectMedia,
    ],
  );
}

/** Fly to each target once per `key`, and again if it goes away and comes back. */
function useCameraTarget(
  handle: RefObject<MapHandle | null>,
  cameraTarget: (CameraTarget & { key: string }) | undefined,
) {
  const lastCameraKey = useRef<string | null>(null);
  useEffect(() => {
    if (!cameraTarget) {
      lastCameraKey.current = null;
      return;
    }
    if (lastCameraKey.current === cameraTarget.key) return;
    const h = handle.current;
    if (!h) return;
    lastCameraKey.current = cameraTarget.key;
    const { key: _key, ...target } = cameraTarget;
    h.flyTo(target);
  }, [handle, cameraTarget]);
}

/**
 * Adjust camera pitch when 3D terrain availability or the 2D/3D toggle changes
 * inside an active battle zoom-in (`sand-4ft.7`). Skips transitions when
 * `focusRegion` itself changed on the same commit (because `useMapFraming`
 * already applies the target pitch inside its `fitRegion` call), and defers
 * pitch easing until `moveend` if an unrelated navigation animation (such as a
 * 1400 ms `fitBounds`) is currently in flight so it never interrupts travel to
 * the battle.
 */
function useTerrainPitch(
  handle: RefObject<MapHandle | null>,
  focusRegion: BBox | undefined,
  targetPitch: number,
  reducedMotion: boolean,
) {
  const prevPitch = useRef(0);
  const prevFocus = useRef(focusRegion);
  const pitchEasing = useRef(false);
  const pitchGen = useRef(0);

  useEffect(() => {
    const focusChanged = prevFocus.current !== focusRegion;
    prevFocus.current = focusRegion;
    if (focusChanged) {
      pitchEasing.current = false;
      prevPitch.current = targetPitch;
      return;
    }
    if (prevPitch.current === targetPitch) return;
    const h = handle.current;
    if (!h) {
      prevPitch.current = targetPitch;
      return;
    }
    const map = h.getMap?.();
    let cancelled = false;
    let clearPitchListener: (() => void) | undefined;

    const apply = () => {
      if (cancelled) return;
      prevPitch.current = targetPitch;
      const duration = reducedMotion ? 0 : 600;
      const gen = ++pitchGen.current;
      pitchEasing.current = false;
      h.flyTo({ pitch: targetPitch, duration });
      if (
        duration > 0 &&
        map &&
        typeof map.isMoving === 'function' &&
        map.isMoving() &&
        typeof map.on === 'function' &&
        typeof map.off === 'function'
      ) {
        pitchEasing.current = true;
        const onPitchEnd = () => {
          map.off('moveend', onPitchEnd);
          if (pitchGen.current === gen) pitchEasing.current = false;
        };
        map.on('moveend', onPitchEnd);
        clearPitchListener = () => {
          map.off('moveend', onPitchEnd);
        };
      }
    };

    if (
      map &&
      typeof map.isMoving === 'function' &&
      map.isMoving() &&
      !pitchEasing.current &&
      typeof map.on === 'function' &&
      typeof map.off === 'function'
    ) {
      const onMoveEnd = () => {
        map.off('moveend', onMoveEnd);
        apply();
      };
      map.on('moveend', onMoveEnd);
      return () => {
        cancelled = true;
        map.off('moveend', onMoveEnd);
        clearPitchListener?.();
      };
    }

    apply();
    return () => {
      cancelled = true;
      clearPitchListener?.();
    };
  }, [handle, focusRegion, targetPitch, reducedMotion]);
}

/**
 * What the camera is looking at: the campaign region, the battle extent while
 * zoomed in, a tour's own camera over both, and the chapter a reader steps to.
 */
function useMapFraming(
  handle: RefObject<MapHandle | null>,
  {
    region,
    focusRegion,
    cameraTarget,
    frame,
    battlePitch,
  }: {
    region: BBox;
    focusRegion: BBox | undefined;
    cameraTarget: (CameraTarget & { key: string }) | undefined;
    frame: MapFrame | undefined;
    /** Pitch applied during battle zoom-ins (`BATTLE_PITCH_DEG` when 3D terrain is active, `0` when flat). */
    battlePitch: number;
  },
) {
  const first = useRef(true);
  const battlePitchRef = useRef(battlePitch);
  useLayoutEffect(() => {
    battlePitchRef.current = battlePitch;
  }, [battlePitch]);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      if (!focusRegion) return; // opening camera already set by MapView
    }
    const h = handle.current;
    if (!h) return;
    if (focusRegion) {
      h.fitRegion(focusRegion, {
        padding: 48,
        maxZoom: 11,
        pitch: battlePitchRef.current,
      });
    } else {
      h.fitRegion(region, {
        padding: 24,
        maxZoom: 8,
        pitch: 0,
      });
    }
  }, [handle, focusRegion, region]);

  // A tour's camera wins over the region fit for as long as the step lasts.
  useCameraTarget(handle, cameraTarget);

  // Last, so a step wins over a fit in the same commit. The key is remembered
  // for good: leaving a tour or a zoom-in must not replay the last step.
  const lastFrameKey = useRef<string | null>(null);
  useEffect(() => {
    const h = handle.current;
    if (!frame || !h || lastFrameKey.current === frame.key) return;
    lastFrameKey.current = frame.key;
    if ('camera' in frame) h.flyTo(frame.camera);
    else
      h.fitRegion(
        frame.region,
        focusRegion ? { padding: 48, maxZoom: 11 } : { padding: 24, maxZoom: 8 },
      );
  }, [handle, frame, focusRegion]);
}

export default MapSurface;
