import { useMemo, useReducer, type ReactNode } from 'react';
import type { NarrativeBeat } from '../../packs/schema/index.js';
import type { SheetState } from '../../ui/BottomSheet.js';
import { frameForBeat, frameForPoint } from './beat-frame.js';
import {
  FramingActionsCtx,
  FramingCtx,
  type FramingActions,
  type FramingState,
} from './framing-context.js';

type Action =
  | { type: 'step'; beat: NarrativeBeat }
  | { type: 'locate'; id: string; point: [number, number]; focusId?: string | undefined }
  | { type: 'release' }
  | { type: 'follow'; beat: NarrativeBeat | undefined }
  | { type: 'sheet'; sheet: SheetState | undefined };

interface State extends FramingState {
  /** Counts the frames, so stepping to the same beat twice is two requests. */
  count: number;
}

function sameSheet(a: SheetState | undefined, b: SheetState | undefined): boolean {
  return (
    a === b || (a !== undefined && b !== undefined && a.detent === b.detent && a.peek === b.peek)
  );
}

function reduce(state: State, action: Action): State {
  if (action.type === 'sheet') {
    return sameSheet(state.sheet, action.sheet) ? state : { ...state, sheet: action.sheet };
  }
  if (action.type === 'release') return state.following ? { ...state, following: false } : state;
  if (action.type === 'locate') {
    const count = state.count + 1;
    return {
      ...state,
      count,
      frame: { ...frameForPoint(action.point, action.focusId), key: `${action.id}#${count}` },
    };
  }
  if (action.type === 'step' && !state.following) return state;
  const { beat } = action;
  if (!beat) return { ...state, following: true };
  const count = state.count + 1;
  return {
    ...state,
    following: true,
    count,
    frame: { ...frameForBeat(beat), key: `${beat.id}#${count}` },
  };
}

/**
 * The map follows the story a step at a time (sand-vys.5): Previous, Next and
 * the chapter bands each move it to where that chapter happens. Playing and
 * scrubbing do not, and nor does anything once the reader has panned or zoomed
 * for themselves, until they press "Follow the story". An explicit click on a
 * place or event link always moves the camera to show it.
 */
export function FramingProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reduce, {
    frame: undefined,
    following: true,
    sheet: undefined,
    count: 0,
  });
  const actions = useMemo<FramingActions>(
    () => ({
      frameBeat: (beat) => dispatch({ type: 'step', beat }),
      frameLocation: (id, point, focusId) => dispatch({ type: 'locate', id, point, focusId }),
      release: () => dispatch({ type: 'release' }),
      follow: (beat) => dispatch({ type: 'follow', beat }),
      setSheet: (sheet) => dispatch({ type: 'sheet', sheet }),
    }),
    [],
  );
  return (
    <FramingActionsCtx.Provider value={actions}>
      <FramingCtx.Provider value={state}>{children}</FramingCtx.Provider>
    </FramingActionsCtx.Provider>
  );
}
