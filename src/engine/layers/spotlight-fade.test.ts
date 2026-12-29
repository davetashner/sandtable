import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { circles, recede, RECEDED_OPACITY, SPOTLIGHT_MS, type PackLayer } from './pack-layers.js';
import { createSpotlightFade, type FadeHost } from './spotlight-fade.js';

/** A map that remembers what it holds, and how strongly each feature is drawn. */
function host() {
  const sources = new Map<string, { data: unknown; setData: (d: unknown) => void }>();
  const layers = new Set<string>();
  const opacity = new Map<string, number>();
  const map: FadeHost = {
    getSource: (id) => sources.get(id),
    addSource: (id, { data }) => {
      const source = { data: data as unknown, setData: (d: unknown) => void (source.data = d) };
      sources.set(id, source);
    },
    getLayer: (id) => layers.has(id),
    addLayer: (l) => layers.add(l.id),
    hasImage: () => true,
    addImage: () => {},
    setFeatureState: ({ source, id }, state) => {
      if (!sources.has(source)) throw new Error(`no source ${source}`);
      if (source === 'pack-movement') opacity.set(id, state.opacity);
    },
  };
  const receded = () =>
    (
      sources.get('pack-movement')!.data as {
        features: { properties: { id: string; receded?: 1 } }[];
      }
    ).features
      .filter((f) => f.properties.receded)
      .map((f) => f.properties.id);
  return { map, receded, at: (id: string) => opacity.get(id) ?? 1 };
}

const tokens = (...ids: string[]) =>
  circles(
    'movement-tokens',
    ids.map((id) => ({ id, position: [4, 50] as [number, number] })),
    () => ({ radius: 7 }),
  );
const lit = (id: string, layer: PackLayer = tokens('a', 'b', 'c')) =>
  recede([layer], (other) => other === id);

describe('the spotlight fade (sand-4ft.3)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const settle = () => vi.advanceTimersByTime(SPOTLIGHT_MS + 50);
  const between = (x: number) => x > RECEDED_OPACITY && x < 1;

  it('opens at its level, and fades out and back from there', () => {
    const { map, at, receded } = host();
    const fade = createSpotlightFade(map);
    fade.draw(lit('a'), SPOTLIGHT_MS);
    expect([at('a'), at('b')]).toEqual([1, RECEDED_OPACITY]);

    fade.draw([tokens('a', 'b', 'c')], SPOTLIGHT_MS);
    expect(at('b')).toBe(RECEDED_OPACITY); // no jump
    vi.advanceTimersByTime(SPOTLIGHT_MS / 2);
    expect(between(at('b'))).toBe(true);
    expect(receded()).toEqual(['b', 'c']); // still behind the lit until it has arrived
    settle();
    expect(at('b')).toBe(1);
    expect(receded()).toEqual([]);
  });

  it('crossfades when the light passes from one subject to another', () => {
    const { map, at, receded } = host();
    const fade = createSpotlightFade(map);
    fade.draw(lit('a'), SPOTLIGHT_MS);
    fade.draw(lit('b'), SPOTLIGHT_MS);
    expect([at('a'), at('b')]).toEqual([1, RECEDED_OPACITY]); // where they were
    vi.advanceTimersByTime(SPOTLIGHT_MS / 2);
    expect(between(at('a'))).toBe(true);
    expect(between(at('b'))).toBe(true);
    expect(at('c')).toBe(RECEDED_OPACITY); // out of the light both times
    settle();
    expect([at('a'), at('b'), at('c')]).toEqual([RECEDED_OPACITY, 1, RECEDED_OPACITY]);
    expect(receded()).toEqual(['a', 'c']);
  });

  it('turns round from where it is when the light moves on mid-fade', () => {
    const { map, at } = host();
    const fade = createSpotlightFade(map);
    fade.draw(lit('a'), SPOTLIGHT_MS);
    fade.draw(lit('b'), SPOTLIGHT_MS);
    vi.advanceTimersByTime(SPOTLIGHT_MS / 2);
    const [a, b] = [at('a'), at('b')];
    fade.draw(lit('a'), SPOTLIGHT_MS);
    expect([at('a'), at('b')]).toEqual([a, b]);
    settle();
    expect([at('a'), at('b')]).toEqual([1, RECEDED_OPACITY]);
  });

  it('carries on through the redraws of a playing clock', () => {
    const { map, at } = host();
    const fade = createSpotlightFade(map);
    fade.draw(lit('a'), SPOTLIGHT_MS);
    for (let t = 0; t <= SPOTLIGHT_MS + 50; t += 16) {
      fade.draw(lit('b'), SPOTLIGHT_MS);
      vi.advanceTimersByTime(16);
    }
    expect([at('a'), at('b')]).toEqual([RECEDED_OPACITY, 1]);
  });

  it('is still seen when the first frame after a new beat is a long one', () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
    try {
      const { map, at } = host();
      const fade = createSpotlightFade(map);
      fade.draw(lit('a'), SPOTLIGHT_MS);
      fade.draw(lit('b'), SPOTLIGHT_MS);
      frames.shift()!(0);
      frames.shift()!(2 * SPOTLIGHT_MS);
      expect(between(at('a'))).toBe(true);
      expect(between(at('b'))).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('takes no time when given none, even part-way through', () => {
    const { map, at, receded } = host();
    const fade = createSpotlightFade(map);
    fade.draw(lit('a'), 0);
    fade.draw(lit('b'), 0);
    expect([at('a'), at('b')]).toEqual([RECEDED_OPACITY, 1]);
    expect(receded()).toEqual(['a', 'c']);
    fade.draw(lit('a'), SPOTLIGHT_MS);
    vi.advanceTimersByTime(SPOTLIGHT_MS / 2);
    fade.draw(lit('a'), 0);
    expect([at('a'), at('b')]).toEqual([1, RECEDED_OPACITY]);
  });

  it('draws what has just come onto the map at its level', () => {
    const { map, at } = host();
    const fade = createSpotlightFade(map);
    fade.draw(lit('a', tokens('a')), SPOTLIGHT_MS);
    fade.draw(lit('a', tokens('a', 'b')), SPOTLIGHT_MS);
    expect(at('b')).toBe(RECEDED_OPACITY);
  });

  it('leaves the map alone once stopped', () => {
    const { map } = host();
    const fade = createSpotlightFade(map);
    fade.draw(lit('a'), SPOTLIGHT_MS);
    fade.draw(lit('b'), SPOTLIGHT_MS);
    const set = vi.spyOn(map, 'setFeatureState');
    fade.stop();
    settle();
    expect(set).not.toHaveBeenCalled();
  });
});
