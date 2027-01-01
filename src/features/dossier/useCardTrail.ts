import { useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import { followCard, NO_TRAIL, retreat, type CardTrail } from '../../engine/card-trail.js';
import { useViewState, useViewStateControls } from '../../engine/ClockContext.js';
import { packIndex } from '../../packs/seed.js';
import type { PreviousCard } from '../../ui/card-trail-context.js';
import { resolveCard, type OpenCard } from '../view/useCard.js';

/** What "Back to …" calls a card. Works and causal links are not in `labels`. */
function nameOf(id: string): string {
  const open = resolveCard(id);
  if (open?.kind === 'bibliography') return 'Works cited';
  if (open?.kind === 'tech-tree') return 'Technology tree';
  if (open?.kind === 'source') return open.card.title;
  if (open?.kind === 'causal') return 'the causal chain';
  return packIndex.labels.get(id) ?? 'the previous card';
}

/**
 * The card before the open one, if the reader followed a link to get here
 * (sand-vys.4).
 *
 * The trail watches the URL's card slot rather than wrapping the many places
 * that set it, so a chip, a name in the prose, a footnote and a map token all
 * count without knowing about it. A tour's step brings its own card, which the
 * reader did not follow a link to, so a change of step starts afresh.
 */
export function useCardTrail(card: OpenCard | undefined): PreviousCard | undefined {
  const { step } = useViewState();
  const controls = useViewStateControls();
  const [held, setHeld] = useState<{ trail: CardTrail; step: string | undefined }>({
    trail: NO_TRAIL,
    step,
  });
  const trail = followCard(held.trail, card?.card.id, step !== held.step);
  if (trail !== held.trail || step !== held.step) setHeld({ trail, step });

  return useMemo(() => {
    const back = retreat(trail);
    const id = back.current;
    if (id === undefined) return undefined;
    return {
      label: nameOf(id),
      onBack: () => {
        // Together, or the trail would read the way back as one more link.
        flushSync(() => {
          setHeld({ trail: back, step });
          controls?.setCard(id);
        });
        // The button pressed went with the card it was on.
        document.querySelector<HTMLElement>('.dossier .card__back')?.focus();
      },
    };
  }, [trail, step, controls]);
}
