import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, act } from '@testing-library/react';
import { ClockProvider } from '../engine/ClockContext.js';
import { NarrationContext, createNarrationChannel } from '../engine/narration-context.js';
import type { ScoreEntry } from '../packs/schema/index.js';
import { ScorePlayer } from './ScorePlayer.js';

const START = Date.UTC(1914, 7, 2);
const END = Date.UTC(1914, 10, 25);

const WHY = 'The score stops here: a reason only the pack could know.';

// The first cue in the real index, so cueById resolves.
const score: ScoreEntry[] = [
  { from: '1914-08-04T00:00:00Z', to: '1914-08-16T00:00:00Z', cue: 'cue:iron-and-rails' },
  { from: '1914-08-22T00:00:00Z', to: '1914-08-23T00:00:00Z', silence: true, note: WHY },
  { from: '1914-08-24T00:00:00Z', to: '1914-08-25T00:00:00Z', silence: true },
];

function setup(t: string) {
  window.history.replaceState(null, '', `/?t=${t}`);
  return render(
    <ClockProvider range={{ start: START, end: END }} initialNow={Date.parse(t)}>
      <ScorePlayer score={score} />
    </ClockProvider>,
  );
}

/**
 * This jsdom setup has no localStorage, which is itself worth knowing: the
 * component treats storage as optional and stays silent rather than throwing.
 * The tests need it, so they supply a minimal one.
 */
function stubStorage() {
  const map = new Map<string, string>();
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, String(v)),
      removeItem: (k: string) => void map.delete(k),
      clear: () => map.clear(),
      key: () => null,
      length: 0,
    },
  });
}

