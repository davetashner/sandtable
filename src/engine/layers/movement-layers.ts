/**
 * The movement layers — the geometry of `movement.ts` drawn on the map:
 * a faint ghost of the whole route, the travelled trail as a staff-map arrow
 * whose weight is the formation's (sand-4ft.3), a token at "now" and its label,
 * laid out against the other labels. Colours come from the design tokens.
 *
 * Separate from `movement.ts` because that half is read by the dossier's
 * supply gauges, which are on screen before the map surface has loaded; this
 * half belongs to the map's chunk (ADR 0016, `sand-pmz.3`).
 */
import type { Formation, MovementMode, Side } from '../../packs/schema/index.js';
import { APPROX_MARK, confidenceAt, isApproximate } from '../confidence.js';
import { approxHalo, haloScale } from './approx-halo.js';
import { ARROW_HEAD, arrowHead, arrowHeadBox } from './arrow-head.js';
import { type RGBA, sideColor, tokenColor } from './colors.js';
import { circles, icons, labels, lines, type PackLayer } from './pack-layers.js';
import {
  occupiedBoxes,
  placeLabels,
  TOKEN_SLOTS,
  type Box,
  type LabelCandidate,
  type LabelPlacement,
} from './places.js';
import {
  bearingBetween,
  dissolvedBy,
  existsAt,
  isTransfer,
  modeAt,
  positionAt,
  type ComposedRoute,
  type Position,
} from './movement.js';

export interface MovementLayerOptions {
  routes: ComposedRoute[];
  /** Epoch ms. */
  now: number;
  /** Epoch ms; timestamps are seconds from here (keeps float precision). */
  rangeStart: number;
  sides: Side[];
  /** Highlight one formation (hover, or its card open). */
  highlight?: string;
  /** Called when a token is clicked. */
  onSelect?: (formationId: string) => void;
  /**
   * Screen projection (MapLibre's map.project). When given, token labels are
   * laid out against each other — above, then right, left, below of the
   * token; hidden only when boxed in — and `buildMovementScene` reports the
   * boxes they occupy so place labels can keep clear of them (sand-4xz).
   */
  project?: ((lngLat: [number, number]) => [number, number] | null) | undefined;
}

/**
 * The part of a leg already travelled at `currentTime`, in the same seconds-
 * from-range-start clock the timestamps use (`sand-pmz.40`).
 *
 * The final point is interpolated, not snapped to the last waypoint, so the
 * trail ends exactly under the token rather than lagging it by up to a leg.
 * Returns fewer than two points when nothing has been travelled yet, which is
 * a path with nothing to draw.
 */
export function travelledPath(
  path: readonly [number, number][],
  timestamps: readonly number[],
  currentTime: number,
): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < path.length; i++) {
    const t = timestamps[i];
    const p = path[i];
    if (t === undefined || p === undefined) break;
    if (t <= currentTime) {
      out.push([p[0], p[1]]);
      continue;
    }
    // The clock is part-way along this segment: cut it where the clock is.
    const prevT = timestamps[i - 1];
    const prevP = path[i - 1];
    if (prevT === undefined || prevP === undefined) break;
    const span = t - prevT;
    const f = span > 0 ? (currentTime - prevT) / span : 0;
    if (f > 0) out.push([prevP[0] + (p[0] - prevP[0]) * f, prevP[1] + (p[1] - prevP[1]) * f]);
    break;
  }
  return out;
}

/**
 * The width of a formation's arrow at its head, in screen pixels, by echelon.
 * Far enough apart that a known strength (±10%, below) never lifts a formation
 * over the echelon above it.
 */
const ECHELON_WIDTH: Record<Formation['kind'], number> = {
  'army-group': 6.25,
  army: 5,
  fleet: 5,
  corps: 3.6,
  squadron: 2.9,
  division: 2.9,
  other: 2.9,
  garrison: 2.3,
  brigade: 2.3,
  flotilla: 2.3,
  detachment: 1.8,
  regiment: 1.8,
};

/** An ordinary establishment, which a formation's own strength is read against. */
const ESTABLISHMENT: Partial<
  Record<Formation['kind'], { men: number; corps?: number; divisions?: number }>
> = {
  'army-group': { men: 600_000, corps: 12, divisions: 25 },
  army: { men: 200_000, corps: 4, divisions: 9 },
  corps: { men: 40_000, divisions: 2 },
  division: { men: 17_000 },
};

/**
 * How heavy a formation's arrow is drawn: its echelon's width, nudged by the
 * strength the pack gives it. A tenth either way at most, because half the
 * formations have no figure and must not look weaker for it.
 */
