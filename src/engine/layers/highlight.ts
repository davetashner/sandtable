/**
 * What the reader is pointing at in the dossier, ringed on the map
 * (sand-vys.5).
 *
 * The dossier hands over one entity id: the link under the pointer or the
 * keyboard, or failing that the open card. This finds what the map has drawn
 * for it and puts a brass ring there. It works from the tokens and commanders
 * already placed at this instant, so a ring moves with its army and an army
 * that is not on the map gets no ring.
 *
 * Pure, like the other layer builders. The caller owns the pulse.
 */
import type { Formation, Place } from '../../packs/schema/index.js';
import { tokenColor, type RGBA } from './colors.js';
import { COMMANDER_RADIUS, type CommanderDatum } from './commanders.js';
import type { TokenDatum } from './movement-layers.js';
import { circles, icons, labels, type MapImage, type PackLayer } from './pack-layers.js';
import { DEFAULT_PLACE_KINDS } from './places.js';

/** How far the ring stands off a token: clear of the approximate-position halo. */
const GAP = 9;
/** How far past the ring a pulse travels before it has faded out. */
const PULSE_REACH = 16;

export interface HighlightMark {
  id: string;
  position: [number, number];
  /** Radius of the ring in screen pixels. */
  radius: number;
  /**
   * The token itself, drawn again inside the ring. Armies in contact overlap,
   * and a ring round a token that lies under someone else's portrait reads as
   * a ring round that person.
   */
  raised?: { radius: number; color: RGBA; open: boolean; icon?: MapImage };
  /** Set where the map draws no label of its own: a palace, a harbour. */
  label?: string;
}

export interface HighlightSources {
  entityId: string | undefined;
  /** Where the entity is, for one the map has no token for: a battle, an event. */
  at?: readonly [number, number] | undefined;
  tokens: readonly TokenDatum[];
  commanders: readonly CommanderDatum[];
  formations: readonly Formation[];
  places: readonly Place[];
}

export function highlightMarks(o: HighlightSources): HighlightMark[] {
  const { entityId } = o;
  if (!entityId) return [];
  const tokenMark = (t: TokenDatum): HighlightMark => ({
    id: t.id,
    position: t.position,
    radius: t.radius * 1.3 + GAP,
    raised: { radius: t.radius * 1.3, color: t.color, open: t.approximate || t.hypothetical },
  });

  const token = o.tokens.find((t) => t.id === entityId);
  if (token) return [tokenMark(token)];

  const person = o.commanders.filter((c) => c.person === entityId);
  if (person.length > 0)
    return person.map((c) => ({
      id: c.id,
      position: c.position,
      radius: COMMANDER_RADIUS + GAP,
      raised: {
        radius: COMMANDER_RADIUS + 2,
        color: c.color,
        open: c.icon !== undefined,
        ...(c.icon ? { icon: c.icon } : {}),
      },
    }));

  // A commander with no portrait on the map, because the switch is off or the
  // pack does not track them, is where their command is.
  const commands = new Set(o.formations.filter((f) => f.commander === entityId).map((f) => f.id));
  if (commands.size > 0) return o.tokens.filter((t) => commands.has(t.id)).map(tokenMark);

  const place = o.places.find((p) => p.id === entityId);
  if (place)
    return [
      {
        id: place.id,
        position: place.lngLat,
        radius: 12,
        ...(DEFAULT_PLACE_KINDS.includes(place.kind) ? {} : { label: place.name }),
      },
    ];

  return o.at ? [{ id: entityId, position: [o.at[0], o.at[1]], radius: 16 }] : [];
}

/**
 * The rings. `pulse` runs 0 to 1 while one is travelling outwards; absent at
 * rest. None of it is selectable: the token underneath keeps its click.
 */
export function buildHighlightLayers(
  marks: readonly HighlightMark[],
  pulse: number | undefined,
): PackLayer[] {
  if (marks.length === 0) return [];
  const brass = tokenColor('--brass');
  const panel = tokenColor('--panel');
  const labelled = marks.filter((d) => d.label);
  const raised = marks.filter((d) => d.raised);
  const faces = raised.filter((d) => d.raised!.icon);
  const out: PackLayer[] = [];
  if (pulse !== undefined) {
    const faded: RGBA = [brass[0], brass[1], brass[2], Math.round(255 * (1 - pulse))];
    out.push(
      circles('highlight-pulse', marks, (d) => ({
        radius: d.radius + pulse * PULSE_REACH,
        stroke: faded,
        strokeWidth: 2,
      })),
    );
  }
  // A band of panel under the brass, so the ring reads on land, on sea and
  // over a route of any colour.
  out.push(
    circles('highlight-casing', marks, (d) => ({
      radius: d.radius,
      stroke: panel,
      strokeWidth: 6,
    })),
  );
  if (raised.length > 0)
    out.push(
      // The ground inside the ring first, so nothing under it shows through.
      circles('highlight-ground', raised, (d) => ({ radius: d.radius, fill: panel })),
      circles('highlight-token', raised, (d) => ({
        radius: d.raised!.radius,
        fill: d.raised!.open ? panel : d.raised!.color,
        stroke: d.raised!.color,
        strokeWidth: 2,
      })),
    );
  if (faces.length > 0)
    out.push(icons('highlight-portrait', faces, (d) => ({ image: d.raised!.icon! })));
  out.push(
    circles('highlight-ring', marks, (d) => ({
      radius: d.radius,
      stroke: brass,
      strokeWidth: 3,
    })),
  );
  if (labelled.length > 0)
    out.push(
      labels('highlight-labels', labelled, (d) => ({
        text: d.label!,
        size: 12,
        color: tokenColor('--ink'),
        halo: panel,
        at: { anchor: 'middle', baseline: 'bottom', offset: [0, -(d.radius + 5)] },
      })),
    );
  return out;
}
