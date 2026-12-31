/**
 * The map moving with the voice (sand-4ft.5). A beat's `mapCues` are timed
 * against its recording: as the narrator comes to a place the camera goes there,
 * and what is named is ringed.
 *
 * Which cue applies is a pure function of how far in the recording is, so a seek
 * lands on the same map as listening to that point would. The reader who takes
 * hold of the map keeps it: the camera stops for the rest of that beat, the
 * voice and the rings go on, and one button gives the camera back.
 *
 * This loads with the map, not with the page (ADR 0016).
 */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { Camera, MapCue } from '../../packs/schema/index.js';
import { MOTION } from '../../styles/motion.js';
import { useNarrationChannel } from '../narration-context.js';
import type { CameraTarget } from './MapView.js';

/** Slower than a step between chapters: the voice is still talking (`--dur-camera-narrated`). */
const FLIGHT_MS = MOTION.duration.cameraNarrated;

/** The last cue at or before `sec`; -1 before the first. `cues` are in time order. */
export function cueIndexAt(cues: readonly MapCue[], sec: number): number {
  const next = cues.findIndex((c) => c.atSec > sec);
  return (next < 0 ? cues.length : next) - 1;
}

/**
 * The camera in force at a cue. A cue that names none holds the one before it,
 * and a ring or an annotation lasts only until the next cue.
 */
export function cameraAt(
  cues: readonly MapCue[],
  index: number,
): { camera: Camera; index: number } | undefined {
  for (let i = index; i >= 0; i--) {
    const camera = cues[i]?.camera;
    if (camera) return { camera, index: i };
  }
  return undefined;
}

export interface ChoreographyInput {
  /** The recording of the beat on screen; a voice reading any other moves nothing. */
  narration?: string | undefined;
  /** What the map does as it plays. One array per beat, and its identity is the beat's. */
  mapCues?: readonly MapCue[] | undefined;
  /** Whether the reader is letting the story move the map. */
  following?: boolean | undefined;
  /** Let it again. */
  onFollow?: (() => void) | undefined;
  /** The reader has started to pan or zoom the map themselves, with no cues playing. */
  onUserMove?: (() => void) | undefined;
}

export interface Choreography {
  camera: (CameraTarget & { key: string }) | undefined;
  highlight: string | undefined;
  annotationId: string | undefined;
  /** What the map calls when the reader takes hold of it. */
  onUserMove: () => void;
  /** Gives the camera back; absent unless it is being withheld from a playing beat. */
  onResume: (() => void) | undefined;
}

export function useMapChoreography({
  narration,
  mapCues,
  following = true,
  onFollow,
  onUserMove,
}: ChoreographyInput): Choreography {
  const { subscribe, get } = useNarrationChannel();
  // A number, so the map re-renders when a cue is crossed and not with the voice.
  const index = useSyncExternalStore(subscribe, () => {
    const { reading, cue, time } = get();
    return mapCues && reading && cue === narration ? cueIndexAt(mapCues, time) : undefined;
  });
  const [held, setHeld] = useState(false);
  // For that beat only: the next one, or this one come back to, starts afresh.
  useEffect(() => () => setHeld(false), [mapCues]);

  // Before the first cue too: a reader who is already looking around must not
  // have the map taken from them when it comes.
  const drives = index !== undefined && (mapCues?.some((c) => c.camera) ?? false);
  const yielded = held || !following;

  const camera = useMemo(() => {
    const found = mapCues && index !== undefined && !yielded ? cameraAt(mapCues, index) : undefined;
    return found && { ...found.camera, duration: FLIGHT_MS, key: String(found.index) };
  }, [mapCues, index, yielded]);

  const move = useCallback(() => {
    if (drives) setHeld(true);
    else onUserMove?.();
  }, [drives, onUserMove]);
  const resume = useCallback(() => {
    setHeld(false);
    if (!following) onFollow?.();
  }, [following, onFollow]);

  const cue = index === undefined ? undefined : mapCues?.[index];
  return {
    camera,
    highlight: cue?.highlight,
    annotationId: cue?.annotationId,
    onUserMove: move,
    onResume: drives && yielded ? resume : undefined,
  };
}
