/**
 * The dossier — the right-hand narrative panel. Picks the beat that matches
 * now × branch × focus, renders its Markdown with footnote citations resolved
 * from the Source registry, shows the phase title and date, a hypothetical
 * badge for counterfactual branches and the pull quote. The key to the map's
 * colours used to be a footer here; it is on the map now (sand-neh.26).
 * Transitions between beats fade (and respect reduced motion). Era-agnostic.
 *
 * The information-architecture decision (sand-neh.5) makes this the single
 * home for cards — tech, science, documents, decision points, causal chains
 * — which will mount here as modes rather than as new panels.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { withFootnotes } from '../engine/beats.js';
import type { Spans } from '../engine/spans.js';
import { useBeatPosition } from '../engine/useActiveBeat.js';
import { useReducedMotion } from '../engine/useMediaQuery.js';
import { BIBLIOGRAPHY_CARD } from '../engine/bibliography.js';
import type { Branch, NarrativeBeat, Source, Vignette } from '../packs/schema/index.js';
import { MOTION } from '../styles/motion.js';
import { VignetteView } from './VignetteView.js';
import './card.css';
import { DiagramFigure } from './DiagramFigure.js';
import { MediaFigure } from './MediaFigure.js';
import { subjectOf, type MediaIndexEntry } from '../packs/media-index.js';
import './dossier.css';
import { EntityLink, Prose } from './Prose.js';
import './bibliography.css';

export interface DossierProps {
  beats: NarrativeBeat[];
  /** The beats' dates, already parsed (`PackIndex.spans`); parsed here without it. */
  spans?: Spans;
  sources: Source[];
  branch: Branch;
  /** Battle id when inside a zoom-in (sand-a55.14); beats with that focus win. */
  focus?: string | undefined;
  packTitle?: string;
  /** A card to show instead of the beat (ADR 0006); rendered by the caller. */
  card?: ReactNode;
  /** The beat read aloud (sand-vys.15), in the header so an open card does not stop it. */
  narration?: ReactNode;
  /** Previous / next beat, under whatever the panel is showing (sand-vys.4). */
  stepper?: ReactNode;
  /**
   * The cast strip (sand-9ts), under the header in every mode — inside a
   * disclosure, closed, since sand-neh.26: twenty-one portraits were the first
   * thing in the panel and identical on every beat, and the prose underneath
   * was the row that paid for them.
   */
  cast?: ReactNode;
  /** Summary line for the collapsed cast, e.g. "Liège · 21 in the cast". */
  castLabel?: string;
  /** Resolves a beat's hero `media` id to an index entry (sand-y0u.10). */
  resolveMedia?: ((id: string) => MediaIndexEntry | undefined) | undefined;
  /** Resolves a beat's `diagram.file` stem to SVG source (sand-1l0.33). */
  resolveDiagram?: ((file: string) => string | undefined) | undefined;
  /** Chips for the beat's links (tech cards, battles, people…). */
  related?: CardChipLike[];
  /** First-person vignettes the clock has reached within this beat (sand-1l0.24). */
  vignettes?: Vignette[];
  /** Label for an entity id (vignette people). */
  label?: ((id: string) => string | undefined) | undefined;
  /** Portrait for a person id (vignette voices). */
  resolvePortrait?: ((personId: string) => MediaIndexEntry | undefined) | undefined;
}

export interface CardChipLike {
  id: string;
  label: string;
  kind: string;
  onClick?: () => void;
}

