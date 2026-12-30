/**
 * Beat selection and citation rendering for the dossier — pure and
 * era-agnostic, so the panel, tours and tests share one definition of
 * "which beat is on now" and how a citation reads.
 */
import type { NarrativeBeat, Source } from '../packs/schema/index.js';
import { spanOf, type Spans } from './spans.js';

/** The beat visible at `now` for a branch and focus (half-open [from, to)). */
export function selectBeat(
  beats: NarrativeBeat[],
  now: number,
  branchId: string,
  focus?: string,
  rangeEnd?: number,
  spans?: Spans,
): NarrativeBeat | undefined {
  return beats.find((b) => {
    if (b.branch && b.branch !== branchId) return false;
    if ((b.focus ?? undefined) !== (focus ?? undefined)) return false;
    const { from, to } = spanOf(spans, b.id, b.from, b.to);
    return (
      now >= from && (now < to || (rangeEnd !== undefined && now >= rangeEnd && to >= rangeEnd))
    );
  });
}

/** Where a reader is in the run of beats for one branch and focus (sand-vys.4). */
export interface BeatPosition {
  /** The beat that is on; undefined in a gap between beats. */
  beat: NarrativeBeat | undefined;
  /** Its place in the run, from 1; 0 in a gap. */
  number: number;
  /** How many beats the run has. */
  total: number;
  previous: NarrativeBeat | undefined;
  next: NarrativeBeat | undefined;
}

/**
 * The beat on at `now`, its number, and its neighbours in reading order. In a
 * gap the neighbours are the last beat begun and the first still to come, so
 * stepping works from anywhere on the clock.
 */
export function beatPosition(
  beats: NarrativeBeat[],
  now: number,
  branchId: string,
  focus?: string,
  rangeEnd?: number,
  spans?: Spans,
): BeatPosition {
  const from = (b: NarrativeBeat) => spanOf(spans, b.id, b.from).from;
  const run = beats
    .filter((b) => (!b.branch || b.branch === branchId) && (b.focus ?? undefined) === focus)
    .sort((a, b) => from(a) - from(b));
  const beat = selectBeat(run, now, branchId, focus, rangeEnd, spans);
  const at = beat ? run.indexOf(beat) : -1;
  return {
    beat,
    number: at + 1,
    total: run.length,
    previous: beat ? run[at - 1] : run.filter((b) => from(b) <= now).at(-1),
    next: beat ? run[at + 1] : run.find((b) => from(b) > now),
  };
}

/**
 * A page locator, as a printed citation writes it: `p. 45` for one page,
 * `pp. 105–120` for a range or a list. The registry's locators are all
 * numeric (`docs/sources.md` §3), so the test is "does it name one number".
 */
export function formatPages(pages: string): string {
  return `${/^\d+$/.test(pages.trim()) ? 'p.' : 'pp.'} ${pages}`;
}

/**
 * "Herwig, Holger H., [*The Marne, 1914*](source:herwig-2009) (Random House,
 * New York, 2009), pp. 112–115."
 *
 * The title is a Markdown link to the work's own card, which is what turns a
 * footnote from a string into something a reader can follow: `Prose` resolves
 * an entity href into a card change without leaving the clock, and the card on
 * the other end carries the work's standing, its `notes` on use and bias, and
 * the link to the scan (sand-shn.5). The URL used to be printed here in full
 * and is not any more — a footnote is not the place for eighty unbreakable
 * characters when the card behind the title has the same link with a name on
 * it.
 */
export function formatCitation(source: Source | undefined, slug: string, pages?: string): string {
  if (!source) return `Source \`${slug}\` (not in the registry)`;
  const parts: string[] = [];
  if (source.author) parts.push(source.author);
  parts.push(`[*${source.title}*](${source.id})`);
  const pub = [source.publisher, source.year].filter(Boolean).join(', ');
  let text = parts.join(', ') + (pub ? ` (${pub})` : '');
  if (pages) text += `, ${formatPages(pages)}`;
  return text + '.';
}

/**
 * Append GFM footnote definitions for every cited source so `[^slug]` in the
 * body renders as a footnote with the full citation. Sources cited in the front
 * matter but not inline are still listed, so nothing a beat relies on is hidden.
 */
export function withFootnotes(
  beat: Pick<NarrativeBeat, 'body' | 'sources'>,
  sources: Source[],
): string {
  const byId = new Map(sources.map((s) => [s.id, s]));
  const defs = beat.sources.map((c) => {
    const slug = c.source.split(':')[1] ?? c.source;
    // The citation's `note` says what this work is standing behind, and where
    // the work supports the claim only at day or part-of-day resolution it is
    // where that is admitted (`docs/sources.md` §3). A card has shown it since
    // the frame was written; a footnote was dropping it on the floor.
    const note = c.note ? ` — ${c.note}` : '';
    return `[^${slug}]: ${formatCitation(byId.get(c.source), slug, c.pages)}${note}`;
  });
  const cited = new Set([...beat.body.matchAll(/\[\^([^\]\s]+)\]/g)].map((m) => m[1]));
  const uncited = beat.sources
    .map((c) => c.source.split(':')[1] ?? c.source)
    .filter((slug) => !cited.has(slug))
    .map((slug) => `[^${slug}]`)
    .join('');
  // Plain Markdown (react-markdown does not render raw HTML): an italic footer with the superscripts.
  const also = uncited ? `\n\n_Also drawing on_${uncited}` : '';
  return `${beat.body}${also}\n\n${defs.join('\n')}\n`;
}

/**
 * Strip inline `[^slug]` citation markers for surfaces whose sources already
 * render in a dedicated list (e.g. a card's Sources block or At a glance
 * specs), while preserving the markers in content JSON for validation.
 */
export function stripFootnotes(md: string): string {
  return md.replace(
    /[ \t]*(?:\[\^[^\]\s]+\](?!:)[ \t]*)+/g,
    (match, offset: number, str: string) => {
      const before = offset > 0 ? str[offset - 1] : '';
      const after = str[offset + match.length] ?? '';
      return before && after && !/[\s([{]/.test(before) && !/[\s.,;:!?)\]]/.test(after) ? ' ' : '';
    },
  );
}
