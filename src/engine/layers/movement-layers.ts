/**
 * The movement layers — the geometry of `movement.ts` drawn on the map:
 * a faint ghost of the whole route, the travelled trail, a token at "now" and
 * its label, laid out against the other labels. Colours come from the design
 * tokens.
 *
 * Separate from `movement.ts` because that half is read by the dossier's
 * supply gauges, which are on screen before the map surface has loaded; this
 * half belongs to the map's chunk (ADR 0016, `sand-pmz.3`).
 */
import type { Formation, MovementMode, Side } from '../../packs/schema/index.js';
import { APPROX_MARK, confidenceAt, isApproximate } from '../confidence.js';
import { approxHalo, haloScale } from './approx-halo.js';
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

interface RouteDatum {
  id: string;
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
  /** Screen boxes of the token dots and their placed labels (empty without `project`). */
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
  const panel = tokenColor('--panel');
  const ink = tokenColor('--ink');
  const { onSelect } = o;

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
  }));
  const placement: ReadonlyMap<string, LabelPlacement> | undefined = o.project
    ? placeLabels(candidates, o.project, [], TOKEN_SLOTS)
    : undefined;
  const labelBoxes = o.project && placement ? occupiedBoxes(candidates, placement, o.project) : [];
  const labelData = placement
    ? tokens.filter((t) => placement.get(t.id)?.visible !== false)
    : tokens;

  const grown = (d: { id: string }) => (o.highlight === d.id ? 1.3 : 1);
  const layers: PackLayer[] = [
    // the whole route, faint — what is still to come
    lines('movement-ghost', routeData, (d) => ({
      color: [d.color[0], d.color[1], d.color[2], d.hypothetical ? 70 : 55],
      width: 2,
      mode: d.mode,
    })),
    // the travelled part, revealed by the clock
    lines('movement-trail', trailData, (d) => ({
      color: d.color,
      width: o.highlight === d.id ? 5 : 3.5,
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
