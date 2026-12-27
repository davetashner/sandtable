import { useTour } from '../tour/tour-context.js';
import { NarrationSlot } from './NarrationSlot.js';

/**
 * The reading of the tour's current step. The tour's own Auto-advance governs
 * it: `useDwellTimer` keeps the step on screen while the voice speaks, and the
 * end of the reading stands in for the dwell. A paused tour stays paused.
 */
export function TourNarration() {
  const { pos, running, waiting, stop, autoAdvance, advance } = useTour();
  return (
    <NarrationSlot
      cue={pos?.step.narrationCue}
      onFinished={() => {
        if (autoAdvance && running && waiting && stop?.kind === 'step-end') advance();
      }}
    />
  );
}
