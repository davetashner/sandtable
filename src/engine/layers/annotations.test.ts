import { describe, expect, it } from 'vitest';
import { MapAnnotation, type Side } from '../../packs/schema/index.js';
import { haversineKm } from '../geo.js';
import {
  annotationsAt,
  buildAnnotationLayers,
  geodesicCircle,
  placeAnnotationLabels,
  type AnnotationLabel,
} from './annotations.js';
import { recede } from './pack-layers.js';

const base = { label: 'Here', sources: [{ source: 'source:x' }] };
const make = (a: object): MapAnnotation => MapAnnotation.parse({ ...base, ...a });

const gap = make({
  id: 'x:gap',
  kind: 'corridor',
  polygon: [
    [3, 48],
    [3, 49],
    [4, 49],
    [4, 48],
  ],
  from: '1914-09-07T00:00:00Z',
  to: '1914-09-09T00:00:00Z',
  branch: 'x:history',
});
const strike = make({
  id: 'x:strike',
  kind: 'vector',
  path: [
    [-158, 23],
    [-158, 22],
    [-157, 22],
  ],
  side: 'jp',
  focus: 'x:oahu',
});
const ring = make({ id: 'x:ring', kind: 'rangeRing', center: [5.573, 50.633], radiusKm: 8 });
const tether = make({
  id: 'x:tether',
  kind: 'tether',
  path: [
    [179, 10],
    [-179, 12],
  ],
});
const sides = [{ id: 'jp', name: 'Japan' }] as Side[];

describe('geodesicCircle', () => {
  it.each([
    ['Liège', [5.573, 50.633], 8],
    ['Opana', [-158.01, 21.6856], 209],
    ['the equator', [0, 0], 1000],
    ['the far north', [20, 78], 500],
    ['the antimeridian', [179.5, -10], 300],
  ] as const)('is exactly its radius from %s all the way round', (_, center, km) => {
    for (const p of geodesicCircle([...center], km))
      expect(haversineKm([...center], p)).toBeCloseTo(km, 6);
  });

  it('starts due north, runs clockwise and closes', () => {
    const c = geodesicCircle([10, 50], 100, 4);
    expect(c).toHaveLength(5);
    expect(c[0]![0]).toBeCloseTo(10, 9);
    expect(c[0]![1]).toBeGreaterThan(50);
    expect(c[1]![0]).toBeGreaterThan(10);
    expect(c[4]![0]).toBeCloseTo(c[0]![0], 9);
    expect(c[4]![1]).toBe(c[0]![1]);
  });

  it('is wider in degrees than it is tall away from the equator', () => {
    const c = geodesicCircle([10, 60], 100);
    const span = (i: 0 | 1) => Math.max(...c.map((p) => p[i])) - Math.min(...c.map((p) => p[i]));
    expect(span(0) / span(1)).toBeCloseTo(2, 1);
  });

  it('runs on past 180° without a jump', () => {
    const lngs = geodesicCircle([179.5, 0], 300).map((p) => p[0]);
    expect(Math.max(...lngs)).toBeGreaterThan(180);
    lngs.slice(1).forEach((lng, i) => expect(Math.abs(lng - lngs[i]!)).toBeLessThan(1));
  });
});

describe('annotationsAt', () => {
  const ids = (when: string, branch = 'x:history', focus?: string) =>
    annotationsAt([gap, strike, ring], { now: Date.parse(when), branch, focus }).map((a) => a.id);

  it('holds each to its window: in at `from`, gone at `to`', () => {
    expect(ids('1914-09-06T23:59:59Z')).not.toContain('x:gap');
    expect(ids('1914-09-07T00:00:00Z')).toContain('x:gap');
    expect(ids('1914-09-08T23:59:59Z')).toContain('x:gap');
    expect(ids('1914-09-09T00:00:00Z')).not.toContain('x:gap');
  });

  it('holds each to its branch and its zoom-in, and the rest are everywhere', () => {
    expect(ids('1914-09-08T00:00:00Z', 'x:what-if')).toEqual(['x:ring']);
    expect(ids('1914-09-08T00:00:00Z', 'x:what-if', 'x:oahu')).toEqual(['x:strike', 'x:ring']);
    expect(ids('1914-09-08T00:00:00Z', 'x:what-if', 'x:marne')).toEqual(['x:ring']);
  });

  it('shows one the voice is speaking of out of its window, but not out of its branch', () => {
    const named = (branch: string) =>
      annotationsAt([gap], { now: Date.parse('1914-08-01T00:00:00Z'), branch, named: 'x:gap' });
    expect(named('x:history')).toEqual([gap]);
    expect(named('x:what-if')).toEqual([]);
  });
});

