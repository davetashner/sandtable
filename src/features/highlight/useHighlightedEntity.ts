import { useContext, useEffect } from 'react';
import { useViewState } from '../../engine/ClockContext.js';
import type { Links } from '../../packs/schema/index.js';
import { packIndex } from '../../packs/seed.js';
import { locationOf } from '../framing/beat-frame.js';
import { HoveredEntityCtx, PinnedEntityCtx, useSetPinnedEntity } from './highlight-context.js';

export interface HighlightedEntity {
  id: string | undefined;
  /** Where it is, for a battle or an event: the map draws no token for either. */
  at: [number, number] | undefined;
  /** What a battle or an event is about, for the map to keep lit with it (sand-4ft.3). */
  links: Links | undefined;
}

export function entityOnMap(id: string | undefined): HighlightedEntity {
  const found = id ? (packIndex.battles.get(id) ?? packIndex.events.get(id)) : undefined;
  return { id, at: found && locationOf(found.id), links: found?.links };
}

/**
 * What the map should ring: whatever the reader is pointing at in the dossier,
 * else a place or event clicked in prose, else the open card (sand-vys.5,
 * sand-y1s).
 *
 * The card is read from the URL, which is the one place that says what is open.
 * A token on the map opens a card, so a click there and a click in the dossier
 * come to the same highlight, and closing the card lets go of it. A place or
 * event has no card of its own, so clicking one pins it here instead of
 * writing a dead `?card=` id into the URL.
 */
export function useHighlightedEntity(): HighlightedEntity {
  const hovered = useContext(HoveredEntityCtx);
  const pinned = useContext(PinnedEntityCtx);
  const setPinned = useSetPinnedEntity();
  const { card, focus } = useViewState();
  const stale = pinned !== undefined && (pinned.card !== card || pinned.focus !== focus);
  useEffect(() => {
    if (stale) setPinned(undefined);
  }, [stale, setPinned]);
  const activePin = stale ? undefined : pinned?.id;
  return entityOnMap(hovered ?? activePin ?? card);
}
