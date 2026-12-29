import axe from 'axe-core';
import { Profiler } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useMapChoreography } from '../engine/map/choreography.js';
import { NarrationContext, createNarrationChannel } from '../engine/narration-context.js';
import type { AudioIndexEntry } from '../packs/audio-index.js';
import { NarrationPlayer, type NarrationPlayerProps } from './NarrationPlayer.js';

const entry = (id = 'cue:read-aloud'): AudioIndexEntry => ({
  id,
  dir: 'read-aloud',
  title: 'Read aloud',
  role: 'narration',
  duration: 95,
  loop: false,
  mixDb: 0,
  sources: ['opus', 'm4a'].map((ext) => ({
    src: `read-aloud/.derived/read-aloud.${ext}`,
    type: ext === 'opus' ? 'audio/ogg; codecs=opus' : 'audio/mp4; codecs=mp4a.40.2',
    bitrateKbps: 96,
    bytes: 1,
  })),
  credit: 'Read by a reader, 2026.',
  licence: 'CC BY 4.0',
  present: true,
});

// jsdom has no media stack: play and pause only say that they happened. Sound
// follows at once unless a test is on a slow connection.
let slow = false;
const play = vi.fn(function (this: HTMLMediaElement) {
  this.dispatchEvent(new Event('play'));
  if (!slow) this.dispatchEvent(new Event('playing'));
  return Promise.resolve();
});
const pause = vi.fn(function (this: HTMLMediaElement) {
  this.dispatchEvent(new Event('pause'));
});

beforeEach(() => {
  slow = false;
  play.mockClear();
  pause.mockClear();
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(play);
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(pause);
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('probably');
});
afterEach(() => void vi.restoreAllMocks());

function setup(props: Partial<NarrationPlayerProps> = {}) {
  const channel = createNarrationChannel();
  const ui = (over: Partial<NarrationPlayerProps> = {}) => (
    <NarrationContext.Provider value={channel}>
      <NarrationPlayer entry={entry()} {...props} {...over} />
    </NarrationContext.Provider>
  );
  const view = render(ui());
  const audio = () => view.container.querySelector('audio')!;
  return { ...view, channel, audio, update: (over: typeof props) => view.rerender(ui(over)) };
}
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const scrub = () => screen.getByRole('slider', { name: 'Position in the narration' });

