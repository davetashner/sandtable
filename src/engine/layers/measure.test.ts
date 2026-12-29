import { describe, expect, it } from 'vitest';
import { haversineKm } from '../geo.js';
import {
  buildMeasureLayers,
  greatCircle,
  measure,
  pacesFor,
  travelTime,
  type LngLat,
} from './measure.js';

const PARIS: LngLat = [2.3522, 48.8566];
const BERLIN: LngLat = [13.405, 52.52];
const HITOKAPPU: LngLat = [147.67, 44.95];
const OAHU: LngLat = [-157.95, 21.35];

describe('measure', () => {
  it('is right about a distance anyone can look up, in three units', () => {
    expect(measure(PARIS, BERLIN).km).toBeCloseTo(877.5, 0);
    expect(measure(PARIS, BERLIN)).toMatchObject({ statute: '545 mi', nautical: '474 nmi' });
    expect(measure([0, 0], [0, 1]).nautical).toBe('60 nmi');
    expect(measure([0, 0], [0, 0.05]).metric).toBe('5.6 km');
    expect(measure([0, 0], [180, 0]).metric).toBe('20,015 km');
    expect(measure(PARIS, PARIS).metric).toBe('0 km');
  });
});

describe('greatCircle', () => {
  it('is as long as the distance, and bows towards the pole', () => {
    const path = greatCircle(PARIS, BERLIN);
    const along = path.slice(1).reduce((sum, p, i) => sum + haversineKm(path[i]!, p), 0);
    expect(along).toBeCloseTo(haversineKm(PARIS, BERLIN), 3);
    const middle = greatCircle([-60, 50], [60, 50], 2)[1]!;
    expect(middle[0]).toBeCloseTo(0);
    expect(middle[1]).toBeGreaterThan(65);
  });

  it('crosses 180° the short way', () => {
    const path = greatCircle(HITOKAPPU, OAHU);
    expect(path[0]).toEqual(HITOKAPPU);
    expect(path.at(-1)![0]).toBeCloseTo(202.05);
    for (const [i, p] of path.slice(1).entries())
      expect(Math.abs(p[0] - path[i]![0])).toBeLessThan(5);
  });

  it('never divides by nothing', () => {
    for (const path of [greatCircle(PARIS, PARIS), greatCircle([0, 0], [180, 0])]) {
      expect(path).toHaveLength(2);
      expect(path.flat().every(Number.isFinite)).toBe(true);
    }
  });
});

describe('travelTime', () => {
  const [march, train] = pacesFor(1914);
  const [carriers, sortie] = pacesFor(1941);

  it('knows the war it is in', () => {
    expect(pacesFor(1918)).toBe(pacesFor(1914));
    expect([march!.by, train!.by]).toEqual(['Infantry march', 'Troop train']);
    expect([carriers!.by, sortie!.by]).toEqual(['Carrier task force', 'Zero or Kate sortie']);
  });

  it('answers a daily pace in half days', () => {
    expect(travelTime(10, march!)).toBe('under a day');
    expect(travelTime(25, march!)).toBe('1 day');
    expect(travelTime(38, march!)).toBe('1½ days');
    expect(travelTime(500, march!)).toBe('20 days');
    expect(travelTime(500, train!)).toBe('1½ days');
    expect(travelTime(262, march!)).toBe('10 days');
  });

  it('answers an hourly pace in hours and minutes, then days', () => {
    expect(travelTime(140, sortie!)).toBe('30 min');
    expect(travelTime(280, sortie!)).toBe('1 h');
    expect(travelTime(426, sortie!)).toBe('1 h 31 min');
    expect(travelTime(24 * 1.852 * 24, carriers!)).toBe('24 h');
    expect(travelTime(24 * 1.852 * 76, carriers!)).toBe('3 days 4 h');
    expect(travelTime(24 * 1.852 * 47.999, carriers!)).toBe('2 days');
  });
});

describe('buildMeasureLayers', () => {
  it('draws a pin, then two and the arc between', () => {
    const counts = (points: LngLat[]) =>
      buildMeasureLayers(points).map((l) => [l.id, l.features.length]);
    expect(counts([])).toEqual([]);
    expect(counts([PARIS])).toEqual([
      ['measure-casing', 0],
      ['measure-arc', 0],
      ['measure-pins', 1],
    ]);
    expect(counts([PARIS, BERLIN])).toEqual([
      ['measure-casing', 1],
      ['measure-arc', 1],
      ['measure-pins', 2],
    ]);
  });
});
