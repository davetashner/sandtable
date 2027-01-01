/**
 * Guided tours (sand-1l0.14): pure helpers over the `Tour` entity.
 *
 * A tour is a list of steps, each a *complete* description of the view — the
 * instant, the branch, the zoom-in, the card, optionally the camera. The
 * engine here answers three questions and holds no state:
 *
 *   where am I            resolvePosition(tours, tourId, stepId)
 *   what should the view be  viewForStep(step, defaultBranch)
 *   where does it stop       stopsForStep(step, view, ctx)
 *   is it at a stop yet      atStop(view, target, now)
 *   what did that key ask    tourCommandFor(key, target)
 *   has the viewer taken over  diverged(expected, actual, now)
 *
 * Nothing is era- or 1914-specific; the controller in features/tour applies the
 * view and the panel in ui/TourPanel.tsx renders the narration.
 */
import type { Tour, TourStep } from '../packs/schema/index.js';
import { ownsKeys } from './shortcuts.js';
import type { TourView } from './tour-length.js';

export * from './tour-length.js';

export interface TourPosition {
  tour: Tour;
  step: TourStep;
  index: number;
  /** Stable key for "this visit to this step" — the controller applies once per key. */
  key: string;
}

/**
 * Resolve the URL's `tour`/`step` slots. An unknown tour is not a tour; an
 * unknown or missing step falls back to the first, so `?tour=…` alone starts
 * at the beginning.
 */
export function resolvePosition(
  tours: Tour[],
  tourId: string | undefined,
  stepId: string | undefined,
): TourPosition | undefined {
  if (!tourId) return undefined;
  const tour = tours.find((t) => t.id === tourId);
  if (!tour) return undefined;
  const found = stepId ? tour.steps.findIndex((s) => s.id === stepId) : -1;
  const index = found >= 0 ? found : 0;
  const step = tour.steps[index]!;
  return { tour, step, index, key: `${tour.id}|${step.id}` };
}

/** The step before / after this one, or undefined at the ends. */
export function stepAt(tour: Tour, index: number): TourStep | undefined {
  return tour.steps[index];
}

/**
 * Has playback arrived at the break it is heading for?
 *
 * A still step is at its stop the moment it opens — there is nothing to play
 * through — and a step with a `playUntil` when the clock reaches the stop.
 * One predicate, because the two effects that use it have to agree: one plays
 * up to the break, the other declares the tour stopped there, and if they read
 * the instant differently the tour either overruns the stop or never leaves it.
 */
export function atStop(view: TourView | undefined, target: number, now: number): boolean {
  return view?.playTo === undefined || now >= target;
}

// ---------------------------------------------------------------- keyboard

/** What a key press asks the tour to do. */
export type TourCommand = 'exit' | 'toggle' | 'forward' | 'back';

/**
 * The tour's four keys (docs/accessibility.md). Space is the master switch —
 * let a break go, or stop the playback; → is always forward, past this break
 * or on to the next step; ← is always back a step; Escape always leaves. The
 * whole tour is drivable without a pointer (sand-1l0.28).
 */
const TOUR_KEYS: Record<string, TourCommand> = {
  Escape: 'exit',
  ' ': 'toggle',
  ArrowRight: 'forward',
  ArrowLeft: 'back',
};

/**
 * What this press asks of the tour, or nothing at all.
 *
 * Driving a tour from the keyboard means listening on the window, so the first
 * question is whether the press was ours to hear. A focused control has its
 * own meaning for Space and the arrows, and so does any surface that declares
 * it drives itself from the keyboard (sand-pmz.4); the tour keeps out of the
 * way of both.
 */
export function tourCommandFor(key: string, target: EventTarget | null): TourCommand | undefined {
  if (target instanceof Element && /^(BUTTON|INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
    return undefined;
  if (ownsKeys(target)) return undefined;
  return TOUR_KEYS[key];
}

/**
 * Default clock tolerance around a step's window before `diverged` treats a
 * manual scrub as taking over. Tour playback itself stops cleanly at each
 * break (`clock.play(target)`), so delayed animation frames never need this
 * slack to absorb overshoot.
 */
export const DIVERGE_TOLERANCE_MS = 60 * 60 * 1000;

/**
 * Has the viewer taken the wheel? True when a slot no longer matches what the
 * tour applied, or when the clock has been moved outside the step's window
 * (a scrub).
 */
export function diverged(
  expected: TourView,
  actual: { focus?: string | undefined; branch?: string | undefined; card?: string | undefined },
  now: number,
  toleranceMs = DIVERGE_TOLERANCE_MS,
): boolean {
  if ((actual.focus ?? undefined) !== expected.focus) return true;
  if ((actual.branch ?? undefined) !== expected.branch) return true;
  if ((actual.card ?? undefined) !== expected.card) return true;
  const end = expected.playTo ?? expected.t;
  return now < expected.t - toleranceMs || now > end + toleranceMs;
}
