import { createContext, useContext } from 'react';
import type { NarrativeBeat } from '../../packs/schema/index.js';
import type { MapFrame } from '../../ui/MapSurface.js';

export interface FramingState {
  /** The last frame asked for; the map moves to each one once. */
  frame: MapFrame | undefined;
  /** Whether stepping through the story moves the map. */
  following: boolean;
}

export interface FramingActions {
  /** The reader has stepped to this beat. Moves nothing unless the map is following. */
  frameBeat: (beat: NarrativeBeat) => void;
  /** The reader clicked a place or event link in prose: always moves the camera there. */
  frameLocation: (id: string, point: [number, number], focusId?: string) => void;
  /** The reader has moved the map themselves, so it is theirs until they give it back. */
  release: () => void;
  /** Follow the story again, starting with this beat, or with whatever moves the map next. */
  follow: (beat?: NarrativeBeat) => void;
}

export const FramingCtx = createContext<FramingState>({ frame: undefined, following: true });
/**
 * Key of the last explicit place/event locate (`frameLocation`), separate from
 * `FramingCtx` so phone sheets can lower to show the map without re-rendering
 * on pans, zooms or beat steps (`sand-vys.18`).
 */
export const LocatedKeyCtx = createContext<string | undefined>(undefined);
/** Stable, so that the stepper and the strip do not re-render with the map's frame. */
export const FramingActionsCtx = createContext<FramingActions>({
  frameBeat: () => {},
  frameLocation: () => {},
  release: () => {},
  follow: () => {},
});

export const useFraming = () => useContext(FramingCtx);
export const useLocatedKey = () => useContext(LocatedKeyCtx);
export const useFramingActions = () => useContext(FramingActionsCtx);