describe('buildAnnotationLayers', () => {
  const build = (active: MapAnnotation[], placed?: Map<string, AnnotationLabel>) =>
    Object.fromEntries(
      buildAnnotationLayers({ active, sides, placed }).map((l) => [l.id, l.features]),
    );

  it('draws nothing when nothing is on', () => {
    expect(buildAnnotationLayers({ active: [], sides })).toEqual([]);
  });

  it('shades a corridor, and closes the shape the author left open', () => {
    const f = build([gap, strike])['annotation-fills']!;
    expect(f).toHaveLength(1);
    expect(f[0]!.geometry).toMatchObject({ type: 'Polygon' });
    const [outline] = f[0]!.geometry.coordinates as [number, number][][];
    expect(outline).toHaveLength(5);
    expect(outline![4]).toEqual(outline![0]);
  });

  it('gives each kind a dash of its own family and a vector its head', () => {
    const l = build([gap, strike, ring, tether]);
    expect(l['annotation-lines']!.map((f) => f.properties['mode'])).toEqual([
      'march',
      'air',
      'motor',
      'rail',
    ]);
    expect(l['annotation-heads']).toHaveLength(1);
    expect(l['annotation-heads']![0]!.geometry.coordinates).toEqual([-157, 22]);
    expect(l['annotation-heads']![0]!.properties['bearing']).toBeCloseTo(90);
  });

  it('takes a tether the short way across the antimeridian, labelled at its middle', () => {
    expect(build([tether])['annotation-lines']![0]!.geometry.coordinates).toEqual([
      [179, 10],
      [181, 12],
    ]);
    expect(build([tether])['annotation-labels']![0]!.geometry.coordinates).toEqual([180, 11]);
  });

  it('leaves out a label that found no room, and keeps the line', () => {
    const l = build([ring], new Map());
    expect(l['annotation-labels']).toEqual([]);
    expect(l['annotation-lines']).toHaveLength(1);
  });

  it('stays at full strength while the spotlight dims the rest', () => {
    const layers = buildAnnotationLayers({ active: [ring], sides });
    for (const l of recede(layers, () => false))
      for (const f of l.features) expect(f.properties).not.toHaveProperty('receded');
  });
});

describe('placeAnnotationLabels', () => {
  const project = ([x, y]: [number, number]): [number, number] => [x * 1000, -y * 1000];
  const around = ([x, y]: [number, number], r: number) => ({ x0: x - r, y0: y - r, x1: x + r, y1: y + r }); // prettier-ignore

  it('moves along the shape when its best point is taken', () => {
    const north = geodesicCircle([5.573, 50.633], 8)[0]!;
    const free = placeAnnotationLabels([ring], project, []).labels.get('x:ring')!;
    expect(free.position).toEqual(north);
    const crowded = placeAnnotationLabels([ring], project, [around(project(north), 40)]);
    const moved = crowded.labels.get('x:ring')!;
    expect(moved.position).not.toEqual(north);
    expect(build1(moved)).toEqual(moved.position);
    expect(crowded.occupied.length).toBeGreaterThan(1); // and the towns keep off it
  });

  it('keeps the whole label on the map, and leaves the edge out of what the towns avoid', () => {
    // The map ends just right of the ring's northernmost point: no room there.
    const [north] = geodesicCircle([0.2, -0.2], 8);
    const small = make({ id: 'x:ring', kind: 'rangeRing', center: [0.2, -0.2], radiusKm: 8 });
    const view = { width: project(north!)[0] + 20, height: 400 };
    const { labels, occupied } = placeAnnotationLabels([small], project, [], view);
    const { box } = labels.get('x:ring')!.at;
    expect(box!.x0).toBeGreaterThanOrEqual(0);
    expect(box!.x1).toBeLessThanOrEqual(view.width);
    expect(occupied.every((b) => Number.isFinite(b.x0 + b.y0 + b.x1 + b.y1))).toBe(true);
    const nowhere = placeAnnotationLabels([small], project, [], { width: 10, height: 10 });
    expect(nowhere.labels.size).toBe(0);
  });

  it('gives up when the whole of it is covered', () => {
    const { labels, occupied } = placeAnnotationLabels([ring], project, [
      { x0: -1e6, y0: -1e6, x1: 1e6, y1: 1e6 },
    ]);
    expect(labels.size).toBe(0);
    expect(occupied).toHaveLength(1);
  });

  const build1 = (label: AnnotationLabel) =>
    buildAnnotationLayers({ active: [ring], sides, placed: new Map([['x:ring', label]]) }).find(
      (l) => l.id === 'annotation-labels',
    )!.features[0]!.geometry.coordinates;
});

describe('the schema', () => {
  it('refuses a kind it does not know, and one kind’s geometry on another', () => {
    const bad = (a: object) => MapAnnotation.safeParse({ ...base, id: 'x:a', ...a }).success;
    expect(bad({ kind: 'blob' })).toBe(false);
    expect(bad({ kind: 'rangeRing', center: [0, 0], radiusKm: 0 })).toBe(false);
    expect(bad({ kind: 'corridor', polygon: [[0, 0]] })).toBe(false);
    expect(bad({ kind: 'tether', path: [[0, 0], [1, 1], [2, 2]] })).toBe(false); // prettier-ignore
    expect(bad({ kind: 'vector', center: [0, 0], radiusKm: 5 })).toBe(false);
  });
});
