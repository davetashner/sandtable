/**
 * Tally markers (sand-1l0.19): a ring where strength left (or arrived) once
 * the clock has passed the entry — with a short label — so the right wing's
 * bleeding is on the map as well as in the ledger. Pure.
 */
import type { Tally } from '../../packs/schema/index.js';
import { tokenColor } from './colors.js';
import { deltaLabel } from '../tally.js';
import { circles, labels, type PackLayer } from './pack-layers.js';
import { PLACE_SLOTS, type LabelCandidate, type LabelPlacement } from './places.js';

export interface MarkerDatum {
  id: string;
  tallyId: string;
  position: [number, number];
  /** What the marker reads: the delta and its unit. */
  label: string;
  /** What the ledger says happened — "to East Prussia" (sand-pmz.11). */
  entryLabel: string;
  sign: 'minus' | 'plus' | 'zero';
}

export interface TallyLayerOptions {
  tallies: Tally[];
  now: number;
  onSelect?: (tallyId: string) => void;
  /**
   * Screen-space label placement, as for places and tokens (sand-320): a
   * marker sits where an army passed, so its label collides with the army's
   * and with the towns around it unless it joins the same layout pass
   * (sand-1l0.15).
   */
  placement?: ReadonlyMap<string, LabelPlacement> | undefined;
}

/** The markers visible at `now` — the data behind both layers, and the label candidates. */
export function tallyMarkers(tallies: Tally[], now: number): MarkerDatum[] {
  const data: MarkerDatum[] = [];
  for (const t of tallies) {
    for (const e of t.entries) {
      if (!e.lngLat || Date.parse(e.at) > now) continue;
      data.push({
        id: `${t.id}/${e.id}`,
        tallyId: t.id,
        position: e.lngLat,
        label: `${deltaLabel(e.delta)} ${t.unit === 'corps' && Math.abs(e.delta) === 1 ? 'corps' : t.unit}`,
        entryLabel: e.label,
        sign: e.delta < 0 ? 'minus' : e.delta > 0 ? 'plus' : 'zero',
      });
    }
  }
  return data;
}

/** Label candidates for the markers, for `placeLabels`. The ring is 9px. */
export function tallyLabelCandidates(tallies: Tally[], now: number): LabelCandidate[] {
  return tallyMarkers(tallies, now).map((d) => ({
    id: d.id,
    text: d.label,
    position: d.position,
    priority: 2,
    size: 11,
    gap: 13,
    radius: 10,
  }));
}

export const TALLY_SLOTS = PLACE_SLOTS;

export function buildTallyLayers(o: TallyLayerOptions): PackLayer[] {
  const data = tallyMarkers(o.tallies, o.now);
  const brass = tokenColor('--brass');
  const panel = tokenColor('--panel');
  const ink = tokenColor('--ink');
  const red = tokenColor('--accent-red');
  const { onSelect } = o;
  return [
    circles(
      'tally-markers',
      data,
      (d) => ({ radius: 9, stroke: d.sign === 'minus' ? red : brass, strokeWidth: 2 }),
      onSelect && ((d) => onSelect(d.tallyId)),
    ),
    labels(
      'tally-marker-labels',
      data.filter((d) => o.placement?.get(d.id)?.visible !== false),
      (d) => ({
        text: d.label,
        size: 11,
        color: d.sign === 'minus' ? red : ink,
        halo: panel,
        at: o.placement?.get(d.id) ?? { anchor: 'start', baseline: 'center', offset: [13, 0] },
      }),
    ),
  ];
}
