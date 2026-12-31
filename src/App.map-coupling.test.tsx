/**
 * The dossier and the map as one thing (sand-vys.5): what is pointed at or open
 * in one is ringed on the other, a step through the story moves the camera, and
 * a tour has the dossier to itself.
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MapSurfaceProps } from './ui/MapSurface.js';

let map: MapSurfaceProps;
vi.mock('./ui/MapSurface.js', () => ({
  default: (props: MapSurfaceProps) => {
    map = props;
    return <div data-testid="map" />;
  },
}));

const { App } = await import('./App.tsx');
const { loadCardViews } = await import('./features/dossier/dossier-card-loader.js');
// Fetched when idle in the app; here already, so a card opens in the render that asks.
await loadCardViews();
const { seed } = await import('./packs/seed.js');

const open = async (search: string) => {
  window.history.replaceState(null, '', search);
  const view = render(<App />);
  await screen.findByTestId('map', {}, { timeout: 8000 });
  return view;
};
const search = () => window.location.search;
const dossier = () => screen.getByRole('complementary', { name: 'Dossier' });
const inDossier = (id: string) => dossier().querySelector<HTMLElement>(`[data-entity="${id}"]`)!;
const TOUR = '/?tour=1914:tour-the-campaign&step=';

beforeEach(() => window.sessionStorage.clear());

describe('the highlight', () => {
  const KLUCK = 'person:kluck-alexander-von';

  it('follows the pointer and the keyboard over a name in the dossier', async () => {
    await open('/?t=1914-08-24T12:00:00Z');
    expect(map.highlightedEntityId).toBeUndefined();
    const face = inDossier(KLUCK);
    fireEvent.pointerOver(face.firstElementChild ?? face);
    expect(map.highlightedEntityId).toBe(KLUCK);
    fireEvent.pointerOver(dossier().querySelector('.dossier__title')!);
    expect(map.highlightedEntityId).toBeUndefined();

    fireEvent.focus(face);
    expect(map.highlightedEntityId).toBe(KLUCK);
    fireEvent.blur(face);
    expect(map.highlightedEntityId).toBeUndefined();
  });

  it('stays on the open card, and comes back to it after a look elsewhere', async () => {
    await open('/?t=1914-08-24T12:00:00Z&card=1914:army-de-1');
    expect(map.highlightedEntityId).toBe('1914:army-de-1');
    const other = dossier().querySelector<HTMLElement>('[data-entity^="person:"]')!;
    fireEvent.pointerOver(other);
    expect(map.highlightedEntityId).toBe(other.dataset['entity']);
    // A work in the sources is nowhere on the map, so it takes nothing away.
    fireEvent.pointerOver(dossier().querySelector('[data-entity^="source:"]')!);
    expect(map.highlightedEntityId).toBe('1914:army-de-1');
  });

  it('is the same highlight when it is a token on the map that is clicked', async () => {
    await open('/?t=1914-08-24T12:00:00Z');
    act(() => map.onSelectFormation!('1914:army-de-1'));
    expect(search()).toContain('card=1914:army-de-1');
    expect(map.highlightedEntityId).toBe('1914:army-de-1');
    fireEvent.click(screen.getByRole('button', { name: '← Back to the narrative' }));
    expect(map.highlightedEntityId).toBeUndefined();
  });

  it('knows where a battle is, which has no token of its own', async () => {
    await open('/?t=1914-08-24T12:00:00Z');
    const chip = dossier().querySelector<HTMLElement>('.card__chip[data-kind="battle"]')!;
    fireEvent.pointerOver(chip);
    expect(map.highlightedEntityId).toBe(chip.dataset['entity']);
    expect(map.highlightedAt).toHaveLength(2);
  });
});

describe('the spotlight (sand-4ft.3)', () => {
  it('is given what the beat on screen links to, and nothing from under a tour', async () => {
    const view = await open('/?t=1914-08-24T12:00:00Z');
    const beat = seed.beats.find((b) => b.links === map.beatLinks);
    expect(beat?.title).toBe(dossier().querySelector('.dossier__title')!.textContent);
    view.unmount();
    await open(`${TOUR}two-corps-east`);
    expect(map.beatLinks).toBeUndefined();
  });

  it('is given what a battle is about', async () => {
    await open('/?t=1914-08-24T12:00:00Z&card=1914:marne');
    const marne = seed.battles.find((b) => b.id === '1914:marne')!;
    expect(map.highlightedLinks).toBe(marne.links);
  });
});

describe('framing the story', () => {
  const RUN = seed.beats.filter((b) => !b.focus && (!b.branch || b.branch === '1914:historical'));

  it('moves the map for a step and for a chapter band, and not for a scrub', async () => {
    await open('/?t=1914-08-10T00:00:00Z');
    fireEvent.change(screen.getByRole('slider', { name: /^Time — / }), {
      target: { value: String(Date.UTC(1914, 8, 6)) },
    });
    expect(map.frame).toBeUndefined();

    fireEvent.click(screen.getByRole('button', { name: /^Previous: / }));
    const stepped = map.frame!;
    expect(stepped).toHaveProperty('region');

    const bands = within(screen.getByRole('group', { name: /^Chapters/ })).getAllByRole('button');
    fireEvent.click(bands[1]!);
    expect(map.frame!.key).not.toBe(stepped.key);
    expect(map.frame!.key).toContain(RUN[1]!.id);
  });

  it('leaves the map alone once the reader has moved it, until it is given back', async () => {
    await open('/?t=1914-08-10T00:00:00Z');
    const follow = screen.getByRole('button', { name: 'Follow the story' });
    expect(follow).toHaveAttribute('aria-pressed', 'true');
    act(() => map.onUserMove!());
    expect(follow).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(screen.getByRole('button', { name: /^Next: / }));
    expect(map.frame).toBeUndefined();

    fireEvent.click(follow);
    expect(follow).toHaveAttribute('aria-pressed', 'true');
    expect(map.frame).toBeDefined();
  });

  it('frames and highlights a place link without writing ?card= into the URL', async () => {
    await open('/?t=1914-08-03T12:00:00Z');
    // Even after the reader releases automatic following, clicking a place link still frames it.
    act(() => map.onUserMove!());
    const placeLink = dossier().querySelector<HTMLAnchorElement>('a[data-entity="place:liege"]')!;
    expect(placeLink.getAttribute('data-kind')).toBe('place');
    expect(placeLink.getAttribute('href')).not.toContain('card=');

    fireEvent.click(placeLink, { button: 0 });
    expect(new URLSearchParams(search()).has('card')).toBe(false);
    expect(map.highlightedEntityId).toBe('place:liege');
    const firstFrame = map.frame!;
    expect(firstFrame.key).toContain('place:liege');
    expect(firstFrame).toHaveProperty('region');

    // Clicking the same place again generates a fresh frame request.
    fireEvent.click(placeLink, { button: 0 });
    expect(map.frame!.key).not.toBe(firstFrame.key);

    // Stepping to the next beat clears the pinned place highlight.
    fireEvent.click(screen.getByRole('button', { name: /^Next: / }));
    expect(map.highlightedEntityId).toBeUndefined();
  });

  it('keeps an open card intact when clicking a place link inside it, and clears the pin on close', async () => {
    await open('/?t=1914-08-10T00:00:00Z&card=1914:tech-tank-armour');
    const amiens = dossier().querySelector<HTMLAnchorElement>('a[data-entity="place:amiens"]')!;
    fireEvent.click(amiens, { button: 0 });
    expect(new URLSearchParams(search()).get('card')).toBe('1914:tech-tank-armour');
    expect(map.highlightedEntityId).toBe('place:amiens');
    expect(map.frame!.key).toContain('place:amiens');

    fireEvent.click(screen.getByRole('button', { name: '← Back to the narrative' }));
    expect(new URLSearchParams(search()).has('card')).toBe(false);
    expect(map.highlightedEntityId).toBeUndefined();
  });

  it('frames and rings a place when clicking its related chip on an open card', async () => {
    await open('/?t=1914-08-10T00:00:00Z&card=1914:tech-heavy-siege-artillery');
    const chip = dossier().querySelector<HTMLButtonElement>(
      'button.card__chip[data-entity="place:liege"]',
    )!;
    expect(chip).not.toBeDisabled();
    expect(chip.getAttribute('data-kind')).toBe('place');

    fireEvent.click(chip);
    expect(new URLSearchParams(search()).get('card')).toBe('1914:tech-heavy-siege-artillery');
    expect(map.highlightedEntityId).toBe('place:liege');
    expect(map.frame!.key).toContain('place:liege');
  });

  it('lowers a full-height phone sheet to peek when clicking a place link so the map is visible', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({
      media: q,
      matches: q.includes('max-width'),
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    try {
      await open('/?t=1914-08-03T12:00:00Z');
      const sheet = screen.getByRole('region', { name: 'Dossier sheet' });
      const handle = screen.getByRole('button', { name: /^Dossier:/ });
      fireEvent.keyDown(handle, { key: 'ArrowUp' });
      fireEvent.keyDown(handle, { key: 'ArrowUp' });
      expect(sheet).toHaveAttribute('data-detent', 'full');

      const placeLink = dossier().querySelector<HTMLAnchorElement>('a[data-entity="place:liege"]')!;
      fireEvent.click(placeLink, { button: 0 });
      expect(sheet).toHaveAttribute('data-detent', 'peek');
      expect(map.highlightedEntityId).toBe('place:liege');
      expect(map.frame!.key).toContain('place:liege');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('lowers a half-height phone sheet to peek when tapping a place chip on an open card', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({
      media: q,
      matches: q.includes('max-width'),
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    try {
      await open('/?t=1914-08-10T00:00:00Z&card=1914:tech-heavy-siege-artillery');
      const sheet = screen.getByRole('region', { name: 'Dossier sheet' });
      expect(sheet).toHaveAttribute('data-detent', 'half');

      const chip = dossier().querySelector<HTMLButtonElement>(
        'button.card__chip[data-entity="place:liege"]',
      )!;
      fireEvent.click(chip);
      expect(sheet).toHaveAttribute('data-detent', 'peek');
      expect(new URLSearchParams(search()).get('card')).toBe('1914:tech-heavy-siege-artillery');
      expect(map.highlightedEntityId).toBe('place:liege');
      expect(map.frame!.key).toContain('place:liege');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('seeks the clock, closes the card, and highlights on the map when clicking an event link in prose', async () => {
    await open('/?t=1914-08-10T00:00:00Z&card=1914:historiography-lanrezac-removal');
    const evLink = dossier().querySelector<HTMLAnchorElement>(
      'a[data-entity="1914:event-lanrezac-relieved"]',
    )!;
    expect(evLink.getAttribute('data-kind')).toBe('event');
    const hrefParams = new URLSearchParams(evLink.getAttribute('href')!);
    expect(hrefParams.get('t')).toBe('1914-09-03T17:00:00Z');
    expect(hrefParams.has('card')).toBe(false);

    fireEvent.click(evLink, { button: 0 });
    const params = new URLSearchParams(search());
    expect(params.has('card')).toBe(false);
    expect(params.get('t')).toBe('1914-09-03T17:00:00Z');
    expect(map.highlightedEntityId).toBe('1914:event-lanrezac-relieved');
    expect(map.highlightedAt).toHaveLength(2);
    expect(map.frame!.key).toContain('1914:event-lanrezac-relieved');
  });

  it('enters a battle zoom-in and seeks its clock when clicking a battle sub-event link in prose', async () => {
    await open('/?t=1914-08-10T00:00:00Z&card=1914:historiography-langemarck-myth');
    const evLink = dossier().querySelector<HTMLAnchorElement>(
      'a[data-entity="1914:ypres-event-langemarck"]',
    )!;
    expect(evLink.getAttribute('data-kind')).toBe('event');
    const hrefParams = new URLSearchParams(evLink.getAttribute('href')!);
    expect(hrefParams.get('focus')).toBe('1914:ypres');
    expect(hrefParams.has('card')).toBe(false);

    fireEvent.click(evLink, { button: 0 });
    await waitFor(() => expect(new URLSearchParams(search()).get('focus')).toBe('1914:ypres'));
    const params = new URLSearchParams(search());
    expect(params.has('card')).toBe(false);
    expect(params.get('t')).toBe('1914-10-21T00:00:00Z');
    expect(map.highlightedEntityId).toBe('1914:ypres-event-langemarck');
    expect(map.highlightedAt).toHaveLength(2);
  });
});

describe('a tour in the dossier', () => {
  it('is the only narrator, with the step’s card in its own column', async () => {
    await open(`${TOUR}two-corps-east`);
    expect(screen.getAllByRole('region', { name: /^Guided tour/ })).toHaveLength(1);
    const tour = within(dossier()).getByRole('region', { name: /^Guided tour/ });
    expect(
      within(tour).getByRole('heading', { name: /Two corps for East Prussia\?/ }),
    ).toBeVisible();
    expect(document.querySelector('.surface--map .tour')).toBeNull();
    expect(document.querySelector('.dossier__beat')).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Beats' })).toBeNull();
    // The tour has the camera, so there is nothing to follow.
    expect(screen.queryByRole('button', { name: 'Follow the story' })).toBeNull();
  });

  it('hands the dossier back when it is left, or when a chapter is chosen instead', async () => {
    await open(`${TOUR}the-other-story`);
    expect(document.querySelector('.dossier__beat')).toBeNull();
    const bands = within(screen.getByRole('group', { name: /^Chapters/ })).getAllByRole('button');
    fireEvent.click(bands[0]!);
    await waitFor(() => expect(search()).not.toContain('tour='));
    expect(document.querySelector('.dossier__beat')).not.toBeNull();
    expect(screen.queryByRole('region', { name: /^Guided tour/ })).toBeNull();
  });

  it('puts the step title and Continue in the lowered sheet on a phone', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({
      media: q,
      matches: q.includes('max-width'),
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    try {
      await open(`${TOUR}a-bet-about-time`);
      const sheet = screen.getByRole('region', { name: 'Dossier sheet' });
      expect(sheet).toHaveAttribute('data-detent', 'peek');
      expect(sheet).toHaveAttribute('data-peek', 'tall');
      const head = sheet.querySelector('.tour__head')!;
      expect(head).toHaveTextContent('A plan is a bet about time');
      expect(head).toContainElement(screen.getByRole('button', { name: /^Continue/ }));
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
