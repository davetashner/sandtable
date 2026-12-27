import type { ReactNode } from 'react';
import { seed } from '../../packs/seed.js';
import { TourPanel } from '../../ui/TourPanel.js';
import { TourNarration } from '../narration/TourNarration.js';
import { useTour } from './tour-context.js';

export interface TourNarratorProps {
  compact: boolean;
  card: ReactNode;
  cardId: string | undefined;
}

/** The tour's voice, wired to the tour context for the dossier to mount. */
export function TourNarrator({ compact, card, cardId }: TourNarratorProps) {
  const tour = useTour();
  if (!tour.pos) return null;
  const { pos } = tour;
  return (
    <TourPanel
      compact={compact}
      player={<TourNarration />}
      card={card}
      cardId={cardId}
      tour={pos.tour}
      step={pos.step}
      index={pos.index}
      running={tour.running}
      waiting={tour.waiting}
      stop={tour.stop}
      autoAdvance={tour.autoAdvance}
      onContinue={tour.advance}
      onSetAutoAdvance={tour.setAutoAdvance}
      sources={seed.sources}
      onPrev={pos.index > 0 ? () => tour.goto(pos.index - 1) : undefined}
      onNext={pos.index < pos.tour.steps.length - 1 ? () => tour.goto(pos.index + 1) : undefined}
      onToggleRunning={tour.toggle}
      onExit={tour.exit}
    />
  );
}
