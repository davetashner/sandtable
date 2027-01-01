/**
 * Focus / zoom-in (sand-a55.14): entering a Battle swaps the clock's range for
 * the battle's, remembers where the campaign clock was, and gives the map a
 * region to fit; leaving restores the campaign range and time. The `focus`
 * slot in the URL is the source of truth (deep-linkable); this module is the
 * pure logic the React controller applies.
 */
import type { Battle, Formation, Route, Side } from '../packs/schema/index.js';
import { defaultSpeedFor, speedPresetsFor, type ClockRange } from './clock.js';

export interface FocusMemory {
  /** Campaign "now" when the zoom-in was entered. */
  campaignNow: number;
  /** Campaign range to restore. */
  campaignRange: ClockRange;
  /** Campaign pace to restore; a chapter of its own length may need another. */
  campaignSpeed: number;
}

export const battleRange = (b: Battle): ClockRange => ({
  start: Date.parse(b.timeRange.start),
  end: Date.parse(b.timeRange.end),
});

/**
 * The "now" to use when entering a battle: keep the campaign instant if it
 * already falls inside the battle, otherwise start at the battle's beginning.
 *
 * `wanted` is the instant a deep link asked for, and it is a second chance
 * rather than a duplicate. The URL binding seeks the clock to `?t=` while the
 * clock still has the campaign's range, so an instant inside a level that
 * keeps a window of its own (ADR 0015) — anything in 1915–1919 — has already
 * been clamped away by the time this runs. The URL still has it, and without
 * it a link copied from inside the epilogue would not reopen where it was
 * copied (ADR 0009).
 *
 * `outer` is the range the clock is leaving. A chapter may surround the
 * campaign (1912–1920 around the spring of 1915), and then the clamped instant
 * falls inside the chapter too, so "inside" alone cannot tell it was clamped.
 * An instant `outer` could not hold can only have come from the URL, and wins.
 */
export function enterNow(
  now: number,
  range: ClockRange,
  wanted?: number,
  outer?: ClockRange,
): number {
  const holds = (r: ClockRange, t: number) => t >= r.start && t <= r.end;
  const asked = wanted !== undefined && holds(range, wanted) ? wanted : undefined;
  if (asked !== undefined && outer && !holds(outer, asked)) return asked;
  if (holds(range, now)) return now;
  return asked ?? range.start;
}

/**
 * The pace to run at inside a range entered from `outer`: one the reader (or a
 * tour) chose, where the new range can offer it, otherwise the new range's own
 * default.
 *
 * The outer range's default does not count as a choice (sand-vys.4). A campaign
 * starts at a day a second, and a week-long battle offers that pace too, so
 * carrying it in would play the Marne in seven seconds.
 */
export function enterSpeed(speed: number, range: ClockRange, outer: ClockRange): number {
  const chosen = speed !== defaultSpeedFor(outer);
  const offered = speedPresetsFor(range).some((p) => p.speed === speed);
  return chosen && offered ? speed : defaultSpeedFor(range);
}

/**
 * The "now" to use when leaving: the remembered campaign instant, unless the
 * viewer scrubbed past it inside the battle — then the later of the two, so
 * the story never jumps backwards.
 *
 * An instant the campaign cannot hold does not count. A chapter set outside
 * the campaign — a prologue, an epilogue (ADR 0015) — is always "later" or
 * always earlier than every campaign instant, so taking its clock would park
 * every reader who looked at the epilogue on the last day of the pack.
 */
export function exitNow(memory: FocusMemory, battleNow: number): number {
  const { campaignNow, campaignRange } = memory;
  if (battleNow < campaignRange.start || battleNow > campaignRange.end) return campaignNow;
  return Math.max(campaignNow, battleNow);
}

/**
 * A **chapter** is a Battle that carries no routes of its own (the convention
 * PR #63 introduced, written down in the pack README). With no routes
 * `movementSourceFor` leaves the campaign tokens on their campaign movement,
 * so it reads as narrative plus static markers rather than a reconstruction
 * that plays; a **zoom-in** brings its own routes and replays the engagement.
 * The engine's answer, so the chrome can name each battle for what it is
 * instead of calling the whole row one thing (sand-neh.7).
 */
export const isChapter = (b: Battle): boolean => !b.routes?.length;

export interface MovementSourceLike {
  routes: Route[];
  formations: Formation[];
  sides: Side[];
}

/**
 * What the map animates: inside a zoom-in that carries its own routes, the
 * battle's routes over the battle's formations plus the campaign's (battle
 * routes may move campaign corps); otherwise the campaign source unchanged.
 * Pure, so MapSection can memoise it (sand-1l0.10).
 */
export function movementSourceFor(
  focus: Battle | undefined,
  campaign: MovementSourceLike,
): MovementSourceLike {
  if (!focus || isChapter(focus)) return campaign;
  return {
    routes: focus.routes ?? [],
    formations: [...(focus.formations ?? []), ...campaign.formations],
    sides: campaign.sides,
  };
}