export function forceWidth({ kind, strength }: Pick<Formation, 'kind' | 'strength'>): number {
  const usual = ESTABLISHMENT[kind];
  const ratios = usual
    ? (['men', 'corps', 'divisions'] as const).map((k) => (strength?.[k] ?? 0) / (usual[k] ?? 1))
    : [];
  const ratio = ratios.find((r) => r > 0) ?? 1;
  const nudge = Math.min(1.1, Math.max(0.9, 1 + 0.1 * Math.log2(ratio)));
  return ECHELON_WIDTH[kind] * nudge;
}

type LngLat = [number, number];

/** How many widths a trail steps through from tail to head: under a pixel apart. */
const TAPER_STEPS = 8;
/** The tail's width, as a share of the head's. */
const TAPER_TAIL = 0.4;

/** Length on the ground, near enough to share out a taper. */
const spanOf = (a: LngLat, b: LngLat) =>
  Math.hypot((b[0] - a[0]) * Math.cos(((a[1] + b[1]) / 2) * (Math.PI / 180)), b[1] - a[1]);

/**
 * One formation's trail, cut into pieces that widen towards its head. MapLibre
 * draws a line at one width, so a tapered one is several. The taper runs over
 * every leg together: a route written in three legs is still one arrow.
 */
export function taper(legs: readonly LngLat[][]): { path: LngLat[]; share: number }[] {
  const total = legs.reduce(
    (sum, path) => sum + path.slice(1).reduce((s, p, i) => s + spanOf(path[i]!, p), 0),
    0,
  );
  const share = (step: number) => TAPER_TAIL + ((1 - TAPER_TAIL) * (step + 1)) / TAPER_STEPS;
  if (total === 0) return legs.map((path) => ({ path, share: 1 }));
  const out: { path: LngLat[]; share: number }[] = [];
  let step = 0;
  let done = 0;
  for (const path of legs) {
    let piece: LngLat[] = path.slice(0, 1);
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1]!;
      const b = path[i]!;
      const length = spanOf(a, b);
      while (step < TAPER_STEPS - 1 && ((step + 1) * total) / TAPER_STEPS < done + length) {
        const f = (((step + 1) * total) / TAPER_STEPS - done) / length;
        const cut: LngLat = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
        out.push({ path: [...piece, cut], share: share(step) });
        piece = [cut];
        step += 1;
      }
      piece.push(b);
      done += length;
    }
    if (piece.length > 1) out.push({ path: piece, share: share(step) });
  }
  return out;
}

/**
 * Which way a trail points at its tip. Read back past any stretch spent
 * standing still, so an army that has halted keeps the heading it arrived on;
 * undefined for one that has not moved.
 */
export function headingOf(legs: readonly LngLat[][]): number | undefined {
  const path = legs.flat();
  const tip = path.at(-1);
  const from = tip && path.reverse().find((p) => spanOf(p, tip) > 1e-6);
  return from && bearingBetween(from, tip);
}

/**
 * A point a little way along a heading, a kilometre or so off. Projecting it
 * is what says which way the heading runs on a turned map or a globe.
 */
const ahead = ([lng, lat]: LngLat, bearing: number): LngLat => {
  const rad = (bearing * Math.PI) / 180;
  return [
    lng + (0.01 * Math.sin(rad)) / Math.cos((lat * Math.PI) / 180),
    lat + 0.01 * Math.cos(rad),
  ];
};

interface ArrowDatum {
  id: string;
  position: LngLat;
  bearing: number;
  color: RGBA;
  /** Length of the head, in screen pixels. */
  head: number;
  /** How far ahead of the tip the middle of the head sits, clear of the token. */
  forward: number;
}

interface RouteDatum {
  id: string;
  /** Width at the head of the arrow, from the formation's weight. */
  width: number;
  mode: MovementMode;
  /** Anything but a march is dashed. */
  dashed: boolean;
  path: [number, number][];
  timestamps: number[];
  color: RGBA;
  hypothetical: boolean;
}

export interface TokenDatum {
  id: string;
  /** What kind of formation it is — "Army", "Corps" — for anything that has to name it. */
  kind: Formation['kind'];
  /** Whose it is; the roster names the side the map draws in colour. */
  sideId: string;
  label: string;
  position: [number, number];
  color: RGBA;
  radius: number;
  phase: Position['phase'];
  hypothetical: boolean;
  /**
   * The position at this instant is `low` or `contested` (`sand-23b.4`) — the
   * token opens, wears a dashed halo and takes an `≈` in front of its label.
   */
  approximate: boolean;
}

/**
 * The formations on the map at `now`, in route order — the data behind the
 * token layer, and what the map's keyboard roster reads (sand-pmz.11). Pure,
 * and the rules about who is on the map live here rather than in the layer,
 * so the roster and the tokens cannot disagree about what is drawn.
 */
