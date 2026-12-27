import { useCallback } from 'react';
import { useClockControls, useViewStateControls } from '../../engine/ClockContext.js';
import type { NarrativeBeat } from '../../packs/schema/index.js';
import { packIndex } from '../../packs/seed.js';
import { useFramingActions } from '../framing/framing-context.js';

/** Put a beat on screen: close the card over it, seek to it, frame it. */
export function useStepToBeat(): (beat: NarrativeBeat) => void {
  const clock = useClockControls();
  const controls = useViewStateControls();
  const { frameBeat } = useFramingActions();
  return useCallback(
    (beat) => {
      controls?.setCard(undefined);
      clock.seek(packIndex.spans.beats.get(beat.id)!.from);
      frameBeat(beat);
    },
    [clock, controls, frameBeat],
  );
}
