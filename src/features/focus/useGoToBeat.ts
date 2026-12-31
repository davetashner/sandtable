/**
 * Jump straight to a campaign beat: leave any running tour, put away any open
 * card, move the clock to the beat's start, and frame the map on it.
 *
 * Shared by the chapter index popover and the timeline's chapter bands so both
 * doors into a chapter behave identically.
 */
import { useCallback } from 'react';
import { useClockControls, useViewStateControls } from '../../engine/ClockContext.js';
import { packIndex } from '../../packs/seed.js';
import { useFramingActions } from '../framing/framing-context.js';
import { useSetPinnedEntity } from '../highlight/highlight-context.js';
import { useTour } from '../tour/tour-context.js';

export function useGoToBeat(): (beatId: string) => void {
  const clock = useClockControls();
  const controls = useViewStateControls();
  const { frameBeat } = useFramingActions();
  const setPinned = useSetPinnedEntity();
  const tour = useTour();

  return useCallback(
    (beatId: string) => {
      if (tour.pos) tour.exit();
      setPinned(undefined);
      controls?.setCard(undefined);
      const span = packIndex.spans.beats.get(beatId);
      if (span) clock.seek(span.from);
      const beat = packIndex.beats.get(beatId);
      if (beat) frameBeat(beat);
    },
    [clock, controls, frameBeat, setPinned, tour],
  );
}
