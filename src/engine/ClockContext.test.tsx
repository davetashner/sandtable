import { act, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DAY, HOUR, type Clock, type ClockState } from './clock.js';
import {
  ClockProvider,
  useClock,
  useClockControls,
  useClockPlaying,
  useClockRange,
  useClockSelector,
  useClockSpeed,
} from './ClockContext.js';
import { sameItems } from './equality.js';

const START = Date.UTC(1914, 7, 2);
const RANGE = { start: START, end: START + 40 * DAY };

/** Mount a hook under a clock, and count how often it renders its component. */
function probe<T>(use: () => T) {
  const seen: T[] = [];
  let clock!: Clock;
  function Probe() {
    clock = useClockControls();
    seen.push(use());
    return null;
  }
  const ui = () => (
    <ClockProvider range={RANGE} syncUrl={false}>
      <Probe />
    </ClockProvider>
  );
  const { rerender } = render(ui());
  return { seen, clock, rerender: () => rerender(ui()) };
}

/** Sixty frames of playback, an hour of simulated time apart. */
const tick = (clock: Clock, n = 60) => {
  for (let i = 0; i < n; i++) act(() => clock.step(HOUR / 60));
};

const dayOf = (s: ClockState) => Math.floor((s.now - START) / DAY);

describe('useClockSelector', () => {
  it('does not re-render while the selected slice is unchanged', () => {
    const { seen, clock } = probe(() => useClockSelector(dayOf));
    tick(clock);
    expect(seen).toEqual([0]);
    act(() => clock.seek(START + DAY));
    expect(seen).toEqual([0, 1]);
    tick(clock);
    expect(seen).toEqual([0, 1]);
  });

  it('is what useClock is not: the same ticks re-render the whole-state hook every time', () => {
    const { seen, clock } = probe(() => useClock().now);
    tick(clock, 10);
    expect(seen).toHaveLength(11);
  });

  it('keeps an inline selector quiet, and its value identical, under a custom equality', () => {
    const words = ['a', 'b', 'c'];
    const { seen, clock, rerender } = probe(() =>
      useClockSelector((s) => words.slice(0, dayOf(s) + 1), sameItems),
    );
    tick(clock);
    expect(seen).toHaveLength(1);
    // A new selector function on a parent's render must not change the value.
    rerender();
    expect(seen.length).toBeGreaterThan(1);
    expect(seen.at(-1)).toBe(seen[0]);
    act(() => clock.seek(START + DAY));
    expect(seen.at(-1)).toEqual(['a', 'b']);
  });

  it('reads through a selector that closes over new props', () => {
    function Beat({ offset }: { offset: number }) {
      return <p>day {useClockSelector((s) => dayOf(s) + offset)}</p>;
    }
    const ui = (offset: number) => (
      <ClockProvider range={RANGE} syncUrl={false}>
        <Beat offset={offset} />
      </ClockProvider>
    );
    const { rerender } = render(ui(1));
    expect(screen.getByText('day 1')).toBeInTheDocument();
    rerender(ui(5));
    expect(screen.getByText('day 5')).toBeInTheDocument();
  });

  it('runs the selector once per clock state, however often the store asks', () => {
    const selector = vi.fn(dayOf);
    const { clock } = probe(() => useClockSelector(selector));
    const before = selector.mock.calls.length;
    act(() => clock.step(HOUR));
    expect(selector.mock.calls.length - before).toBe(1);
  });
});

describe('the convenience hooks', () => {
  it('each follow their own slice and nothing else', () => {
    const playing = probe(useClockPlaying);
    const range = probe(useClockRange);
    const speed = probe(useClockSpeed);
    for (const p of [playing, range, speed]) {
      tick(p.clock, 5);
      expect(p.seen).toHaveLength(1);
    }
    act(() => playing.clock.play());
    expect(playing.seen.at(-1)).toBe(true);
    act(() => playing.clock.pause());
    expect(playing.seen.at(-1)).toBe(false);

    const battle = { start: START + DAY, end: START + 2 * DAY };
    act(() => range.clock.setRange(battle));
    expect(range.seen).toEqual([RANGE, battle]);

    act(() => speed.clock.setSpeed(3 * HOUR));
    expect(speed.seen.at(-1)).toBe(3 * HOUR);
    expect(speed.seen).toHaveLength(2);
  });
});
