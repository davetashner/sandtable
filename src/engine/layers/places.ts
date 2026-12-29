/**
 * Places layer — cities and fortresses from the shared registry as quiet
 * reference points under the armies: a dot for towns and cities, a ringed
 * dot for fortresses (the fortress rings and the French fortress line are
 * part of the 1914 argument), labels that stay readable over the basemap.
 * Pure; colours from the design tokens.
 */
import type { Place } from '../../packs/schema/index.js';
import { tokenColor } from './colors.js';
import { circles, labels, type PackLayer } from './pack-layers.js';

interface PlaceDatum {
  id: string;
  name: string;
  position: [number, number];
  fortress: boolean;
  city: boolean;
}

export interface PlacesLayerOptions {
  places: Place[];
  /** Only these kinds are drawn (default: cities, towns, fortresses). */
  kinds?: Place['kind'][];
  /**
   * Where each label goes (from `placeLabels`, recomputed on map moves);
   * labels without an entry sit to the right of their dot.
   */
  placement?: ReadonlyMap<string, LabelPlacement> | undefined;
}

/** Kinds drawn (dot + label) by default; MapSurface also hides basemap labels near these. */
export const DEFAULT_PLACE_KINDS: Place['kind'][] = ['city', 'town', 'fortress'];
const DEFAULT_KINDS = DEFAULT_PLACE_KINDS;

// ---------------------------------------------------------------- placement

/**
 * Label placement — MapLibre's collision index holds symbols and nothing else,
 * so it cannot keep a label off a token or a town's dot. We place the pack's
 * few labels ourselves (sand-320): greedy by priority (city > fortress >
 * town), trying right, left, below and above of the dot in screen space,
 * hiding a label only when no slot is free. Pure: the caller projects lng/lat
 * to pixels (MapLibre's `map.project`).
 */
export interface LabelPlacement {
  anchor: 'start' | 'end' | 'middle';
  baseline: 'center' | 'top' | 'bottom';
  /** Pixel offset from the dot. */
  offset: [number, number];
  visible: boolean;
  /** Screen box the label occupies when visible (for later passes to avoid). */
  box?: Box;
}

export type LabelSlot =
  | 'right'
  | 'left'
  | 'below'
  | 'above'
  | 'upper-right'
  | 'upper-left'
  | 'lower-right'
  | 'lower-left';

export interface LabelCandidate {
  id: string;
  text: string;
  position: [number, number];
  /** Higher wins. */
  priority: number;
  /** Font size in px. */
  size: number;
  /** Gap between dot and text in px (fortress rings need more). */
  gap: number;
  /** Radius of the dot itself in px (an obstacle for every other label); default 4. */
  radius?: number;
  /**
   * The screen box of the item's own arrowhead, an obstacle for every label. In
   * the slot it points into, this item's label stands beyond it.
   */
  head?: Box | undefined;
}

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const PAD = 2;
const overlaps = (a: Box, b: Box) =>
  a.x0 < b.x1 + PAD && a.x1 + PAD > b.x0 && a.y0 < b.y1 + PAD && a.y1 + PAD > b.y0;

const shifted = (b: Box, [dx, dy]: readonly [number, number]): Box => ({
  x0: b.x0 + dx,
  y0: b.y0 + dy,
  x1: b.x1 + dx,
  y1: b.y1 + dy,
});

/** Rough text extent: IBM Plex Sans at ~0.55em per glyph. */
export const textWidth = (text: string, size: number) => Math.ceil(text.length * size * 0.55) + 2;

