/**
 * What the map keeps in the light while the rest steps back (sand-4ft.3).
 *
 * The reader's own choice first: what they are pointing at or have open. When
 * that is nothing the map draws, what the beat on screen says it is about. And
 * when that is nothing on the map either, no spotlight, because a map dimmed
 * around nothing is only a dim map.
 *
 * Pure. `pack-layers.ts` does the dimming.
 */
import type { Formation, Links, PersonTrack } from '../../packs/schema/index.js';
import type { PackLayer } from './pack-layers.js';

/** The switch's name in the URL's `layers` (ADR 0009); on unless turned off. */
export const SPOTLIGHT_LAYER = 'spotlight';

export type SpotlightLinks = Pick<Links, 'formations' | 'people' | 'places'>;

/**
 * The feature ids some links stand for. A commander and their command are one
 * subject, so either brings the other: most 1914 beats name the generals and
 * mean the armies.
 */
export function spotlightIds(
  links: SpotlightLinks | undefined,
  formations: readonly Formation[],
  tracks: readonly PersonTrack[],
): ReadonlySet<string> {
  const { formations: units = [], people = [], places = [] } = links ?? {};
  const named = new Set([...units, ...people]);
  const out = new Set([...units, ...places]);
  const persons = new Set(people);
  for (const f of formations) {
    if (!f.commander) continue;
    if (named.has(f.commander)) out.add(f.id);
    if (named.has(f.id)) persons.add(f.commander);
  }
  for (const t of tracks) if (persons.has(t.person)) out.add(t.id);
  return out;
}

/** A strength marker is `<tally>/<entry>`, and its card is the tally's. */
export const isLit = (ids: ReadonlySet<string>, featureId: string): boolean =>
  ids.has(featureId) || ids.has(featureId.split('/')[0]!);

/** Whether the map is drawing any of them at this instant. */
export const anyDrawn = (layers: readonly PackLayer[], ids: ReadonlySet<string>): boolean =>
  ids.size > 0 &&
  layers.some((l) => l.features.some((f) => isLit(ids, String(f.properties['id']))));
