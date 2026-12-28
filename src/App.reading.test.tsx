/**
 * Reading a campaign straight through (sand-vys.4): the beat stepper and its
 * keys, the timeline's chapter bands, and the way back through linked cards.
 */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./engine/map/MapView.js', () => ({
  MapView: ({ label }: { label?: string }) => <div role="region" aria-label={label ?? 'Map'} />,
}));

const { App } = await import('./App.tsx');
const { loadCardViews } = await import('./features/dossier/dossier-card-loader.js');
// Fetched when idle in the app; here already, so a card opens in the render that asks.
await loadCardViews();
const { seed } = await import('./packs/seed.js');

const open = (search: string) => {
  window.history.replaceState(null, '', search);
  return render(<App />);
};
const press = (key: string, target: Element = document.body, init = {}) =>
  fireEvent.keyDown(target, { key, ...init });
const beats = () => screen.getByRole('navigation', { name: 'Beats' });
const bands = () => screen.getByRole('group', { name: /^Chapters/ });
const title = () => document.querySelector('.dossier__title')?.textContent;
const search = () => window.location.search;

const RUN = seed.beats.filter((b) => !b.focus && (!b.branch || b.branch === '1914:historical'));

beforeEach(() => window.sessionStorage.clear());

describe('stepping through the beats', () => {
  it('walks the campaign from the first beat to the last and back', () => {
    open('/?t=1914-08-02T00:00:00Z');
    const seen = [title()];
    for (let i = 1; i < RUN.length; i++) {
      fireEvent.click(within(beats()).getByRole('button', { name: /^Next: / }));
      expect(beats()).toHaveTextContent(`Beat ${i + 1} of ${RUN.length}`);
      seen.push(title());
    }
    expect(seen).toEqual(RUN.map((b) => b.title));
    expect(within(beats()).getByRole('button', { name: 'Next' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    fireEvent.click(within(beats()).getByRole('button', { name: /^Previous: / }));
    expect(title()).toBe(RUN.at(-2)!.title);
  }, 20_000);

  it('steps inside a zoom-in, on its own run of beats', () => {
    open('/?focus=1914:marne');
    const inside = seed.beats.filter((b) => b.focus === '1914:marne');
    expect(beats()).toHaveTextContent(`Beat 1 of ${inside.length}`);
    press(']');
    expect(title()).toBe(inside[1]!.title);
    expect(search()).toContain('focus=1914:marne');
  });

  it('answers to [ and ] wherever the focus is, but not where they are typed', () => {
    open('/?t=1914-08-02T00:00:00Z');
    const slider = screen.getByRole('slider', { name: /^Time — / });
    press(']');
    press(']', slider);
    press(']', within(bands()).getAllByRole('button')[0]);
    expect(beats()).toHaveTextContent('Beat 4 of');
    press('[');
    expect(beats()).toHaveTextContent('Beat 3 of');

    press(']', screen.getByRole('combobox', { name: 'Playback speed' }));
    press(']', document.body, { metaKey: true });
    press(']', document.body, { ctrlKey: true });
    expect(beats()).toHaveTextContent('Beat 3 of');
    // AltGr+9 on a German keyboard, as Windows reports it.
    press(']', document.body, { ctrlKey: true, altKey: true });
    expect(beats()).toHaveTextContent('Beat 4 of');
  });

  it('puts an open card away, so the beat it goes to is the one on screen', () => {
    open('/?t=1914-08-10T00:00:00Z&card=bibliography');
    expect(screen.queryByRole('navigation', { name: 'Beats' })).toBeNull();
    press(']');
    expect(search()).not.toContain('card=');
    expect(beats()).toBeInTheDocument();
  });

  it('leaves the clock alone behind the premise', () => {
    open('/');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    const before = title();
    press(']');
    expect(title()).toBe(before);
  });
});

describe('the chapter bands', () => {
  it('goes to the start of every beat, each named with its dates', () => {
    open('/?t=1914-09-01T00:00:00Z&card=bibliography');
    for (const b of RUN) {
      const name = `Go to ${b.title} — ${b.dateLabel}`;
      const band = within(bands()).getByRole('button', { name });
      expect(band).toHaveAttribute('title', `${b.title} — ${b.dateLabel}`);
      fireEvent.click(band);
      expect(title()).toBe(b.title);
      expect(band).toHaveAttribute('aria-current', 'step');
      expect(new URLSearchParams(search()).get('t')).toBe(b.from.replace('.000Z', 'Z'));
    }
    expect(search()).not.toContain('card=');
  }, 20_000);
});

describe('the way back through linked cards', () => {
  // Three cards deep by links alone: a face in the cast, the army that commander
  // led, and a work its sources cite.
  const kluck = seed.people.find((p) => p.name === 'Alexander von Kluck')!;
  const army = seed.formations.find((f) => f.commander === kluck.id)!;
  const heading = (name: string) => screen.getByRole('heading', { level: 2, name });
  const goThreeDeep = () => {
    open('/?t=1914-08-24T12:00:00Z');
    fireEvent.click(screen.getByRole('button', { name: /^Alexander von Kluck — / }));
    expect(screen.getByRole('button', { name: '← Back to the narrative' })).toBeInTheDocument();
    const card = () => document.querySelector<HTMLElement>('.dossier .card')!;
    fireEvent.click(within(card()).getAllByRole('button', { name: army.name })[0]!);
    expect(heading(army.name)).toBeInTheDocument();
    const work = document.querySelector<HTMLElement>('.card__sources [data-entity^="source:"]')!;
    fireEvent.click(work);
    expect(search()).toContain('card=source:');
  };

  it('steps back a card at a time to the story, keeping the keyboard in the card', () => {
    goThreeDeep();
    fireEvent.click(screen.getByRole('button', { name: `← Back to ${army.name}` }));
    expect(heading(army.name)).toBeInTheDocument();
    const back = screen.getByRole('button', { name: '← Back to Alexander von Kluck' });
    expect(back).toHaveFocus();
    fireEvent.click(back);
    expect(heading('Alexander von Kluck')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '← Back to the narrative' }));
    expect(search()).not.toContain('card=');
  });

  it('returns to the story from any depth, and forgets the way it came', () => {
    goThreeDeep();
    fireEvent.click(screen.getByRole('button', { name: 'Return to story' }));
    expect(search()).not.toContain('card=');
    fireEvent.click(screen.getByRole('button', { name: /^Alexander von Kluck — / }));
    expect(screen.getByRole('button', { name: '← Back to the narrative' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Return to story' })).toBeNull();
  });
});
