/**
 * What a map cue points at has to be on the map when the camera has landed
 * (sand-4ft.5). The validator checks that it exists and that the camera is in
 * the theatre; neither says that a phone, whose map is a third the width of a
 * desktop's, can see it.
 */
import { expect, it } from 'vitest';
import type { MapAnnotation } from '../src/packs/schema/index.js';
import { unwrapLngs } from '../src/engine/geo.js';
import { composeRoutes, positionAt } from '../src/engine/layers/movement.js';
import { validateContent, type ParsedPack } from '../src/packs/validate/validate.js';
import { readContent } from './lib/read-content.js';

type Point = readonly [number, number];

/** The map canvas on a 360 × 640 phone, the narrowest we lay out for. */
const PHONE = { width: 338, height: 420 };
/** Room for the ring round a highlight, and a little ground beyond it. */
const MARGIN = 24;

const RAD = Math.PI / 180;
/** MapLibre's camera stands this many map heights off the ground it looks at. */
const EYE = 1.5;

/**
 * Pixels right of and below the centre of the map, as MapLibre draws them: Web
 * Mercator at 512 px tiles, or a sphere of the same scale at the centre, seen
 * in perspective. Undefined for a point over the globe's horizon.
 */
function offset(center: Point, zoom: number, [lng, lat]: Point, globe: boolean): Point | undefined {
  const world = 512 * 2 ** zoom;
  const east = ((((lng - center[0] + 180) % 360) + 360) % 360) - 180;
  if (!globe) {
    const y = (deg: number) => Math.log(Math.tan(Math.PI / 4 + (deg * RAD) / 2)) / (2 * Math.PI);
    return [(east / 360) * world, (y(center[1]) - y(lat)) * world];
  }
  const [sin0, cos0] = [Math.sin(center[1] * RAD), Math.cos(center[1] * RAD)];
  const [sin, cos] = [Math.sin(lat * RAD), Math.cos(lat * RAD)];
  const radius = world / (2 * Math.PI) / cos0;
  const eye = EYE * PHONE.height;
  /** Cosine of the angle from the centre of the map, and of the horizon's. */
  const towards = sin0 * sin + cos0 * cos * Math.cos(east * RAD);
  if (towards <= radius / (radius + eye)) return undefined;
  const scale = (radius * eye) / (eye + radius * (1 - towards));
  return [
    scale * cos * Math.sin(east * RAD),
    -scale * (cos0 * sin - sin0 * cos * Math.cos(east * RAD)),
  ];
}

const fits = ([x, y]: Point, margin: number) =>
  Math.abs(x) <= PHONE.width / 2 - margin && Math.abs(y) <= PHONE.height / 2 - margin;

/** The points of an annotation a reader has to see to know what it shows. */
function pointsOf(a: MapAnnotation): Point[] {
  if (a.kind === 'rangeRing') {
    const lat = a.radiusKm / 111.2;
    const lng = lat / Math.cos((a.center[1] * Math.PI) / 180);
    const [x, y] = a.center;
    return [
      [x - lng, y],
      [x + lng, y],
      [x, y - lat],
      [x, y + lat],
    ];
  }
  // An arrow may come in from off the map; where it points may not be off it.
  return a.kind === 'vector' ? a.path.slice(-1) : [];
}

const { packs, shared } = validateContent(readContent('content').content).content;
const placeAt = (id: string | undefined) => shared.places.find((p) => p.id === id)?.lngLat;

const HOUR = 3_600_000;
type Track = [number, number, number][];

/**
 * Everywhere a moving thing is between two instants. The narration does not
 * move the clock: a reader may press Listen, or leave the clock running, at any
 * moment of the beat. Hourly, and at every waypoint, where the path turns.
 */
function pathDuring(track: Track, from: number, to: number): Point[] {
  const times = [from, to, ...track.map((p) => p[2]).filter((t) => t > from && t < to)];
  for (let t = from + HOUR; t < to; t += HOUR) times.push(t);
  return times.map((t) => positionAt(track, t).lngLat);
}

/** Everywhere the map may ring an entity while the beat is on screen. */
function whereIs(pack: ParsedPack, beat: ParsedPack['beats'][number], id: string): Point[] {
  const fixed = (point: Point | undefined) => (point ? [point] : []);
  const event = pack.events.find((e) => e.id === id);
  if (event) return fixed(placeAt(event.place) ?? event.lngLat);
  const battle = pack.battles.find((b) => b.id === id);
  if (battle) return fixed(placeAt(battle.place) ?? battle.camera.center);
  const { branches, defaultBranch, sides } = pack.pack!;
  const branch = branches.find((b) => b.id === (beat.branch ?? defaultBranch))!;
  // As `movementSourceFor`, which needs the DOM's types: a zoom-in with routes
  // of its own animates those, and the campaign's otherwise.
  const focus = pack.battles.find((b) => b.id === beat.focus);
  const routes = focus?.routes?.length ? focus.routes : pack.routes;
  const formations = [...(focus?.formations ?? []), ...pack.formations];
  // A commander is ringed at his own token, or where there is none at his command's.
  const tracks: Track[] = [
    ...composeRoutes(routes, formations, sides, branch)
      .filter(({ formation }) => formation.id === id || formation.commander === id)
      .map((r) => r.points),
    ...pack.tracks
      .filter((t) => t.person === id)
      .map(({ waypoints }): Track => {
        const lngs = unwrapLngs(waypoints.map((w) => w[0]));
        return waypoints.map((w, i) => [lngs[i]!, w[1], Date.parse(w[2])]);
      }),
  ];
  if (tracks.length === 0) return fixed(placeAt(id));
  return tracks.flatMap((t) => pathDuring(t, Date.parse(beat.from), Date.parse(beat.to)));
}

const beats = packs.flatMap((pack) =>
  pack.beats.filter((b) => b.mapCues).map((beat) => ({ id: beat.id, pack, beat })),
);

it('has beats to check', () => expect(beats).not.toHaveLength(0));

it('draws the globe where MapLibre does', () => {
  // Read off `map.project` in MapLibre 6 on a 338 × 420 map, less its centre.
  const at = (point: Point) => offset([179, 37], 2.2, point, true)!.map(Math.round);
  expect(at([154.02, 44.52])).toEqual([-135, -77]);
  expect(at([203, 32])).toEqual([155, 19]);
});

it.each(beats)('$id keeps what its map cues show inside a phone’s map', ({ pack, beat }) => {
  const globe = pack.pack!.projection === 'globe';
  const cues = beat.mapCues!;
  const lost: string[] = [];
  cues.forEach((cue, i) => {
    const camera = cues.slice(0, i + 1).findLast((c) => c.camera)?.camera;
    const see = (what: string, points: Point[], margin: number) => {
      if (points.length === 0) lost.push(`${cue.atSec}s ${what}: not on the map`);
      // With no camera yet the map is where the beat's own framing put it.
      if (!camera) return;
      for (const point of points) {
        const at = offset(camera.center, camera.zoom, point, globe);
        if (at && fits(at, margin)) continue;
        const where = at ? at.map(Math.round).join(', ') : 'over the horizon';
        lost.push(
          `${cue.atSec}s ${what} at ${point.map((n) => n.toFixed(2)).join(', ')}: ${where}`,
        );
        return;
      }
    };
    if (cue.highlight) see(cue.highlight, whereIs(pack, beat, cue.highlight), MARGIN);
    const note = pack.pack!.annotations?.find((a) => a.id === cue.annotationId);
    const shown = note ? pointsOf(note) : [];
    if (note && shown.length > 0) see(note.id, shown, 0);
  });
  expect(lost.join('\n')).toBe('');
});
