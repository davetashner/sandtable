import { useState } from 'react';
import { useClockControls, useViewState } from '../../engine/ClockContext.js';
import { useBeatPosition } from '../../engine/useActiveBeat.js';
import { packIndex, seed } from '../../packs/seed.js';
import { useStepToBeat } from '../dossier/useStepToBeat.js';
import { useBranch, useFocus } from '../view/view.js';
import { NarrationSlot } from './NarrationSlot.js';

/**
 * The reading of the beat on screen. Starting it pauses the campaign clock,
 * which would otherwise carry the story past the beat in mid-sentence.
 */
export function BeatNarration() {
  const branch = useBranch();
  const focus = useFocus();
  const clock = useClockControls();
  const { card } = useViewState();
  const { beat, next } = useBeatPosition(seed.beats, branch.id, focus?.id, packIndex.spans.beats);
  const stepTo = useStepToBeat();
  const [autoAdvance, setAutoAdvance] = useState(false);
  return (
    <NarrationSlot
      cue={beat?.narration}
      onStart={() => clock.pause()}
      onFinished={() => {
        // Stepping closes the card, and a reader who opened one is reading it.
        if (autoAdvance && next && card === undefined) stepTo(next);
      }}
      autoAdvance={autoAdvance}
      onSetAutoAdvance={setAutoAdvance}
    />
  );
}
