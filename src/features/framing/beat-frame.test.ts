import { describe, expect, it } from 'vitest';
import { seed } from '../../packs/seed.js';
import { frameForPoint } from './beat-frame.js';

describe('frameForPoint', () => {
  it('frames a place inside the active battle theatre when it falls there', () => {
    const marne = seed.battles.find((b) => b.id === '1914:marne')!;
    const frame = frameForPoint(marne.camera.center, marne.id);
    expect(frame).toHaveProperty('region');
    if ('region' in frame) {
      const [w, s, e, n] = frame.region;
      const [mw, ms, me, mn] = marne.region;
      expect(w).toBeGreaterThanOrEqual(mw);
      expect(s).toBeGreaterThanOrEqual(ms);
      expect(e).toBeLessThanOrEqual(me);
      expect(n).toBeLessThanOrEqual(mn);
    }
  });

  it('falls back to the campaign theatre when a place lies outside the active battle', () => {
    const liege = seed.places.find((p) => p.id === 'place:liege')!;
    const frame = frameForPoint(liege.lngLat, '1914:marne');
    expect(frame).toHaveProperty('region');
    if ('region' in frame) {
      const [w, s, e, n] = frame.region;
      const [pw, ps, pe, pn] = seed.pack.region;
      expect(w).toBeGreaterThanOrEqual(pw);
      expect(s).toBeGreaterThanOrEqual(ps);
      expect(e).toBeLessThanOrEqual(pe);
      expect(n).toBeLessThanOrEqual(pn);
    }
  });

  it('falls back to a direct camera when a place lies outside the campaign theatre', () => {
    const washington: [number, number] = [-77.0369, 38.9072];
    const frame = frameForPoint(washington);
    expect(frame).toEqual({
      camera: { center: washington, zoom: Math.max(seed.pack.camera.zoom, 5) },
    });
  });
});
