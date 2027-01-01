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
import { act, fireEvent, render, screen, within } from '@testing-library/react';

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
const { resolveCard } = await import('../src/features/view/useCard.js');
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

  it('launches the guided tour from OpeningSequence and from the campaign header', () => {
    const tour = seed.tours[0];
    expect(tour).toBeDefined();

    window.sessionStorage.clear();
    window.history.replaceState(null, '', `/?pack=${ERA}`);
    const first = render(createElement(App));
    fireEvent.click(screen.getByRole('button', { name: /Play guided tour/ }));
    expect(params().get('tour')).toBe(tour.id);
    expect(params().get('step')).toBe(tour.steps[0].id);
    expect(
      screen.getByRole('region', { name: new RegExp(`Guided tour — ${tour.title}`) }),
    ).toBeInTheDocument();
    first.unmount();

    window.sessionStorage.setItem(`sandtable:opening-seen:${ERA}`, '1');
    window.history.replaceState(null, '', `/?pack=${ERA}&t=1941-11-25T12:00:00Z`);
    render(createElement(App));
    fireEvent.click(
      screen.getByRole('button', { name: new RegExp(`Play the story — ${tour.title}`) }),
    );
    expect(params().get('tour')).toBe(tour.id);
    expect(params().get('step')).toBe(tour.steps[0].id);
    expect(
      screen.getByRole('region', { name: new RegExp(`Guided tour — ${tour.title}`) }),
    ).toBeInTheDocument();
  });

  it('renders every authored card in the 1941 guided tour inside the dossier', () => {
    const tour = seed.tours[0];
    const stepsWithCards = tour.steps.filter((s) => s.card);
    expect(stepsWithCards.map((s) => s.id)).toContain('battleship-row');

    window.history.replaceState(null, '', `/?pack=${ERA}&t=1941-11-25T12:00:00Z`);
    render(createElement(App));
    fireEvent.click(
      screen.getByRole('button', { name: new RegExp(`Play the story — ${tour.title}`) }),
    );

    for (const [i, step] of tour.steps.entries()) {
      if (i > 0) fireEvent.click(screen.getByRole('button', { name: /^Next/ }));
      expect(params().get('step')).toBe(step.id);
      if (!step.card) continue;

      const resolved = resolveCard(step.card);
      expect(resolved, `${step.id} card ${step.card} resolves`).toBeDefined();
      const dossier = screen.getByRole('complementary', { name: 'Dossier' });
      const cardEl = dossier.querySelector('.tour__card .card');
      expect(cardEl, `${step.id} renders .tour__card .card`).not.toBeNull();
      const heading = cardEl.querySelector('.card__title');
      expect(heading?.textContent?.trim(), `${step.id} card title`).toBeTruthy();
      if (resolved.kind !== 'causal' && resolved.kind !== 'bibliography') {
        expect(heading?.textContent, `${step.id} card title`).toContain(resolved.card.title);
      }
    }
  });

  it('keeps auto-advance active after a 180 ms delayed frame on north-pacific-silence, while manual scrubbing pauses the tour', () => {
    const tour = seed.tours[0];
    const step = tour.steps.find((s) => s.id === 'north-pacific-silence');
    const stepIndex = tour.steps.indexOf(step);
    const nextStep = tour.steps[stepIndex + 1];

    vi.useFakeTimers();
    let wall = 0;
    let rafQueue = [];
    const perfSpy = vi.spyOn(performance, 'now').mockImplementation(() => wall);
    const rafSpy = vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((cb) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    const cafSpy = vi.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation(() => {
      rafQueue = [];
    });
    const flushFrame = (ms) => {
      wall += ms;
      const cbs = rafQueue;
      rafQueue = [];
      for (const cb of cbs) cb(wall);
    };

    try {
      window.history.replaceState(null, '', `/?pack=${ERA}&t=1941-11-25T12:00:00Z`);
      const view = render(createElement(App));
      fireEvent.click(
        screen.getByRole('button', { name: new RegExp(`Play the story — ${tour.title}`) }),
      );
      for (let i = 0; i < stepIndex; i += 1) {
        fireEvent.click(screen.getByRole('button', { name: /^Next/ }));
      }
      expect(params().get('step')).toBe('north-pacific-silence');

      // Continue past the card reveal so playback begins.
      fireEvent.click(screen.getByRole('button', { name: /Continue past a card to read/ }));

      // Advance to 10 minutes before playUntil (238h span at 12 h/s ≈ 19.833 s),
      // then deliver one delayed 180 ms frame (2.16 h at 12 h/s > 1 h tolerance).
      const spanMs = Date.parse(step.playUntil) - Date.parse(step.at);
      const nearEndMs = Math.floor(((spanMs - 10 * 60_000) / step.speed) * 1000);
      act(() => flushFrame(nearEndMs));
      act(() => flushFrame(180));

      expect(params().get('t')).toBe(step.playUntil);
      expect(screen.getByText(/End of the step — going on shortly/)).toBeInTheDocument();

      // After the step's hold dwell, auto-advance moves to the next step.
      act(() => {
        vi.advanceTimersByTime(step.hold * 1000 + 50);
      });
      expect(params().get('step')).toBe(nextStep.id);
      view.unmount();

      // Contrast: scrubbing the timeline 2 hours past playUntil pauses the tour
      // and leaves the clock where the viewer scrubbed.
      wall = 0;
      rafQueue = [];
      window.history.replaceState(null, '', `/?pack=${ERA}&t=1941-11-25T12:00:00Z`);
      render(createElement(App));
      fireEvent.click(
        screen.getByRole('button', { name: new RegExp(`Play the story — ${tour.title}`) }),
      );
      for (let i = 0; i < stepIndex; i += 1) {
        fireEvent.click(screen.getByRole('button', { name: /^Next/ }));
      }
      fireEvent.click(screen.getByRole('button', { name: /Continue past a card to read/ }));
      act(() => flushFrame(1000));

      const scrubbed = Date.parse(step.playUntil) + 2 * 60 * 60 * 1000;
      const slider = screen.getByRole('slider', { name: /^Time/ });
      fireEvent.change(slider, { target: { value: String(scrubbed) } });

      expect(Date.parse(params().get('t'))).toBe(scrubbed);
      expect(screen.getByRole('button', { name: 'Resume the tour' })).toBeInTheDocument();
      act(() => {
        vi.advanceTimersByTime(step.hold * 1000 + 50);
      });
      expect(params().get('step')).toBe('north-pacific-silence');
    } finally {
      perfSpy.mockRestore();
      rafSpy.mockRestore();
      cafSpy.mockRestore();
      vi.useRealTimers();
    }
  });
});