const SLOT_DEFS: Record<LabelSlot, Omit<LabelPlacement, 'visible' | 'offset' | 'box'>> = {
  right: { anchor: 'start', baseline: 'center' },
  left: { anchor: 'end', baseline: 'center' },
  below: { anchor: 'middle', baseline: 'top' },
  above: { anchor: 'middle', baseline: 'bottom' },
  'upper-right': { anchor: 'start', baseline: 'bottom' },
  'upper-left': { anchor: 'end', baseline: 'bottom' },
  'lower-right': { anchor: 'start', baseline: 'top' },
  'lower-left': { anchor: 'end', baseline: 'top' },
};
/** Places read best to the right of their dot; tokens carry their label above; diagonals last. */
export const PLACE_SLOTS: LabelSlot[] = [
  'right',
  'left',
  'below',
  'above',
  'upper-right',
  'lower-right',
  'upper-left',
  'lower-left',
];
export const TOKEN_SLOTS: LabelSlot[] = [
  'above',
  'right',
  'left',
  'below',
  'upper-right',
  'upper-left',
  'lower-right',
  'lower-left',
];
/** Diagonal slots sit at gap/√2 on each axis. */
const DIAG = Math.SQRT1_2;

function offsetFor(name: LabelSlot, gap: number): [number, number] {
  const g = gap * DIAG;
  switch (name) {
    case 'right':
      return [gap, 0];
    case 'left':
      return [-gap, 0];
    case 'below':
      return [0, gap];
    case 'above':
      return [0, -gap];
    case 'upper-right':
      return [g, -g];
    case 'upper-left':
      return [-g, -g];
    case 'lower-right':
      return [g, g];
    default:
      return [-g, g];
  }
}

/** The box of a `w`×`h` label in a slot, `[dx, dy]` from its point. */
function boxFor(name: LabelSlot, [dx, dy]: [number, number], w: number, h: number): Box {
  const slot = SLOT_DEFS[name];
  const x0 = slot.anchor === 'start' ? dx : slot.anchor === 'end' ? dx - w : dx - w / 2;
  const y0 = slot.baseline === 'top' ? dy : slot.baseline === 'bottom' ? dy - h : dy - h / 2;
  return { x0, y0, x1: x0 + w, y1: y0 + h };
}

/**
 * The offsets that stand a label past the item's own arrowhead, on the four
 * sides a head can point to; the corners have none. In line with the point
 * first, then with the head, which leans the way its arrow does. `head` is
 * measured from the item's point.
 */
function offsetsPast(name: LabelSlot, head: Box): [number, number][] {
  const midX = (head.x0 + head.x1) / 2;
  const midY = (head.y0 + head.y1) / 2;
  const off = PAD + 1;
  switch (name) {
    case 'above':
      return [0, midX].map((x) => [x, head.y0 - off]);
    case 'below':
      return [0, midX].map((x) => [x, head.y1 + off]);
    case 'right':
      return [0, midY].map((y) => [head.x1 + off, y]);
    case 'left':
      return [0, midY].map((y) => [head.x0 - off, y]);
    default:
      return [];
  }
}

export function placeLabels(
  items: LabelCandidate[],
  project: (lngLat: [number, number]) => [number, number] | null,
  /** Pixel boxes that labels must also avoid (tokens, other labels). */
  obstacles: Box[] = [],
  slots: LabelSlot[] = PLACE_SLOTS,
): Map<string, LabelPlacement> {
  const out = new Map<string, LabelPlacement>();
  const placed: Box[] = [...obstacles, ...items.flatMap((it) => it.head ?? [])];
  const order = [...items].sort(
    (a, b) => b.priority - a.priority || a.text.localeCompare(b.text) || a.id.localeCompare(b.id),
  );
  // Dots themselves are obstacles for every label (a label must not cover another dot).
  const dots = new Map<string, Box>();
  const px = new Map<string, [number, number]>();
  for (const it of order) {
    const p = project(it.position);
    if (!p) continue;
    px.set(it.id, p);
    const r = it.radius ?? 4;
    dots.set(it.id, { x0: p[0] - r, y0: p[1] - r, x1: p[0] + r, y1: p[1] + r });
  }
  const hidden = (it: LabelCandidate): LabelPlacement => ({
    anchor: 'start',
    baseline: 'center',
    offset: [it.gap, 0],
    visible: false,
  });
  for (const it of order) {
    const p = px.get(it.id);
    if (!p) {
      out.set(it.id, hidden(it));
      continue;
    }
    const w = textWidth(it.text, it.size);
    const h = it.size + 2;
    const boxAt = (name: LabelSlot, offset: [number, number]) =>
      shifted(boxFor(name, offset, w, h), p);
    const free = (box: Box) =>
      ![...dots].some(([id, d]) => id !== it.id && overlaps(box, d)) &&
      !placed.some((b) => overlaps(box, b));
    let chosen: LabelPlacement | undefined;
    for (const name of slots) {
      const near = offsetFor(name, it.gap);
      const offsets =
        it.head && overlaps(boxAt(name, near), it.head)
          ? offsetsPast(name, shifted(it.head, [-p[0], -p[1]]))
          : [near];
      const offset = offsets.find((o) => free(boxAt(name, o)));
      if (!offset) continue;
      const box = boxAt(name, offset);
      chosen = { ...SLOT_DEFS[name], offset, visible: true, box };
      placed.push(box);
      break;
    }
    out.set(it.id, chosen ?? hidden(it));
  }
  return out;
}

