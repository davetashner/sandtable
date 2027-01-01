/**
 * Guided tour launch checks for 1917-russian-revolution in the real app over
 * the real pack (sand-vys.13): verifies OpeningSequence and the campaign header
 * launcher both start the tour and render its first step.
 */
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

const ERA = '1917-russian-revolution';

vi.mock('virtual:sandtable-pack', async () => {
  const { contentBundleJson, listPackIds, packEntityIds } = await import('./lib/pack-bundle.js');
  return {
    PACK_URLS: {},
    PACK_IDS: packEntityIds('content', listPackIds('content')),
    PACK_DEFAULT: ERA,
    PACK_INDEX: '',
    PACK_INLINE: JSON.parse(contentBundleJson('content', ERA)),
  };
});
// MapLibre needs WebGL, so the map is a handle that records where it was sent.
// Its style loads when a test says so, which is when the app hears `onReady`.
const moves = vi.hoisted(() => []);
const styleLoad = vi.hoisted(() => ({ fire: undefined }));
vi.mock('../src/engine/map/MapView.js', async () => {
  const { useImperativeHandle, useRef } = await import('react');
  const handle = {
    flyTo: (target) => moves.push({ center: target.center, zoom: target.zoom }),
    fitRegion: (region) => moves.push({ region }),
    getMap: () => null,
  };
  return {
    MapView: ({ ref, onReady }) => {
      useImperativeHandle(ref, () => handle, []);
      // The real map keeps the callback it was mounted with. Which commit that
      // was depends on when the lazy chunk arrived, so the newest is tried too.
      const mounted = useRef(onReady);
      styleLoad.fire = () => {
        mounted.current(handle);
        onReady(handle);
      };
      return null;
    },
  };
});

const { App } = await import('../src/App.tsx');
const { loadCardViews } = await import('../src/features/dossier/dossier-card-loader.js');
await loadCardViews();
const { resolveCard } = await import('../src/features/view/useCard.js');
const { seed } = await import('../src/packs/seed.js');

const params = () => new URLSearchParams(window.location.search);

describe('1917-russian-revolution guided tour', () => {
  const tour = seed.tours[0];

  it('launches from OpeningSequence', () => {
    expect(tour).toBeDefined();
    window.sessionStorage.clear();
    window.history.replaceState(null, '', `/?pack=${ERA}`);
    render(createElement(App));

    fireEvent.click(screen.getByRole('button', { name: /Play guided tour/ }));
    expect(params().get('tour')).toBe(tour.id);
    expect(params().get('step')).toBe(tour.steps[0].id);
    expect(
      screen.getByRole('region', { name: new RegExp(`Guided tour — ${tour.title}`) }),
    ).toBeInTheDocument();
  });

  it('launches from the campaign header', () => {
    expect(tour).toBeDefined();
    window.sessionStorage.setItem(`sandtable:opening-seen:${ERA}`, '1');
    window.history.replaceState(null, '', `/?pack=${ERA}&t=1917-03-07T00:00:00Z`);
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

  it.each([
    {
      path: 'OpeningSequence',
      seen: false,
      url: `/?pack=${ERA}`,
      button: () => /Play guided tour/,
    },
    {
      path: 'the campaign header',
      seen: true,
      url: `/?pack=${ERA}&t=1917-03-07T00:00:00Z`,
      button: () => new RegExp(`Play the story — ${tour.title}`),
    },
  ])(
    "keeps the first step's camera when the map is ready late, from $path",
    async ({ seen, url, button }) => {
      window.sessionStorage.clear();
      if (seen) window.sessionStorage.setItem(`sandtable:opening-seen:${ERA}`, '1');
      window.history.replaceState(null, '', url);
      moves.length = 0;
      styleLoad.fire = undefined;
      render(createElement(App));
      fireEvent.click(screen.getByRole('button', { name: button() }));
      const { camera } = tour.steps[0];
      await waitFor(() => expect(moves.at(-1)).toEqual(camera), { timeout: 8000 });

      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        styleLoad.fire();
      });
      expect(moves.at(-1)).toEqual(camera);
    },
    10000,
  );

  it("leaves the map on each step's own camera, not on the region fit of its zoom-in", async () => {
    window.sessionStorage.setItem(`sandtable:opening-seen:${ERA}`, '1');
    window.history.replaceState(null, '', `/?pack=${ERA}&t=1917-03-07T00:00:00Z`);
    moves.length = 0;
    render(createElement(App));
    fireEvent.click(
      screen.getByRole('button', { name: new RegExp(`Play the story — ${tour.title}`) }),
    );
    for (const [i, step] of tour.steps.entries()) {
      if (i > 0) fireEvent.click(screen.getByRole('button', { name: /^Next/ }));
      expect(params().get('step')).toBe(step.id);
      await waitFor(() => expect(moves.at(-1), step.id).toEqual(step.camera), { timeout: 8000 });
    }
  }, 20000);

  it('renders every authored card in the 1917 guided tour inside the dossier', () => {
    const stepsWithCards = tour.steps.filter((s) => s.card);
    expect(stepsWithCards.map((s) => s.id)).toContain('smolny-takes-garrison');

    window.sessionStorage.setItem(`sandtable:opening-seen:${ERA}`, '1');
    window.history.replaceState(null, '', `/?pack=${ERA}&t=1917-03-07T00:00:00Z`);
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

  it('keeps auto-advance active after a 180 ms delayed frame on bread-queues, while manual scrubbing pauses the tour', () => {
    const step = tour.steps.find((s) => s.id === 'bread-queues');
    const nextStep = tour.steps[1];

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
      window.sessionStorage.setItem(`sandtable:opening-seen:${ERA}`, '1');
      window.history.replaceState(null, '', `/?pack=${ERA}&t=1917-03-07T00:00:00Z`);
      const view = render(createElement(App));
      fireEvent.click(
        screen.getByRole('button', { name: new RegExp(`Play the story — ${tour.title}`) }),
      );
      expect(params().get('step')).toBe('bread-queues');

      // Continue past the card reveal so playback begins.
      fireEvent.click(screen.getByRole('button', { name: /Continue past a card to read/ }));

      // Advance to 10 minutes before playUntil (112h span at 8 h/s = 14 s),
      // then deliver one delayed 180 ms frame (1.44 h at 8 h/s > 1 h tolerance).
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
      window.sessionStorage.setItem(`sandtable:opening-seen:${ERA}`, '1');
      window.history.replaceState(null, '', `/?pack=${ERA}&t=1917-03-07T00:00:00Z`);
      render(createElement(App));
      fireEvent.click(
        screen.getByRole('button', { name: new RegExp(`Play the story — ${tour.title}`) }),
      );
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
      expect(params().get('step')).toBe('bread-queues');
    } finally {
      perfSpy.mockRestore();
      rafSpy.mockRestore();
      cafSpy.mockRestore();
      vi.useRealTimers();
    }
  });
});
