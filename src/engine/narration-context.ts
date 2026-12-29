/**
 * What a narrating voice shares with the rest of the app (sand-vys.15): whether
 * a reading is under way, which the tour waits for; whether it can be heard,
 * which the score ducks under; and the speed the reader last chose, which
 * outlives any one beat. It also says which recording and how far in, which is
 * what the map's cues are timed against (sand-4ft.5). `reading` and `speaking`
 * part company while the recording buffers: there is nothing to duck for, and
 * the reading is not over.
 *
 * It is a store behind a context whose value never changes, so a voice starting
 * or stopping re-renders its subscribers and nothing else.
 */
import { createContext, useContext, useSyncExternalStore } from 'react';

export const NARRATION_RATES = [0.9, 1, 1.15, 1.3] as const;

export interface NarrationState {
  /** Started, and not yet paused, finished or failed. */
  reading: boolean;
  /** Audible now: false while a reading loads or buffers. */
  speaking: boolean;
  rate: number;
  /**
   * Which recording: a `cue:` id. Set at the first sound after a press and kept
   * while it buffers, so nothing timed against the voice moves before it.
   */
  cue?: string | undefined;
  /** Seconds into it, published about four times a second. */
  time: number;
  /** The player being heard. Starting another stops it, so voices never overlap. */
  player?: HTMLAudioElement;
}

export interface NarrationChannel {
  get: () => NarrationState;
  set: (change: Partial<NarrationState>) => void;
  subscribe: (listener: () => void) => () => void;
}

export function createNarrationChannel(): NarrationChannel {
  let state: NarrationState = { reading: false, speaking: false, rate: 1, time: 0 };
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    set(change) {
      state = { ...state, ...change };
      for (const l of listeners) l();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** The default serves a component mounted alone; the app provides its own. */
export const NarrationContext = createContext<NarrationChannel>(createNarrationChannel());

export const useNarrationChannel = (): NarrationChannel => useContext(NarrationContext);

/** True from the start of a reading to its pause or end, buffering included. */
export function useNarrationReading(): boolean {
  const { subscribe, get } = useNarrationChannel();
  return useSyncExternalStore(subscribe, () => get().reading);
}

/** True while a narrating voice can be heard. */
export function useNarrationSpeaking(): boolean {
  const { subscribe, get } = useNarrationChannel();
  return useSyncExternalStore(subscribe, () => get().speaking);
}

export function useNarrationRate(): number {
  const { subscribe, get } = useNarrationChannel();
  return useSyncExternalStore(subscribe, () => get().rate);
}
