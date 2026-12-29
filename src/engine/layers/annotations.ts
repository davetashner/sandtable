/**
 * Tactical annotations (sand-4ft.4): the facts about a campaign that are not
 * anybody's position. A gap between two armies is a shaded corridor, a line of
 * attack is a dashed line with a head, a reach is a ring, and an army's hold on
 * its railhead is a tether.
 *
 * A pack says when each is on the map, in which branch and in which zoom-in.
 * Everything here is a pure function of that and the clock.
 */
import type { MapAnnotation, Side } from '../../packs/schema/index.js';
import { unwrapLngs } from '../geo.js';
import { arrowHead, ARROW_HEAD } from './arrow-head.js';
import { sideColor, tokenColor, type RGBA } from './colors.js';
import { bearingBetween } from './movement.js';
import { areas, icons, labels, lines, type PackLayer } from './pack-layers.js';
import { occupiedBoxes, placeLabels, type Box, type LabelPlacement } from './places.js';

type LngLat = [number, number];

/** The same sphere `haversineKm` measures on, so a ring is as wide as it says. */
const EARTH_KM = 6371;
const RING_STEPS = 72;
const LABEL_SIZE = 12;
const LABEL_GAP = 8;
/** Tip to barbs, in screen pixels. */
const HEAD = 14;
/** How much of its colour a corridor is filled with, of 255. */
const FILL_ALPHA = 56;

/**
 * Every point `radiusKm` from `center` along the ground, as a closed ring from
 * due north, clockwise. It is not a circle in degrees: away from the equator a
 * degree of longitude is shorter than one of latitude. Longitudes run on past
 * 180 rather than jumping, as the pack's paths do.
 */
export function geodesicCircle(center: LngLat, radiusKm: number, steps = RING_STEPS): LngLat[] {
  const rad = Math.PI / 180;
  const [lng, lat] = [center[0] * rad, center[1] * rad];
  const arc = radiusKm / EARTH_KM;
  const ring = Array.from({ length: steps }, (_, i): LngLat => {
    const bearing = (i / steps) * 2 * Math.PI;
    const y = Math.asin(
      Math.sin(lat) * Math.cos(arc) + Math.cos(lat) * Math.sin(arc) * Math.cos(bearing),
    );
    const x =
      lng +
      Math.atan2(
        Math.sin(bearing) * Math.sin(arc) * Math.cos(lat),
        Math.cos(arc) - Math.sin(lat) * Math.sin(y),
      );
    return [x / rad, y / rad];
  });
  return unwrapped([...ring, ring[0]!]);
}

function unwrapped(path: readonly LngLat[]): LngLat[] {
  const lngs = unwrapLngs(path.map((p) => p[0]));
  return path.map((p, i) => [lngs[i]!, p[1]]);
}

/**
 * The annotations on the map at this instant, in this branch and this zoom-in.
 * `named` is one the narration is speaking of (sand-4ft.5), which is up whatever
 * the clock says.
 */
export function annotationsAt(
  annotations: readonly MapAnnotation[],
  at: { now: number; branch: string; focus?: string | undefined; named?: string | undefined },
): MapAnnotation[] {
  return annotations.filter(
    (a) =>
      (a.id === at.named ||
        ((!a.from || Date.parse(a.from) <= at.now) && (!a.to || at.now < Date.parse(a.to)))) &&
      (!a.branch || a.branch === at.branch) &&
      (!a.focus || a.focus === at.focus),
  );
}

interface Drawn {
  id: string;
  kind: MapAnnotation['kind'];
  label: string;
  side: string | undefined;
  /** The line it draws; a corridor's and a ring's end where they began. */
  path: LngLat[];
  /** Where its label may hang, best first. */
  anchors: LngLat[];
}

const between = (a: LngLat, b: LngLat, t: number): LngLat => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
];
/** The middle of each leg. */
const middles = (path: LngLat[]) => path.slice(1).map((p, i) => between(path[i]!, p, 0.5));

function drawn(a: MapAnnotation): Drawn {
  const { id, kind, label, side } = a;
  const as = (path: LngLat[], anchors: LngLat[]): Drawn => ({
    id,
    kind,
    label,
    side,
    path,
    anchors,
  });
  switch (a.kind) {
    case 'corridor': {
      const path = unwrapped([...a.polygon, a.polygon[0]!]);
      const corners = path.slice(0, -1);
      const mean = (i: 0 | 1) => corners.reduce((sum, p) => sum + p[i], 0) / corners.length;
      return as(path, [[mean(0), mean(1)], ...middles(path), ...corners]);
    }
    case 'rangeRing': {
      const path = geodesicCircle(a.center, a.radiusKm);
      // Eight compass points, north first and west last.
      return as(
        path,
        [0, 1, 7, 2, 3, 4, 5, 6].map((eighth) => path[(eighth * RING_STEPS) / 8]!),
      );
    }
    case 'vector': {
      const path = unwrapped(a.path);
      const middle = Math.floor(path.length / 2);
      return as(path, [path[middle]!, ...path.slice(1, middle).reverse(), ...middles(path)]);
    }
    case 'tether': {
      const path = unwrapped(a.path);
      const [a0, a1] = [path[0]!, path[1]!];
      const middle = between(a0, a1, 0.5);
      return as(path, [middle, between(a0, a1, 0.3), between(a0, a1, 0.7)]);
    }
  }
}

