/**
 * The URL's view, joined to the loaded pack: which branch it is on, which
 * battle it is inside, and the window the strip is drawing. The features read
 * these rather than each resolving the slots for itself.
 */
import { useViewState } from '../../engine/ClockContext.js';
import type { ClockRange } from '../../engine/clock.js';
import { battleRange } from '../../engine/focus.js';
import type { Battle, Branch } from '../../packs/schema/index.js';
import { packIndex, seed } from '../../packs/seed.js';

export const RANGE = {
  start: Date.parse(seed.pack.timeRange.start),
  end: Date.parse(seed.pack.timeRange.end),
};

const DEFAULT_BRANCH = packIndex.branches.get(seed.pack.defaultBranch)!;

/** Which branch the view is on: the URL's, else the pack default. */
export function useBranch(): Branch {
  const { branch } = useViewState();
  return (branch ? packIndex.branches.get(branch) : undefined) ?? DEFAULT_BRANCH;
}

/** The battle the URL's focus slot names, if any. */
export function useFocus(): Battle | undefined {
  const { focus } = useViewState();
  return focus ? packIndex.battles.get(focus) : undefined;
}

/**
 * The window the strip in front of the reader is showing: the campaign's, or —
 * inside a focus — that level's own, which is the range `FocusController` hands
 * the clock on the way in.
 */
export const stripRange = (focus: Battle | undefined): ClockRange =>
  focus ? battleRange(focus) : RANGE;
