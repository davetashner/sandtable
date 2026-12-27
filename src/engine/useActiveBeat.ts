/**
 * The beat the clock is standing in, as a subscription to the *beat* rather
 * than to the clock: the caller re-renders when the story moves on, not sixty
 * times a second while it does not.
 */
import type { NarrativeBeat } from '../packs/schema/index.js';
import { beatPosition, selectBeat, type BeatPosition } from './beats.js';
import { useClockSelector } from './ClockContext.js';
import { sameFields } from './equality.js';
import type { Spans } from './spans.js';

export function useActiveBeat(
  beats: NarrativeBeat[],
  branchId: string,
  focus?: string,
  spans?: Spans,
): NarrativeBeat | undefined {
  return useClockSelector((s) => selectBeat(beats, s.now, branchId, focus, s.range.end, spans));
}

/** The same, with the beat's number and its neighbours. */
export function useBeatPosition(
  beats: NarrativeBeat[],
  branchId: string,
  focus?: string,
  spans?: Spans,
): BeatPosition {
  return useClockSelector(
    (s) => beatPosition(beats, s.now, branchId, focus, s.range.end, spans),
    sameFields,
  );
}
