/**
 * Where the map should look for a chapter (sand-vys.5): a box around the
 * places the chapter is about, never so tight that the campaign around them is
 * lost, and never outside the theatre.
 *
 * Longitudes are measured eastwards from the theatre's west edge, so a Pacific
 * region that crosses 180° is an ordinary interval here (see `geo.ts`).
 */
import type { BBox } from '../packs/schema/index.js';
import { boxContains, lngSpan, wrapLng } from './geo.js';

/** The least of the theatre a frame shows, as a share of its width and height. */
const MIN_SHARE = 0.3;
/** Room left around the outermost places, as a share of the box they make. */
const MARGIN = 0.2;

/** Widen `[lo, hi]` by the margin and to the minimum, then slide it inside `[0, size]`. */
function widen(lo: number, hi: number, size: number): [number, number] {
  const width = Math.min(size, Math.max((hi - lo) * (1 + 2 * MARGIN), size * MIN_SHARE));
  const start = Math.min(size - width, Math.max(0, (lo + hi) / 2 - width / 2));
  return [start, start + width];
}

/** A box around the points that fall in `theatre`; undefined when none do. */
export function frameAround(
  points: readonly (readonly [number, number])[],
  theatre: BBox,
): BBox | undefined {
  const inside = points.filter((p) => boxContains(theatre, p));
  if (inside.length === 0) return undefined;
  const [west, south, , north] = theatre;
  const xs = inside.map((p) => (((p[0] - west) % 360) + 360) % 360);
  const ys = inside.map((p) => p[1] - south);
  const [x0, x1] = widen(Math.min(...xs), Math.max(...xs), lngSpan(theatre));
  const [y0, y1] = widen(Math.min(...ys), Math.max(...ys), north - south);
  return [wrapLng(west + x0), south + y0, wrapLng(west + x1), south + y1];
}
