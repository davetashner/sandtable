import { useMemo, useState, type ReactNode } from 'react';
import { tourMinutes } from '../../engine/tour.js';
import { seed } from '../../packs/seed.js';
import { TourCtx, type TourValue } from './tour-context.js';
import { TourRunner } from './TourRunner.js';
import { useTourActions } from './useTourActions.js';
import { useTourMachine } from './useTourMachine.js';

/**
 * The guided tour (sand-1l0.14). The URL holds where the tour is (`tour`,
 * `step`), so it is resumable and deep-linkable; the tour applies each step's
 * view — slots first, then the clock once the range has caught up with a
 * zoom-in — advances when the step is done, and stops the moment the viewer
 * touches anything it did not set. Nothing here knows about 1914.
 *
 * Each of those rules is a hook of its own in `tour-rules.ts`, run by
 * `TourRunner`; what is left in the provider is the machine they share and the
 * value the panel reads off it.
 */
export function TourProvider({ children }: { children: ReactNode }) {
  const machine = useTourMachine();
  const actions = useTourActions(machine);
  // Lean back by default; readers who want the wheel turn it off (sand-1l0.28).
  const [autoAdvance, setAutoAdvance] = useState(true);

  const { pos, stops, state } = machine;
  const minutes = useMemo(
    () => (seed.tours[0] ? tourMinutes(seed.tours[0], seed.decisions) : 0),
    [],
  );
  const value = useMemo<TourValue>(
    () => ({
      pos,
      running: state.running,
      waiting: state.waiting,
      stop: state.waiting ? stops[state.stopIndex] : undefined,
      autoAdvance,
      minutes,
      ...actions,
      setAutoAdvance,
    }),
    [pos, stops, state.running, state.waiting, state.stopIndex, autoAdvance, minutes, actions],
  );
  return (
    <TourCtx.Provider value={value}>
      {children}
      {/* After the children, so its effects run after theirs: a step inside a
          zoom-in waits for `FocusController` to have swapped the range. */}
      <TourRunner machine={machine} actions={actions} autoAdvance={autoAdvance} />
    </TourCtx.Provider>
  );
}
