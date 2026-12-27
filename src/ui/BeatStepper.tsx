/**
 * The foot of the dossier: the previous beat, where this one falls in the run,
 * and the next (sand-vys.4). It is what lets a campaign be read straight
 * through instead of being hunted for along the clock.
 *
 * A control with nowhere to go is `aria-disabled` rather than `disabled`: the
 * reader who has just pressed Next onto the last beat is standing on it, and
 * `disabled` would drop the keyboard back to the top of the page.
 */
import type { BeatPosition } from '../engine/beats.js';
import type { NarrativeBeat } from '../packs/schema/index.js';
import './beat-stepper.css';

export interface BeatStepperProps {
  position: BeatPosition;
  onStep: (beat: NarrativeBeat) => void;
}

export function BeatStepper({ position, onStep }: BeatStepperProps) {
  const { beat, number, total, previous, next } = position;
  // A level with one beat, and that beat on screen, has nothing to step to.
  if (!previous && !next) return null;
  return (
    <nav className="stepper" aria-label="Beats">
      <button
        type="button"
        className="stepper__button"
        aria-disabled={!previous}
        aria-keyshortcuts="["
        aria-label={previous ? `Previous: ${previous.title}` : 'Previous'}
        title={previous ? `${previous.title} ( [ )` : undefined}
        onClick={() => previous && onStep(previous)}
      >
        ← Previous
      </button>
      <p className="stepper__place" aria-live="polite">
        {beat ? `Beat ${number} of ${total}` : 'Between beats'}
      </p>
      <button
        type="button"
        className="stepper__button"
        aria-disabled={!next}
        aria-keyshortcuts="]"
        aria-label={next ? `Next: ${next.title}` : 'Next'}
        title={next ? `${next.title} ( ] )` : undefined}
        onClick={() => next && onStep(next)}
      >
        Next →
      </button>
    </nav>
  );
}
