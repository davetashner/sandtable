import { createContext, useContext, useMemo } from 'react';
import { useViewState, useViewStateControls } from '../../engine/ClockContext.js';
import type { ClockRange } from '../../engine/clock.js';
import { layerOn } from '../../engine/url-state.js';
import type { ScienceCard, ScienceField } from '../../packs/schema/index.js';
import { packIndex, seed } from '../../packs/seed.js';
import { SCIENCE_FIELDS } from '../../ui/ScienceCardView.js';
import { stripRange, useFocus } from '../view/view.js';

export const MeanwhileCtx = createContext<ReturnType<typeof useMeanwhile> | null>(null);
export function useMeanwhileContext() {
  const v = useContext(MeanwhileCtx);
  if (!v) throw new Error('MeanwhileCtx missing');
  return v;
}

/** The layer switch a science field answers to: `meanwhile.physics`. */
const meanwhileLayer = (field: ScienceField) => `meanwhile.${field}`;

/**
 * "Meanwhile" reaches outside the campaign — special relativity in 1905,
 * Eddington's eclipse in 1919 — and the strip clamps anything outside its
 * range to an edge, which would pile half the layer on the last pixel. Only
 * cards the strip can place honestly get a ✦; the rest are reached from the
 * beat that names them (`links.science`) or from `?card=`.
 *
 * The rule is the strip's, not the campaign's: the ✦ layer means "at the same
 * time as what you are looking at", so it follows whichever window is drawn.
 * That is what gives the six post-1914 cards somewhere to be — the epilogue
 * chapter keeps its own 1915–1919 window (ADR 0015) and can place every one of
 * them where it belongs.
 */
export const onTheStrip = (c: ScienceCard, range: ClockRange) => {
  const at = packIndex.spans.science.get(c.id)!.from;
  return at >= range.start && at <= range.end;
};

/**
 * Science fields the timeline can show, and which are shown (all, by default).
 * The switches live in the URL so a link carries the timeline you filtered,
 * not the one the app opens with (sand-shn.3); on by default, so only the
 * fields you hid are written, as `-meanwhile.<field>`. A field with nothing on
 * the strip in front of the reader gets no chip, because the chip would toggle
 * nothing — mathematics has one card, Noether's, so its chip appears in the
 * epilogue chapter and nowhere else.
 */
export function useMeanwhile() {
  const focus = useFocus();
  const range = useMemo(() => stripRange(focus), [focus]);
  const available = useMemo(
    () =>
      SCIENCE_FIELDS.filter((f) => seed.science.some((c) => c.field === f && onTheStrip(c, range))),
    [range],
  );
  const { layers } = useViewState();
  const controls = useViewStateControls();
  const active = useMemo(
    () => new Set(available.filter((f) => layerOn(layers, meanwhileLayer(f), true))),
    [available, layers],
  );
  const toggle = (f: ScienceField) => controls?.setLayer(meanwhileLayer(f), !active.has(f), true);
  return { available, active, toggle };
}
