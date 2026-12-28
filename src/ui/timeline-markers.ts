/**
 * Timeline marker types, glyph table and horizontal proximity clustering
 * (ADR 0006, sand-vys.6).
 *
 * Dense weeks stack dozens of events, decisions, documents and tech glyphs on
 * the same few pixels. `clusterMarkers` accounts for each rendered slot's
 * width — 24 px for a solo marker, and a growing pill width (min 26 px,
 * expanding with the digit count of `+N`) for clusters — as well as track-edge
 * clamping. Merging on a monotonic stack guarantees that adjacent rendered
 * slots never overlap and always remain within `[0, widthPx]`.
 */
import type { ClockRange } from '../engine/clock.js';
import { MONTHS } from '../engine/ticks.js';

export type MarkerKind = 'event' | 'battle' | 'decision' | 'tech' | 'science' | 'document';

export interface TimelineMarker {
  id: string;
  title: string;
  /** Epoch ms. */
  at: number;
  /**
   * Raw authored `When` value (`YYYY`, `YYYY-MM`, `YYYY-MM-DD`, or ISO-8601
   * timestamp) so cluster labels preserve the authored date precision instead
   * of inventing a day of month (sand-vys.6).
   */
  when?: string;
  /** Glyph family (ADR 0006): ▲ event · ◆ battle · ◇ decision · ⚙ tech · ✦ science · ▢ document. */
  kind?: MarkerKind;
}

/**
 * Format a marker's date for a cluster popover while preserving authored
 * precision (`YYYY` → `1905`, `YYYY-MM` → `Dec 1905`, full date → `6 Jul 1914`
 * when outside the strip range or on a multi-year strip, otherwise `30 Aug`).
 */
export function formatMarkerDate(
  marker: Pick<TimelineMarker, 'at' | 'when'>,
  range: ClockRange,
): string {
  const startYear = new Date(range.start).getUTCFullYear();
  const endYear = new Date(range.end).getUTCFullYear();
  const outOfRange = marker.at < range.start || marker.at > range.end;
  const withYear = (year: number, text: string) =>
    outOfRange || startYear !== endYear || year !== startYear ? `${text} ${year}` : text;

  const match = marker.when && /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?(?:T|$)/.exec(marker.when);
  if (match) {
    const year = Number(match[1]);
    if (!match[2]) return String(year);
    const month = MONTHS[Number(match[2]) - 1];
    if (month) {
      if (!match[3]) return `${month} ${year}`;
      return withYear(year, `${Number(match[3])} ${month}`);
    }
  }

  const d = new Date(marker.at);
  return withYear(d.getUTCFullYear(), `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]!}`);
}

export const MARKER_GLYPH: Record<MarkerKind, string> = {
  event: '▲',
  battle: '◆',
  decision: '◇',
  tech: '⚙',
  science: '✦',
  document: '▢',
};

/** Rendered width (px) of a solo marker button (`.timeline__marker`). */
export const SOLO_MARKER_WIDTH_PX = 24;

/** Minimum rendered width (px) of a cluster pill (`.timeline__cluster`, `--target-min`). */
export const CLUSTER_MIN_WIDTH_PX = 26;

/** Horizontal chrome (2px border + 12px padding + 2px cushion) on `.timeline__cluster`. */
const CLUSTER_CHROME_PX = 16;

/** Conservative monospace character advance (px) at `--fs-xs` (11.5px, 600 weight). */
const CLUSTER_CHAR_PX = 8;

/** Minimum clear horizontal gap (px) kept between adjacent rendered slot edges. */
export const CLUSTER_GAP_PX = 4;

/**
 * Conservative rendered width (px) for a slot holding `count` markers.
 * Solo markers are fixed at 24px; cluster pills start at `--target-min` (26px)
 * and grow with the character count of `+N`.
 */
export function slotWidthPx(count: number): number {
  if (count <= 1) return SOLO_MARKER_WIDTH_PX;
  const chars = String(count).length + 1;
  return Math.max(CLUSTER_MIN_WIDTH_PX, CLUSTER_CHROME_PX + chars * CLUSTER_CHAR_PX);
}

/** Clamp a slot's horizontal centre so its rendered box stays inside `[0, trackWidth]`. */
function clampCenter(rawX: number, slotWidth: number, trackWidth: number): number {
  const half = slotWidth / 2;
  if (trackWidth <= slotWidth) return trackWidth / 2;
  return Math.min(trackWidth - half, Math.max(half, rawX));
}

export interface MarkerSlot {
  /** Stable React key. */
  id: string;
  /** Mean clamped instant (epoch ms) represented by this slot. */
  at: number;
  /** Edge-clamped horizontal centre in pixels within `[0, widthPx]`. */
  centerX: number;
  /** Conservative rendered width (px) used for non-overlap and edge clamping. */
  widthPx: number;
  /** Edge-clamped horizontal position along the strip, 0–100 (%). */
  pct: number;
  /** Chronologically ordered markers in this slot (1 = solo, >1 = cluster). */
  markers: TimelineMarker[];
}

/**
 * Group timeline markers into edge-clamped, non-overlapping slots at the given
 * track width, keeping at least `gapPx` of clear space between adjacent
 * rendered boxes. Pure and deterministic.
 */
export function clusterMarkers(
  markers: readonly TimelineMarker[],
  range: ClockRange,
  widthPx: number,
  gapPx = CLUSTER_GAP_PX,
): MarkerSlot[] {
  if (markers.length === 0) return [];
  const span = range.end - range.start;
  const safeWidth = widthPx > 0 ? widthPx : 1;
  const minGap = Math.max(0, gapPx);

  const positioned = markers
    .map((marker, index) => {
      const clamped = Math.min(range.end, Math.max(range.start, marker.at));
      const frac = span > 0 ? (clamped - range.start) / span : 0;
      return { marker, index, clamped, x: frac * safeWidth };
    })
    .sort((a, b) => a.x - b.x || a.marker.at - b.marker.at || a.index - b.index);

  interface Bucket {
    sumX: number;
    sumAt: number;
    markers: TimelineMarker[];
  }

  const boxOf = (b: Bucket) => {
    const width = slotWidthPx(b.markers.length);
    const centerX = clampCenter(b.sumX / b.markers.length, width, safeWidth);
    const half = width / 2;
    return { width, centerX, left: centerX - half, right: centerX + half };
  };

  // Monotonic stack merge: whenever merging a pair widens the resulting cluster
  // or edge-clamping shifts it back into its left neighbour's clearance zone,
  // the inner loop cascades the merge until every adjacent pair is clear.
  const stack: Bucket[] = [];
  for (const item of positioned) {
    stack.push({
      sumX: item.x,
      sumAt: item.clamped,
      markers: [item.marker],
    });

    while (stack.length >= 2) {
      const right = stack[stack.length - 1]!;
      const left = stack[stack.length - 2]!;
      const leftBox = boxOf(left);
      const rightBox = boxOf(right);
      if (rightBox.left < leftBox.right + minGap) {
        left.markers.push(...right.markers);
        left.sumX += right.sumX;
        left.sumAt += right.sumAt;
        stack.pop();
      } else {
        break;
      }
    }
  }

  return stack.map((b) => {
    const first = b.markers[0]!;
    const box = boxOf(b);
    return {
      id: b.markers.length === 1 ? first.id : `cluster:${first.id}:${b.markers.length}`,
      at: Math.round(b.sumAt / b.markers.length),
      centerX: box.centerX,
      widthPx: box.width,
      pct: (box.centerX / safeWidth) * 100,
      markers: b.markers,
    };
  });
}
