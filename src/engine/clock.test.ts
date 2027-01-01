import { describe, expect, it } from 'vitest';
import {
  createClock,
  DAY,
  defaultSpeedFor,
  HOUR,
  MINUTE,
  READING_SPEED,
  speedLabel,
  speedPresetsFor,
  stepFor,
  WEEK,
} from './clock.js';

const START = Date.UTC(1914, 7, 2);
const END = Date.UTC(1914, 10, 25);

/** A controllable scheduler: frames run when we call flush(). */
function scheduler() {
  let wallNow = 0;
  let pending: ((t: number) => void)[] = [];
  return {
    raf: (cb: (t: number) => void) => {
      pending.push(cb);
      return pending.length;
    },
    caf: () => {
      pending = [];
    },
    wall: () => wallNow,
    /** advance wall clock and run one frame */
    frame(ms: number) {
      wallNow += ms;
      const cbs = pending;
      pending = [];
      for (const cb of cbs) cb(wallNow);
    },
    get pendingFrames() {
      return pending.length;
    },
  };
}

describe('createClock', () => {
  it('starts at the range start, clamps seeks and steps', () => {
    const s = scheduler();
    const clock = createClock({ range: { start: START, end: END }, ...s });
    expect(clock.get().now).toBe(START);
    clock.seek(START - DAY);
    expect(clock.get().now).toBe(START);
    clock.seek(END + DAY);
    expect(clock.get().now).toBe(END);
    clock.step(-WEEK);
    expect(clock.get().now).toBe(END - WEEK);
  });

  it('advances by speed × real seconds while playing and stops at the end', () => {
    const s = scheduler();
    const clock = createClock({ range: { start: START, end: START + 2 * DAY }, speed: DAY, ...s });
    const seen: number[] = [];
    clock.subscribe((st) => seen.push(st.now));
    clock.play();
    expect(clock.get().playing).toBe(true);
    s.frame(500); // half a real second → half a day
    expect(clock.get().now).toBe(START + DAY / 2);
    s.frame(1000);
    expect(clock.get().now).toBe(START + 1.5 * DAY);
    s.frame(1000); // would pass the end → clamp + pause
    expect(clock.get().now).toBe(START + 2 * DAY);
    expect(clock.get().playing).toBe(false);
    expect(s.pendingFrames).toBe(0);
    expect(seen.length).toBeGreaterThan(3);
  });

  it('stops playback cleanly at `until` even on a delayed frame, without clamping manual seeks', () => {
    const s = scheduler();
    const stopAt = START + 2 * DAY;
    const clock = createClock({
      range: { start: START, end: END },
      now: stopAt - 10 * MINUTE,
      speed: 12 * HOUR,
      ...s,
    });
    clock.play(stopAt);
    // A 180 ms frame at 12 h/s would advance 2.16 hours past the stop.
    s.frame(180);
    expect(clock.get().now).toBe(stopAt);
    expect(clock.get().playing).toBe(false);
    expect(s.pendingFrames).toBe(0);

    // Explicit seek / step past `until` stays where the viewer scrubbed.
    clock.seek(START + DAY);
    clock.play(stopAt);
    clock.seek(stopAt + 2 * HOUR);
    expect(clock.get().now).toBe(stopAt + 2 * HOUR);
    s.frame(16);
    expect(clock.get().now).toBeGreaterThanOrEqual(stopAt + 2 * HOUR);
    clock.pause();
  });

  it('pause cancels the frame; play from the end restarts', () => {
    const s = scheduler();
    const clock = createClock({ range: { start: START, end: START + DAY }, speed: DAY, ...s });
    clock.play();
    clock.pause();
    expect(s.pendingFrames).toBe(0);
    clock.seek(START + DAY);
    clock.play();
    expect(clock.get().now).toBe(START);
    clock.toggle();
    expect(clock.get().playing).toBe(false);
  });

  it('setRange clamps now into the new range; setSpeed ignores nonsense', () => {
    const s = scheduler();
    const clock = createClock({ range: { start: START, end: END }, now: START + 30 * DAY, ...s });
    clock.setRange({ start: START + 40 * DAY, end: START + 41 * DAY });
    expect(clock.get().now).toBe(START + 40 * DAY);
    const before = clock.get().speed;
    clock.setSpeed(0);
    expect(clock.get().speed).toBe(before);
    clock.setSpeed(6 * HOUR);
    expect(clock.get().speed).toBe(6 * HOUR);
  });

  it('dispose drops listeners', () => {
    const s = scheduler();
    const clock = createClock({ range: { start: START, end: END }, ...s });
    let n = 0;
    clock.subscribe(() => n++);
    clock.dispose();
    clock.seek(START + DAY);
    expect(n).toBe(0);
  });
});

