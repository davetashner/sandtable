import { useMemo, useReducer, type ReactNode } from 'react';
import type { NarrativeBeat } from '../../packs/schema/index.js';
import { frameForBeat } from './beat-frame.js';
import {
  FramingActionsCtx,
  FramingCtx,
  type FramingActions,
  type FramingState,
} from './framing-context.js';

type Action =
  | { type: 'step'; beat: NarrativeBeat }
  | { type: 'release' }
  | { type: 'follow'; beat: NarrativeBeat | undefined };

interface State extends FramingState {
  /** Counts the frames, so stepping to the same beat twice is two requests. */
  count: number;
}

function reduce(state: State, action: Action): State {
  if (action.type === 'release') return state.following ? { ...state, following: false } : state;
  if (action.type === 'step' && !state.following) return state;
  const { beat } = action;
  if (!beat) return { ...state, following: true };
  const count = state.count + 1;
  return { following: true, count, frame: { ...frameForBeat(beat), key: `${beat.id}#${count}` } };
}

/**
 * The map follows the story a step at a time (sand-vys.5): Previous, Next and
 * the chapter bands each move it to where that chapter happens. Playing and
 * scrubbing do not, and nor does anything once the reader has panned or zoomed
 * for themselves, until they press "Follow the story".
 */
export function FramingProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reduce, { frame: undefined, following: true, count: 0 });
  const actions = useMemo<FramingActions>(
    () => ({
      frameBeat: (beat) => dispatch({ type: 'step', beat }),
      release: () => dispatch({ type: 'release' }),
      follow: (beat) => dispatch({ type: 'follow', beat }),
    }),
    [],
  );
  return (
    <FramingActionsCtx.Provider value={actions}>
      <FramingCtx.Provider value={state}>{children}</FramingCtx.Provider>
    </FramingActionsCtx.Provider>
  );
}
