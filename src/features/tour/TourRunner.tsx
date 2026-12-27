import { useNarrationReading } from '../../engine/narration-context.js';
import {
  useDivergenceWatch,
  useDwellTimer,
  useStepView,
  useStopPlayback,
  useTourKeys,
} from './tour-rules.js';
import type { TourActions } from './useTourActions.js';
import type { TourMachine } from './useTourMachine.js';

export interface TourRunnerProps {
  machine: TourMachine;
  actions: TourActions;
  autoAdvance: boolean;
}

/**
 * Runs the tour. It renders nothing, and that is the point: this is the only
 * part of the tour that re-renders with the clock, so the provider — and with
 * it the whole app beneath — does not (sand-vys.3).
 */
export function TourRunner({ machine, actions, autoAdvance }: TourRunnerProps) {
  const reading = useNarrationReading();
  useStepView(machine);
  useStopPlayback(machine);
  useDwellTimer(machine, autoAdvance, reading, actions.advance);
  useDivergenceWatch(machine);
  useTourKeys(machine, actions);
  return null;
}