/** Everything beyond the map's four edges, as boxes a label may not touch. */
function outside({ width, height }: { width: number; height: number }): Box[] {
  const all = { x0: -Infinity, y0: -Infinity, x1: Infinity, y1: Infinity };
  return [
    { ...all, x1: 0 },
    { ...all, x0: width },
    { ...all, y1: 0 },
    { ...all, y0: height },
  ];
}

/** Where a label ended up: the point it hangs from, and how. */
export interface AnnotationLabel {
  position: LngLat;
  at: LabelPlacement;
}

/**
 * Room for each label (sand-320). A town has one place its name can go, but an
 * annotation is a shape, and what it says is as true of one end as of the
 * other: the label takes the first point along it that is clear. Returns the
 * labels that found one and the obstacles as they stand afterwards, so the
 * towns keep off them. Given the map's size, a point whose label would run off
 * the edge is not clear either: on a phone half a name is worse than none.
 */
export function placeAnnotationLabels(
  active: readonly MapAnnotation[],
  project: (lngLat: LngLat) => LngLat | null,
  obstacles: Box[],
  view?: { width: number; height: number },
): { labels: Map<string, AnnotationLabel>; occupied: Box[] } {
  const placed = new Map<string, AnnotationLabel>();
  let occupied = obstacles;
  const edges = view ? outside(view) : [];
  for (const d of active.map(drawn)) {
    for (const position of d.anchors) {
      const item = {
        id: d.id,
        text: d.label,
        position,
        priority: 0,
        size: LABEL_SIZE,
        gap: LABEL_GAP,
        radius: 0,
      };
      const placement = placeLabels([item], project, [...edges, ...occupied]);
      const at = placement.get(d.id)!;
      if (!at.visible) continue;
      placed.set(d.id, { position, at });
      occupied = [...occupied, ...occupiedBoxes([item], placement, project)];
      break;
    }
  }
  return { labels: placed, occupied };
}

/** The dash each kind is drawn with, by the movement that shares it (`DASH`). */
const LINE = {
  corridor: { width: 1.5, mode: 'march' },
  vector: { width: 2.5, mode: 'air' },
  rangeRing: { width: 1.75, mode: 'motor' },
  tether: { width: 2, mode: 'rail' },
} as const;

export function buildAnnotationLayers(o: {
  /** What `annotationsAt` said is on the map. */
  active: readonly MapAnnotation[];
  sides: Side[];
  /** From `placeAnnotationLabels`; without it each hangs to the right of its best point. */
  placed?: ReadonlyMap<string, AnnotationLabel> | undefined;
}): PackLayer[] {
  if (!o.active.length) return [];
  const data = o.active.map(drawn);
  const panel = tokenColor('--panel');
  const ink = tokenColor('--ink');
  const color = (d: Drawn, alpha = 255): RGBA => {
    const side = o.sides.find((s) => s.id === d.side);
    return side ? sideColor(side, o.sides, alpha) : tokenColor('--brass', alpha);
  };
  return [
    areas(
      'annotation-fills',
      data.filter((d) => d.kind === 'corridor').map((d) => ({ ...d, ring: d.path })),
      (d) => color(d, FILL_ALPHA),
    ),
    lines('annotation-lines', data, (d) => ({ color: color(d), ...LINE[d.kind] })),
    icons(
      'annotation-heads',
      data
        .filter((d) => d.kind === 'vector')
        .map((d) => ({ ...d, position: d.path.at(-1)!, before: d.path.at(-2)! })),
      (d) => ({
        image: arrowHead(color(d), panel),
        scale: HEAD / ARROW_HEAD,
        heading: { bearing: bearingBetween(d.before, d.position), forward: 0 },
      }),
    ),
    labels(
      'annotation-labels',
      data
        .filter((d) => !o.placed || o.placed.has(d.id))
        .map((d): Drawn & Partial<AnnotationLabel> & Pick<AnnotationLabel, 'position'> => ({
          ...d,
          position: d.anchors[0]!,
          ...o.placed?.get(d.id),
        })),
      (d) => ({
        text: d.label,
        size: LABEL_SIZE,
        color: ink,
        halo: panel,
        at: d.at ?? { anchor: 'start', baseline: 'center', offset: [LABEL_GAP, 0] },
      }),
    ),
  ];
}
