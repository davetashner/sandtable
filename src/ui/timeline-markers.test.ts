import { describe, expect, it } from 'vitest';
import { DAY } from '../engine/clock.js';
import {
  CLUSTER_GAP_PX,
  CLUSTER_MIN_WIDTH_PX,
  SOLO_MARKER_WIDTH_PX,
  clusterMarkers,
  formatMarkerDate,
  slotWidthPx,
  type MarkerSlot,
  type TimelineMarker,
} from './timeline-markers.js';

const START = Date.UTC(1914, 7, 2);
const RANGE = { start: START, end: START + 100 * DAY };

const marker = (id: string, day: number): TimelineMarker => ({
  id,
  title: `Item ${id}`,
  at: START + day * DAY,
  kind: 'event',
});

/** Assert every slot stays inside `[0, width]` and keeps at least `gapPx` between boxes. */
function assertNonOverlappingBoxes(
  slots: readonly MarkerSlot[],
  width: number,
  gapPx = CLUSTER_GAP_PX,
) {
  for (let i = 0; i < slots.length; i++) {
    const slot = slots[i]!;
    const expectedWidth = slotWidthPx(slot.markers.length);
    expect(slot.widthPx).toBe(expectedWidth);
    const left = slot.centerX - slot.widthPx / 2;
    const right = slot.centerX + slot.widthPx / 2;
    if (width >= slot.widthPx) {
      expect(left).toBeGreaterThanOrEqual(-1e-6);
      expect(right).toBeLessThanOrEqual(width + 1e-6);
    }
    expect(slot.pct).toBeCloseTo((slot.centerX / width) * 100, 6);
    if (i > 0) {
      const prev = slots[i - 1]!;
      const prevRight = prev.centerX + prev.widthPx / 2;
      expect(left - prevRight).toBeGreaterThanOrEqual(gapPx - 1e-6);
    }
  }
}

describe('slotWidthPx', () => {
  it('returns 24px for solo markers and grows with the digit count of cluster pills', () => {
    expect(slotWidthPx(1)).toBe(SOLO_MARKER_WIDTH_PX);
    expect(slotWidthPx(2)).toBeGreaterThanOrEqual(CLUSTER_MIN_WIDTH_PX);
    expect(slotWidthPx(9)).toBe(slotWidthPx(2));
    expect(slotWidthPx(10)).toBeGreaterThan(slotWidthPx(9));
    expect(slotWidthPx(99)).toBe(slotWidthPx(10));
    expect(slotWidthPx(100)).toBeGreaterThan(slotWidthPx(99));
  });
});

