/**
 * The guided tour's own voice in the dossier (sand-1l0.14): where the tour has
 * got to, what it wants you to notice, and the controls to take over. While a
 * tour runs this is the whole of the dossier: the narration, then the card the
 * step reveals, in one scroll between a head and controls that stay put. The
 * controls are always visible — a tour that cannot be stopped is a trap — and
 * the step title is announced politely so a screen reader hears each advance.
 *
 * Presentational: the controller in features/tour owns the state.
 */
import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { withFootnotes } from '../engine/beats.js';
import type { Citation, Source, Tour, TourStep } from '../packs/schema/index.js';
import type { TourStop } from '../engine/tour.js';
import './tour.css';
import { Prose } from './Prose.js';

/** What each kind of break is giving the reader time for. */
const STOP_LABEL: Record<TourStop['kind'], string> = {
  card: 'A card to read',
  decision: 'A decision point',
  'step-end': 'End of the step',
};

/**
 * The citations a step actually makes. A tour's `sources` are the whole
 * tour's bibliography; rendering all of them under every step would bury the
 * narration (and repeat fifteen times), so each step footnotes only what it
 * cites.
 */
function citedBy(narration: string, sources: Citation[]): Citation[] {
  const cited = new Set([...narration.matchAll(/\[\^([^\]\s]+)\]/g)].map((m) => m[1]));
  return sources.filter((c) => cited.has(c.source.split(':')[1] ?? c.source));
}

export interface TourPanelProps {
  /**
   * In the phone's sheet (sand-vys.5): Continue sits beside the step title, so
   * that both are on screen when the sheet is down.
   */
  compact?: boolean;
  /** The step read aloud (sand-vys.15); rendered by the caller. */
  player?: ReactNode;
  /** The open card, rendered by the caller. */
  card?: ReactNode;
  /** Its id, which says whether the step opened it or the reader did. */
  cardId?: string | undefined;
  tour: Tour;
  step: TourStep;
  /** 0-based position of `step` within the tour. */
  index: number;
  /** True while the tour is advancing itself. */
  running: boolean;
  /** Stopped at a break in the narrative, waiting to be let on (sand-1l0.28). */
  waiting?: boolean;
  /** Which break — its kind names what the reader is being given time for. */
  stop?: TourStop | undefined;
  /** Whether breaks end on a dwell or on a click. */
  autoAdvance?: boolean;
  sources: Source[];
  onPrev?: (() => void) | undefined;
  onNext?: (() => void) | undefined;
  onToggleRunning: () => void;
  onExit: () => void;
  /** Let the tour on from the break it is stopped at. */
  onContinue?: (() => void) | undefined;
  onSetAutoAdvance?: ((on: boolean) => void) | undefined;
}