/** Screen boxes of the placed labels, the dots and their arrowheads — obstacles for a later pass. */
export function occupiedBoxes(
  items: LabelCandidate[],
  placement: ReadonlyMap<string, LabelPlacement>,
  project: (lngLat: [number, number]) => [number, number] | null,
): Box[] {
  const out: Box[] = [];
  for (const it of items) {
    const p = project(it.position);
    if (p) {
      const r = it.radius ?? 4;
      out.push({ x0: p[0] - r, y0: p[1] - r, x1: p[0] + r, y1: p[1] + r });
    }
    if (it.head) out.push(it.head);
    const pl = placement.get(it.id);
    if (pl?.visible && pl.box) out.push(pl.box);
  }
  return out;
}

/** The label candidates for the drawn places (shared by MapSurface and tests). */
export function placeLabelCandidates(
  places: Place[],
  kinds = DEFAULT_PLACE_KINDS,
): LabelCandidate[] {
  const set = new Set(kinds);
  return places
    .filter((p) => set.has(p.kind))
    .map((p) => ({
      id: p.id,
      text: p.name,
      position: p.lngLat,
      priority: p.kind === 'city' ? 2 : p.kind === 'fortress' ? 1 : 0,
      size: p.kind === 'city' ? 12 : 11,
      gap: p.kind === 'fortress' ? 11 : 7,
    }));
}

export function buildPlacesLayers(o: PlacesLayerOptions): PackLayer[] {
  const kinds = new Set(o.kinds ?? DEFAULT_KINDS);
  const data: PlaceDatum[] = o.places
    .filter((p) => kinds.has(p.kind))
    .map((p) => ({
      id: p.id,
      name: p.name,
      position: p.lngLat,
      fortress: p.kind === 'fortress',
      city: p.kind === 'city',
    }));
  const ink = tokenColor('--ink');
  const panel = tokenColor('--panel');
  const brass = tokenColor('--brass');
  const muted = tokenColor('--muted');

  return [
    circles(
      'places-fort-ring',
      data.filter((d) => d.fortress),
      () => ({ radius: 7, stroke: brass, strokeWidth: 1.5 }),
    ),
    circles('places-dots', data, (d) => ({
      radius: d.city ? 3.2 : 2.4,
      fill: d.fortress ? brass : ink,
      stroke: panel,
      strokeWidth: 1,
    })),
    labels(
      'places-labels',
      data.filter((d) => o.placement?.get(d.id)?.visible !== false),
      (d) => ({
        text: d.name,
        size: d.city ? 12 : 11,
        color: d.fortress ? brass : muted,
        halo: panel,
        at: o.placement?.get(d.id) ?? {
          anchor: 'start',
          baseline: 'center',
          offset: [d.fortress ? 11 : 7, 0],
        },
      }),
    ),
  ];
}
