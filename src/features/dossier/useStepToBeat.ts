import { useCallback } from 'react';
import { useClockControls, useViewStateControls } from '../../engine/ClockContext.js';
import type { NarrativeBeat } from '../../packs/schema/index.js';
import { packIndex } from '../../packs/seed.js';
import { useFramingActions } from '../framing/framing-context.js';
import { useSetPinnedEntity } from '../highlight/highlight-context.js';

/** Put a beat on screen: close the card over it, seek to it, frame it. */
export function useStepToBeat(): (beat: NarrativeBeat) => void {
  const clock = useClockControls();
  const controls = useViewStateControls();
  const { frameBeat } = useFramingActions();
  const setPinned = useSetPinnedEntity();
  return useCallback(
    (beat) => {
      setPinned(undefined);
      controls?.setCard(undefined);
      clock.seek(packIndex.spans.beats.get(beat.id)!.from);
      frameBeat(beat);
    },
    [clock, controls, frameBeat, setPinned],
  );
}
