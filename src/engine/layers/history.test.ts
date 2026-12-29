import { describe, expect, it } from 'vitest';
import type { Branch, Formation, Route, Side } from '../../packs/schema/index.js';
import { buildHistoryScene, divergedPaths, ghostsAt } from './history.js';
import { composeRoutes } from './movement.js';
import { movementTokens } from './movement-layers.js';

const sides: Side[] = [{ id: 'de', name: 'German Empire' }];
const army = (id: string): Formation => ({ id, name: id, side: 'de', kind: 'army' });
const formations = [army('moved'), army('same'), army('real-only')];
const day = (d: number) => `1914-08-${String(d).padStart(2, '0')}T00:00:00Z`;
const at = (d: number) => Date.parse(day(d));
const route = (
  formation: string,
  waypoints: [number, number, number][],
  extra: Partial<Route> = {},
): Route => ({
  id: `route-${formation}-${extra.branch ?? 'base'}`,
  formation,
  waypoints: waypoints.map(([x, y, d]) => [x, y, day(d)]),
  confidence: 'high',
  sources: [{ source: 'source:x' }],
  ...extra,
});
const base = [
  route('moved', [
    [6, 50, 1],
    [5, 50, 10],
    [4, 49, 20],
  ]),
  route('same', [
    [7, 48, 1],
    [6, 48, 20],
  ]),
];
const routes = [
  ...base,
  route(
    'moved',
    [
      [3, 50, 12],
      [2, 50, 20],
    ],
    { branch: 'what-if' },
  ),
];
const history: Branch = { id: 'h', title: 'H', kind: 'historical', summary: '' };
const whatIf: Branch = {
  id: 'what-if',
  title: 'W',
  kind: 'counterfactual',
  divergesAt: day(11),
  summary: '',
};
const actual = composeRoutes(routes, formations, sides, history);
const shown = composeRoutes(routes, formations, sides, whatIf);
const scene = (now: number, extra: Partial<Parameters<typeof buildHistoryScene>[0]> = {}) =>
  buildHistoryScene({
    actual,
    shown,
    tokens: movementTokens({ routes: shown, now, sides }),
    now,
    sides,
    under: [],
    ...extra,
  });
const layer = (s: ReturnType<typeof scene>, id: string) => s.layers.find((l) => l.id === id)!;

describe('divergedPaths', () => {
  it('keeps only what the branch changed, from the last shared waypoint', () => {
    expect(divergedPaths(actual, shown).map((d) => [d.route.formation.id, d.path])).toEqual([
      [
        'moved',
        [
          [5, 50],
          [4, 49],
        ],
      ],
    ]);
    expect(divergedPaths(actual, actual)).toEqual([]);
  });

  it('gives the whole route of a formation the branch does not have', () => {
    const [d] = divergedPaths(
      actual,
      shown.filter((r) => r.formation.id !== 'moved'),
    );
    expect(d!.path).toHaveLength(3);
  });
});

describe('ghostsAt', () => {
  const ghosts = (now: number, from = shown) =>
    ghostsAt({ actual, tokens: movementTokens({ routes: from, now, sides }), now, sides });

  it('is empty until the branch and history part', () => {
    expect(ghosts(at(9))).toEqual([]);
  });

  it('puts the ghost where history had the army at the same instant, and measures the gap', () => {
    const [g, ...rest] = ghosts(at(15));
    expect(rest).toEqual([]);
    expect(g!.position).toEqual([4.5, 49.5]);
    expect(g!.apart!.to[0]).toBeCloseTo(3 - 3 / 8);
    expect(g!.apart!.km).toBeGreaterThan(130);
    expect(g!.apart!.km).toBeLessThan(150);
  });

  it('has nothing to link a formation the branch does not draw', () => {
    const g = ghosts(at(15), []);
    expect(g).toHaveLength(2);
    expect(g.every((x) => x.apart === undefined)).toBe(true);
  });
});

describe('buildHistoryScene', () => {
  it('draws a dashed route, a link and a ring under ids no army answers to', () => {
    const s = scene(at(15));
    expect(layer(s, 'history-routes').features[0]!.properties).toMatchObject({
      id: 'history/moved',
      mode: 'motor',
    });
    expect(layer(s, 'history-routes').features[0]!.properties['color']).toMatch(/0\.349\)$/);
    expect(layer(s, 'history-links').features).toHaveLength(1);
    expect(layer(s, 'history-tokens').features).toHaveLength(1);
    expect(layer(s, 'history-labels').features[0]!.properties['text']).toBe('moved, actual');
    expect(s.layers.every((l) => l.onSelect === undefined)).toBe(true);
  });

  it('gives its label up when the branch has taken the room', () => {
    const project = ([x, y]: [number, number]): [number, number] => [x * 100, y * 100];
    const free = scene(at(15), { project });
    expect(layer(free, 'history-labels').features).toHaveLength(1);
    expect(free.labelBoxes.length).toBeGreaterThan(1);
    const full = scene(at(15), { project, under: [{ x0: 0, y0: 0, x1: 9999, y1: 9999 }] });
    expect(layer(full, 'history-labels').features).toHaveLength(0);
    expect(layer(full, 'history-tokens').features).toHaveLength(1);
  });

  it('links across 180° the short way', () => {
    const s = scene(at(15), {
      actual: composeRoutes([route('moved', [[179, 0, 1]])], formations, sides, history),
      shown: [],
      tokens: movementTokens({
        routes: composeRoutes([route('moved', [[-179, 0, 1]])], formations, sides, history),
        now: at(15),
        sides,
      }),
    });
    expect(layer(s, 'history-links').features[0]!.geometry.coordinates).toEqual([
      [179, 0],
      [181, 0],
    ]);
  });
});
