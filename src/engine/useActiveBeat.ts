/**
 * The beat the clock is standing in, as a subscription to the *beat* rather
 * than to the clock: the caller re-renders when the story moves on, not sixty
 * times a second while it does not.
 */
import type { NarrativeBeat } from '../packs/schema/index.js';
import { selectBeat } from './beats.js';
import { useClockSelector } from './ClockContext.js';
import type { Spans } from './spans.js';

export function useActiveBeat(
  beats: NarrativeBeat[],
  branchId: string,
  focus?: string,
  spans?: Spans,
): NarrativeBeat | undefined {
  return useClockSelector((s) => selectBeat(beats, s.now, branchId, focus, s.range.end, spans));
}
