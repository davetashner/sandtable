/**
 * Where the tour has got to, as one value.
 *
 * The rules below share this state, and while it was six loose pieces their
 * interlocking was invisible: the Resume button was dead whenever a card was
 * open (sand-pmz.25) because two of them disagreed about what `running` meant
 * inside a single tick. Every transition is now written out once, named, in
 * `tourReducer` — which is the only place that disagreement could hide.
 */
export interface TourState {
  /** The step whose slots — branch, zoom-in, card — are on screen. */
  applied: string | null;
  /** The step whose clock has been applied; the advance timers wait for it. */
  armed: string | null;
  /** True while the tour is advancing itself. */
  running: boolean;
  /** Stopped at a break in the narrative, waiting to be let on (sand-1l0.28). */
  waiting: boolean;
  /** Which of the step's breaks we are stopped at, or heading for. */
  stopIndex: number;
  /** A resume out of a taken-over view plays once the step is armed again. */
  playWhenArmed: boolean;
}

export type TourAction =
  /** No tour in the URL: forget which step was applied. */
  | { type: 'idle' }
  /** The step's slots are on screen; its clock is not, yet. */
  | { type: 'applied'; key: string }
  /** The clock is on the step — which may open already stopped on a card. */
  | { type: 'armed'; key: string; waiting: boolean }
  | { type: 'run' }
  | { type: 'pause' }
  /** Resume out of a view the reader took over: build the step again, then play. */
  | { type: 'rebuild' }
  /** Playback reached the break it was heading for. */
  | { type: 'wait' }
  /** The reader let it on from that break. */
  | { type: 'nextStop' }
  | { type: 'exit' };

export const TOUR_IDLE: TourState = {
  applied: null,
  armed: null,
  running: false,
  waiting: false,
  stopIndex: 0,
  playWhenArmed: false,
};

export function tourReducer(state: TourState, action: TourAction): TourState {
  switch (action.type) {
    case 'idle':
      return state.applied === null ? state : { ...state, applied: null };
    case 'applied':
      // A step opens unarmed at its first break, whatever the last one left.
      return { ...state, applied: action.key, armed: null, waiting: false, stopIndex: 0 };
    case 'armed':
      // …and this is the moment a resume that had to rebuild the view was waiting for.
      return {
        ...state,
        armed: action.key,
        waiting: action.waiting,
        running: state.running || state.playWhenArmed,
        playWhenArmed: false,
      };
    case 'run':
      return { ...state, running: true };
    case 'pause':
      return { ...state, running: false };
    case 'rebuild':
      return { ...state, applied: null, playWhenArmed: true };
    case 'wait':
      return { ...state, waiting: true };
    case 'nextStop':
      return { ...state, waiting: false, stopIndex: state.stopIndex + 1 };
    case 'exit':
      return TOUR_IDLE;
  }
}
