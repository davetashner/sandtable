import { useCallback, useMemo, useRef } from 'react';
import { useClockControls, useViewState, useViewStateControls } from '../../engine/ClockContext.js';
import { diverged } from '../../engine/tour.js';
import { seed } from '../../packs/seed.js';
import type { TourMachine } from './useTourMachine.js';

/** The five things a reader can ask of a tour. */
export interface TourActions {
  start: () => void;
  exit: () => void;
  goto: (index: number) => void;
  toggle: () => void;
  advance: () => void;
}

/**
 * Those five, written once. `start` and `exit` are also the only places the
 * reader's own pace is saved and put back: a tour plays at its own speed, and
 * leaving one should not leave them with it.
 */
export function useTourActions(m: TourMachine): TourActions {
  const { pos, expected, stops, state, dispatch } = m;
  const controls = useViewStateControls();
  const clock = useClockControls();
  const { focus, branch, card } = useViewState();
  const speedBefore = useRef<number | null>(null);

  const exit = useCallback(() => {
    dispatch({ type: 'exit' });
    clock.pause();
    if (speedBefore.current) clock.setSpeed(speedBefore.current);
    speedBefore.current = null;
    controls?.setTour(undefined);
  }, [clock, controls, dispatch]);

  const goto = useCallback(
    (index: number) => {
      if (!pos) return;
      const step = pos.tour.steps[index];
      if (!step) {
        // Past the last step: hold the final view and hand back control.
        dispatch({ type: 'pause' });
        clock.pause();
        return;
      }
      controls?.setTour(pos.tour.id, step.id);
    },
    [pos, controls, clock, dispatch],
  );

  const start = useCallback(() => {
    const tour = seed.tours[0];
    if (!tour || !controls) return;
    speedBefore.current = clock.get().speed;
    dispatch({ type: 'run' });
    controls.setTour(tour.id, tour.steps[0]!.id);
  }, [controls, clock, dispatch]);

  /**
   * Pause, or resume — and resuming means "put me back where the tour was".
   *
   * `useDivergenceWatch` pauses whenever the view diverges from the step, which
   * is right: the reader opened a card, switched branch or left the zoom-in,
   * and has taken over. Turning `running` straight back on could never work,
   * because that watch has `running` in its dependencies: it re-ran, found the
   * same divergence, and switched it off again in the same tick. The button did
   * nothing, however often it was pressed, and nothing said why (sand-pmz.25).
   *
   * So a resume out of a diverged view does not set `running` at all. It drops
   * `useStepView`'s one-application-per-step latch, which restores the step's
   * focus, branch and card; the clock is re-seeked and the step armed; and only
   * then — with the view actually back on the step — does the tour start
   * playing, which is what `playWhenArmed` carries across those two moves.
   * Setting `running` any earlier would just hand the watch a diverged view
   * again, which is the bug.
   *
   * A plain pause and resume, with nothing taken over, keeps carrying on from
   * where it stopped rather than jumping back to the top of the step.
   */
  const toggle = useCallback(() => {
    if (state.running) {
      dispatch({ type: 'pause' });
      return;
    }
    // Asked of the clock now rather than subscribed to: an action that changed
    // identity on every tick would re-render everything holding the tour.
    if (expected && diverged(expected, { focus, branch, card }, clock.get().now)) {
      dispatch({ type: 'rebuild' });
      return;
    }
    dispatch({ type: 'run' });
  }, [state.running, expected, focus, branch, card, clock, dispatch]);

  /** Let the tour on from the break it is stopped at — the next break, or the next step. */
  const advance = useCallback(() => {
    if (!pos) return;
    dispatch({ type: 'run' });
    if (!state.waiting) return;
    if (state.stopIndex < stops.length - 1) {
      dispatch({ type: 'nextStop' });
      return;
    }
    goto(pos.index + 1);
  }, [pos, state.waiting, state.stopIndex, stops.length, goto, dispatch]);

  return useMemo(
    () => ({ start, exit, goto, toggle, advance }),
    [start, exit, goto, toggle, advance],
  );
}
