import { createContext, useContext } from 'react';
import type { TourPosition, TourStop } from '../../engine/tour.js';
import type { TourActions } from './useTourActions.js';

export interface TourValue extends TourActions {
  pos: TourPosition | undefined;
  /** True while the tour is advancing itself. */
  running: boolean;
  /** Stopped at a break in the narrative, waiting to be let on (sand-1l0.28). */
  waiting: boolean;
  /** The break we are stopped at, for the panel's label. */
  stop: TourStop | undefined;
  /** Leave each break on a dwell (lean back) or on a click (read at your own pace). */
  autoAdvance: boolean;
  minutes: number;
  setAutoAdvance: (on: boolean) => void;
}

export const TourCtx = createContext<TourValue | null>(null);
export function useTour(): TourValue {
  const v = useContext(TourCtx);
  if (!v) throw new Error('TourCtx missing');
  return v;
}
