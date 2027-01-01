/**
 * How long a guided tour takes, and how long each of its breaks lasts.
 *
 * Apart from `tour.ts` because the build needs it too: the atlas says how long
 * a campaign's tour is without fetching the campaign, so the figure is worked
 * out by `scripts/lib/pack-bundle.ts` in Node. **Nothing here may touch the
 * DOM**, or import a module that does (`clock.ts`); everything that listens for keys stays in `tour.ts`, which re-exports
 * these.
 */
import type { DecisionPoint, Tour, TourStep } from '../packs/schema/index.js';

/**
 * The reading pace: **one simulated hour per real second**. Slow enough to read
 * the narrative while the tokens move (sand-1l0.28, sand-1l0.31), so it is what
 * a battle plays at and what the guided tour plays at (`TOUR_SPEED`).
 *
 * It is not what a campaign starts at: at an hour a second the 115 days of 1914
 * take 46 minutes and look stalled. `defaultSpeedFor` in clock.ts picks the pace from the
 * length of the range (sand-vys.4).
 */
export const READING_SPEED = 60 * 60 * 1000;

/**
 * Simulated milliseconds per real second a tour plays at unless a step says
 * otherwise: **one hour per second**. Fast enough that a week is not a wait,
 * slow enough to read the narration while the tokens move (sand-1l0.28).
 *
 * The same reading pace a battle starts at, defined once above. A campaign
 * played by hand starts faster (`defaultSpeedFor`), because nothing stops it to
 * be read the way a tour's breaks do.
 */
export const TOUR_SPEED = READING_SPEED;

/** Words a reader gets through in a minute, for dwell timing. */
const WORDS_PER_MINUTE = 200;
/** However short the text, a break lasts at least this long. */
const MIN_DWELL_MS = 6000;
/** …and however long, no longer than this before it auto-advances. */
const MAX_DWELL_MS = 45000;

/**
 * How long an auto-advancing pause should last, from how much there is to
 * read (sand-1l0.28) — a two-line vignette does not need the dwell a full
 * beat does. Markdown syntax and footnote markers are not words.
 */
export function dwellMs(text: string | undefined): number {
  if (!text) return MIN_DWELL_MS;
  const words = text
    .replace(/\[\^[^\]\s]+\]/g, '')
    .replace(/[#*_>`[\]()|-]/g, ' ')
    .split(/\s+/)
    .filter(Boolean).length;
  const ms = (words / WORDS_PER_MINUTE) * 60 * 1000;
  return Math.min(MAX_DWELL_MS, Math.max(MIN_DWELL_MS, Math.round(ms)));
}

/**
 * Milliseconds a step waits at its end before advancing: the author's `hold` if
 * they set one, otherwise scaled to the narration in front of the reader.
 */
export function holdMs(step: TourStep): number {
  return step.hold !== undefined ? step.hold * 1000 : dwellMs(step.narration);
}

export interface TourView {
  /** Epoch ms the clock should read when the step opens. */
  t: number;
  /** Epoch ms the step plays to, when it plays. */
  playTo?: number;
  focus?: string;
  branch?: string;
  card?: string;
}

/**
 * The view a step asks for. Absent slots mean the default — the campaign map,
 * the pack's default branch, no card — never "whatever was there before", so
 * that a deep link to any step rebuilds the same view.
 */
export function viewForStep(step: TourStep, defaultBranch: string): TourView {
  const view: TourView = { t: Date.parse(step.at) };
  if (step.playUntil) view.playTo = Date.parse(step.playUntil);
  if (step.focus) view.focus = step.focus;
  // The default branch travels as "no branch slot", matching BranchToggle.
  if (step.branch && step.branch !== defaultBranch) view.branch = step.branch;
  if (step.card) view.card = step.card;
  return view;
}

// ------------------------------------------------------------------- stops

export type StopKind = 'card' | 'decision' | 'step-end';

/** A place the tour stops mid-step so the reader can catch up (sand-1l0.28). */
export interface TourStop {
  at: number;
  kind: StopKind;
  id?: string;
  /** What the reader has in front of them here, for the dwell. */
  text?: string;
}

export interface StopContext {
  decisions: DecisionPoint[];
}

/**
 * Every break in the narrative a step passes through, in order: the card it
 * reveals on arrival, each decision point it crosses, and the end of the step
 * itself. Playback stops at each one; `continue` (or a dwell, when auto-advance
 * is on) moves to the next. A beat that begins inside the window is not a break:
 * the tour narrates in the beat's place (sand-vys.5), so stopping for one would
 * be a pause with nothing new to read.
 *
 * A still step has one stop — its own end.
 */
export function stopsForStep(step: TourStep, view: TourView, ctx: StopContext): TourStop[] {
  const start = view.t;
  const end = view.playTo;
  const stops: TourStop[] = [];
  if (step.card) stops.push({ at: start, kind: 'card', id: step.card, text: step.narration });
  if (end !== undefined) {
    for (const d of ctx.decisions) {
      const at = Date.parse(d.at);
      if (at > start && at < end)
        stops.push({ at, kind: 'decision', id: d.id, text: `${d.question} ${d.reasoning}` });
    }
    stops.sort((a, b) => a.at - b.at);
  }
  stops.push({ at: end ?? start, kind: 'step-end', text: step.narration });
  // One stop per instant: two decisions at the same moment are one pause.
  return stops.filter((s, i) => i === 0 || s.at !== stops[i - 1]!.at || s.kind === 'step-end');
}

/**
 * How long a break lasts for a reader who has left auto-advance on: the
 * author's `hold` at the end of a step (`holdMs`), and at every other break a
 * dwell scaled to whatever text that break put in front of them.
 */
export function dwellForStop(step: TourStep, stop: TourStop | undefined): number {
  return stop?.kind === 'step-end' ? holdMs(step) : dwellMs(stop?.text);
}

/**
 * How long a tour runs, in milliseconds, for a viewer who leaves auto-advance
 * on: the clock time each step plays through, plus every break it stops at,
 * worked out from the same stops and dwells the tour itself runs on.
 */
export function tourMs(tour: Tour, decisions: DecisionPoint[]): number {
  return tour.steps.reduce((sum, step) => {
    const view = viewForStep(step, '');
    const played = (((view.playTo ?? view.t) - view.t) / (step.speed ?? TOUR_SPEED)) * 1000;
    return stopsForStep(step, view, { decisions }).reduce(
      (ms, stop) => ms + dwellForStop(step, stop),
      sum + played,
    );
  }, 0);
}

/** Whole-tour length in minutes, for the launcher's "about 14 min". */
export function tourMinutes(tour: Tour, decisions: DecisionPoint[]): number {
  return Math.max(1, Math.round(tourMs(tour, decisions) / 60000));
}