describe('<NarrationPlayer>', () => {
  it('neither plays nor fetches anything until it is asked', () => {
    const { audio, channel } = setup();
    expect(play).not.toHaveBeenCalled();
    expect(audio()).not.toHaveAttribute('src');
    expect(audio()).not.toHaveAttribute('autoplay');
    expect(audio()).toHaveAttribute('preload', 'none');
    expect(channel.get().speaking).toBe(false);
  });

  it('plays and pauses, and says so on the channel', () => {
    const onStart = vi.fn();
    const { audio, channel } = setup({ onStart });
    press('Listen to narration');
    expect(onStart).toHaveBeenCalledOnce();
    expect(audio().getAttribute('src')).toMatch(/read-aloud\.opus$/);
    expect(channel.get().speaking).toBe(true);
    press('Pause narration');
    expect(channel.get().speaking).toBe(false);
    expect(screen.getByRole('button', { name: 'Listen to narration' })).toBeInTheDocument();
  });

  it('says which recording, and how far in, a few times a second at most', () => {
    const { audio, channel } = setup();
    let at = 0;
    Object.defineProperty(audio(), 'currentTime', {
      configurable: true,
      get: () => at,
      set: (to: number) => void (at = to),
    });
    press('Listen to narration');
    expect(channel.get()).toMatchObject({ cue: 'cue:read-aloud', time: 0 });
    const heard = vi.fn();
    channel.subscribe(heard);
    // One second of a browser that reports every frame.
    for (let i = 1; i <= 60; i++) {
      at = i / 60;
      fireEvent.timeUpdate(audio());
    }
    expect(heard.mock.calls.length).toBeLessThanOrEqual(5);
    expect(channel.get().time).toBeGreaterThan(0.75);
    fireEvent.change(scrub(), { target: { value: '40' } });
    expect(channel.get().time).toBe(40);
  });

  it('renders when the time it shows changes, not each time the element reports', () => {
    const commits = vi.fn();
    const { container } = render(
      <Profiler id="player" onRender={commits}>
        <NarrationPlayer entry={entry()} />
      </Profiler>,
    );
    const audio = container.querySelector('audio')!;
    let at = 0;
    Object.defineProperty(audio, 'currentTime', {
      configurable: true,
      get: () => at,
      set: (to: number) => void (at = to),
    });
    Object.defineProperty(audio, 'readyState', { value: 4 });
    press('Listen to narration');
    commits.mockClear();
    // Three seconds of a browser that reports every frame.
    for (let i = 1; i <= 180; i++) {
      at = i / 60;
      fireEvent.timeUpdate(audio);
    }
    expect(scrub()).toHaveValue('3');
    // One a second, and React may look once more before it settles.
    expect(commits.mock.calls.length).toBeLessThanOrEqual(6);
    // A seek is not made to wait for the next report.
    fireEvent.change(scrub(), { target: { value: '40' } });
    expect(at).toBe(40);
    expect(scrub()).toHaveValue('40');
    expect(scrub()).toHaveAttribute('aria-valuetext', '0:40 of 1:35');
  });

  describe('and the map', () => {
    const CUES = [{ atSec: 0, camera: { center: [1, 2] as [number, number], zoom: 4 } }];
    function onMap() {
      const channel = createNarrationChannel();
      let camera: unknown;
      function TheMap() {
        camera = useMapChoreography({ narration: 'cue:read-aloud', mapCues: CUES }).camera;
        return null;
      }
      const { container } = render(
        <NarrationContext.Provider value={channel}>
          <TheMap />
          <NarrationPlayer entry={entry()} />
        </NarrationContext.Provider>,
      );
      return { audio: container.querySelector('audio')!, camera: () => camera };
    }

    it('waits for the first sound, and holds its place while the voice buffers', () => {
      slow = true;
      const { audio, camera } = onMap();
      press('Listen to narration');
      fireEvent.waiting(audio);
      fireEvent.change(scrub(), { target: { value: '20' } });
      expect(camera()).toBeUndefined();
      fireEvent.playing(audio);
      expect(camera()).toBeDefined();
      const there = camera();
      fireEvent.waiting(audio);
      expect(camera()).toBe(there);
      // Pressed again, it waits again.
      press('Pause narration');
      press('Listen to narration');
      expect(camera()).toBeUndefined();
      fireEvent.playing(audio);
      expect(camera()).toBeDefined();
    });

    it('never moves for a recording that fails, and waits for the retry to be heard', () => {
      slow = true;
      const { audio, camera } = onMap();
      press('Listen to narration');
      fireEvent.error(audio);
      expect(camera()).toBeUndefined();
      press('Listen to narration');
      expect(camera()).toBeUndefined();
      fireEvent.playing(audio);
      expect(camera()).toBeDefined();
      fireEvent.error(audio);
      expect(camera()).toBeUndefined();
      press('Listen to narration');
      expect(camera()).toBeUndefined();
    });
  });

  it('is named by the words on it, so it can be asked for by voice', () => {
    const { container } = setup({ onSetAutoAdvance: () => {} });
    const named = () => {
      for (const button of container.querySelectorAll('button')) {
        const seen = button.cloneNode(true) as HTMLElement;
        seen.querySelectorAll('[aria-hidden]').forEach((glyph) => glyph.remove());
        const words = seen.textContent.trim();
        expect(words).not.toBe('');
        expect(button).toHaveAccessibleName(expect.stringContaining(words) as string);
      }
    };
    named();
    press('Listen to narration');
    named();
  });

  it('speaks only while it can be heard, and is reading all the while', () => {
    slow = true;
    const { audio, channel } = setup();
    const state = () => [channel.get().reading, channel.get().speaking];
    expect(state()).toEqual([false, false]);
    press('Listen to narration');
    expect(state()).toEqual([true, false]);
    fireEvent.waiting(audio());
    expect(state()).toEqual([true, false]);
    fireEvent.playing(audio());
    expect(state()).toEqual([true, true]);
    // The network falls behind, and catches up.
    fireEvent.waiting(audio());
    expect(state()).toEqual([true, false]);
    expect(screen.getByRole('button', { name: 'Pause narration' })).toBeInTheDocument();
    fireEvent.playing(audio());
    expect(state()).toEqual([true, true]);
    // Giving up while it buffers ends the reading too.
    fireEvent.waiting(audio());
    press('Pause narration');
    expect(state()).toEqual([false, false]);
  });

  it.each(['ended', 'error'] as const)('is neither reading nor speaking after %s', (event) => {
    const { audio, channel } = setup();
    press('Listen to narration');
    expect(channel.get()).toMatchObject({ reading: true, speaking: true });
    fireEvent[event](audio());
    expect(channel.get()).toMatchObject({ reading: false, speaking: false });
  });

  it('falls back to AAC where Opus will not decode', () => {
    vi.mocked(HTMLMediaElement.prototype.canPlayType).mockImplementation((t) =>
      t.startsWith('audio/mp4') ? 'maybe' : '',
    );
    const { audio } = setup();
    press('Listen to narration');
    expect(audio().getAttribute('src')).toMatch(/\.m4a$/);
  });

  it('shows where the voice has got to', () => {
    const { audio } = setup();
    Object.defineProperty(audio(), 'currentTime', { value: 42.7, writable: true });
    fireEvent.timeUpdate(audio());
    expect(scrub()).toHaveValue('42');
    expect(scrub()).toHaveAttribute('aria-valuetext', '0:42 of 1:35');
  });

  it('seeks, keeping a seek made before the file has loaded', () => {
    const { audio } = setup();
    Object.defineProperty(audio(), 'currentTime', { value: 0, writable: true });
    fireEvent.change(scrub(), { target: { value: '30' } });
    press('Listen to narration');
    fireEvent.timeUpdate(audio()); // the load's own, at zero
    expect(scrub()).toHaveValue('30');
    fireEvent.loadedMetadata(audio());
    expect(audio().currentTime).toBe(30);

    Object.defineProperty(audio(), 'readyState', { value: 4 });
    fireEvent.change(scrub(), { target: { value: '60' } });
    expect(audio().currentTime).toBe(60);
  });

  it('offers four speeds and keeps the chosen one for the next recording', () => {
    const { audio, update } = setup();
    const speed = screen.getByRole('combobox', { name: 'Narration speed' });
    expect([...speed.querySelectorAll('option')].map((o) => o.textContent)).toEqual([
      '0.9×',
      '1×',
      '1.15×',
      '1.3×',
    ]);
    press('Listen to narration');
    fireEvent.change(speed, { target: { value: '1.15' } });
    expect(audio().playbackRate).toBe(1.15);
    update({ entry: entry('cue:another') });
    press('Listen to narration');
    expect(audio().playbackRate).toBe(1.15);
    expect(audio().defaultPlaybackRate).toBe(1.15);
  });

  it('reports the end of the recording, and not a pause', () => {
    const onFinished = vi.fn();
    const { audio, channel } = setup({ onFinished });
    press('Listen to narration');
    press('Pause narration');
    expect(onFinished).not.toHaveBeenCalled();
    press('Listen to narration');
    fireEvent.ended(audio());
    expect(onFinished).toHaveBeenCalledOnce();
    expect(channel.get().speaking).toBe(false);
  });

  it('has an auto-advance toggle only when it is given one to set', () => {
    const onSetAutoAdvance = vi.fn();
    const { update } = setup();
    expect(screen.queryByRole('button', { name: /Auto-advance/ })).toBeNull();
    update({ onSetAutoAdvance, autoAdvance: false });
    const toggle = screen.getByRole('button', { name: 'Auto-advance beat' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(toggle);
    expect(onSetAutoAdvance).toHaveBeenCalledWith(true);
  });

  it('stops the old recording when the beat changes, and does not start the new one', () => {
    const { audio, channel, update } = setup();
    press('Listen to narration');
    const old = audio();
    const button = screen.getByRole('button', { name: 'Pause narration' });
    update({ entry: entry('cue:another') });
    expect(pause.mock.contexts).toContain(old);
    expect(channel.get()).toMatchObject({ reading: false, speaking: false });
    expect(play).toHaveBeenCalledOnce();
    expect(audio()).not.toHaveAttribute('src');
    // The same button, so a keyboard standing on it is not thrown off.
    expect(screen.getByRole('button', { name: 'Listen to narration' })).toBe(button);
  });

  it('stops when it leaves the page', () => {
    const { audio, channel, unmount } = setup();
    press('Listen to narration');
    const el = audio();
    unmount();
    expect(pause.mock.contexts).toContain(el);
    expect(channel.get()).toMatchObject({ reading: false, speaking: false });
  });

  it('says when a recording will not load, lets the score back up, and can be retried', () => {
    const { audio, channel } = setup();
    press('Listen to narration');
    fireEvent.error(audio());
    expect(channel.get().speaking).toBe(false);
    expect(screen.getByRole('status')).toHaveTextContent(/did not load/);
    press('Listen to narration');
    expect(HTMLMediaElement.prototype.load).toHaveBeenCalledOnce();
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('credits the reader and has no accessibility violations, at rest or speaking', async () => {
    const { container } = setup({ onSetAutoAdvance: () => {} });
    expect(screen.getByText('Read by a reader, 2026.')).toBeInTheDocument();
    const check = async () =>
      (await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })).violations;
    expect(await check()).toEqual([]);
    act(() => press('Listen to narration'));
    expect(await check()).toEqual([]);
  });
});
