/**
 * What happened, drawn faintly under what might have (sand-4ft.6).
 *
 * A counterfactual branch replaces the movement on the map, so nothing on it
 * says how far the alternative has carried an army from where it really was.
 * This compares the two at one instant: a dashed ring where history had each
 * formation, a dotted line along the rest of its real route, and a thin line
 * between the ring and the token.
 *
 * Only what differs is drawn. An army the branch leaves alone is already
 * standing on its historical line, and a second copy of it would say nothing.
 */
import type { Side } from '../../packs/schema/index.js';
import { haversineKm, unwrapLngs } from '../geo.js';
import { approxHalo, haloScale } from './approx-halo.js';
import { sideColor, tokenColor, type RGBA } from './colors.js';
import type { ComposedRoute } from './movement.js';
import { movementTokens, type TokenDatum } from './movement-layers.js';
import { icons, labels, lines, type PackLayer } from './pack-layers.js';
import { occupiedBoxes, placeLabels, TOKEN_SLOTS, type Box } from './places.js';

type LngLat = [number, number];

/** The switch's name in the URL's `layers` (ADR 0009); off unless turned on. */
export const HISTORY_LAYER = 'history';

/** 35%, of 255. */
const GHOST_ALPHA = 89;
const LABEL_SIZE = 11;
/** Closer than this the two positions are one place at any zoom a campaign uses. */
const TOGETHER_KM = 1;

/**
 * A ghost's feature id. Not the formation's own, or the spotlight would find
 * an army "on the map" that is only there as a ghost.
 */
const ghostId = (formation: string) => `history/${formation}`;

const samePoint = (a?: readonly number[], b?: readonly number[]) =>
  a !== undefined && b !== undefined && a[0] === b[0] && a[1] === b[1] && a[2] === b[2];

/**
 * The parts of the real routes the branch departs from, each from the last
 * waypoint the two have in common. A formation the branch does not move
 * differently has none.
 */
export function divergedPaths(
  actual: readonly ComposedRoute[],
  shown: readonly ComposedRoute[],
): { route: ComposedRoute; path: LngLat[] }[] {
  const other = new Map(shown.map((r) => [r.formation.id, r.points]));
  return actual.flatMap((route) => {
    const { points } = route;
    const theirs = other.get(route.formation.id) ?? [];
    let shared = 0;
    while (samePoint(points[shared], theirs[shared])) shared += 1;
    if (shared === points.length && shared === theirs.length) return [];
    const path = points.slice(Math.max(0, shared - 1)).map((p): LngLat => [p[0], p[1]]);
    return [{ route, path }];
  });
}

/** A formation that history had somewhere else at this instant. */
export interface Ghost {
  id: string;
  /** The formation's label on the map. */
  label: string;
  position: LngLat;
  radius: number;
  color: RGBA;
  /** Where the branch has it, and how far off; absent when the branch has it nowhere. */
  apart?: { to: LngLat; km: number };
}

/** The ghosts at `now`: the real tokens that are not where the branch has them. */
export function ghostsAt(o: {
  actual: readonly ComposedRoute[];
  /** The tokens the branch is drawing. */
  tokens: readonly TokenDatum[];
  now: number;
  sides: Side[];
}): Ghost[] {
  const drawn = new Map(o.tokens.map((t) => [t.id, t.position]));
  return movementTokens({ routes: [...o.actual], now: o.now, sides: o.sides }).flatMap((t) => {
    const ghost: Ghost = {
      id: ghostId(t.id),
      label: t.label,
      position: t.position,
      radius: t.radius,
      color: t.color,
    };
    const to = drawn.get(t.id);
    if (!to) return [ghost];
    const km = haversineKm(t.position, to);
    return km < TOGETHER_KM ? [] : [{ ...ghost, apart: { to, km } }];
  });
}

export interface HistoryScene {
  layers: PackLayer[];
  ghosts: Ghost[];
  /** What the ghosts and their labels cover, for the labels placed after them. */
  labelBoxes: Box[];
}

export function buildHistoryScene(o: {
  actual: readonly ComposedRoute[];
  shown: readonly ComposedRoute[];
  tokens: readonly TokenDatum[];
  now: number;
  sides: Side[];
  project?: ((lngLat: LngLat) => LngLat | null) | undefined;
  /** What the branch's own tokens and labels cover; a ghost's label gives way to it. */
  under: readonly Box[];
}): HistoryScene {
  const ghosts = ghostsAt(o);
  const routes = divergedPaths(o.actual, o.shown)
    .filter(({ path }) => path.length > 1)
    .map(({ route, path }) => ({
      id: ghostId(route.formation.id),
      path,
      color: sideColor(route.side, o.sides, GHOST_ALPHA),
    }));
  const links = ghosts.flatMap(({ id, position, apart }) => {
    if (!apart) return [];
    const lngs = unwrapLngs([position[0], apart.to[0]]);
    const path: LngLat[] = [position, [lngs[1]!, apart.to[1]]];
    return [{ id, path }];
  });
  const text = (g: Ghost) => `${g.label}, actual`;
  const candidates = ghosts.map((g) => ({
    id: g.id,
    text: text(g),
    position: g.position,
    priority: 0,
    size: LABEL_SIZE,
    gap: g.radius + 5,
    radius: g.radius + 2,
  }));
  const placement = o.project && placeLabels(candidates, o.project, [...o.under], TOKEN_SLOTS);
  const muted = tokenColor('--muted');
  return {
    ghosts,
    labelBoxes: o.project && placement ? occupiedBoxes(candidates, placement, o.project) : [],
    layers: [
      // Dotted whatever carried it: the dash says "ghost" here, not the mode.
      lines('history-routes', routes, (d) => ({ color: d.color, width: 2.5, mode: 'motor' })),
      lines('history-links', links, () => ({
        color: [muted[0], muted[1], muted[2], 140],
        width: 1,
      })),
      icons('history-tokens', ghosts, (d) => ({
        image: approxHalo(d.color, GHOST_ALPHA),
        scale: haloScale(d.radius, 0),
      })),
      labels(
        'history-labels',
        ghosts.filter((g) => placement?.get(g.id)?.visible !== false),
        (d) => ({
          text: text(d),
          size: LABEL_SIZE,
          color: muted,
          halo: tokenColor('--panel'),
          at: placement?.get(d.id) ?? {
            anchor: 'middle',
            baseline: 'bottom',
            offset: [0, -(d.radius + 5)],
          },
        }),
      ),
    ],
  };
}