describe('clusterMarkers', () => {
  it('returns an empty list for empty input', () => {
    expect(clusterMarkers([], RANGE, 1000)).toEqual([]);
  });

  it('keeps well-separated markers as solo slots', () => {
    const slots = clusterMarkers([marker('a', 0), marker('b', 20), marker('c', 50)], RANGE, 1000);
    expect(slots).toHaveLength(3);
    expect(slots.map((s) => s.markers.length)).toEqual([1, 1, 1]);
    expect(slots.map((s) => s.id)).toEqual(['a', 'b', 'c']);
    assertNonOverlappingBoxes(slots, 1000);
  });

  it('groups nearby markers into a single cluster slot in chronological order', () => {
    // At 1000px width over 100 days, 1 day = 10px -> days 10, 11, 12 sit within 20px.
    const slots = clusterMarkers(
      [marker('c', 12), marker('a', 10), marker('b', 11), marker('far', 50)],
      RANGE,
      1000,
    );
    expect(slots).toHaveLength(2);
    expect(slots[0]!.markers.map((m) => m.id)).toEqual(['a', 'b', 'c']);
    expect(slots[1]!.markers.map((m) => m.id)).toEqual(['far']);
    assertNonOverlappingBoxes(slots, 1000);
  });

  it('merges edge-clamped markers that would otherwise overlap after clamping', () => {
    // At 1000px width, day 0 sits at x=0 (clamped to centerX=12, right=24) and
    // day 2.5 sits at x=25 (left=13): without edge-aware clustering they overlap by 11px.
    const leftEdge = clusterMarkers([marker('start', 0), marker('near-start', 2.5)], RANGE, 1000);
    expect(leftEdge).toHaveLength(1);
    expect(leftEdge[0]!.markers.map((m) => m.id)).toEqual(['start', 'near-start']);
    assertNonOverlappingBoxes(leftEdge, 1000);

    // Mirror case at the right edge: day 97.5 (x=975) and day 100 (x=1000).
    const rightEdge = clusterMarkers([marker('near-end', 97.5), marker('end', 100)], RANGE, 1000);
    expect(rightEdge).toHaveLength(1);
    expect(rightEdge[0]!.markers.map((m) => m.id)).toEqual(['near-end', 'end']);
    assertNonOverlappingBoxes(rightEdge, 1000);
  });

  it('cascades merges backwards when a growing right-edge cluster widens into a neighbour', () => {
    // Place a solo marker just clear of a small right-edge cluster, then push the
    // right-edge cluster to +10 so its wider pill shifts left and collides.
    const width = 1000;
    const tenAtEnd = Array.from({ length: 10 }, (_, i) => marker(`e${i}`, 99 + i * 0.05));
    const neighbour = marker('left-of-end', 94.5); // x=945, right=957; +10 pill at end occupies [960, 1000] -> gap 3px < 4px
    const slots = clusterMarkers([neighbour, ...tenAtEnd], RANGE, width);
    expect(slots).toHaveLength(1);
    expect(slots[0]!.markers).toHaveLength(11);
    assertNonOverlappingBoxes(slots, width);
  });

  it('guarantees non-overlapping rendered boxes across dense chains at desktop, tablet and phone widths', () => {
    const dense = Array.from({ length: 40 }, (_, i) => marker(`m${i}`, i * 1.5));
    for (const width of [1200, 768, 350, 20]) {
      const slots = clusterMarkers(dense, RANGE, width, CLUSTER_GAP_PX);
      expect(slots.length).toBeLessThan(dense.length);
      expect(slots.reduce((n, s) => n + s.markers.length, 0)).toBe(dense.length);
      assertNonOverlappingBoxes(slots, width, CLUSTER_GAP_PX);
    }
  });
});

describe('formatMarkerDate', () => {
  const campaign1914 = {
    start: Date.UTC(1914, 7, 2),
    end: Date.UTC(1914, 10, 25),
  };
  const multiYear = {
    start: Date.UTC(1918, 0, 1),
    end: Date.UTC(1922, 11, 30),
  };

  it('preserves month-only and year-only partial dates without inventing a day', () => {
    expect(formatMarkerDate({ at: Date.parse('1905-12'), when: '1905-12' }, campaign1914)).toBe(
      'Dec 1905',
    );
    expect(formatMarkerDate({ at: Date.parse('1914-10'), when: '1914-10' }, campaign1914)).toBe(
      'Oct 1914',
    );
    expect(formatMarkerDate({ at: Date.parse('1891'), when: '1891' }, campaign1914)).toBe('1891');
  });

  it('includes the year for out-of-range full dates and multi-year strips', () => {
    expect(
      formatMarkerDate({ at: Date.parse('1914-07-06'), when: '1914-07-06' }, campaign1914),
    ).toBe('6 Jul 1914');
    expect(
      formatMarkerDate(
        { at: Date.parse('1942-01-15'), when: '1942-01-15' },
        {
          start: Date.UTC(1941, 10, 25),
          end: Date.UTC(1941, 11, 10),
        },
      ),
    ).toBe('15 Jan 1942');
    expect(formatMarkerDate({ at: Date.parse('1920-08-16'), when: '1920-08-16' }, multiYear)).toBe(
      '16 Aug 1920',
    );
  });

  it('keeps in-range single-year full dates concise and handles omitted when strings', () => {
    expect(
      formatMarkerDate(
        { at: Date.parse('1914-08-30T18:30:00Z'), when: '1914-08-30T18:30:00Z' },
        campaign1914,
      ),
    ).toBe('30 Aug');
    expect(formatMarkerDate({ at: Date.UTC(1914, 7, 14) }, campaign1914)).toBe('14 Aug');
    expect(formatMarkerDate({ at: Date.UTC(1905, 11, 1) }, campaign1914)).toBe('1 Dec 1905');
  });
});
