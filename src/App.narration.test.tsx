/**
 * A beat or a tour step read aloud, in the app (sand-vys.15). Each test sets up
 * its own fixture cues on the 1914 main strip and restores the pack afterward.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type * as AudioIndexModule from './packs/audio-index.js';

vi.mock('./engine/map/MapView.js', () => ({
  MapView: ({ label }: { label?: string }) => <div role="region" aria-label={label ?? 'Map'} />,
}));
vi.mock('./packs/audio-index.js', async (original) => {
  const real = await original<typeof AudioIndexModule>();
  const lent = real.audioIndex.entries[0]!;
  return {
    ...real,
    cueById: (id: string) =>
      id.startsWith('cue:read-') ? { ...lent, id, role: 'narration' } : real.cueById(id),
  };
});

const { App } = await import('./App.tsx');
const { seed } = await import('./packs/seed.js');

const RUN = seed.beats.filter((b) => !b.focus && (!b.branch || b.branch === '1914:historical'));
const [first, second, third] = [RUN[0]!, RUN[1]!, RUN[2]!];
const tour = seed.tours[0]!;
const [opening, following] = [tour.steps[0]!, tour.steps[1]!];
const initial = {
  first: first.narration,
  second: second.narration,
  third: third.narration,
  opening: opening.narrationCue,
};

const play = vi.fn(function (this: HTMLMediaElement) {
  this.dispatchEvent(new Event('play'));
  return Promise.resolve();
});

beforeEach(() => {
  window.sessionStorage.clear();
  first.narration = 'cue:read-first';
  second.narration = 'cue:read-second';
  delete third.narration;
  opening.narrationCue = 'cue:read-step';
  play.mockClear();
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(play);
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    this.dispatchEvent(new Event('pause'));
  });
});
afterEach(() => {
  cleanup();
  if (initial.first) first.narration = initial.first;
  else delete first.narration;
  if (initial.second) second.narration = initial.second;
  else delete second.narration;
  if (initial.third) third.narration = initial.third;
  else delete third.narration;
  if (initial.opening) opening.narrationCue = initial.opening;
  else delete opening.narrationCue;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const open = async (search: string) => {
  window.history.replaceState(null, '', search);
  render(<App />);
  return screen.findByRole('button', { name: 'Listen to narration' }, { timeout: 8000 });
};
const title = () => document.querySelector('.dossier__title')?.textContent;
const finish = () => fireEvent.ended(document.querySelector('.narration audio')!);

it('offers the reading in the dossier header, and steps on at the end only if asked', async () => {
  const listen = await open(`/?t=${first.from}`);
  expect(document.querySelector<HTMLElement>('.dossier__head')).toContainElement(listen);
  expect(play).not.toHaveBeenCalled();

  fireEvent.click(listen);
  finish();
  expect(title()).toBe(first.title);

  fireEvent.click(screen.getByRole('button', { name: 'Auto-advance beat' }));
  fireEvent.click(listen);
  finish();
  await waitFor(() => expect(title()).toBe(second.title));
  // The next reading is there, and waits to be asked for.
  expect(screen.getByRole('button', { name: 'Listen to narration' })).toBeInTheDocument();
  expect(play).toHaveBeenCalledTimes(2);
}, 20_000);

it('does not step on over a card the reader has opened', async () => {
  const listen = await open(`/?t=${first.from}&card=bibliography`);
  fireEvent.click(screen.getByRole('button', { name: 'Auto-advance beat' }));
  fireEvent.click(listen);
  finish();
  expect(window.location.search).toContain('card=bibliography');
}, 20_000);

it('pauses the campaign clock, so the story does not leave the beat in mid-sentence', async () => {
  const listen = await open(`/?t=${first.from}`);
  fireEvent.click(screen.getByRole('button', { name: 'Play' }));
  expect(screen.getByRole('button', { name: 'Pause' })).toBeInTheDocument();
  fireEvent.click(listen);
  expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument();
}, 20_000);

it('answers Space and Enter itself, and leaves the campaign clock alone', async () => {
  await open(`/?t=${first.from}`);
  const button = (name: string) => screen.getByRole('button', { name });
  const scrubber = document.querySelector<HTMLInputElement>('.timeline input[type="range"]')!;
  const at = scrubber.value;
  // A browser clicks a button for these keys unless a keydown handler prevents
  // it. jsdom has no such default action, so this supplies it.
  const press = (name: string, key: string) => {
    const target = button(name);
    target.focus();
    if (fireEvent.keyDown(target, { key })) fireEvent.click(target);
    expect(button('Play')).toBeInTheDocument();
    expect(scrubber.value).toBe(at);
  };

  for (const key of [' ', 'Enter']) {
    play.mockClear();
    press('Listen to narration', key);
    expect(play).toHaveBeenCalledOnce();
    press('Pause narration', key);
    expect(button('Listen to narration')).toBeInTheDocument();

    const before = button('Auto-advance beat').getAttribute('aria-pressed');
    press('Auto-advance beat', key);
    expect(button('Auto-advance beat')).not.toHaveAttribute('aria-pressed', before);
  }
  expect(title()).toBe(first.title);
}, 20_000);

it('shows no player on a beat without a recording', async () => {
  await open(`/?t=${first.from}`);
  fireEvent.keyDown(document.body, { key: ']' });
  fireEvent.keyDown(document.body, { key: ']' });
  await waitFor(() => expect(title()).toBe(RUN[2]!.title));
  expect(screen.queryByRole('button', { name: 'Listen to narration' })).toBeNull();
}, 20_000);

it('holds a running tour on its step until the voice has finished', async () => {
  const at = () => new URLSearchParams(window.location.search).get('step');
  // The step stands still, so nothing but the dwell and the voice can move it on.
  expect([opening.playUntil, opening.card]).toEqual([undefined, undefined]);
  await open(`/?t=${first.from}`);
  fireEvent.click(screen.getByRole('button', { name: /^Play the story/ }));
  await waitFor(() => expect(at()).toBe(opening.id));
  const listen = screen.getByRole('button', { name: 'Listen to narration' });
  // The tour has its own Auto-advance, and one is enough.
  expect(screen.getAllByRole('button', { name: /Auto-advance/ })).toHaveLength(1);

  vi.useFakeTimers();
  fireEvent.click(listen);
  // Loading, speaking, buffering and speaking again are all one reading.
  const audio = document.querySelector('.narration audio')!;
  const held = () => {
    act(() => void vi.advanceTimersByTime(10 * 60_000));
    expect(at()).toBe(opening.id);
  };
  held();
  fireEvent.playing(audio);
  held();
  fireEvent.waiting(audio);
  held();
  fireEvent.playing(audio);
  held();
  finish();
  expect(at()).toBe(following.id);
}, 20_000);
