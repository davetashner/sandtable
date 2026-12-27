import { useContext } from 'react';
import { useViewState } from '../../engine/ClockContext.js';
import { packIndex } from '../../packs/seed.js';
import { locationOf } from '../framing/beat-frame.js';
import { HoveredEntityCtx } from './highlight-context.js';

export interface HighlightedEntity {
  id: string | undefined;
  /** Where it is, for a battle or an event: the map draws no token for either. */
  at: [number, number] | undefined;
}

/**
 * What the map should ring: whatever the reader is pointing at in the dossier,
 * or else the open card (sand-vys.5).
 *
 * The card is read from the URL, which is the one place that says what is open.
 * A token on the map opens a card, so a click there and a click in the dossier
 * come to the same highlight, and closing the card lets go of it. A place has
 * no card of its own but does fill the slot, so a place link that was clicked
 * stays ringed.
 */
export function useHighlightedEntity(): HighlightedEntity {
  const hovered = useContext(HoveredEntityCtx);
  const { card } = useViewState();
  const id = hovered ?? card;
  const battleOrEvent = id && (packIndex.battles.has(id) || packIndex.events.has(id));
  return { id, at: battleOrEvent ? locationOf(id) : undefined };
}
