/**
 * How long a guided tour takes, and how long each of its breaks lasts.
 *
 * Apart from `tour.ts` because the build needs it too: the atlas says how long
 * a campaign's tour is without fetching the campaign, so the figure is worked
 * out by `scripts/lib/pack-bundle.ts` in Node. **Nothing here may touch the
 * DOM**, or import a module that does (`clock.ts`); everything that listens for keys stays in `tour.ts`, which re-exports
 * these.
 */
import type { Tour, TourStep } from '../packs/schema/index.js';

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
 * Milliseconds a still step waits before advancing: the author's `hold` if
 * they set one, otherwise scaled to the narration in front of the reader.
 */
export function holdMs(step: TourStep): number {
  return step.hold !== undefined ? step.hold * 1000 : dwellMs(step.narration);
}

/**
 * Whole-tour length in minutes, for the launcher's "about 14 min": the clock
 * time each step plays through, plus a dwell at every step's own break.
 */
export function tourMinutes(tour: Tour, speedFallback = TOUR_SPEED): number {
  const ms = tour.steps.reduce((sum, s) => {
    const dwell = holdMs(s);
    if (!s.playUntil) return sum + dwell;
    const span = Date.parse(s.playUntil) - Date.parse(s.at);
    return sum + (span / (s.speed ?? speedFallback)) * 1000 + dwell;
  }, 0);
  return Math.max(1, Math.round(ms / 60000));
}
