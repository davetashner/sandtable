/**
 * The opening sequence (sand-1l0.26): the first thirty seconds.
 *
 * A pack states its premise before the map is interactive, then hands off —
 * into the guided tour, into free exploration, or into the chain of events
 * that produced the war. The heavy map surface loads underneath while this is
 * on screen, so the pause costs nothing.
 *
 * Four rules it must not break:
 *   1. It never makes the reader wait. Every control works from the first frame
 *      and the keyboard starts on the way in; the headline settles in under half
 *      a second, in CSS, and nothing is held back until it has (sand-vys.5).
 *   2. It is skippable at any moment, by pointer, by Escape, or by tabbing to
 *      the skip control. A cinematic that cannot be left is a trap.
 *   3. There is always one brass button that starts the campaign: the guided
 *      tour where the pack has one, its first chapter where it does not.
 *   4. It knows nothing about 1914: every word comes from `pack.opening`.
 *
 * Presentational; the controller in features/opening owns when it shows and what the
 * choices do.
 */
import { useEffect, useMemo, useRef, type CSSProperties } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { Citation, Opening, Source } from '../packs/schema/index.js';
import './opening.css';

/**
 * The premise cites its sources, but not the way a beat does: a numbered
 * apparatus and a bibliography would be half the panel and nobody reads a
 * footnote in the first thirty seconds. The markers come out of the prose and
 * the sources are named once, quietly — with the real working one click away
 * behind `claim`.
 */
function stripFootnotes(md: string): string {
  return md.replace(/\[\^[^\]\s]+\]/g, '').replace(/\s+([.,;:])/g, '$1');
}

/** "Herwig 2009 · Tuchman 1962" — surname and year, in pack order. */
function shortCite(citations: Citation[] | undefined, sources: Source[]): string {
  const byId = new Map(sources.map((s) => [s.id, s]));
  return (citations ?? [])
    .map((c) => {
      const s = byId.get(c.source);
      if (!s) return c.source.split(':')[1] ?? c.source;
      const surname = (s.author ?? '').split(',')[0]?.trim();
      return [surname || s.title, s.year].filter(Boolean).join(' ');
    })
    .filter(Boolean)
    .join(' · ');
}

export interface OpeningSequenceProps {
  opening: Opening;
  sources: Source[];
  /** Start the guided tour. Absent when the pack has no tour. */
  onPlay?: (() => void) | undefined;
  /** Go to the first chapter: the way in for a pack with no tour. */
  onBegin: () => void;
  /** Dismiss and leave the viewer on the map. */
  onExplore: () => void;
  /** Open the causal chain the war came out of. Absent when the pack has none. */
  onChain?: (() => void) | undefined;
  /** Label for the chain action; the pack may name its own backstory. */
  chainLabel?: string | undefined;
  /** Sub-label under it. */
  chainHint?: string | undefined;
  /** Show the evidence behind the premise (pack.opening.claim). */
  onClaim?: (() => void) | undefined;
  /** How long the tour takes, for the primary action's hint. */
  tourMinutes?: number | undefined;
}

export function OpeningSequence({
  opening,
  sources,
  onPlay,
  onBegin,
  onExplore,
  onChain,
  chainLabel = 'How did it start?',
  chainHint = 'the chain of events',
  onClaim,
  tourMinutes,
}: OpeningSequenceProps) {
  const primaryRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  // Escape leaves at any point.
  // Tab stays inside: this is a modal, and a keyboard viewer who tabs off the
  // end of it would land in an inert app with no way back.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onExplore();
        return;
      }
      if (e.key !== 'Tab') return;
      const panel = panelRef.current;
      if (!panel) return;
      // Links count too: the lede's footnote marker is focusable, and a trap
      // that only knew about buttons would let Tab past it and out.
      const focusable = [
        ...panel.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
        ),
      ];
      if (focusable.length === 0) return;
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      const active = document.activeElement;
      if (!e.shiftKey && (active === last || !panel.contains(active))) {
        e.preventDefault();
        first.focus();
      } else if (e.shiftKey && (active === first || !panel.contains(active))) {
        e.preventDefault();
        last.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onExplore]);

  // Focus starts on the way in: Enter begins, and a screen reader hears the
  // dialog's premise from its label first. Without the scroll, which on a short
  // screen would take the headline off the top.
  useEffect(() => {
    primaryRef.current?.focus({ preventScroll: true });
  }, []);

  const lede = useMemo(() => stripFootnotes(opening.lede), [opening.lede]);
  const cite = useMemo(() => shortCite(opening.sources, sources), [opening.sources, sources]);

  return (
    <div className="opening" role="dialog" aria-modal="true" aria-labelledby="opening-headline">
      <div className="opening__panel" ref={panelRef}>
        <button type="button" className="opening__skip" onClick={onExplore}>
          Skip
          <span className="opening__skip-key" aria-hidden="true">
            Esc
          </span>
        </button>

        {opening.eyebrow && <p className="eyebrow opening__eyebrow">{opening.eyebrow}</p>}

        {/*
          The premise is in the DOM in full from the first frame: the reveal is
          a CSS animation, a line behind a line. A screen reader gets the whole
          thing at once through the dialog's label.
        */}
        <h2 className="opening__headline" id="opening-headline">
          {opening.headline.map((line, i) => (
            <span key={line} className="opening__line" style={{ '--line': i } as CSSProperties}>
              {line}
            </span>
          ))}
        </h2>

        <div className="opening__lede">
          <Markdown remarkPlugins={[remarkGfm]}>{lede}</Markdown>
          {cite && <p className="opening__cite">{cite}</p>}
        </div>

        {onClaim && opening.claim && (
          <p className="opening__claim">
            <button type="button" className="opening__claim-link" onClick={onClaim}>
              {opening.claim.label}
            </button>
          </p>
        )}

        <div className="opening__actions">
          <button
            ref={primaryRef}
            type="button"
            className="opening__action opening__action--primary"
            onClick={onPlay ?? onBegin}
          >
            {onPlay ? 'Play guided tour' : 'Begin the campaign'}
            {!onPlay ? (
              <span className="opening__hint">start at the first chapter</span>
            ) : tourMinutes ? (
              <span className="opening__hint">about {tourMinutes} min</span>
            ) : null}
          </button>
          <button type="button" className="opening__action" onClick={onExplore}>
            Explore the map
            <span className="opening__hint">go at your own pace</span>
          </button>
          {onChain && (
            <button type="button" className="opening__action" onClick={onChain}>
              {chainLabel}
              <span className="opening__hint">{chainHint}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
