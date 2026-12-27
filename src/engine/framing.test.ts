import { describe, expect, it } from 'vitest';
import type { BBox } from '../packs/schema/index.js';
import { frameAround } from './framing.js';
import { boxContains, lngSpan } from './geo.js';

const FRANCE: BBox = [0, 47, 9, 52];
const PACIFIC: BBox = [99, -12, -155, 52];

describe('frameAround', () => {
  it('gives one place some of the country round it, not a street map', () => {
    const box = frameAround([[4, 50]], FRANCE)!;
    expect(boxContains(box, [4, 50])).toBe(true);
    expect(lngSpan(box)).toBeCloseTo(2.7);
    expect(box[3] - box[1]).toBeCloseTo(1.5);
  });

  it('holds every place, with a margin', () => {
    const box = frameAround([[1, 48], [7, 51]], FRANCE)!; // prettier-ignore
    expect(box[0]).toBeLessThan(1);
    expect(box[1]).toBeLessThan(48);
    expect(box[2]).toBeGreaterThan(7);
    expect(box[3]).toBeGreaterThan(51);
  });

  it('stays inside the theatre when the place is at its edge', () => {
    const [w, s, e, n] = frameAround([[0.1, 51.9]], FRANCE)!;
    expect(w).toBeCloseTo(0);
    expect(n).toBeCloseTo(52);
    expect(e).toBeCloseTo(2.7);
    expect(s).toBeCloseTo(50.5);
  });

  it('leaves out what is off the map, and says so when that is everything', () => {
    const washington: [number, number] = [-77, 38.9];
    expect(frameAround([[-157.9, 21.4], washington], PACIFIC)).toEqual(
      frameAround([[-157.9, 21.4]], PACIFIC),
    );
    expect(frameAround([washington], PACIFIC)).toBeUndefined();
    expect(frameAround([], FRANCE)).toBeUndefined();
  });

  it('frames the short way across 180°', () => {
    const hitokappu: [number, number] = [147.7, 45];
    const oahu: [number, number] = [-157.9, 21.4];
    const box = frameAround([hitokappu, oahu], PACIFIC)!;
    expect(box[0]).toBeGreaterThan(box[2]);
    expect(lngSpan(box)).toBeLessThan(90);
    expect(boxContains(box, hitokappu)).toBe(true);
    expect(boxContains(box, oahu)).toBe(true);
  });
});
