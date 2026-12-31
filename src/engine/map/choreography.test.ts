import { act, renderHook } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { MapCue } from '../../packs/schema/index.js';
import { MOTION } from '../../styles/motion.js';
import { NarrationContext, createNarrationChannel } from '../narration-context.js';
import {
  cameraAt,
  cueIndexAt,
  useMapChoreography,
  type ChoreographyInput,
} from './choreography.js';

const camera = (lng: number) => ({ center: [lng, 30] as [number, number], zoom: 4 });
const CUES: MapCue[] = [
  { atSec: 2, camera: camera(1), highlight: 'place:a' },
  { atSec: 10, highlight: 'place:b', annotationId: 'x:ring' },
  { atSec: 20, camera: camera(2) },
];

describe('which cue applies', () => {
  it('is the last one reached', () => {
    expect([0, 1.99, 2, 9.9, 10, 19, 20, 500].map((s) => cueIndexAt(CUES, s))).toEqual([
      -1, -1, 0, 0, 1, 1, 2, 2,
    ]);
  });

  it('holds the camera of the last cue that named one', () => {
    expect([-1, 0, 1, 2].map((i) => cameraAt(CUES, i)?.index)).toEqual([undefined, 0, 0, 2]);
  });
});

function setup(props: ChoreographyInput = {}) {
  const channel = createNarrationChannel();
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(NarrationContext.Provider, { value: channel }, children);
  let renders = 0;
  const hook = renderHook(
    (p: ChoreographyInput) => {
      renders++;
      return useMapChoreography(p);
    },
    { wrapper, initialProps: { narration: 'cue:a', mapCues: CUES, ...props } },
  );
  return {
    ...hook,
    now: () => hook.result.current,
    at: (time: number) => act(() => channel.set({ reading: true, cue: 'cue:a', time })),
    stop: () => act(() => channel.set({ reading: false })),
    renders: () => renders,
  };
}

describe('useMapChoreography', () => {
  it('does nothing until this beat’s own recording is playing', () => {
    const { now, at, stop, rerender } = setup();
    expect(now()).toMatchObject({ camera: undefined, highlight: undefined, onResume: undefined });
    at(12);
    expect(now().highlight).toBe('place:b');
    // The beat changed, and the old recording has not stopped yet.
    rerender({ narration: 'cue:b', mapCues: [{ atSec: 0, camera: camera(9) }] });
    expect(now().camera).toBeUndefined();
    rerender({ narration: 'cue:a', mapCues: CUES });
    stop();
    expect(now().highlight).toBeUndefined();
  });

  it('follows the voice, and a seek either way', () => {
    const { now, at } = setup();
    at(3);
    expect(now()).toMatchObject({
      camera: { center: [1, 30], duration: MOTION.duration.cameraNarrated, key: '0' },
      highlight: 'place:a',
    });
    at(25);
    expect(now()).toMatchObject({ camera: { center: [2, 30], key: '2' }, highlight: undefined });
    at(11);
    expect(now()).toMatchObject({
      camera: { center: [1, 30], key: '0' },
      highlight: 'place:b',
      annotationId: 'x:ring',
    });
  });

  it('renders when a cue is crossed, not as the voice goes on', () => {
    const { at, renders } = setup();
    at(3);
    const before = renders();
    for (let t = 3; t < 10; t += 0.25) at(t);
    expect(renders()).toBe(before);
    at(10);
    expect(renders()).toBe(before + 1);
  });

  it('gives the map up for the beat when the reader takes it, and back when asked', () => {
    const onUserMove = vi.fn();
    const { now, at } = setup({ onUserMove });
    at(0); // before the first cue, which must not then take the map
    act(() => now().onUserMove());
    at(12);
    expect(now().camera).toBeUndefined();
    expect(now().highlight).toBe('place:b');
    at(25);
    expect(now().camera).toBeUndefined();
    // It is this beat's cues that stop, not the story.
    expect(onUserMove).not.toHaveBeenCalled();
    act(() => now().onResume!());
    expect(now().camera).toMatchObject({ center: [2, 30] });
    expect(now().onResume).toBeUndefined();
  });

  it('starts the next beat afresh', () => {
    const { now, at, rerender } = setup();
    at(3);
    act(() => now().onUserMove());
    rerender({ narration: 'cue:a', mapCues: [...CUES] });
    expect(now().camera).toMatchObject({ center: [1, 30] });
  });

  it('leaves a move with nothing playing, or no camera to stop, to the story', () => {
    const onUserMove = vi.fn();
    const { now, at, rerender } = setup({ onUserMove });
    act(() => now().onUserMove());
    expect(onUserMove).toHaveBeenCalledTimes(1);
    rerender({ onUserMove, narration: 'cue:a', mapCues: [{ atSec: 0, highlight: 'place:a' }] });
    at(1);
    act(() => now().onUserMove());
    expect(onUserMove).toHaveBeenCalledTimes(2);
  });

  it('does not take the camera from a reader who is not following the story', () => {
    const onFollow = vi.fn();
    const { now, at } = setup({ following: false, onFollow });
    at(3);
    expect(now()).toMatchObject({ camera: undefined, highlight: 'place:a' });
    act(() => now().onResume!());
    expect(onFollow).toHaveBeenCalledOnce();
  });
});
