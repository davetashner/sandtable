/**
 * The tour's rules, each a hook named for what it owns. Two of them watch the
 * clock itself — playback has to notice the instant it reaches a break, and a
 * scrub has to be noticed whenever it happens — so all of them are mounted by
 * `TourRunner`, a leaf that draws nothing, and the ticks stop there.
 */
import { useEffect } from 'react';
import {
  useClockControls,
  useClockRange,
  useClockSelector,
  useViewState,
  useViewStateControls,
} from '../../engine/ClockContext.js';
import type { ClockState } from '../../engine/clock.js';
import {
  DIVERGE_TOLERANCE_MS,
  TOUR_SPEED,
  atStop,
  diverged,
  dwellForStop,
  tourCommandFor,
} from '../../engine/tour.js';
import type { TourActions } from './useTourActions.js';
import type { TourMachine } from './useTourMachine.js';

const selectNow = (s: ClockState) => s.now;

/**
 * Puts the step on screen, in two moves that have to happen in this order.
 *
 * The slots first — branch, zoom-in, card — once per step, because they are
 * what the URL carries and re-applying them would fight the reader. Then the
 * clock, but only once the focus swap has given us the range the step lives in:
 * a step inside a zoom-in names an instant the campaign's range does not
 * contain, and seeking before `FocusController` has swapped the range would be
 * clamped to an edge.
 */
export function useStepView(m: TourMachine): void {
  const { pos, expected, stops, state, dispatch } = m;
  const controls = useViewStateControls();
  const clock = useClockControls();
  const { focus } = useViewState();
  const range = useClockRange();

  useEffect(() => {
    if (!pos || !expected || !controls) {
      dispatch({ type: 'idle' });
      return;
    }
    if (state.applied === pos.key) return;
    dispatch({ type: 'applied', key: pos.key });
    controls.setFocus(expected.focus);
    controls.setBranch(expected.branch);
    controls.setCard(expected.card);
  }, [pos, expected, controls, state.applied, dispatch]);

  useEffect(() => {
    if (!pos || !expected || state.armed === pos.key || state.applied !== pos.key) return;
    if ((focus ?? undefined) !== expected.focus) return;
    if (expected.t < range.start || expected.t > range.end) return;
    clock.pause();
    clock.seek(expected.t);
    clock.setSpeed(pos.step.speed ?? TOUR_SPEED);
    dispatch({
      type: 'armed',
      key: pos.key,
      // A step that reveals a card stops on the reveal before it plays.
      waiting: stops.length > 0 && stops[0]!.at <= expected.t,
    });
  }, [
    pos,
    expected,
    state.armed,
    state.applied,
    focus,
    range.start,
    range.end,
    clock,
    stops,
    dispatch,
  ]);
}

/**
 * Plays the step up to its next break and stops it there.
 *
 * The two halves are one rule read from opposite ends — run the clock while the
 * break is still ahead, declare the tour stopped once it is not — so they share
 * `atStop` rather than each spelling the condition out. When they disagreed the
 * tour either overran the break or never left it.
 */
export function useStopPlayback(m: TourMachine): void {
  const { pos, expected, stops, state, dispatch } = m;
  const clock = useClockControls();
  const now = useClockSelector(selectNow);
  const target = stops[state.stopIndex]?.at;

  useEffect(() => {
    if (!pos || !expected || state.armed !== pos.key) return;
    const playing = clock.get().playing;
    const wants =
      state.running && !state.waiting && target !== undefined && !atStop(expected, target, now);
    if (wants) clock.play(target);
    else if (playing) clock.pause();
  }, [pos, expected, state.armed, state.running, state.waiting, now, clock, target]);

  // Reaching a break is a pause in the narrative, not the end of the tour.
  useEffect(() => {
    if (!pos || !expected || !state.running || state.waiting || state.armed !== pos.key) return;
    if (target === undefined) return;
    if (atStop(expected, target, now)) {
      clock.pause();
      if (now <= (expected.playTo ?? expected.t) + DIVERGE_TOLERANCE_MS) {
        dispatch({ type: 'wait' });
      }
    }
  }, [pos, expected, state.running, state.waiting, state.armed, now, clock, target, dispatch]);
}

/**
 * Leaving a break on a dwell scaled to the reading rather than on a click —
 * the lean-back half of the choice in `autoAdvance` (sand-1l0.28). A reader who
 * has taken the wheel turns it off and nothing here ever arms. Nor does it at
 * the end of a step that is still being read aloud (sand-vys.15), even if the
 * recording is buffering and nothing can be heard; the breaks inside the step
 * go on as usual, so the map moves under the voice.
 */
export function useDwellTimer(
  m: TourMachine,
  autoAdvance: boolean,
  reading: boolean,
  advance: () => void,
): void {
  const { pos, stops, state } = m;
  const held = reading && stops[state.stopIndex]?.kind === 'step-end';
  useEffect(() => {
    if (held) return;
    if (!state.waiting || !state.running || !autoAdvance || !pos || state.armed !== pos.key) return;
    const id = window.setTimeout(advance, dwellForStop(pos.step, stops[state.stopIndex]));
    return () => window.clearTimeout(id);
  }, [
    state.waiting,
    state.running,
    autoAdvance,
    pos,
    state.armed,
    stops,
    state.stopIndex,
    held,
    advance,
  ]);
}

/**
 * The viewer takes over: anything the tour did not do stops the autoplay. Note
 * that getting going again is not simply turning this back on — see `toggle`.
 */
export function useDivergenceWatch(m: TourMachine): void {
  const { pos, expected, state, dispatch } = m;
  const { focus, branch, card } = useViewState();
  const now = useClockSelector(selectNow);
  useEffect(() => {
    if (!pos || !expected || !state.running || state.armed !== pos.key) return;
    if (diverged(expected, { focus, branch, card }, now)) dispatch({ type: 'pause' });
  }, [pos, expected, state.running, state.armed, focus, branch, card, now, dispatch]);
}

/**
 * The keyboard drives the whole tour — no pointer required (sand-1l0.28).
 * Which press is ours to hear, and what each one means, is `tourCommandFor`;
 * what it does about the break in front of the reader is here.
 */
export function useTourKeys(m: TourMachine, actions: TourActions): void {
  const { pos, state } = m;
  const { exit, advance, goto, toggle } = actions;
  useEffect(() => {
    if (!pos) return;
    const onKey = (e: KeyboardEvent) => {
      const command = tourCommandFor(e.key, e.target);
      if (!command) return;
      // Escape is every overlay's way out and not the tour's to swallow; the
      // other three are the tour's own for as long as it is on screen.
      if (command !== 'exit') e.preventDefault();
      switch (command) {
        case 'exit':
          exit();
          break;
        case 'toggle':
          // Space is the master switch: let a break go, or pause the playback.
          if (state.waiting) advance();
          else toggle();
          break;
        case 'forward':
          // → is always forward: past this break, or on to the next step.
          if (state.waiting) advance();
          else goto(pos.index + 1);
          break;
        case 'back':
          goto(pos.index - 1);
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pos, exit, advance, goto, state.waiting, toggle]);
}
