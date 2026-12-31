/**
 * React binding for the Clock and the URL view state.
 *
 *   <ClockProvider range={...}>            one clock for the whole app
 *     const { now, range, playing, speed } = useClock();   re-renders on change
 *     const beat = useClockSelector((s) => …);      re-renders when the slice does
 *     const playing = useClockPlaying();             …and useClockRange, useClockSpeed
 *     const clock = useClockControls();      seek/play/pause/setSpeed (stable)
 *     const { branch, focus } = useViewState();
 */
/* eslint-disable react-refresh/only-export-components -- provider + its hooks live together by design */
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { createClock, type Clock, type ClockRange, type ClockState } from './clock.js';
import { bindUrlState, type Slots, type UrlBinding } from './url-state.js';

interface ClockContextValue {
  clock: Clock;
  url: UrlBinding | null;
}

const ClockCtx = createContext<ClockContextValue | null>(null);

export interface ClockProviderProps {
  range: ClockRange;
  /** Initial instant (the URL's `t` wins when present). */
  initialNow?: number;
  /** Initial speed in simulated ms per real second. */
  initialSpeed?: number;
  /** Bind to the URL (default true; off in tests). */
  syncUrl?: boolean;
  /** The era this page loaded, written into every URL it produces (ADR 0024). */
  pack?: string;
  children: ReactNode;
}

export function ClockProvider({
  range,
  initialNow,
  initialSpeed,
  syncUrl = true,
  pack,
  children,
}: ClockProviderProps) {
  const value = useMemo(() => {
    const clock = createClock({
      range,
      ...(initialNow !== undefined ? { now: initialNow } : {}),
      ...(initialSpeed !== undefined ? { speed: initialSpeed } : {}),
    });
    const url =
      syncUrl && typeof window !== 'undefined'
        ? bindUrlState(clock, pack === undefined ? {} : { pack })
        : null;
    return { clock, url };
    // A provider owns one clock for its lifetime; range changes go through setRange.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The clock is created with this range, so applying it again on mount only
  // undoes work: React runs child effects first, and a deep link to a focus
  // (`?focus=1914:marne`) has already swapped the range for that level's by
  // the time this runs. Only a *later* change to the prop is a real change.
  const applied = useRef(range);
  useEffect(() => {
    if (applied.current === range) return;
    applied.current = range;
    value.clock.setRange(range);
  }, [value, range]);

  useEffect(
    () => () => {
      value.url?.dispose();
      value.clock.dispose();
    },
    [value],
  );

  return <ClockCtx.Provider value={value}>{children}</ClockCtx.Provider>;
}

function useCtx(): ClockContextValue {
  const ctx = useContext(ClockCtx);
  if (!ctx) throw new Error('useClock must be used inside <ClockProvider>');
  return ctx;
}

/**
 * The live clock state; re-renders the caller on every change — which, while
 * the clock plays, is every animation frame. Right for something that draws
 * `now`; anything else wants `useClockSelector`.
 */
export function useClock(): ClockState {
  const { clock } = useCtx();
  return useSyncExternalStore(clock.subscribe, clock.get, clock.get);
}

/**
 * One slice of the clock; re-renders the caller only when that slice changes
 * by `isEqual`. The selector runs on every tick, so keep it cheap, and pass an
 * `isEqual` (`equality.ts`) when it builds a new object or array each time.
 *
 * An inline selector is fine. A new selector or a new `isEqual` is re-run
 * during render, and a result equal to the one on screen keeps the old
 * identity, so the value is safe in a dependency list.
 */
export function useClockSelector<T>(
  selector: (state: ClockState) => T,
  isEqual: (a: T, b: T) => boolean = Object.is,
): T {
  const { clock } = useCtx();
  /** What the last commit rendered, for a new selector to compare against. */
  const committed = useRef<{ value: T } | null>(null);
  const getSelection = useMemo(() => {
    let last: { state: ClockState; value: T } | null = null;
    return () => {
      const state = clock.get();
      if (last?.state === state) return last.value;
      const next = selector(state);
      const prev = last ?? committed.current;
      const value = prev && isEqual(prev.value, next) ? prev.value : next;
      last = { state, value };
      return value;
    };
  }, [clock, selector, isEqual]);
  const value = useSyncExternalStore(clock.subscribe, getSelection, getSelection);
  useEffect(() => {
    committed.current = { value };
  }, [value]);
  return value;
}

const selectPlaying = (s: ClockState) => s.playing;
const selectRange = (s: ClockState) => s.range;
const selectSpeed = (s: ClockState) => s.speed;

/** Whether the clock is running. */
export const useClockPlaying = (): boolean => useClockSelector(selectPlaying);
/** The window the clock may travel: the campaign's, or a zoom-in's own. */
export const useClockRange = (): ClockRange => useClockSelector(selectRange);
/** Simulated ms per real second. */
export const useClockSpeed = (): number => useClockSelector(selectSpeed);

/** Stable controls; does not re-render on ticks. */
export function useClockControls(): Clock {
  return useCtx().clock;
}

const noopSubscribe = () => () => {};
const EMPTY = Object.freeze({}) as Slots;

/**
 * Branch, focus, card, tour position and layers from the URL (empty when URL
 * sync is off).
 *
 * These two do not insist on a provider, and the reason is `EntityLink`: a
 * citation now carries a link to its work's card, so every card frame that
 * renders a source list renders one, and a component specimen or a unit test
 * that mounts a card on its own would otherwise crash on a hook it never asked
 * for. `Prose` has always documented that behaviour ("falls back to plain
 * navigation when no URL binding is present") — it now holds. `useClock` and
 * `useClockControls` still throw, because a clock has no honest fallback.
 */
export function useViewState(): Slots {
  const url = useContext(ClockCtx)?.url ?? null;
  return useSyncExternalStore(
    url ? url.subscribe : noopSubscribe,
    url ? url.get : () => EMPTY,
    () => EMPTY,
  );
}

export function useViewStateControls(): Pick<
  UrlBinding,
  'get' | 'setBranch' | 'setFocus' | 'setCard' | 'setPick' | 'setTour' | 'setLayer'
> | null {
  return useContext(ClockCtx)?.url ?? null;
}
