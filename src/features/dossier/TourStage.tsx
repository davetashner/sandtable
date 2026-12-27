import type { ReactNode } from 'react';
import type { OpenCard } from '../view/useCard.js';
import { TourNarrator } from '../tour/TourNarrator.js';

/**
 * The dossier while a tour is running (sand-vys.5): the tour's narration in the
 * beat's place, with the card a step reveals under it in the same scroll. The
 * beat, the stepper and the cast stand aside, so there is one voice in the
 * panel and one thing to read.
 */
export function TourStage({
  card,
  open,
  compact,
}: {
  card: ReactNode;
  open: OpenCard | undefined;
  compact: boolean;
}) {
  return (
    <aside className="dossier dossier--tour" aria-label="Dossier">
      <TourNarrator compact={compact} card={card} cardId={open?.card.id} />
    </aside>
  );
}
