import { Suspense, lazy, useContext, useMemo } from 'react';
import { useViewStateControls } from '../../engine/ClockContext.js';
import { movementSourceFor } from '../../engine/focus.js';
import type { PortraitSource } from '../../engine/layers/portrait-icons.js';
import { useMediaQuery, usePhone } from '../../engine/useMediaQuery.js';
import { largestSrc, portraitFor } from '../../packs/media-index.js';
import type { Tally } from '../../packs/schema/index.js';
import { packIndex, seed } from '../../packs/seed.js';
import { useOpening } from '../opening/opening-context.js';
import { useTour } from '../tour/tour-context.js';
import { TourNarrator } from '../tour/TourNarrator.js';
import { useBranch, useFocus } from '../view/view.js';
import { CommandersCtx } from './commanders-context.js';
import { MapKey } from './MapKey.js';

// MapLibre + deck.gl are the heaviest dependencies; load the whole map surface
// on demand so the shell, timeline and dossier paint first.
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
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)');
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
  const commanders = useContext(CommandersCtx);
  const phone = usePhone();
  /**
   * The lower third is mounted, so it is covering the map's bottom-left corner
   * (sand-neh.29). The camera is told, and frames the step's geography into
   * what is left — up and to the right — instead of putting it under the panel.
   * The numbers are the panel's own: 360px wide at 16px from the edge, and
   * enough below to clear the shortest useful height of it.
   */
  const narrating = !phone && Boolean(pos);
  const inset = useMemo(() => (narrating ? { left: 392, bottom: 96 } : undefined), [narrating]);
  return (
    <section className="surface surface--map" data-hypothetical={hypothetical || undefined}>
      {hypothetical && <p className="hypothetical-ribbon">Hypothetical · {branch.title}</p>}
      {/* The two things the map owns that are not the map: the narrator and
          the key. Both are laid over the terrain rather than stacked in the
          reading rail, which is what ADR 0006 used to say (sand-neh.26). */}
      {narrating && (
        <div className="map-overlay map-overlay--narrator">
          <TourNarrator variant="lower-third" />
        </div>
      )}
      <div className="map-overlay map-overlay--key">
        <MapKey />
      </div>
      <Suspense fallback={<p className="surface__hint surface__hint--loading">Loading the map…</p>}>
        <MapSurface
          camera={seed.pack.camera}
          borderYear={seed.pack.borderYear}
          frontSeries={seed.pack.frontLine}
          branch={branch}
          movement={movement}
          region={seed.pack.region}
          tiles={seed.pack.tiles}
          inset={inset}
          focusRegion={focus?.region}
          focusTiles={focus?.tiles}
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
          onSelectTally={setCard}
        />
      </Suspense>
    </section>
  );
}
