import { useEffect, useRef } from 'react';
import {
  useClockControls,
  useClockSelector,
  useViewStateControls,
} from '../../engine/ClockContext.js';
import { decisionCrossed } from '../../engine/decisions.js';
import { packIndex, seed } from '../../packs/seed.js';
import { useTour } from '../tour/tour-context.js';
import { useCard } from '../view/useCard.js';
import { useBranch, useFocus } from '../view/view.js';

/**
 * The campaign pauses at a decision point (sand-1l0.22): when playback crosses
 * one on the historical branch outside a zoom-in with no card open, the clock
 * stops and the decision card opens. Each decision interrupts once per visit.
 */
export function DecisionPauser() {
  const now = useClockSelector((s) => s.now);
  const clock = useClockControls();
  const branch = useBranch();
  const focus = useFocus();
  // The card on screen, not the URL's slot: a link to a place fills the slot
  // with an id no card view answers to, and nothing is open to interrupt.
  const cardOpen = useCard() !== undefined;
  const controls = useViewStateControls();
  // A guided tour opens the decisions it wants, in its own order (sand-1l0.14).
  const touring = useTour().pos !== undefined;
  const before = useRef(now);
  const seen = useRef(new Set<string>());
  useEffect(() => {
    const prev = before.current;
    before.current = now;
    if (touring || !clock.get().playing || branch.kind !== 'historical' || focus || cardOpen)
      return;
    const hit = decisionCrossed(seed.decisions, prev, now, seen.current, packIndex.spans.decisions);
    if (!hit) return;
    seen.current.add(hit.id);
    clock.pause();
    controls?.setCard(hit.id);
  }, [now, clock, branch.kind, focus, cardOpen, controls, touring]);
  return null;
}