export function movementTokens(
  o: Pick<MovementLayerOptions, 'routes' | 'now' | 'sides'>,
): TokenDatum[] {
  const tokens: TokenDatum[] = [];
  for (const r of o.routes) {
    const pos = positionAt(r.points, o.now);
    // Before its route begins a formation shows only once it exists — from
    // its concentration date (an army deploying), never for one not yet
    // formed (the French 6th and 9th Armies, the Army of Alsace).
    if (pos.phase === 'before' && !existsAt(r.formation, o.now)) continue;
    if (dissolvedBy(r.formation, o.now)) continue;
    // a rail/sea/air leg is a transfer: the token exists on the map only while
    // it is under way. A motor leg is not — the column is on the road, and on
    // the map, before and after it drives.
    if (isTransfer(modeAt(r.legs, o.now)) && pos.phase !== 'moving') continue;
    const approximate = isApproximate(
      confidenceAt(
        r.points.map((p) => p[2]),
        r.confidences,
        o.now,
        r.confidence,
      ),
    );
    tokens.push({
      id: r.formation.id,
      kind: r.formation.kind,
      sideId: r.side.id,
      label: approximate
        ? `${APPROX_MARK} ${r.formation.short ?? r.formation.name}`
        : (r.formation.short ?? r.formation.name),
      position: pos.lngLat,
      color: sideColor(r.side, o.sides),
      radius: RADIUS[r.formation.kind] ?? 5,
      phase: pos.phase,
      hypothetical: r.hypothetical,
      approximate,
    });
  }
  return tokens;
}

const RADIUS: Partial<Record<Formation['kind'], number>> = {
  'army-group': 9,
  army: 7.5,
  corps: 6,
  division: 5,
  brigade: 4.5,
  regiment: 4,
  detachment: 4,
  garrison: 5,
  fleet: 7.5,
  squadron: 5,
  flotilla: 4.5,
  other: 5,
};

const LABEL_PRIORITY: Partial<Record<Formation['kind'], number>> = {
  'army-group': 6,
  army: 5,
  fleet: 5,
  corps: 4,
  other: 3,
  division: 3,
  squadron: 3,
  garrison: 2,
  brigade: 2,
  flotilla: 2,
  detachment: 1,
  regiment: 1,
};

/** The layers for the current instant. Rebuild every tick. */
export function buildMovementLayers(o: MovementLayerOptions): PackLayer[] {
  return buildMovementScene(o).layers;
}

export interface MovementScene {
  layers: PackLayer[];
  /** The formations drawn at this instant (sand-pmz.11). */
  tokens: TokenDatum[];
  /** Screen boxes of the arrowheads, the token dots and their placed labels (empty without `project`). */
  labelBoxes: Box[];
}

