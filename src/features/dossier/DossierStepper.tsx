import { useCallback, useEffect } from 'react';
import { useClockControls, useViewStateControls } from '../../engine/ClockContext.js';
import { takesText } from '../../engine/shortcuts.js';
import { useBeatPosition } from '../../engine/useActiveBeat.js';
import type { NarrativeBeat } from '../../packs/schema/index.js';
import { packIndex, seed } from '../../packs/seed.js';
import { BeatStepper } from '../../ui/BeatStepper.js';
import { useFramingActions } from '../framing/framing-context.js';
import { useBranch, useFocus } from '../view/view.js';

/**
 * Steps the story a beat at a time, from the foot of the dossier or with `[`
 * and `]` (sand-vys.4).
 *
 * While a card is open the buttons are away, because the card has doors of its
 * own, but the keys still work. Either way a step closes the card: the reader
 * asked for the next beat, and it would arrive behind it.
 */
export function DossierStepper({ hidden }: { hidden: boolean }) {
  const branch = useBranch();
  const focus = useFocus();
  const clock = useClockControls();
  const controls = useViewStateControls();
  const position = useBeatPosition(seed.beats, branch.id, focus?.id, packIndex.spans.beats);
  const { previous, next } = position;
  const { frameBeat } = useFramingActions();

  const step = useCallback(
    (beat: NarrativeBeat) => {
      controls?.setCard(undefined);
      clock.seek(packIndex.spans.beats.get(beat.id)!.from);
      frameBeat(beat);
    },
    [clock, controls, frameBeat],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '[' && e.key !== ']') return;
      // Cmd+[ is the browser's. AltGr is how many keyboards type a bracket at
      // all, and Windows reports it as Ctrl+Alt.
      if (e.defaultPrevented || e.metaKey || (e.ctrlKey && !e.altKey)) return;
      if (takesText(e.target)) return;
      // Behind the premise or a full-size picture there is nothing to read.
      if (document.querySelector('dialog[open], [aria-modal="true"]')) return;
      const beat = e.key === '[' ? previous : next;
      if (!beat) return;
      e.preventDefault();
      step(beat);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [previous, next, step]);

  return hidden ? null : <BeatStepper position={position} onStep={step} />;
}