describe('presets', () => {
  it('scale with the range span', () => {
    expect(speedPresetsFor({ start: 0, end: 12 * HOUR }).map((p) => p.label)).toContain(
      '10 min / s',
    );
    expect(speedPresetsFor({ start: START, end: END }).map((p) => p.label)).toContain('1 day / s');
    expect(speedPresetsFor({ start: 0, end: 5 * 365 * DAY }).map((p) => p.label)).toContain(
      '1 year / s',
    );
    expect(stepFor({ start: START, end: END })).toEqual({ small: HOUR, large: DAY });
    expect(stepFor({ start: 0, end: 6 * HOUR }).large).toBe(HOUR);
  });

  /** Real seconds to play a range through at the pace it starts at. */
  const passOf = (days: number) => {
    const range = { start: START, end: START + days * DAY };
    return (days * DAY) / defaultSpeedFor(range);
  };

  it.each([
    ['1941, two weeks', 15.33, 3 * HOUR],
    ['1914, four months', 115, DAY],
    ['1917, eight months', 247.5, 2 * DAY],
    ['1915, a year', 364, 3 * DAY],
    ['1918–22, five years', 1824.75, 2 * WEEK],
  ])('plays a campaign through in 90 to 180 seconds — %s (sand-vys.4)', (_, days, speed) => {
    expect(defaultSpeedFor({ start: START, end: START + days * DAY })).toBe(speed);
    expect(passOf(days)).toBeGreaterThanOrEqual(90);
    expect(passOf(days)).toBeLessThanOrEqual(180);
  });

  it('never strays far from that at any length between', () => {
    for (let days = 4; days < 6000; days = Math.ceil(days * 1.07)) {
      expect(passOf(days), `${days} days`).toBeGreaterThan(60);
      expect(passOf(days), `${days} days`).toBeLessThan(240);
    }
  });

  it('plays a battle at an hour a second, up to a week of one', () => {
    for (const days of [0.25, 0.5, 1, 3, 7])
      expect(defaultSpeedFor({ start: 0, end: days * DAY }), `${days} days`).toBe(READING_SPEED);
  });

  it('gives a new clock the default for its range, unless it is told a speed', () => {
    const range = { start: START, end: END };
    expect(createClock({ range }).get().speed).toBe(DAY);
    expect(createClock({ range, speed: HOUR }).get().speed).toBe(HOUR);
  });

  it('the starting pace is always one of the offered presets', () => {
    for (const span of [12 * HOUR, 4 * DAY, 115 * DAY, 2 * 365 * DAY, 5 * 365 * DAY]) {
      const range = { start: START, end: START + span };
      expect(speedPresetsFor(range).map((p) => p.speed)).toContain(defaultSpeedFor(range));
    }
  });

  it('the campaign ladder keeps the reading pace, and a rung faster than its default', () => {
    const labels = speedPresetsFor({ start: START, end: END }).map((p) => p.label);
    expect(labels).toEqual([
      '15 min / s',
      '1 h / s',
      '3 h / s',
      '6 h / s',
      '12 h / s',
      '1 day / s',
      '2 days / s',
    ]);
  });

  it('speedLabel describes an off-ladder speed', () => {
    expect(speedLabel(HOUR)).toBe('1 h / s');
    expect(speedLabel(45 * MINUTE)).toBe('45 min / s');
    expect(speedLabel(2 * DAY)).toBe('2 days / s');
    expect(speedLabel(WEEK)).toBe('1 week / s');
  });
});