/** Layers plus the screen space the tokens and their labels occupy. */
export function buildMovementScene(o: MovementLayerOptions): MovementScene {
  // one datum per leg, so a route that marched, entrained and marched again
  // draws each stretch the way that stretch was covered
  const routeData: RouteDatum[] = o.routes.flatMap((r) =>
    r.legs
      .filter((leg) => leg.points.length > 1)
      .map((leg) => ({
        id: r.formation.id,
        width: forceWidth(r.formation),
        mode: leg.mode,
        path: leg.points.map((p) => [p[0], p[1]] as [number, number]),
        timestamps: leg.points.map((p) => (p[2] - o.rangeStart) / 1000),
        color: sideColor(r.side, o.sides),
        hypothetical: r.hypothetical,
        dashed: leg.mode !== 'march',
      })),
  );
  const tokens = movementTokens(o);
  const currentTime = (o.now - o.rangeStart) / 1000;
  // Only the legs with something travelled; a path of one point draws nothing.
  const trailData: RouteDatum[] = routeData
    .map((d) => ({ ...d, path: travelledPath(d.path, d.timestamps, currentTime) }))
    .filter((d) => d.path.length > 1);
  const legsById = new Map<string, RouteDatum[]>();
  for (const d of trailData) legsById.set(d.id, [...(legsById.get(d.id) ?? []), d]);
  const tokenById = new Map(tokens.map((t) => [t.id, t]));
  const pieces: { id: string; path: LngLat[]; color: RGBA; width: number }[] = [];
  const arrows: ArrowDatum[] = [];
  for (const [id, legs] of legsById) {
    const { color, width } = legs[0]!;
    const paths = legs.map((d) => d.path);
    for (const { path, share } of taper(paths))
      pieces.push({ id, path, color, width: width * share });
    const bearing = headingOf(paths);
    if (bearing === undefined) continue;
    const token = tokenById.get(id);
    const head = 4 + width * 1.7;
    // Past the disc, past the halo an approximate one wears, and past the ring
    // round a highlighted one, whose ground would cover it.
    const clear = !token
      ? 0
      : o.highlight === id
        ? token.radius * 1.3 + 13
        : token.radius + (token.approximate ? 6 : 0);
    arrows.push({
      id,
      position: paths.at(-1)!.at(-1)!,
      bearing,
      color,
      head,
      forward: clear + head / 2 - 1,
    });
  }
  const panel = tokenColor('--panel');
  const ink = tokenColor('--ink');
  const { onSelect } = o;

  // The arrowheads take their space first: a head goes where its army is going,
  // and a label can go somewhere else.
  const heads = new Map<string, Box>();
  for (const a of arrows) {
    const at = o.project?.(a.position);
    const on = at && o.project?.(ahead(a.position, a.bearing));
    if (on) heads.set(a.id, arrowHeadBox(at, on, a));
  }
  // A formation that has arrived by train leaves its arrow and takes its token.
  const orphans = [...heads].filter(([id]) => !tokenById.has(id)).map(([, box]) => box);

  // Label layout against each other (sand-4xz); without a projection every
  // label sits above its token as before.
  const kindOf = new Map(o.routes.map((r) => [r.formation.id, r.formation.kind]));
  const candidates: LabelCandidate[] = tokens.map((t) => ({
    id: t.id,
    text: t.label,
    position: t.position,
    priority: LABEL_PRIORITY[kindOf.get(t.id) ?? 'other'] ?? 3,
    size: 12,
    gap: t.radius + 5,
    radius: t.radius + 2,
    head: heads.get(t.id),
  }));
  const placement: ReadonlyMap<string, LabelPlacement> | undefined = o.project
    ? placeLabels(candidates, o.project, orphans, TOKEN_SLOTS)
    : undefined;
  const labelBoxes =
    o.project && placement ? [...orphans, ...occupiedBoxes(candidates, placement, o.project)] : [];
  const labelData = placement
    ? tokens.filter((t) => placement.get(t.id)?.visible !== false)
    : tokens;

  const grown = (d: { id: string }) => (o.highlight === d.id ? 1.3 : 1);
  const layers: PackLayer[] = [
    // the whole route, faint — what is still to come
    lines('movement-ghost', routeData, (d) => ({
      color: [d.color[0], d.color[1], d.color[2], d.hypothetical ? 70 : 55],
      width: Math.max(1.25, d.width * 0.45),
      mode: d.mode,
    })),
    // the travelled part, revealed by the clock and widening to its head. Its
    // rows are the legs; the pieces are only how the taper is drawn.
    {
      ...lines('movement-trail', pieces, (d) => ({
        color: d.color,
        width: d.width * (o.highlight === d.id ? 1.4 : 1),
      })),
      data: trailData,
    },
    // the head, at the leading tip and just ahead of the token standing on it
    icons('movement-arrows', arrows, (d) => ({
      image: arrowHead(d.color, panel),
      scale: d.head / ARROW_HEAD,
      heading: { bearing: d.bearing, forward: d.forward },
    })),
    // The dashed halo of an approximate position (`sand-23b.4`): the token is
    // the middle of a zone, not a pin. Drawn under the token so the token
    // keeps its edge, and in the side's own colour so it reads as part of the
    // token rather than as a warning.
    icons(
      'movement-approx',
      tokens.filter((d) => d.approximate),
      (d) => ({ image: approxHalo(d.color), scale: haloScale(d.radius * grown(d)) }),
    ),
    // tokens at "now"
    circles(
      'movement-tokens',
      tokens,
      (d) => {
        // A closed disc is a position the sources give. An approximate one
        // opens — the fill all but empties and the outline, in the side's
        // colour, becomes the token — so the two do not differ by colour alone.
        const alpha = d.phase === 'before' ? 120 : 255;
        return {
          radius: d.radius * grown(d),
          fill: [
            d.color[0],
            d.color[1],
            d.color[2],
            d.approximate ? Math.round(alpha * 0.22) : alpha,
          ],
          stroke: d.approximate ? d.color : panel,
          strokeWidth: d.approximate ? 2 : 1.5,
        };
      },
      onSelect && ((d) => onSelect(d.id)),
    ),
    labels('movement-labels', labelData, (d) => ({
      text: d.label,
      size: 12,
      color: ink,
      halo: panel,
      at: placement?.get(d.id) ?? {
        anchor: 'middle',
        baseline: 'bottom',
        offset: [0, -(d.radius + 5)],
      },
    })),
  ];
  return { layers, tokens, labelBoxes };
}
