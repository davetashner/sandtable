/**
 * Commander tracks (sand-1l0.27): the men, as portrait tokens, moving with the
 * clock beside the armies they commanded.
 *
 * Two kinds, and the layer keeps the difference visible. An `hq` track is the
 * headquarters an army was run from — solid ring, and the UI calls it a
 * headquarters, because a pin on Koblenz is not a claim that Moltke was
 * standing there at that hour. A `journey` track is the man himself at the
 * hours the sources give, and rings dashed to say so.
 *
 * Pure, like the other layer builders: the caller supplies the clock, the
 * icons and the screen projection.
 */
import type { PersonTrack, Side } from '../../packs/schema/index.js';
import { APPROX_MARK, confidenceAt, isApproximate, waypointConfidence } from '../confidence.js';
import { unwrapLngs } from '../geo.js';
import { approxHalo, haloScale } from './approx-halo.js';
import { sideColor, tokenColor, type RGBA } from './colors.js';
import { positionAt } from './movement.js';
import { circles, icons, labels, type MapImage, type PackLayer } from './pack-layers.js';
import { PLACE_SLOTS, type LabelCandidate, type LabelPlacement } from './places.js';

/** Radius of a portrait token in screen pixels; the ring sits just outside it. */
export const COMMANDER_RADIUS = 13;

export interface CommanderDatum {
  /** The track's id — unique, and what a click reports. */
  id: string;
  person: string;
  name: string;
  kind: PersonTrack['kind'];
  /** "OHL", "GQG" — present on an hq track. */
  post: string | undefined;
  /** What the token reads: the name, and the headquarters when there is one. */
  tokenLabel: string;
  position: [number, number];
  color: RGBA;
  /** The circular portrait, when one has been made. */
  icon: MapImage | undefined;
  /**
   * The position at this instant is `low` or `contested` (`sand-23b.4`). The
   * portrait is left alone — ADR 0012 does not fade photographs — and the
   * qualification is carried outside it, by a dashed halo and an `≈`.
   */
  approximate: boolean;
}

export interface CommanderLayerOptions {
  tracks: PersonTrack[];
  now: number;
  sides: Side[];
  /**
   * person id → the name for the token. Short: a map at campaign zoom cannot
   * carry "Helmuth von Moltke the Younger" beside every other label.
   */
  label: (personId: string) => string | undefined;
  /** person id → circular portrait, once loaded. */
  icon: (personId: string) => MapImage | undefined;
  /** Screen-space label placement, as for places and tokens. */
  placement?: ReadonlyMap<string, LabelPlacement> | undefined;
  onSelect?: ((personId: string) => void) | undefined;
}

/**
 * Which commanders are on the map at `now`, and where. A track shows only
 * inside its own span: an hq track that has not begun is not yet a
 * headquarters, and a journey is over when the man got back.
 */
export function commandersAt(o: CommanderLayerOptions): CommanderDatum[] {
  const out: CommanderDatum[] = [];
  for (const tk of o.tracks) {
    // Continuous longitudes, so a man who crosses the antimeridian is
    // interpolated the short way rather than back across the world
    // (`sand-lry.22`); a track that never crosses is untouched.
    const lngs = unwrapLngs(tk.waypoints.map((w) => w[0]));
    const points = tk.waypoints.map(
      (w, i) => [lngs[i]!, w[1], Date.parse(w[2])] as [number, number, number],
    );
    const first = points[0]![2];
    const last = points[points.length - 1]![2];
    if (o.now < first || o.now > last) continue;
    const pos = positionAt(points, o.now);
    const approximate = isApproximate(
      confidenceAt(
        points.map((p) => p[2]),
        tk.waypoints.map((w) => waypointConfidence(w, tk.confidence)),
        o.now,
        tk.confidence,
      ),
    );
    const side = tk.side ? o.sides.find((x) => x.id === tk.side) : undefined;
    const name = o.label(tk.person) ?? tk.person;
    const post = tk.kind === 'hq' ? (tk.postShort ?? tk.post) : undefined;
    const mark = approximate ? `${APPROX_MARK} ` : '';
    out.push({
      id: tk.id,
      person: tk.person,
      name: o.label(tk.person) ?? tk.person,
      // An hq pin is a headquarters, not the man, and the token says so: the
      // reader should not read "Moltke" at Luxembourg as Moltke standing there
      // (sand-1l0.27). A journey is the man, and carries his name alone.
      tokenLabel: post ? `${mark}${name} · ${post}` : `${mark}${name}`,
      kind: tk.kind,
      post: tk.post,
      position: pos.lngLat,
      color: side ? sideColor(side, o.sides) : tokenColor('--brass'),
      icon: o.icon(tk.person),
      approximate,
    });
  }
  return out;
}

/** Label candidates for the placement pass — the commander's name, above the token. */
export function commanderLabelCandidates(data: CommanderDatum[]): LabelCandidate[] {
  return data.map((d) => ({
    id: d.id,
    text: d.tokenLabel,
    position: d.position,
    priority: 1,
    size: 11,
    gap: COMMANDER_RADIUS + 5,
    radius: COMMANDER_RADIUS + 2,
  }));
}

export const COMMANDER_SLOTS = PLACE_SLOTS;

export function buildCommanderLayers(o: CommanderLayerOptions): PackLayer[] {
  const data = commandersAt(o);
  const ink = tokenColor('--ink');
  const panel = tokenColor('--panel');
  const { onSelect } = o;

  return [
    // The dashed halo of an approximate position (`sand-23b.4`), outside the
    // ring: Heeringen's two dated facts a fortnight apart are not the same
    // kind of claim as Gallieni's hour-by-hour afternoon, and the map should
    // not draw them the same.
    icons(
      'commander-approx',
      data.filter((d) => d.approximate),
      (d) => ({ image: approxHalo(d.color), scale: haloScale(COMMANDER_RADIUS + 2, 3) }),
    ),
    // The ring: side colour, and heavier for a journey — a journey is the
    // man, an hq is a place, and they must not read the same.
    circles(
      'commander-rings',
      data,
      (d) => ({
        radius: COMMANDER_RADIUS + 2,
        fill: panel,
        stroke: d.color,
        strokeWidth: d.kind === 'journey' ? 3 : 2,
      }),
      onSelect && ((d) => onSelect(d.person)),
    ),
    // A commander whose portrait has not loaded (or who has none) is still on
    // the map — a filled disc in his side's colour, not a hole.
    circles(
      'commander-fallback',
      data.filter((d) => !d.icon),
      (d) => ({ radius: COMMANDER_RADIUS, fill: d.color }),
    ),
    icons(
      'commander-portraits',
      data.filter((d) => d.icon),
      (d) => ({ image: d.icon! }),
    ),
    labels(
      'commander-labels',
      data.filter((d) => o.placement?.get(d.id)?.visible !== false),
      (d) => ({
        text: d.tokenLabel,
        size: 11,
        color: ink,
        halo: panel,
        at: o.placement?.get(d.id) ?? {
          anchor: 'middle',
          baseline: 'bottom',
          offset: [0, -(COMMANDER_RADIUS + 5)],
        },
      }),
    ),
  ];
}
