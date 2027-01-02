import {
  Suspense,
  lazy,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { useViewStateControls } from '../../engine/ClockContext.js';
import { movementSourceFor } from '../../engine/focus.js';
import type { PortraitSource } from '../../engine/layers/portrait-icons.js';
import { useActiveBeat } from '../../engine/useActiveBeat.js';
import { useReducedMotion } from '../../engine/useMediaQuery.js';
import { largestSrc, mediaIndex, portraitFor } from '../../packs/media-index.js';
import type { Tally } from '../../packs/schema/index.js';
import { packIndex, seed } from '../../packs/seed.js';
import type { SheetState } from '../../ui/BottomSheet.js';
import { useOpening } from '../opening/opening-context.js';
import { useTour } from '../tour/tour-context.js';
import { FollowStory } from '../framing/FollowStory.js';
import { useFraming, useFramingActions } from '../framing/framing-context.js';
import { sheetBottomPadding } from '../framing/sheet-padding.js';
import { entityOnMap, useHighlightedEntity } from '../highlight/useHighlightedEntity.js';
import { RANGE, useBranch, useFocus } from '../view/view.js';
import { CommandersCtx } from './commanders-context.js';
import { mediaForContext, packMediaIds } from './context-media.js';
import { MapKey } from './MapKey.js';

// MapLibre is the heaviest dependency; load the whole map surface on
// demand so the shell, timeline and dossier paint first.
const MapSurface = lazy(() => import('../../ui/MapSurface.js'));

const MOVEMENT_SOURCE = {
  routes: seed.routes,
  formations: seed.formations,
  sides: seed.pack.sides,
};

// What the map is handed lives out here, or comes from the URL binding, so that
// it is the same value on every render: the surface memoises its layers on these
// identities, and an inline callback rebuilds all of them.
const NO_TALLIES: Tally[] = [];
const PACK_MEDIA_IDS = packMediaIds(seed);

/**
 * The surname alone, for a map token. `sortName` is "Moltke, Helmuth von (the
 * Younger)" and the full name is longer still; a campaign-zoom map already
 * carries a label for every army and every town (sand-1l0.27).
 */
function shortPersonName(id: string): string | undefined {
  const person = packIndex.people.get(id);
  if (!person) return undefined;
  const sort = person.sortName;
  if (sort) return (sort.split(',')[0] ?? sort).trim();
  const words = person.name.trim().split(/\s+/);
  return words.at(-1) ?? person.name;
}

/** The portrait to crop into a person's token. */
function tokenPortrait(id: string): PortraitSource | undefined {
  const entry = portraitFor(id);
  if (!entry) return undefined;
  return {
    src: largestSrc(entry),
    ...(entry.focalPoint ? { focalPoint: entry.focalPoint } : {}),
  };
}

export function MapSection() {
  const branch = useBranch();
  const focus = useFocus();
  const controls = useViewStateControls();
  const { pos } = useTour();
  const setCard = controls?.setCard;
  const opening = useOpening();
  const reduced = useReducedMotion();
  const hypothetical = branch.kind === 'counterfactual';
  // A tour step may frame something closer than the region fit (sand-1l0.14);
  // before either, the opening settles the map on what the premise is about
  // (sand-1l0.26). One-shot: the key never changes, so it flies once and then
  // leaves the region fit alone.
  const cameraTarget = useMemo(() => {
    if (opening.camera) {
      return {
        key: 'opening',
        center: opening.camera.center,
        zoom: opening.camera.zoom,
        ...(opening.camera.bearing !== undefined ? { bearing: opening.camera.bearing } : {}),
        ...(opening.camera.pitch !== undefined ? { pitch: opening.camera.pitch } : {}),
        ...(reduced ? { duration: 0 } : {}),
      };
    }
    const c = pos?.step.camera;
    if (!c || !pos) return undefined;
    return {
      key: pos.key,
      center: c.center,
      zoom: c.zoom,
      ...(c.bearing !== undefined ? { bearing: c.bearing } : {}),
      ...(c.pitch !== undefined ? { pitch: c.pitch } : {}),
      ...(reduced ? { duration: 0 } : {}),
    };
  }, [pos, reduced, opening.camera]);
  // Inside a zoom-in with its own routes the map animates those (sand-1l0.10).
  const movement = useMemo(() => movementSourceFor(focus, MOVEMENT_SOURCE), [focus]);
  // Restrict geolocated photographs to the active era or battle zoom-in (sand-4ft.8).
  const contextMedia = useMemo(
    () => mediaForContext(seed, packIndex, focus, mediaIndex.entries, PACK_MEDIA_IDS),
    [focus],
  );
  const commanders = useContext(CommandersCtx);
  const { frame, following, sheet } = useFraming();
  const { release, follow } = useFramingActions();
  const highlighted = useHighlightedEntity();
  const beat = useActiveBeat(seed.beats, branch.id, focus?.id, packIndex.spans.beats);
  const sectionRef = useRef<HTMLElement>(null);
  const recheckKey = `${pos?.key ?? ''}|${focus?.id ?? ''}|${frame?.key ?? ''}`;
  const { bottomPadding, animatePadding } = useSheetBottomPadding(sectionRef, sheet, recheckKey);
  return (
    <section
      ref={sectionRef}
      id="map"
      className="surface surface--map"
      data-hypothetical={hypothetical || undefined}
    >
      {hypothetical && <p className="hypothetical-ribbon">Hypothetical · {branch.title}</p>}
      {/* The two things laid over the map: the key to its colours, and the
          switch for its camera. A tour drives the camera itself, so the switch
          is away while one runs. */}
      <div className="map-overlay map-overlay--key">
        <MapKey />
        {!pos && <FollowStory />}
      </div>
      <Suspense fallback={<p className="surface__hint surface__hint--loading">Loading the map…</p>}>
        <MapSurface
          packId={seed.id}
          camera={seed.pack.camera}
          borderYear={seed.pack.borderYear}
          frontSeries={seed.pack.frontLine}
          solarTerminator={seed.pack.solarTerminator}
          campaignSpanMs={RANGE.end - RANGE.start}
          branch={branch}
          movement={movement}
          region={seed.pack.region}
          tiles={seed.pack.tiles}
          terrainTiles={seed.pack.terrainTiles}
          projection={seed.pack.projection}
          focusRegion={focus?.region}
          focusTiles={focus?.tiles}
          focusTerrainTiles={focus?.terrainTiles}
          focusId={focus?.id}
          annotations={seed.pack.annotations}
          media={contextMedia}
          places={seed.places}
          tallies={focus ? NO_TALLIES : seed.tallies}
          tracks={seed.tracks}
          sides={seed.pack.sides}
          showCommanders={commanders.on}
          labelPerson={shortPersonName}
          portrait={tokenPortrait}
          onSelectCommander={setCard}
          onSelectFormation={setCard}
          cameraTarget={cameraTarget}
          frame={frame}
          onUserMove={release}
          highlightedEntityId={highlighted.id}
          highlightedAt={highlighted.at}
          highlightedLinks={highlighted.links}
          // A tour has the dossier to itself, so no beat is on screen to follow.
          beatLinks={pos ? undefined : beat?.links}
          narration={pos ? undefined : beat?.narration}
          mapCues={pos ? undefined : beat?.mapCues}
          following={following}
          onFollow={follow}
          locate={entityOnMap}
          onSelectTally={setCard}
          bottomPadding={bottomPadding}
          animatePadding={animatePadding}
        />
      </Suspense>
    </section>
  );
}

/**
 * Measure how much of the map's lower edge the phone bottom sheet covers at its
 * target detent (sand-vys.19). Re-checks when the detent changes, on resize or
 * scroll, and on navigation steps that may change the header height above the
 * map.
 */
function useSheetBottomPadding(
  ref: RefObject<HTMLElement | null>,
  sheet: SheetState | undefined,
  recheckKey: string,
): { bottomPadding: number; animatePadding: boolean } {
  const [padding, setPadding] = useState({ bottomPadding: 0, animatePadding: false });
  const prevSheet = useRef<SheetState | undefined>(undefined);

  useLayoutEffect(() => {
    const prev = prevSheet.current;
    prevSheet.current = sheet;
    const sheetChanged = prev?.detent !== sheet?.detent || prev?.peek !== sheet?.peek;
    // Animate only when a mounted sheet shifts detent/peek; snap when crossing
    // the phone breakpoint, resizing, or scrolling the viewport.
    const animateDetent = Boolean(prev && sheet && sheetChanged);

    const measure = (animate: boolean) => {
      const el = ref.current;
      const next =
        sheet && el
          ? sheetBottomPadding({
              sheet,
              mapRect: el.getBoundingClientRect(),
              viewportHeight: window.innerHeight,
            })
          : 0;
      setPadding((cur) =>
        cur.bottomPadding === next ? cur : { bottomPadding: next, animatePadding: animate },
      );
    };

    measure(animateDetent);
    if (!sheet) return;

    const el = ref.current;
    const onLayoutChange = () => measure(false);
    const onScroll = (e: Event) => {
      const target = e.target;
      if (
        target === e.currentTarget ||
        target === document ||
        (target instanceof Node && el !== null && target.contains(el))
      ) {
        measure(false);
      }
    };
    window.addEventListener('resize', onLayoutChange);
    window.addEventListener('scroll', onScroll, { passive: true, capture: true });
    const ro =
      typeof ResizeObserver === 'function' && el ? new ResizeObserver(onLayoutChange) : null;
    ro?.observe(el!);
    return () => {
      window.removeEventListener('resize', onLayoutChange);
      window.removeEventListener('scroll', onScroll, { capture: true });
      ro?.disconnect();
    };
  }, [ref, sheet, recheckKey]);

  return padding;
}
