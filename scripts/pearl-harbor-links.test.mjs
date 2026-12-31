/**
 * The links in the 1941 narrative, clicked in the real app over the real pack.
 *
 * Vitest inlines the seed era, whose ids are prefixed with a bare year, so the
 * tests in `src/` never render an id like `1941-pearl-harbor:oahu`. This file
 * swaps the inlined bundle for the 1941 one. It is under `scripts/` because the
 * bundle builder reads the filesystem and `src/` is compiled without Node types.
 */
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';

const ERA = '1941-pearl-harbor';

vi.mock('virtual:sandtable-pack', async () => {
  const { contentBundleJson, listPackIds, packEntityIds } = await import('./lib/pack-bundle.js');
  return {
    PACK_URLS: {},
    PACK_IDS: packEntityIds('content', listPackIds('content')),
    PACK_DEFAULT: '1941-pearl-harbor',
    PACK_INDEX: '',
    PACK_INLINE: JSON.parse(contentBundleJson('content', '1941-pearl-harbor')),
  };
});
// MapLibre needs WebGL; the map surface has its own tests.
vi.mock('../src/engine/map/MapView.js', () => ({ MapView: () => null }));

const { App } = await import('../src/App.tsx');
const { loadCardViews } = await import('../src/features/dossier/dossier-card-loader.js');
await loadCardViews();
const { seed } = await import('../src/packs/seed.js');
const { Prose } = await import('../src/ui/Prose.js');

const params = () => new URLSearchParams(window.location.search);

/** Open the app in the middle of a beat, at the level the beat belongs to. */
function openBeat(slug) {
  const beat = seed.beats.find((b) => b.id === `${ERA}:${slug}`);
  const middle = new Date((Date.parse(beat.from) + Date.parse(beat.to)) / 2).toISOString();
  const focus = beat.focus ? `&focus=${beat.focus}` : '';
  window.history.replaceState(null, '', `/?pack=${ERA}&t=${middle}${focus}`);
  render(createElement(App));
  const dossier = within(screen.getByRole('complementary', { name: 'Dossier' }));
  expect(dossier.getByRole('heading', { level: 2, name: beat.title })).toBeInTheDocument();
  return dossier;
}

const linkTo = (dossier, id) =>
  dossier.getAllByRole('link').find((a) => a.getAttribute('data-entity') === id);

beforeEach(() => {
  // The premise dialog makes the app behind it inert.
  window.sessionStorage.setItem(`sandtable:opening-seen:${ERA}`, '1');
});

describe('links in the 1941 narrative', () => {
  it('gives every link in every beat a destination', () => {
    let eraLinks = 0;
    for (const beat of seed.beats) {
      const { container, unmount } = render(createElement(Prose, null, beat.body));
      for (const a of container.querySelectorAll('a')) {
        expect(a.getAttribute('href'), `${beat.id}: ${a.textContent}`).toBeTruthy();
        if (a.getAttribute('data-entity')?.startsWith(`${ERA}:`)) eraLinks += 1;
      }
      unmount();
    }
    expect(eraLinks).toBeGreaterThan(0);
  });

  it.each([
    ['beat-the-attack-on-pearl-harbor', 'oahu'],
    ['beat-war-across-the-pacific', 'the-other-openings'],
  ])('enters a zoom-in from %s', (beat, battle) => {
    const id = `${ERA}:${battle}`;
    const link = linkTo(openBeat(beat), id);
    const target = new URLSearchParams(link.getAttribute('href'));
    expect(target.get('focus')).toBe(id);
    expect(target.has('card')).toBe(false);

    fireEvent.click(link, { button: 0 });
    expect(params().get('focus')).toBe(id);
    expect(params().has('card')).toBe(false);
    expect(screen.getByRole('navigation', { name: 'Focus' })).toHaveTextContent(
      seed.battles.find((b) => b.id === id).title,
    );
  });

  it('opens the historiography card from the narrative', () => {
    const id = `${ERA}:historiography-the-third-wave`;
    const dossier = openBeat('beat-nagumo-turns-north');
    const link = linkTo(dossier, id);
    expect(new URLSearchParams(link.getAttribute('href')).get('card')).toBe(id);

    fireEvent.click(link, { button: 0 });
    expect(params().get('card')).toBe(id);
    expect(params().has('focus')).toBe(false);
    expect(
      dossier.getByRole('heading', { name: seed.historiography.find((h) => h.id === id).title }),
    ).toBeInTheDocument();
  });

  const DECISION = seed.decisions[0];
  /** Open the campaign five minutes short of Nagumo's decision. */
  function openBeforeDecision() {
    const t = new Date(Date.parse(DECISION.at) - 5 * 60_000).toISOString();
    window.history.replaceState(null, '', `/?pack=${ERA}&t=${t}`);
    render(createElement(App));
    return within(screen.getByRole('complementary', { name: 'Dossier' }));
  }
  const play = () => fireEvent.click(screen.getByRole('button', { name: 'Play' }));

  it.each([undefined, 'place:pearl-harbor', 'place:wake-island', 'place:clark-field'])(
    'still stops playback at the decision after a click on %s',
    async (place) => {
      const dossier = openBeforeDecision();
      if (place) {
        fireEvent.click(linkTo(dossier, place), { button: 0 });
        expect(params().has('card')).toBe(false);
      }
      play();
      expect(
        await dossier.findByRole('heading', { name: DECISION.title }, { timeout: 4000 }),
      ).toBeInTheDocument();
      expect(params().get('card')).toBe(DECISION.id);
      expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument();
    },
  );

  it('leaves a card the reader is reading in place when playback passes the decision', async () => {
    const id = `${ERA}:historiography-the-third-wave`;
    fireEvent.click(linkTo(openBeforeDecision(), id), { button: 0 });
    play();
    await vi.waitFor(
      () => expect(Date.parse(params().get('t'))).toBeGreaterThan(Date.parse(DECISION.at)),
      { timeout: 4000 },
    );
    expect(params().get('card')).toBe(id);
  });
});
