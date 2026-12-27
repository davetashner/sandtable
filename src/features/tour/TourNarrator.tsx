import { seed } from '../../packs/seed.js';
import { TourPanel } from '../../ui/TourPanel.js';
import { useTour } from './tour-context.js';

/**
 * The tour's voice, wired to the tour context so either surface can mount it
 * (sand-neh.26). On the map it is a lower third — a narrator standing at the
 * table, pointing at it — and on a phone, whose map is too short to give a
 * corner away, it stays stacked above the beat in the sheet.
 */
export function TourNarrator({ variant }: { variant: 'lower-third' | 'stacked' }) {
  const tour = useTour();
  if (!tour.pos) return null;
  const { pos } = tour;
  return (
    <TourPanel
      variant={variant}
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
