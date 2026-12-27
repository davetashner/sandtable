import { useEffect, useRef } from 'react';
import { useClockControls } from '../../engine/ClockContext.js';
import {
  battleRange,
  enterNow,
  enterSpeed,
  exitNow,
  type FocusMemory,
} from '../../engine/focus.js';
import { parseViewState } from '../../engine/url-state.js';
import { useFocus } from '../view/view.js';

/**
 * Applies the zoom-in: when the focus changes, swap the clock range for the
 * battle's (remembering the campaign instant and pace) or restore the campaign
 * range, time and pace. URL is the source of truth, so deep links and
 * back/forward work.
 *
 * The pace is part of it because a level may be a different length of thing
 * (ADR 0015): the campaign and its zoom-ins all read at an hour a second, but
 * a chapter spanning 1915–1919 cannot, so it is entered at a pace its own
 * ladder offers and the campaign's is put back on the way out.
 */
export function FocusController() {
  const focus = useFocus();
  const clock = useClockControls();
  const memory = useRef<FocusMemory | null>(null);
  const lastFocus = useRef<string | undefined>(undefined);
  useEffect(() => {
    const id = focus?.id;
    if (id === lastFocus.current) return;
    const st = clock.get();
    if (focus) {
      if (!memory.current)
        memory.current = { campaignNow: st.now, campaignRange: st.range, campaignSpeed: st.speed };
      const range = battleRange(focus);
      const wanted = parseViewState(window.location.search).t;
      clock.setRange(range, enterNow(st.now, range, wanted));
      clock.setSpeed(enterSpeed(st.speed, range));
    } else if (memory.current) {
      clock.setRange(memory.current.campaignRange, exitNow(memory.current, st.now));
      clock.setSpeed(memory.current.campaignSpeed);
      memory.current = null;
    }
    lastFocus.current = id;
  }, [focus, clock]);
  return null;
}
