/**
 * The cards a reader came through (sand-vys.4).
 *
 * `?card=` holds one id and is written with `replaceState`, so following a link
 * from one card to the next leaves the browser nothing to go back to. This is
 * the memory of the way in: pure, held for the session by the dossier, and not
 * in the URL, because a shared link is to a view and not to a route.
 */
export interface CardTrail {
  /** The card on screen. */
  readonly current: string | undefined;
  /** The ones it was reached through, oldest first. */
  readonly behind: readonly string[];
}

export const NO_TRAIL: CardTrail = { current: undefined, behind: [] };

/**
 * The trail once `card` is on screen. Opening one card from another adds to it;
 * returning to the story ends it. `fresh` starts a new one with this card, for
 * a card the reader did not follow a link to.
 */
export function followCard(trail: CardTrail, card: string | undefined, fresh = false): CardTrail {
  if (card === trail.current) return trail;
  const linked = card !== undefined && trail.current !== undefined && !fresh;
  return { current: card, behind: linked ? [...trail.behind, trail.current] : [] };
}

/** The trail after one step back; from the first card, that is the story. */
export function retreat(trail: CardTrail): CardTrail {
  return { current: trail.behind.at(-1), behind: trail.behind.slice(0, -1) };
}