describe('<ScorePlayer>', () => {
  beforeEach(() => {
    stubStorage();
    // jsdom has no media stack; the component must survive that.
    // jsdom implements no media stack; the component must survive that, and
    // the "Not implemented" notice it logs is the proof that it does.
  });

  it('is off by default — a history site does not start playing unasked', () => {
    setup('1914-08-10T00:00:00Z');
    const btn = screen.getByRole('button', { name: /background score/i });
    expect(btn).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('status')).toHaveTextContent('Score off');
  });

  it('remembers being turned on', () => {
    setup('1914-08-10T00:00:00Z');
    fireEvent.click(screen.getByRole('button', { name: /background score/i }));
    expect(window.localStorage.getItem('sandtable:score')).toBe('1');
  });

  it('starts from the remembered choice on a later visit', () => {
    window.localStorage.setItem('sandtable:score', '1');
    setup('1914-08-10T00:00:00Z');
    expect(screen.getByRole('button', { name: /background score/i })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('names the cue in text, so nothing is carried by audio alone', () => {
    vi.useFakeTimers();
    try {
      window.localStorage.setItem('sandtable:score', '1');
      setup('1914-08-10T00:00:00Z');
      act(() => {
        vi.advanceTimersByTime(1200);
      });
      expect(screen.getByRole('status')).toHaveTextContent('Iron and Rails');
    } finally {
      vi.useRealTimers();
    }
  });

  it('says why it is silent, in the pack’s own words, rather than looking broken', () => {
    window.localStorage.setItem('sandtable:score', '1');
    setup('1914-08-22T09:00:00Z');
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('Silent here');
    expect(status).toHaveTextContent(WHY);
  });

  // The header hides its controls' labels, and once hid these with them. The
  // test setup loads no CSS, so this one puts the real stylesheets on the page.
  it('keeps the cue, the silence and its reason on screen in the header', () => {
    const style = document.createElement('style');
    style.textContent = ['src/styles/global.css', 'src/ui/score.css']
      .map((path) => readFileSync(path, 'utf8'))
      .join('\n');
    document.head.append(style);
    try {
      window.localStorage.setItem('sandtable:score', '1');
      const { container } = setup('1914-08-22T09:00:00Z');
      container.classList.add('app__utility');
      /** Shown, and not in a box clipped out of sight. */
      const onScreen = (text: string) =>
        screen.getAllByText(text).filter((el) => {
          for (let at: Element | null = el; at; at = at.parentElement) {
            const css = getComputedStyle(at);
            if (css.display === 'none' || css.visibility === 'hidden') return false;
            if (css.width === '1px' || css.clipPath.startsWith('inset')) return false;
          }
          return true;
        });

      expect(onScreen('Silent here')).toHaveLength(1);
      expect(onScreen(WHY)).toHaveLength(0);
      const readout = screen.getByRole('button', { name: /Silent here/ });
      expect(readout).toHaveAttribute('aria-expanded', 'false');
      fireEvent.click(readout);
      expect(readout).toHaveAttribute('aria-expanded', 'true');
      expect(onScreen(WHY)).toHaveLength(1);

      fireEvent.keyDown(document, { key: 'Escape' });
      expect(onScreen(WHY)).toHaveLength(0);
      expect(readout).toHaveFocus();
    } finally {
      style.remove();
    }
  });

  it('gives no reason for a silence the pack gives none for', () => {
    window.localStorage.setItem('sandtable:score', '1');
    setup('1914-08-24T09:00:00Z');
    expect(screen.getByRole('status')).toHaveTextContent(/^Silent here$/);
  });

  it.each([
    ['takes the best source when it can', ['audio/ogg', 'audio/mp4'], /\.opus$/],
    ['falls through to AAC where Opus will not decode', ['audio/mp4'], /\.m4a$/],
    ['still tries the first when the browser vouches for none', [], /\.opus$/],
  ])('%s', (_, decodes, expected) => {
    vi.useFakeTimers();
    const can = vi
      .spyOn(HTMLMediaElement.prototype, 'canPlayType')
      .mockImplementation((type) => (decodes.some((d) => type.startsWith(d)) ? 'probably' : ''));
    try {
      window.localStorage.setItem('sandtable:score', '1');
      const { container } = setup('1914-08-10T00:00:00Z');
      act(() => {
        vi.advanceTimersByTime(1200);
      });
      expect(container.querySelector('audio[src]')?.getAttribute('src')).toMatch(expected);
    } finally {
      can.mockRestore();
      vi.useRealTimers();
    }
  });

  it('drops 10 dB under a narrating voice, and comes back when it stops', () => {
    vi.useFakeTimers();
    const paused = vi.spyOn(HTMLMediaElement.prototype, 'paused', 'get').mockReturnValue(false);
    const narration = createNarrationChannel();
    try {
      window.localStorage.setItem('sandtable:score', '1');
      window.history.replaceState(null, '', '/?t=1914-08-10T00:00:00Z');
      const { container } = render(
        <NarrationContext.Provider value={narration}>
          <ClockProvider
            range={{ start: START, end: END }}
            initialNow={Date.parse('1914-08-10T00:00:00Z')}
          >
            <ScorePlayer score={score} />
          </ClockProvider>
        </NarrationContext.Provider>,
      );
      const pass = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
      const volume = () => container.querySelector<HTMLAudioElement>('audio[src]')!.volume;

      // Speech that starts half way through a fade-in: the fade finishes ducked.
      pass(600 + 1750);
      expect(volume()).toBeCloseTo(0.5, 1);
      act(() => narration.set({ speaking: true }));
      pass(5000);
      expect(20 * Math.log10(volume())).toBeCloseTo(-10, 5);

      act(() => narration.set({ speaking: false }));
      pass(300);
      expect(volume()).toBeGreaterThan(0.32);
      expect(volume()).toBeLessThan(1);
      pass(1000);
      expect(volume()).toBe(1);
    } finally {
      paused.mockRestore();
      vi.useRealTimers();
    }
  });

  it('gives the button a real accessible name in both states', () => {
    setup('1914-08-10T00:00:00Z');
    const btn = screen.getByRole('button', { name: /background score/i });
    fireEvent.click(btn);
    expect(screen.getByRole('button', { name: /background score/i })).toBeInTheDocument();
  });
});

/**
 * iOS: `volume` cannot be set. `late` is iOS 15 and after, which reports the
 * new value until the next tick. The gain nodes are the only thing that can
 * attenuate here, so they are what these tests read.
 */
describe.each([
  ['ignored at once', false],
  ['reverted on the next tick', true],
])('<ScorePlayer> where a volume change is %s', (_, late) => {
  const T = '1914-08-10T00:00:00Z';
  const gains = new Map<HTMLMediaElement, number>();
  const contexts: FakeContext[] = [];
  const playingEls = new Set<HTMLMediaElement>();
  const volume = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'volume')!;

  class FakeContext {
    state = 'suspended';
    currentTime = 0;
    destination = {};
    constructor() {
      contexts.push(this);
    }
    resume = vi.fn(() => {
      this.state = 'running';
      return Promise.resolve();
    });
    close = vi.fn(() => Promise.resolve());
    createGain() {
      let el: HTMLMediaElement | undefined;
      let value = 1;
      const write = (v: number) => {
        value = v;
        if (el) gains.set(el, v);
      };
      return {
        context: this,
        gain: {
          get value() {
            return value;
          },
          set value(v: number) {
            write(v);
          },
          setTargetAtTime: write,
        },
        from(source: HTMLMediaElement) {
          el = source;
          write(value);
        },
        connect: (to: unknown) => {
          expect(to).toBe(this.destination);
          return to;
        },
      };
    }
    createMediaElementSource(el: HTMLMediaElement) {
      if (gains.has(el)) throw new Error('InvalidStateError: already routed');
      return {
        connect(node: ReturnType<FakeContext['createGain']>) {
          node.from(el);
          return node;
        },
      };
    }
  }

  beforeEach(() => {
    stubStorage();
    vi.useFakeTimers();
    gains.clear();
    contexts.length = 0;
    playingEls.clear();
    vi.stubGlobal('AudioContext', FakeContext);
    const proto = HTMLMediaElement.prototype;
    let reported = 1;
    Object.defineProperty(proto, 'volume', {
      configurable: true,
      get: () => reported,
      set: (v: number) => {
        if (!late) return;
        reported = v;
        window.setTimeout(() => (reported = 1), 0);
      },
    });
    vi.spyOn(proto, 'load').mockImplementation(() => {});
    vi.spyOn(proto, 'play').mockImplementation(function (this: HTMLMediaElement) {
      playingEls.add(this);
      return Promise.resolve();
    });
    vi.spyOn(proto, 'pause').mockImplementation(function (this: HTMLMediaElement) {
      playingEls.delete(this);
    });
    vi.spyOn(proto, 'paused', 'get').mockImplementation(function (this: HTMLMediaElement) {
      return !playingEls.has(this);
    });
  });

  afterEach(() => {
    Object.defineProperty(HTMLMediaElement.prototype, 'volume', volume);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const pass = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
  const db = (el: HTMLMediaElement) => 20 * Math.log10(gains.get(el)!);
  const button = () => screen.getByRole('button', { name: /background score/i });

  function mount(entries: ScoreEntry[] = score) {
    window.history.replaceState(null, '', `/?t=${T}`);
    const narration = createNarrationChannel();
    const tree = (s: ScoreEntry[]) => (
      <NarrationContext.Provider value={narration}>
        <ClockProvider range={{ start: START, end: END }} initialNow={Date.parse(T)}>
          <ScorePlayer score={s} />
        </ClockProvider>
      </NarrationContext.Provider>
    );
    const view = render(tree(entries));
    pass(200);
    return { ...view, narration, rescore: (s: ScoreEntry[]) => view.rerender(tree(s)) };
  }

  it('drops 10 dB under a voice and comes back when it stops', () => {
    const { narration } = mount();
    fireEvent.click(button());
    pass(5000);
    const [el] = [...playingEls];
    expect(gains.get(el!)).toBe(1);

    act(() => narration.set({ speaking: true }));
    pass(500);
    expect(db(el!)).toBeCloseTo(-10, 5);

    act(() => narration.set({ speaking: false }));
    pass(1300);
    expect(gains.get(el!)).toBe(1);
  });

  it('ducks on time when the page is too busy to run its timers on time', () => {
    const { narration } = mount();
    fireEvent.click(button());
    pass(5000);
    const [el] = [...playingEls];
    act(() => narration.set({ speaking: true }));
    const now = performance.now();
    const clock = vi.spyOn(performance, 'now').mockReturnValue(now + 400);
    pass(50);
    clock.mockRestore();
    expect(db(el!)).toBeCloseTo(-10, 5);
  });

  it('crossfades under the duck, on elements the gesture has already unlocked', () => {
    const { narration, rescore } = mount();
    fireEvent.click(button());
    expect(HTMLMediaElement.prototype.load).toHaveBeenCalledTimes(3);
    pass(5000);
    const [first] = [...playingEls];
    act(() => narration.set({ speaking: true }));
    pass(500);

    rescore([{ ...score[0]!, cue: 'cue:the-turn' } as ScoreEntry]);
    pass(600 + 1750);
    const second = [...playingEls].find((el) => el !== first)!;
    expect(gains.get(first!)! + gains.get(second)!).toBeCloseTo(10 ** (-10 / 20), 5);
    pass(2000);
    expect([...playingEls]).toEqual([second]);
    expect(gains.get(first!)).toBe(0);
    expect(db(second)).toBeCloseTo(-10, 5);
  });

  it('makes no audio context until the reader presses something', () => {
    window.localStorage.setItem('sandtable:score', '1');
    const { unmount } = mount();
    pass(5000);
    expect(contexts).toHaveLength(0);

    vi.mocked(HTMLMediaElement.prototype.play).mockClear();
    fireEvent.click(document.body);
    expect(contexts).toHaveLength(1);
    expect(contexts[0]!.resume).toHaveBeenCalledTimes(1);
    expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled();

    // A phone call suspends it; the next press brings it back.
    contexts[0]!.state = 'interrupted';
    fireEvent.click(document.body);
    expect(contexts).toHaveLength(1);
    expect(contexts[0]!.resume).toHaveBeenCalledTimes(2);

    unmount();
    expect(contexts[0]!.close).toHaveBeenCalled();
  });

  it('leaves Web Audio alone while the score is off', () => {
    mount();
    fireEvent.click(document.body);
    expect(contexts).toHaveLength(0);
  });
});

it('never touches Web Audio where the volume can be set', () => {
  stubStorage();
  const Context = vi.fn();
  vi.stubGlobal('AudioContext', Context);
  try {
    setup('1914-08-10T00:00:00Z');
    fireEvent.click(screen.getByRole('button', { name: /background score/i }));
    fireEvent.click(document.body);
    expect(Context).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});
