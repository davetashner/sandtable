/**
 * The small outline map the atlas draws beside each era (`sand-vys.7`).
 *
 * Node-only, and run at build time: it takes the world's land from one of the
 * committed border files, clips it to a frame around the era's `region`, and
 * writes the coastline as one SVG path. The atlas therefore shows real ground
 * without fetching an image, a tile or the border file itself.
 *
 * **Coastlines only, never frontiers.** Every era is drawn from the same file,
 * the one with the most detailed coast (`COAST_FILE`), and that file's
 * frontiers are right for one year. So they are dissolved: points are snapped to
 * a whole-unit grid, which puts the vertices two countries share in the same
 * place, and an edge that then appears twice is a frontier and cancels.
 */

/**
 * The border file whose coast is simplified least: 50% against the usual 12%
 * (content/shared/geo/borders/README.md). At 12% the Channel is six straight
 * lines.
 */
export const COAST_FILE = '1941.geojson';

/** The frame every outline is drawn in; the atlas uses it as the `viewBox`. */
export const THEATRE_WIDTH = 320;
export const THEATRE_HEIGHT = 200;

/** How much of the frame the region fills; the rest is surrounding ground. */
const FILL = 0.72;
/** Clip this far outside the frame, so the cut edges are never in view. */
const MARGIN = 4;
/** Web Mercator runs to infinity at the poles; this is where web maps stop. */
const MAX_LAT = 85;

type Point = [number, number];

export interface Theatre {
  /** Land, as an SVG path in the frame's units. Fill it `evenodd`. */
  land: string;
  /** The era's region in the same units: x, y, width, height. */
  box: [number, number, number, number];
}

export interface Borders {
  features: {
    geometry:
      | { type: 'Polygon'; coordinates: number[][][] }
      | { type: 'MultiPolygon'; coordinates: number[][][][] }
      | null;
  }[];
}

/** Web Mercator in degrees, the projection the campaign map itself uses. */
function mercatorY(lat: number): number {
  const clamped = Math.max(-MAX_LAT, Math.min(MAX_LAT, lat));
  return (Math.log(Math.tan(Math.PI / 4 + (clamped * Math.PI) / 360)) * 180) / Math.PI;
}

/** Sutherland–Hodgman against one edge: keep the side where `inside` ≥ 0. */
function clipEdge(ring: Point[], inside: (p: Point) => number): Point[] {
  const out: Point[] = [];
  for (const [i, b] of ring.entries()) {
    const a = ring[(i + ring.length - 1) % ring.length]!;
    const da = inside(a);
    const db = inside(b);
    if (da >= 0 !== db >= 0) {
      const f = da / (da - db);
      out.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
    }
    if (db >= 0) out.push(b);
  }
  return out;
}

const EDGES: ((p: Point) => number)[] = [
  (p) => p[0] + MARGIN,
  (p) => THEATRE_WIDTH + MARGIN - p[0],
  (p) => p[1] + MARGIN,
  (p) => THEATRE_HEIGHT + MARGIN - p[1],
];

const clip = (ring: Point[]): Point[] => EDGES.reduce((r, edge) => clipEdge(r, edge), ring);

/** Snap to the grid, dropping points that land where the last one did. */
function snap(ring: Point[]): Point[] {
  const out: Point[] = [];
  for (const [x, y] of ring) {
    const p: Point = [Math.round(x), Math.round(y)];
    const last = out.at(-1);
    if (last && last[0] === p[0] && last[1] === p[1]) continue;
    out.push(p);
  }
  const first = out[0];
  const last = out.at(-1);
  if (out.length > 1 && first && last && first[0] === last[0] && first[1] === last[1]) out.pop();
  return out;
}

/** Adds an edge, or removes it when its twin is already there. */
function toggle(edges: Map<string, [Point, Point]>, a: Point, b: Point): void {
  const key = [a, b].map(String).sort().join(' ');
  if (!edges.delete(key)) edges.set(key, [a, b]);
}

/**
 * Join loose edges back into closed rings. Every ring put an even number of
 * edges at each of its points and cancelling removes them in pairs, so a walk
 * that keeps going always comes back to where it started.
 */
function chain(edges: Iterable<[Point, Point]>): Point[][] {
  const at = new Map<string, Point[]>();
  const link = (from: Point, to: Point) => {
    const key = String(from);
    const ends = at.get(key);
    if (ends) ends.push(to);
    else at.set(key, [to]);
  };
  for (const [a, b] of edges) {
    link(a, b);
    link(b, a);
  }
  const rings: Point[][] = [];
  for (const [start, ends] of at) {
    while (ends.length) {
      const ring: Point[] = [start.split(',').map(Number) as Point];
      for (;;) {
        const here = ring.at(-1)!;
        const next = at.get(String(here))!.pop()!;
        const back = at.get(String(next))!;
        back.splice(
          back.findIndex((p) => String(p) === String(here)),
          1,
        );
        if (String(next) === start) break;
        ring.push(next);
      }
      rings.push(ring);
    }
  }
  return rings;
}

/** `M12 30l3-1 2 4z` — relative, because the steps are one or two digits. */
function path(ring: Point[]): string {
  let [x, y] = ring[0]!;
  let d = `M${x} ${y}l`;
  for (const [i, p] of ring.slice(1).entries()) {
    const dx = p[0] - x;
    const dy = p[1] - y;
    d += `${i > 0 && dx >= 0 ? ' ' : ''}${dx}${dy >= 0 ? ' ' : ''}${dy}`;
    [x, y] = p;
  }
  return d + 'z';
}

/**
 * The outline for one era. `region` is `[west, south, east, north]`; one whose
 * east is less than its west crosses the antimeridian, as the Pacific's does.
 */
export function theatreFor(
  borders: Borders,
  region: readonly [number, number, number, number],
): Theatre {
  const [west, south, eastRaw, north] = region;
  const east = eastRaw < west ? eastRaw + 360 : eastRaw;
  const top = mercatorY(north);
  const bottom = mercatorY(south);
  const scale = FILL * Math.min(THEATRE_WIDTH / (east - west), THEATRE_HEIGHT / (top - bottom));
  const midX = (west + east) / 2;
  const midY = (top + bottom) / 2;
  const project = (lon: number, lat: number): Point => [
    THEATRE_WIDTH / 2 + (lon - midX) * scale,
    THEATRE_HEIGHT / 2 - (mercatorY(lat) - midY) * scale,
  ];

  const edges = new Map<string, [Point, Point]>();
  for (const { geometry } of borders.features) {
    if (!geometry) continue;
    const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
    for (const ring of polygons.flat()) {
      // The world, and the copy either side of it, for a frame that runs past 180°.
      for (const turn of [-360, 0, 360]) {
        const seen = snap(clip(ring.map(([lon, lat]) => project(lon! + turn, lat!))));
        if (seen.length < 3) continue;
        for (const [i, p] of seen.entries()) toggle(edges, p, seen[(i + 1) % seen.length]!);
      }
    }
  }

  const land = chain(edges.values()).map(path).join('');
  const [x0, y0] = project(west, north);
  const [x1, y1] = project(east, south);
  const [x, y] = [Math.round(x0), Math.round(y0)];
  return { land, box: [x, y, Math.round(x1) - x, Math.round(y1) - y] };
}