export function TourPanel({
  compact = false,
  player,
  card,
  cardId,
  tour,
  step,
  index,
  running,
  waiting = false,
  stop,
  autoAdvance = true,
  sources,
  onPrev,
  onNext,
  onToggleRunning,
  onExit,
  onContinue,
  onSetAutoAdvance,
}: TourPanelProps) {
  const total = tour.steps.length;
  const narration = useMemo(
    () =>
      withFootnotes(
        { body: step.narration, sources: citedBy(step.narration, tour.sources) },
        sources,
      ),
    [step.narration, tour.sources, sources],
  );

  // A new step starts at its title. A card the step brought waits under the
  // narration that introduces it; one the reader asked for is what they want to
  // see, and it would otherwise open below the fold.
  const scroll = useRef<HTMLDivElement>(null);
  const cardSlot = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLElement>(null);
  const asked = cardId !== undefined && cardId !== step.card;
  useEffect(() => {
    const sheet = scroll.current?.closest('.sheet__body');
    const scroller = sheet ?? scroll.current;
    if (!scroller) return;
    if (!asked || !cardSlot.current) {
      scroller.scrollTop = 0;
      return;
    }
    // In the sheet the head is stuck to the top edge, over what scrolls.
    const covered = sheet ? (head.current?.offsetHeight ?? 0) : 0;
    scroller.scrollTop +=
      cardSlot.current.getBoundingClientRect().top - scroller.getBoundingClientRect().top - covered;
  }, [step.id, asked, cardId]);

  const primary =
    waiting && onContinue ? (
      <button
        type="button"
        className="tour__button tour__button--primary"
        onClick={onContinue}
        aria-label={`Continue${stop ? ` past ${STOP_LABEL[stop.kind].toLowerCase()}` : ''}`}
      >
        ▶ Continue
      </button>
    ) : (
      <button
        type="button"
        className="tour__button tour__button--primary"
        onClick={onToggleRunning}
        aria-label={running ? 'Pause the tour' : 'Resume the tour'}
      >
        {running ? '❙❙ Pause' : '▶ Resume'}
      </button>
    );

  return (
    <section
      className="tour"
      data-compact={compact || undefined}
      aria-label={`Guided tour — ${tour.title}`}
    >
      <header className="tour__head" ref={head}>
        <p className="tour__eyebrow">
          <span>Guided tour</span>
          <span className="tour__count">
            Step {index + 1} of {total}
          </span>
        </p>
        <ol className="tour__progress" aria-hidden="true">
          {tour.steps.map((s, i) => (
            <li
              key={s.id}
              className="tour__pip"
              data-state={i < index ? 'done' : i === index ? 'here' : 'ahead'}
            />
          ))}
        </ol>
        <div className="tour__lead">
          <div aria-live="polite">
            <h2 className="tour__title">{step.title}</h2>
          </div>
          {compact && primary}
        </div>
      </header>
      {player}
      <div className="tour__scroll" ref={scroll}>
        <div className="tour__narration">
          <Prose>{narration}</Prose>
        </div>
        {card && (
          <div className="tour__card" ref={cardSlot}>
            {card}
          </div>
        )}
      </div>
      <div className="tour__controls">
        <button
          type="button"
          className="tour__button"
          onClick={onPrev}
          disabled={!onPrev}
          aria-label="Previous step"
        >
          ‹ Back
        </button>
        {!compact && primary}
        <button
          type="button"
          className="tour__button"
          onClick={onNext}
          disabled={!onNext}
          aria-label="Next step"
        >
          Next ›
        </button>
        {onSetAutoAdvance && (
          <button
            type="button"
            className="tour__button tour__button--toggle"
            aria-pressed={autoAdvance}
            onClick={() => onSetAutoAdvance(!autoAdvance)}
            title={
              autoAdvance ? 'Each pause ends on its own after a moment' : 'Each pause waits for you'
            }
          >
            {autoAdvance ? '◉' : '○'} Auto-advance
          </button>
        )}
        <button type="button" className="tour__button tour__button--exit" onClick={onExit}>
          Exit tour
        </button>
      </div>
      <p className="tour__hint">
        {waiting
          ? `${stop ? STOP_LABEL[stop.kind] : 'A pause'} — ${
              autoAdvance && running ? 'going on shortly' : 'continue when you are ready'
            }. Space or → to go on, ← to go back, Esc to leave.`
          : running
            ? 'Playing — Space to pause, or move the map to take over.'
            : 'Paused. Space to go on, ← to step back, Esc to leave the tour.'}
      </p>
    </section>
  );
}

export interface TourLauncherProps {
  tour: Tour;
  minutes: number;
  onStart: () => void;
}

/** "Play the story" — the way in, beside the branch toggle. */
export function TourLauncher({ tour, minutes, onStart }: TourLauncherProps) {
  return (
    <button
      type="button"
      className="tour-launch"
      onClick={onStart}
      title={tour.summary}
      aria-label={`Play the story — ${tour.title}, about ${minutes} minutes`}
    >
      <span className="tour-launch__mark" aria-hidden="true">
        ▶
      </span>
      <span className="tour-launch__label">Play the story</span>
      <span className="tour-launch__time" aria-hidden="true">
        {minutes} min
      </span>
    </button>
  );
}