export function Dossier({
  beats,
  spans,
  sources,
  branch,
  focus,
  packTitle,
  card,
  narration,
  stepper,
  cast,
  castLabel,
  resolveMedia,
  resolveDiagram,
  related = [],
  vignettes = [],
  label,
  resolvePortrait,
}: DossierProps) {
  const { beat, next } = useBeatPosition(beats, branch.id, focus, spans);
  const markdown = useMemo(() => (beat ? withFootnotes(beat, sources) : ''), [beat, sources]);
  const hypothetical = branch.kind === 'counterfactual';
  // One picture per beat, in one slot, at the top (ADR 0012): the schema gives
  // a beat a single `media` id and the validator refuses a second claim on it,
  // so a beat cannot become a slideshow by accretion.
  const hero = beat?.media && resolveMedia ? resolveMedia(beat.media) : undefined;
  // A hero opens full size (sand-neh.10); name whoever the manifest identifies
  // so the modal is not a face with a credit line under it (sand-y0u.18).
  const heroSubject = hero && label ? subjectOf(hero, label) : undefined;
  const diagram = beat?.diagram && resolveDiagram ? resolveDiagram(beat.diagram.file) : undefined;

  // Fade on beat change; skipped under prefers-reduced-motion (sand-neh.4).
  const reduced = useReducedMotion();
  const prevBeat = useRef(beat?.id);
  const [entering, setEntering] = useState(false);
  useEffect(() => {
    if (beat?.id === prevBeat.current) {
      if (reduced) setEntering(false);
      return;
    }
    prevBeat.current = beat?.id;
    if (reduced) {
      setEntering(false);
      return;
    }
    setEntering(true);
    const t = window.setTimeout(() => setEntering(false), MOTION.duration.base);
    return () => window.clearTimeout(t);
  }, [beat?.id, reduced]);

  return (
    <aside
      className="dossier"
      aria-label="Dossier"
      data-entering={entering && !reduced ? true : undefined}
    >
      <header className="dossier__head">
        <p className="dossier__eyebrow">
          {packTitle ? <span className="dossier__pack">{packTitle}</span> : null}
          <span className="dossier__branch" data-hypothetical={hypothetical || undefined}>
            {branch.title}
          </span>
        </p>
        {branch.kind === 'counterfactual' && (
          <details className="dossier__about" open={!beat}>
            {/* No `role="note"` here: a summary's role is what makes it the
                thing you press to open the details, and an explicit role
                replaces it — the badge kept its look and lost its control
                (sand-pmz.4). The disclosure state is the announcement. */}
            <summary className="dossier__badge">
              Hypothetical — an authored branch, not what happened
            </summary>
            <div className="dossier__about-body">
              <Prose>{branch.summary}</Prose>
              {branch.feasibility && branch.feasibility.length > 0 && (
                <>
                  <h3>What would have had to be true</h3>
                  <ul className="dossier__feasibility">
                    {branch.feasibility.map((f) => (
                      <li key={f.condition} data-met={f.met || undefined}>
                        <span className="dossier__check" aria-hidden="true">
                          {f.met ? '✓' : '✗'}
                        </span>
                        <span>
                          <strong>{f.condition}</strong>
                          {f.note ? <> — {f.note}</> : null}
                          <span className="visually-hidden">
                            {f.met ? ' (met in history)' : ' (not met in history)'}
                          </span>
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {branch.historiography && (
                <>
                  <h3>The debate</h3>
                  <Prose>{branch.historiography}</Prose>
                </>
              )}
            </div>
          </details>
        )}
        {narration}
      </header>

      {card ? (
        card
      ) : beat ? (
        <article className="dossier__beat" key={beat.id} aria-live="polite">
          <p className="dossier__date">{beat.dateLabel}</p>
          <h2 className="dossier__title">{beat.title}</h2>
          {hero && (
            <MediaFigure
              entry={hero}
              width={360}
              fit="band"
              zoomable
              className="dossier__hero"
              {...(heroSubject ? { name: heroSubject } : {})}
            />
          )}
          {diagram && beat.diagram && (
            <DiagramFigure svg={diagram} caption={beat.diagram.caption} alt={beat.diagram.alt} />
          )}
          {beat.pullQuote && (
            <blockquote className="dossier__pull">
              <p>{beat.pullQuote.text}</p>
              <footer>— {beat.pullQuote.attribution}</footer>
            </blockquote>
          )}
          <div className="dossier__body">
            <Prose>{markdown}</Prose>
            {/* The same door the cards carry, under the beat's footnotes: a
                reader who has just read a citation can go from it to the work
                and from the work to the whole bibliography (sand-shn.5). */}
            {beat.sources.length > 0 && (
              <p className="bib__door">
                <EntityLink id={BIBLIOGRAPHY_CARD}>All works cited</EntityLink>
              </p>
            )}
          </div>
          <VignetteView
            vignettes={vignettes}
            sources={sources}
            {...(label ? { label } : {})}
            {...(resolvePortrait ? { portrait: resolvePortrait } : {})}
          />
          {related.length > 0 && (
            <ul className="card__chips dossier__related" aria-label="Related">
              {related.map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    className="card__chip"
                    data-kind={c.kind}
                    data-entity={c.id}
                    onClick={c.onClick}
                    disabled={!c.onClick}
                  >
                    {c.label}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </article>
      ) : (
        <div className="dossier__empty">
          <p className="dossier__date">No narrative beat at this moment.</p>
          {next && (
            <p className="dossier__hint">
              Next: <strong>{next.title}</strong> — {next.dateLabel}.
            </p>
          )}
        </div>
      )}

      {stepper}

      {cast && (
        <details className="dossier__cast">
          <summary>{castLabel ?? 'The cast'}</summary>
          {cast}
        </details>
      )}
    </aside>
  );
}
