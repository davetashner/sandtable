import { useMemo, useReducer, type Dispatch } from 'react';
import { useViewState } from '../../engine/ClockContext.js';
import {
  resolvePosition,
  stopsForStep,
  viewForStep,
  type TourPosition,
  type TourStop,
  type TourView,
} from '../../engine/tour.js';
import { seed } from '../../packs/seed.js';
import { TOUR_IDLE, tourReducer, type TourAction, type TourState } from './tour-state.js';

/** Everything the tour's rules read: where it is, what it wants, how it is going. */
export interface TourMachine {
  pos: TourPosition | undefined;
  /** The view the step asks for — an absent slot means the default, never "as before". */
  expected: TourView | undefined;
  /** Every break this step passes through, in order (sand-1l0.28). */
  stops: TourStop[];
  state: TourState;
  dispatch: Dispatch<TourAction>;
}

/**
 * Where the tour is and what that asks of the view. The URL holds the position
 * (`tour`, `step`), so a tour is resumable and deep-linkable; the rest is
 * derived from it, so nothing has to be kept in step by hand.
 */
export function useTourMachine(): TourMachine {
  const { tour: tourSlot, step: stepSlot } = useViewState();
  const [state, dispatch] = useReducer(tourReducer, TOUR_IDLE);
  const pos = useMemo(() => resolvePosition(seed.tours, tourSlot, stepSlot), [tourSlot, stepSlot]);
  const expected = useMemo(
    () => (pos ? viewForStep(pos.step, seed.pack.defaultBranch) : undefined),
    [pos],
  );
  const stops = useMemo(
    () =>
      pos && expected
        ? stopsForStep(pos.step, expected, {
            beats: seed.beats,
            decisions: seed.decisions,
            defaultBranch: seed.pack.defaultBranch,
          })
        : [],
    [pos, expected],
  );
  return { pos, expected, stops, state, dispatch };
}
